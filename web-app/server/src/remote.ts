import http from 'node:http';
import type { NextFunction, Request, Response } from 'express';

/**
 * Acesso "remoto" = requisição que chegou pelo túnel da Cloudflare.
 * O cloudflared sempre acrescenta Cf-Connecting-Ip, e a Cloudflare não deixa o
 * visitante removê-lo. Um cliente da LAN que forje o header só fica mais restrito.
 */
export function isRemote(req: { headers: http.IncomingHttpHeaders }): boolean {
  const v = req.headers['cf-connecting-ip'];
  return typeof v === 'string' ? v.trim() !== '' : Array.isArray(v) && v.length > 0;
}

/** IP do cliente: o real quando vem pelo túnel, senão o socket. */
export function clientIp(req: Request): string {
  const cf = req.headers['cf-connecting-ip'];
  if (typeof cf === 'string' && cf.trim() !== '') return cf.trim();
  return req.socket.remoteAddress ?? 'desconhecido';
}

/** Bloqueia rotas que só fazem sentido dentro da máquina (ex.: hooks do SRS). */
export function localOnly(req: Request, res: Response, next: NextFunction): void {
  if (isRemote(req)) {
    res.status(403).json({ ok: false, error: 'Disponível apenas na rede local.' });
    return;
  }
  next();
}

/** Limitador simples em memória: `max` tentativas por `windowMs` por IP. */
export function rateLimit(max: number, windowMs: number) {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req: Request, res: Response, next: NextFunction): void => {
    const now = Date.now();
    const ip = clientIp(req);
    let h = hits.get(ip);
    if (!h || h.resetAt <= now) {
      h = { count: 0, resetAt: now + windowMs };
      hits.set(ip, h);
    }
    h.count += 1;
    if (hits.size > 10_000) {
      for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
    }
    if (h.count > max) {
      res.setHeader('Retry-After', String(Math.ceil((h.resetAt - now) / 1000)));
      res.status(429).json({ ok: false, error: 'Muitas tentativas. Aguarde um pouco.' });
      return;
    }
    next();
  };
}

/** Só a playlist/segmentos HLS e o HTTP-FLV do canal; nada do console do SRS. */
const MEDIA_PATH = /^\/live\/[A-Za-z0-9_-]+(?:\.m3u8|-\d+\.ts|\.flv)$/;

export function isMediaPath(p: string): boolean {
  return MEDIA_PATH.test(p);
}

/**
 * Repassa GET /live/<stream>.(m3u8|ts|flv) ao http_server do SRS, em streaming.
 * Assim a plateia usa uma única origem (a do app), o que funciona pelo túnel.
 */
export function mediaProxy(srsHttpUrl: string) {
  const base = new URL(srsHttpUrl);
  return (req: Request, res: Response, next: NextFunction): void => {
    if ((req.method !== 'GET' && req.method !== 'HEAD') || !isMediaPath(req.path)) {
      next();
      return;
    }
    const upstream = http.request(
      {
        protocol: base.protocol,
        hostname: base.hostname,
        port: base.port,
        method: req.method,
        // Mantém a query: o SRS 6+ amarra a sessão HLS em ?hls_ctx=...
        path: req.originalUrl,
        headers: { accept: req.headers.accept ?? '*/*' },
      },
      (up) => {
        const headers: http.OutgoingHttpHeaders = {};
        for (const h of ['content-type', 'content-length', 'last-modified', 'etag']) {
          if (up.headers[h] !== undefined) headers[h] = up.headers[h];
        }
        // Playlist muda a cada segundo; segmentos são imutáveis.
        headers['cache-control'] = req.path.endsWith('.ts') ? 'public, max-age=60' : 'no-cache, no-store';
        res.writeHead(up.statusCode ?? 502, headers);
        up.pipe(res);
      },
    );
    upstream.on('error', () => {
      if (!res.headersSent) res.status(502).json({ ok: false, error: 'Servidor de mídia indisponível.' });
      else res.destroy();
    });
    req.on('close', () => upstream.destroy());
    upstream.end();
  };
}
