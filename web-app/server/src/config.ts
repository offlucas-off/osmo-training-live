import path from 'node:path';

export interface Config {
  port: number;
  streamKey: string;
  moderatorPin: string;
  whepUrl: string;
  hlsFallbackUrl: string;
  flvFallbackUrl: string;
  srsApiUrl: string;
  /** http_server do SRS (HLS/FLV), repassado pelo app em /live/*. */
  srsHttpUrl: string;
  /** URL HLS entregue a quem chega pelo túnel (mesma origem do app). */
  remoteHlsUrl: string;
  remoteFlvUrl: string;
  whipUrl: string;
  srsRtmpLocalUrl: string;
  dbPath: string;
  dvrDir: string;
  /** Diretório estático opcional (override do autodetect). */
  staticDir?: string;
}

export const STREAM_APP = 'live';
export const STREAM_NAME = 'treinamento';

function str(v: string | undefined, def: string): string {
  return v !== undefined && v.trim() !== '' ? v.trim() : def;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const portRaw = Number.parseInt(str(env.PORT, '3000'), 10);
  const cfg: Config = {
    port: Number.isFinite(portRaw) && portRaw >= 0 ? portRaw : 3000,
    streamKey: str(env.STREAM_KEY, 'osmo-treino-2026'),
    moderatorPin: str(env.MODERATOR_PIN, '1234'),
    whepUrl: str(env.WHEP_URL, 'http://localhost:1985/rtc/v1/whep/?app=live&stream=treinamento'),
    hlsFallbackUrl: str(env.HLS_FALLBACK_URL, 'http://localhost:8080/live/treinamento.m3u8'),
    flvFallbackUrl: str(env.FLV_FALLBACK_URL, 'http://localhost:8080/live/treinamento.flv'),
    srsApiUrl: str(env.SRS_API_URL, 'http://127.0.0.1:1985'),
    srsHttpUrl: str(env.SRS_HTTP_URL, 'http://127.0.0.1:8080'),
    remoteHlsUrl: str(env.REMOTE_HLS_URL, '/live/treinamento.m3u8'),
    remoteFlvUrl: str(env.REMOTE_FLV_URL, '/live/treinamento.flv'),
    whipUrl: str(env.WHIP_URL, 'http://127.0.0.1:1985/rtc/v1/whip/?app=live&stream=treinamento'),
    srsRtmpLocalUrl: str(env.SRS_RTMP_LOCAL_URL, 'rtmp://127.0.0.1:1935/live/treinamento'),
    dbPath: str(env.DB_PATH, './data/training.sqlite'),
    dvrDir: str(env.DVR_DIR, './data/dvr'),
  };
  if (env.STATIC_DIR && env.STATIC_DIR.trim() !== '') {
    cfg.staticDir = path.resolve(env.STATIC_DIR.trim());
  }
  return cfg;
}
