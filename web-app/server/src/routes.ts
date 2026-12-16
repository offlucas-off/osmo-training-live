import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, Router } from 'express';
import { STREAM_APP, STREAM_NAME } from './config.js';
import { isRemote, localOnly, rateLimit } from './remote.js';
import { RestreamError } from './restream.js';
import {
  type AppContext,
  getLowerThird,
  safeEqual,
  setStreamActive,
  viewerCount,
} from './state.js';

const RECORDING_EXT = new Set(['.mp4', '.flv']);

export interface RecordingInfo {
  name: string;
  relativePath: string;
  sizeBytes: number;
  modifiedAt: string;
}

/** Extrai o parâmetro `key` do campo `param` do hook do SRS (ex.: "?key=abc&x=1"). */
export function parseKeyParam(param: unknown): string | null {
  if (typeof param !== 'string') return null;
  const qs = param.startsWith('?') ? param.slice(1) : param;
  const key = new URLSearchParams(qs).get('key');
  return key === null || key === '' ? null : key;
}

export function scanRecordings(dvrDir: string): RecordingInfo[] {
  const root = path.resolve(dvrDir);
  const out: RecordingInfo[] = [];
  if (!fs.existsSync(root)) return out;
  const walk = (dir: string, depth: number) => {
    if (depth > 8) return;
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        walk(full, depth + 1);
      } else if (e.isFile() && RECORDING_EXT.has(path.extname(e.name).toLowerCase())) {
        try {
          const st = fs.statSync(full);
          out.push({
            name: e.name,
            relativePath: path.relative(root, full).split(path.sep).join('/'),
            sizeBytes: st.size,
            modifiedAt: st.mtime.toISOString(),
          });
        } catch {
          /* arquivo sumiu durante o scan */
        }
      }
    }
  };
  walk(root, 0);
  out.sort((a, b) => b.modifiedAt.localeCompare(a.modifiedAt));
  return out;
}

/** Resolve um caminho relativo dentro de `dvrDir` sem permitir path traversal. Retorna null se inválido. */
export function resolveRecordingPath(dvrDir: string, rel: unknown): string | null {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return null;
  if (!RECORDING_EXT.has(path.extname(rel).toLowerCase())) return null;
  if (path.isAbsolute(rel) || /^[a-zA-Z]:/.test(rel)) return null;
  let root: string;
  try {
    root = fs.realpathSync(path.resolve(dvrDir));
  } catch {
    return null;
  }
  const candidate = path.resolve(root, rel);
  let real: string;
  try {
    real = fs.realpathSync(candidate);
  } catch {
    return null;
  }
  const relToRoot = path.relative(root, real);
  if (relToRoot === '' || relToRoot.startsWith('..') || path.isAbsolute(relToRoot)) return null;
  try {
    if (!fs.statSync(real).isFile()) return null;
  } catch {
    return null;
  }
  return real;
}

export function createRouter(ctx: AppContext): Router {
  const r = Router();
  const { config, store } = ctx;

  const requireModerator = (req: Request, res: Response, next: NextFunction) => {
    const h = req.header('authorization') ?? '';
    const m = /^Bearer\s+(.+)$/i.exec(h);
    // Link de download (<a href>) não manda header: aceita ?token= também.
    const q = typeof req.query.token === 'string' ? req.query.token : '';
    if (!ctx.tokens.isValid(m ? m[1].trim() : q)) {
      res.status(401).json({ ok: false, error: 'Não autorizado: token de moderador ausente ou inválido.' });
      return;
    }
    next();
  };

  r.get('/health', (_req, res) => {
    res.json({
      ok: true,
      streamActive: ctx.stream.active,
      viewerCount: viewerCount(ctx),
      activeLowerThird: getLowerThird(ctx),
    });
  });

  // NUNCA expor STREAM_KEY / MODERATOR_PIN aqui.
  // Quem chega pelo túnel não alcança o UDP do WebRTC: vai direto para o HLS
  // servido na mesma origem, sem esperar o tempo limite do WHEP.
  r.get('/config', (req, res) => {
    const remote = isRemote(req);
    res.json({
      whepUrl: remote ? '' : config.whepUrl,
      hlsFallbackUrl: remote ? config.remoteHlsUrl : config.hlsFallbackUrl,
      flvFallbackUrl: remote ? config.remoteFlvUrl : config.flvFallbackUrl,
      streamApp: STREAM_APP,
      streamName: STREAM_NAME,
      rtmpPublishExample: 'rtmp://<HOST_IP>:1935/live/lumen?key=<STREAM_KEY>',
      whipProxyUrl: '/api/mobile/whip',
    });
  });

  r.post('/auth/moderator', rateLimit(10, 60_000), (req, res) => {
    const pin = (req.body as { pin?: unknown } | undefined)?.pin;
    if (typeof pin === 'string' && pin !== '' && safeEqual(pin, config.moderatorPin)) {
      res.json({ ok: true, token: ctx.tokens.issue() });
      return;
    }
    res.status(401).json({ ok: false, error: 'PIN inválido.' });
  });

  // ---- Hooks do SRS (RTMP ou WebRTC/WHIP: o payload é o mesmo) ----
  // Só o canal configurado (live/lumen) vale: publicar em outro nome ficaria invisível para a plateia.
  const otherChannel = (b: { app?: unknown; stream?: unknown }) =>
    (typeof b.app === 'string' && b.app !== STREAM_APP) || (typeof b.stream === 'string' && b.stream !== STREAM_NAME);

  r.post('/srs/on-publish', localOnly, (req, res) => {
    const body = (req.body ?? {}) as { param?: unknown; app?: unknown; stream?: unknown };
    if (otherChannel(body)) {
      res.status(403).json({ code: 1, message: `Invalid stream: use ${STREAM_APP}/${STREAM_NAME}` });
      return;
    }
    const key = parseKeyParam(body.param);
    if (key !== null && safeEqual(key, config.streamKey)) {
      setStreamActive(ctx, true);
      res.status(200).json({ code: 0 });
      return;
    }
    res.status(403).json({ code: 1, message: 'Invalid stream key' });
  });

  r.post('/srs/on-unpublish', localOnly, (req, res) => {
    if (!otherChannel((req.body ?? {}) as { app?: unknown; stream?: unknown })) setStreamActive(ctx, false);
    res.status(200).json({ code: 0 });
  });

  r.get('/messages', (_req, res) => {
    res.json(store.listMessages(200));
  });

  // Na LAN as gravações seguem abertas; pela internet, só moderador.
  const recordingsGuard = (req: Request, res: Response, next: NextFunction) =>
    isRemote(req) ? requireModerator(req, res, next) : next();

  r.get('/recordings', recordingsGuard, (_req, res) => {
    res.json({ recordings: scanRecordings(config.dvrDir) });
  });

  r.get('/recordings/download', recordingsGuard, (req, res) => {
    const file = resolveRecordingPath(config.dvrDir, req.query.path);
    if (!file) {
      res.status(400).json({ ok: false, error: 'Caminho inválido ou arquivo inexistente.' });
      return;
    }
    res.download(file, path.basename(file));
  });

  // ---- Restream para o RTMP-In do Teams (somente moderador) ----
  const handleRestreamError = (err: unknown, res: Response) => {
    if (err instanceof RestreamError) {
      res.status(err.httpStatus).json({ ok: false, code: err.code, error: err.message });
    } else {
      res.status(500).json({ ok: false, code: 'internal', error: (err as Error).message });
    }
  };

  r.post('/teams/restream/start', requireModerator, async (req, res) => {
    const b = (req.body ?? {}) as { url?: unknown; streamKey?: unknown; mode?: unknown };
    try {
      const status = await ctx.restream.start({ url: b.url, streamKey: b.streamKey, mode: b.mode });
      res.json({ ok: true, status });
    } catch (err) {
      handleRestreamError(err, res);
    }
  });

  r.post('/teams/restream/stop', requireModerator, (_req, res) => {
    try {
      res.json({ ok: true, status: ctx.restream.stop() });
    } catch (err) {
      handleRestreamError(err, res);
    }
  });

  r.get('/teams/restream/status', requireModerator, (_req, res) => {
    res.json({ ok: true, status: ctx.restream.getStatus() });
  });

  // ---- Proxy WHIP para a câmera do celular (evita CORS / mixed-content) ----
  const sdpText = express.text({ type: ['application/sdp', 'text/plain', 'text/*'], limit: '256kb' });

  r.post('/mobile/whip', sdpText, async (req, res) => {
    const auth = /^Bearer\s+(.+)$/i.exec(req.header('authorization') ?? '');
    const provided = (req.header('x-stream-key') ?? auth?.[1] ?? '').trim();
    if (!provided) {
      res.status(401).json({ ok: false, error: 'Stream key ausente (x-stream-key ou Authorization: Bearer).' });
      return;
    }
    if (!safeEqual(provided, config.streamKey)) {
      res.status(403).json({ ok: false, error: 'Stream key inválida.' });
      return;
    }
    const sdp = typeof req.body === 'string' ? req.body : '';
    if (!sdp.trim().startsWith('v=')) {
      res.status(400).json({ ok: false, error: 'Corpo inválido: envie o SDP offer (application/sdp).' });
      return;
    }
    const base = config.whipUrl;
    const target = `${base}${base.includes('?') ? '&' : '?'}key=${encodeURIComponent(config.streamKey)}`;
    try {
      const upstream = await fetch(target, {
        method: 'POST',
        headers: { 'Content-Type': 'application/sdp' },
        body: sdp,
        signal: AbortSignal.timeout(10_000),
      });
      const answer = await upstream.text();
      res.status(upstream.status);
      res.type('application/sdp');
      res.send(answer);
    } catch (err) {
      res.status(502).json({
        ok: false,
        error: `Não foi possível contatar o servidor de mídia (SRS) em WHIP: ${(err as Error).message}`,
      });
    }
  });

  r.delete('/mobile/whip', (_req, res) => {
    // O SRS encerra a sessão quando a PeerConnection fecha; nada a fazer aqui.
    res.status(204).end();
  });

  return r;
}
