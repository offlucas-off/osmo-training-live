import { useCallback, useEffect, useRef, useState } from 'react';
import { Copy, Maximize, MonitorUp, Radio, ShieldCheck, ShieldOff, Smartphone, Users, X } from 'lucide-react';
import VideoPlayer from '../components/VideoPlayer';
import Sidebar from '../components/Sidebar';
import ModeratorModal from '../components/ModeratorModal';
import { useLive } from '../hooks/useLive';
import { useModerator, useProfile } from '../hooks/useSession';
import { initTeams, shareStageToMeeting, type TeamsState } from '../lib/teams';
import type { Transport } from '../types';

const TRANSPORT_LABEL: Record<Transport, string> = {
  webrtc: 'WebRTC (<1s)',
  hls: 'HLS Fallback',
  waiting: 'Aguardando sinal',
};

export default function StudioPage() {
  const { profile, setProfile } = useProfile();
  const mod = useModerator();
  const live = useLive({ token: mod.token, profile });
  const [presenting, setPresenting] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const [showMobile, setShowMobile] = useState(false);
  const [teams, setTeams] = useState<TeamsState>({ inTeams: false, context: null });
  const [toast, setToast] = useState<string | null>(null);
  const [transport, setTransport] = useState<Transport>('waiting');
  const toastTimer = useRef<number | undefined>(undefined);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimer.current);
    toastTimer.current = window.setTimeout(() => setToast(null), 6000);
  }, []);

  useEffect(() => {
    void initTeams().then(setTeams);
  }, []);

  useEffect(() => {
    if (!presenting) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPresenting(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [presenting]);

  const enterPresentation = () => {
    setPresenting(true);
    notify('Modo Apresentação ativo. Compartilhe esta janela no Teams (marque "Incluir som do computador"). Pressione ESC para sair.');
  };

  const shareToTeams = async () => {
    if (!teams.inTeams) {
      notify('Disponível apenas dentro de uma reunião do Teams (Nível 4: app personalizado). Fora dela, use o Modo Apresentação + compartilhar tela.');
      return;
    }
    try {
      await shareStageToMeeting();
      notify('Palco do Teams atualizado: a transmissão foi compartilhada com todos.');
    } catch (e) {
      notify(`Não foi possível compartilhar no palco: ${(e as Error).message}`);
    }
  };

  const onJoin = (p: { name: string; department: string }) => {
    setProfile(p);
    live.join(p);
  };

  return (
    <div className={`studio${presenting ? ' presenting' : ''}`}>
      {!presenting && (
        <header className="topbar">
          <div className="brand">
            <Radio size={20} />
            <h1>Treinamento ao Vivo</h1>
            {live.streamActive ? (
              <span className="live-badge on">
                <i /> AO VIVO
              </span>
            ) : (
              <span className="live-badge">OFFLINE</span>
            )}
            <span className="viewers" title="Espectadores conectados">
              <Users size={15} /> {live.viewerCount}
            </span>
            {!live.connected && <span className="conn-warn">Reconectando…</span>}
          </div>
          <div className="top-actions">
            <button type="button" className="btn" onClick={() => setShowMobile(true)}>
              <Smartphone size={15} /> Câmera do Celular
            </button>
            <button type="button" className="btn" onClick={enterPresentation}>
              <Maximize size={15} /> Modo Apresentação
            </button>
            <button type="button" className="btn" onClick={shareToTeams} title={teams.inTeams ? 'Compartilhar no palco' : 'Requer app dentro do Teams'}>
              <MonitorUp size={15} /> Compartilhar no Teams
            </button>
            {mod.isModerator ? (
              <button type="button" className="btn success" onClick={mod.logout} title="Sair do modo moderador">
                <ShieldCheck size={15} /> Moderador
                <ShieldOff size={13} />
              </button>
            ) : (
              <button type="button" className="btn" onClick={() => setShowLogin(true)}>
                <ShieldCheck size={15} /> Moderador
              </button>
            )}
          </div>
        </header>
      )}

      <main className="studio-main">
        <section className="stage-col">
          <VideoPlayer
            config={live.config}
            lowerThird={live.lowerThird}
            streamActive={live.streamActive}
            showChrome={!presenting}
            controls={presenting}
            onTransportChange={setTransport}
          />
          {!presenting && (
            <div className="status-bar">
              <span className={`dot ${live.streamActive ? 'on' : ''}`} />
              <span>{live.streamActive ? 'Transmissão ativa' : 'Sem transmissão'}</span>
              <span className="sep">·</span>
              <span>Transporte: {TRANSPORT_LABEL[transport]}</span>
              <span className="sep">·</span>
              <span>
                Canal: {live.config.streamApp}/{live.config.streamName}
              </span>
              {live.configError && <span className="err"> · {live.configError}</span>}
              {live.lowerThird && <span className="onair-tag">Faixa na tela: {live.lowerThird.authorName}</span>}
            </div>
          )}
        </section>
        {!presenting && (
          <Sidebar live={live} profile={profile} onJoin={onJoin} token={mod.token} onRequestLogin={() => setShowLogin(true)} />
        )}
      </main>

      {presenting && (
        <button type="button" className="exit-presentation" onClick={() => setPresenting(false)}>
          <X size={14} /> Sair (ESC)
        </button>
      )}

      {toast && (
        <div className="toast" role="status" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}

      {showLogin && <ModeratorModal onSubmit={mod.login} onClose={() => setShowLogin(false)} />}
      {showMobile && <MobileLinkModal onClose={() => setShowMobile(false)} />}
    </div>
  );
}

function MobileLinkModal({ onClose }: { onClose: () => void }) {
  const url = `${window.location.origin}/mobile-cam`;
  const secure = window.isSecureContext;
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      /* ignora */
    }
  };
  return (
    <div className="modal-backdrop" onMouseDown={onClose}>
      <div className="modal" onMouseDown={(e) => e.stopPropagation()} role="dialog" aria-modal="true">
        <button type="button" className="modal-close" onClick={onClose} aria-label="Fechar">
          <X size={18} />
        </button>
        <h2>
          <Smartphone size={18} /> Câmera do Celular
        </h2>
        <p className="muted small">Abra o link abaixo no navegador do celular para transmitir usando a câmera traseira e a frontal ao mesmo tempo.</p>
        <div className="copy-row">
          <code className="code-block">{url}</code>
          <button type="button" className="btn tiny" onClick={copy}>
            <Copy size={13} /> {copied ? 'Copiado!' : 'Copiar'}
          </button>
        </div>
        <p className="note">
          Atenção: fora do <code>localhost</code>, o navegador do celular só libera câmera e microfone em <strong>HTTPS</strong>. Na rede
          local use o endereço HTTPS do Caddy (ex.: <code>https://SEU-IP-OU-NOME-LAN</code>) ou um Cloudflare Tunnel, aceitando o
          certificado interno no aparelho.
          {!secure && ' Esta página atual não está em contexto seguro.'}
        </p>
        <div className="row end">
          <button type="button" className="btn" onClick={onClose}>
            Fechar
          </button>
          <a className="btn primary" href="/mobile-cam" target="_blank" rel="noreferrer">
            Abrir Câmera
          </a>
        </div>
      </div>
    </div>
  );
}
