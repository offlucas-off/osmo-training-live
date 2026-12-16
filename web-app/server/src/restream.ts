import { spawn as nodeSpawn, type ChildProcess, type SpawnOptions } from 'node:child_process';

export type SpawnFn = (command: string, args: string[], options: SpawnOptions) => ChildProcess;

export type RestreamMode = 'copy' | 'h264';

export interface RestreamStatus {
  running: boolean;
  pid: number | null;
  startedAt: string | null;
  mode: RestreamMode | null;
  /** Destino mascarado (a stream key nunca é exposta). */
  target: string | null;
  lastError: string | null;
  lastExitCode: number | null;
}

export class RestreamError extends Error {
  constructor(
    message: string,
    public readonly httpStatus: number,
    public readonly code: string,
  ) {
    super(message);
  }
}

export function validateRtmpUrl(url: unknown): string {
  if (typeof url !== 'string' || url.trim() === '') {
    throw new RestreamError('Informe a URL RTMP-In do Teams (rtmp:// ou rtmps://).', 400, 'invalid_url');
  }
  const trimmed = url.trim();
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new RestreamError('URL inválida. Use o formato rtmps://host:443/app.', 400, 'invalid_url');
  }
  if (parsed.protocol !== 'rtmp:' && parsed.protocol !== 'rtmps:') {
    throw new RestreamError('URL inválida: somente rtmp:// ou rtmps:// são aceitos.', 400, 'invalid_url');
  }
  if (!parsed.hostname) {
    throw new RestreamError('URL inválida: host ausente.', 400, 'invalid_url');
  }
  return trimmed.replace(/\/+$/, '');
}

export function maskTarget(base: string, hasKey = true): string {
  try {
    const p = new URL(base);
    // Sem chave separada, a chave pode estar embutida na URL: esconde todo o caminho.
    return hasKey ? `${p.protocol}//${p.host}${p.pathname.replace(/\/+$/, '')}/***` : `${p.protocol}//${p.host}/***`;
  } catch {
    return '***';
  }
}

export function buildFfmpegArgs(input: string, target: string, mode: RestreamMode): string[] {
  const common = ['-hide_banner', '-loglevel', 'warning', '-nostdin', '-i', input];
  const video =
    mode === 'copy'
      ? ['-c:v', 'copy']
      : [
          '-c:v',
          'libx264',
          '-preset',
          'veryfast',
          '-tune',
          'zerolatency',
          '-bf',
          '0',
          '-g',
          '60',
          '-pix_fmt',
          'yuv420p',
          '-b:v',
          '4500k',
          '-maxrate',
          '4500k',
          '-bufsize',
          '9000k',
        ];
  const audio = ['-c:a', 'aac', '-b:a', '128k', '-ar', '48000'];
  return [...common, ...video, ...audio, '-f', 'flv', target];
}

export class RestreamManager {
  private child: ChildProcess | null = null;
  private status: RestreamStatus = {
    running: false,
    pid: null,
    startedAt: null,
    mode: null,
    target: null,
    lastError: null,
    lastExitCode: null,
  };

  constructor(
    private readonly inputUrl: string,
    private readonly spawnFn: SpawnFn = nodeSpawn,
    private readonly ffmpegBin = process.env.FFMPEG_PATH || 'ffmpeg',
  ) {}

  getStatus(): RestreamStatus {
    return { ...this.status };
  }

  async start(opts: { url: unknown; streamKey?: unknown; mode?: unknown }): Promise<RestreamStatus> {
    if (this.child) {
      throw new RestreamError('Restream já está em execução. Pare antes de iniciar novamente.', 409, 'already_running');
    }
    const base = validateRtmpUrl(opts.url);
    const key = typeof opts.streamKey === 'string' ? opts.streamKey.trim() : '';
    const mode: RestreamMode = opts.mode === 'h264' ? 'h264' : 'copy';
    const target = key ? `${base}/${key}` : base;
    const args = buildFfmpegArgs(this.inputUrl, target, mode);

    const child = this.spawnFn(this.ffmpegBin, args, { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true });

    await new Promise<void>((resolve, reject) => {
      let settled = false;
      child.once('error', (err: NodeJS.ErrnoException) => {
        if (settled) return;
        settled = true;
        if (err.code === 'ENOENT') {
          reject(
            new RestreamError(
              'ffmpeg não está instalado ou não foi encontrado no PATH (defina FFMPEG_PATH).',
              500,
              'ffmpeg_not_installed',
            ),
          );
        } else {
          reject(new RestreamError(`Falha ao iniciar ffmpeg: ${err.message}`, 500, 'spawn_failed'));
        }
      });
      child.once('spawn', () => {
        if (settled) return;
        settled = true;
        resolve();
      });
    });

    this.child = child;
    this.status = {
      running: true,
      pid: child.pid ?? null,
      startedAt: new Date().toISOString(),
      mode,
      target: maskTarget(base, key !== ''),
      lastError: null,
      lastExitCode: null,
    };

    let stderrTail = '';
    child.stderr?.on('data', (d: Buffer) => {
      stderrTail = (stderrTail + d.toString()).slice(-600);
    });
    child.on('error', (err) => {
      this.status.lastError = err.message;
    });
    child.on('exit', (code, signal) => {
      if (this.child === child) this.child = null;
      this.status.running = false;
      this.status.pid = null;
      this.status.lastExitCode = code;
      if (code !== 0 && signal !== 'SIGTERM' && signal !== 'SIGKILL') {
        this.status.lastError = (stderrTail.trim() || `ffmpeg encerrou com código ${code ?? signal}`).replaceAll(
          key || '\u0000',
          '***',
        );
      }
    });
    return this.getStatus();
  }

  stop(): RestreamStatus {
    const child = this.child;
    if (!child) {
      throw new RestreamError('Nenhum restream em execução.', 409, 'not_running');
    }
    child.kill('SIGTERM');
    const t = setTimeout(() => {
      if (this.child === child) child.kill('SIGKILL');
    }, 3000);
    t.unref();
    this.child = null;
    this.status.running = false;
    this.status.pid = null;
    return this.getStatus();
  }

  /** Para o ffmpeg no shutdown, se existir. */
  shutdown(): void {
    if (this.child) {
      this.child.kill('SIGTERM');
      this.child = null;
      this.status.running = false;
    }
  }
}
