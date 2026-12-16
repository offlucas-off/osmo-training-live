import { useCallback, useEffect, useState } from 'react';
import { Copy, Download, EyeOff, KeyRound, Play, RefreshCw, Square, Tv } from 'lucide-react';
import type { PublicConfig, RecordingItem } from '../types';
import { authedGet, authedPost, formatBytes } from '../lib/api';

interface RestreamStatus {
  running: boolean;
  pid: number | null;
  mode: 'copy' | 'h264' | null;
  lastError: string | null;
}

interface Props {
  config: PublicConfig;
  token: string | null;
  hasLowerThird: boolean;
  onClearLowerThird: () => void;
  onRequestLogin: () => void;
}

export default function ModerationPanel({ config, token, hasLowerThird, onClearLowerThird, onRequestLogin }: Props) {
  const [recordings, setRecordings] = useState<RecordingItem[]>([]);
  const [recError, setRecError] = useState<string | null>(null);
  const [recLoading, setRecLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  const [rtmpUrl, setRtmpUrl] = useState('');
  const [streamKey, setStreamKey] = useState('');
  const [mode, setMode] = useState<'copy' | 'h264'>('copy');
  const [restream, setRestream] = useState<RestreamStatus | null>(null);
  const [restreamMsg, setRestreamMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const loadRecordings = useCallback(async () => {
    setRecLoading(true);
    try {
      // Pela internet (túnel) a lista exige moderador; na LAN o token é opcional.
      const res = await fetch('/api/recordings', token ? { headers: { Authorization: `Bearer ${token}` } } : undefined);
      if (res.status === 401) throw new Error('entre como moderador para ver as gravações');
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = (await res.json()) as { recordings?: RecordingItem[] };
      setRecordings(data.recordings ?? []);
      setRecError(null);
    } catch (e) {
      setRecError(`Não foi possível listar as gravações (${(e as Error).message}).`);
    } finally {
      setRecLoading(false);
    }
  }, [token]);

  const loadRestream = useCallback(async () => {
    if (!token) return;
    try {
      const data = await authedGet<{ status?: RestreamStatus }>('/api/teams/restream/status', token);
      if (data.status) setRestream(data.status);
    } catch (e) {
      setRestreamMsg((e as Error).message);
    }
  }, [token]);

  useEffect(() => {
    void loadRecordings();
  }, [loadRecordings]);

  useEffect(() => {
    void loadRestream();
  }, [loadRestream]);

  const copyIngest = async () => {
    try {
      await navigator.clipboard.writeText(config.rtmpPublishExample);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* clipboard bloqueado */
    }
  };

  const startRestream = async () => {
    if (!token) return;
    setBusy(true);
    setRestreamMsg(null);
    try {
      const data = await authedPost<{ status?: RestreamStatus }>('/api/teams/restream/start', token, {
        url: rtmpUrl.trim(),
        streamKey: streamKey.trim(),
        mode,
      });
      if (data.status) setRestream(data.status);
      setStreamKey('');
      setRestreamMsg('Restream iniciado. Aguarde alguns segundos e inicie a reunião no Teams.');
    } catch (e) {
      setRestreamMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const stopRestream = async () => {
    if (!token) return;
    setBusy(true);
    setRestreamMsg(null);
    try {
      const data = await authedPost<{ status?: RestreamStatus }>('/api/teams/restream/stop', token);
      if (data.status) setRestream(data.status);
      setRestreamMsg('Restream encerrado.');
    } catch (e) {
      setRestreamMsg((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mod-panel">
      <section className="card">
        <h3>
          <Tv size={16} /> Ingest RTMP (Osmo Pocket / OBS)
        </h3>
        <p className="muted small">
          No Osmo Pocket: Live Stream → RTMP → cole a URL abaixo (troque <code>&lt;HOST_IP&gt;</code> pelo IP do servidor
          e <code>&lt;STREAM_KEY&gt;</code> pela chave).
        </p>
        <div className="copy-row">
          <code className="code-block">{config.rtmpPublishExample || '(carregando…)'}</code>
          <button type="button" className="btn tiny" onClick={copyIngest} disabled={!config.rtmpPublishExample}>
            <Copy size={13} /> {copied ? 'Copiado!' : 'Copiar'}
          </button>
        </div>
      </section>

      <section className="card">
        <h3>
          <KeyRound size={16} /> Controles do moderador
        </h3>
        {token ? (
          <button type="button" className="btn" onClick={onClearLowerThird} disabled={!hasLowerThird}>
            <EyeOff size={15} /> Limpar Faixa da Tela
          </button>
        ) : (
          <button type="button" className="btn primary" onClick={onRequestLogin}>
            <KeyRound size={15} /> Entrar como Moderador
          </button>
        )}
      </section>

      {token && (
        <section className="card">
          <h3>Restream RTMP-In do Teams (Nível 3)</h3>
          <p className="muted small">
            Cole a URL e a chave gerada na reunião (Mais → Gravar e transmitir → Iniciar RTMP-In). Portas 1935/1936 ou
            50118/50119 precisam estar liberadas na saída.
          </p>
          <div className={`status-line ${restream?.running ? 'ok' : ''}`}>
            {restream?.running
              ? `Em execução (PID ${restream.pid ?? '—'}, modo ${restream.mode === 'h264' ? 'H.264 bf=0' : 'copy'})`
              : 'Parado'}
            {restream?.lastError && !restream.running && <span className="err"> · {restream.lastError}</span>}
          </div>
          <input
            className="input"
            placeholder="rtmps://…rtmpingest.mcr.teams.cloud.microsoft:443/live"
            value={rtmpUrl}
            onChange={(e) => setRtmpUrl(e.target.value)}
            disabled={restream?.running}
          />
          <input
            className="input"
            type="password"
            autoComplete="off"
            placeholder="Chave de transmissão do Teams"
            value={streamKey}
            onChange={(e) => setStreamKey(e.target.value)}
            disabled={restream?.running}
          />
          <select
            className="input"
            value={mode}
            onChange={(e) => setMode(e.target.value === 'h264' ? 'h264' : 'copy')}
            disabled={restream?.running}
          >
            <option value="copy">Copiar vídeo (sem reencode, menor latência)</option>
            <option value="h264">Reencodar H.264 (bf=0, zerolatency)</option>
          </select>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              onClick={startRestream}
              disabled={busy || restream?.running || !rtmpUrl.trim()}
            >
              <Play size={14} /> Iniciar Restream
            </button>
            <button type="button" className="btn danger" onClick={stopRestream} disabled={busy || !restream?.running}>
              <Square size={14} /> Parar
            </button>
            <button type="button" className="btn tiny" onClick={loadRestream} title="Atualizar status">
              <RefreshCw size={13} />
            </button>
          </div>
          {restreamMsg && <p className="note">{restreamMsg}</p>}
        </section>
      )}

      <section className="card">
        <h3>
          Gravações (VOD)
          <button type="button" className="btn tiny" onClick={loadRecordings} disabled={recLoading} title="Atualizar">
            <RefreshCw size={13} className={recLoading ? 'spin' : undefined} />
          </button>
        </h3>
        {recError && <p className="err">{recError}</p>}
        {!recError && recordings.length === 0 && <p className="muted small">Nenhuma gravação encontrada ainda.</p>}
        <ul className="rec-list">
          {recordings.map((r) => (
            <li key={r.relativePath}>
              <div>
                <strong>{r.name}</strong>
                <div className="muted small">
                  {new Date(r.modifiedAt).toLocaleString('pt-BR')} · {formatBytes(r.sizeBytes)}
                </div>
              </div>
              <a
                className="btn tiny"
                href={`/api/recordings/download?path=${encodeURIComponent(r.relativePath)}${
                  token ? `&token=${encodeURIComponent(token)}` : ''
                }`}
                download={r.name}
              >
                <Download size={13} /> Baixar
              </a>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
