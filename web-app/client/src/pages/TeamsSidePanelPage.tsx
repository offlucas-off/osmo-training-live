import { useCallback, useEffect, useRef, useState } from 'react';
import { MonitorUp, ShieldCheck, Users } from 'lucide-react';
import Sidebar from '../components/Sidebar';
import ModeratorModal from '../components/ModeratorModal';
import { useLive } from '../hooks/useLive';
import { useModerator, useProfile } from '../hooks/useSession';
import { initTeams, shareStageToMeeting, type TeamsState } from '../lib/teams';

/** Teams Nível 4 — painel lateral da reunião (chat compacto + fila de dúvidas). */
export default function TeamsSidePanelPage() {
  const { profile, setProfile } = useProfile();
  const mod = useModerator();
  const live = useLive({ token: mod.token, profile });
  const [teams, setTeams] = useState<TeamsState>({ inTeams: false, context: null });
  const [showLogin, setShowLogin] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(null), 5000);
  }, []);

  useEffect(() => {
    document.documentElement.classList.add('bare-dark');
    void initTeams().then(setTeams);
    return () => document.documentElement.classList.remove('bare-dark');
  }, []);

  const share = async () => {
    if (!teams.inTeams) {
      notify('Pré-visualização no navegador: o botão funciona dentro de uma reunião do Teams.');
      return;
    }
    try {
      await shareStageToMeeting();
      notify('Transmissão compartilhada no palco da reunião.');
    } catch (e) {
      notify(`Falha ao compartilhar: ${(e as Error).message}`);
    }
  };

  return (
    <div className="sidepanel">
      <header className="sp-head">
        <div className="sp-title">
          {live.streamActive ? (
            <span className="live-badge on">
              <i /> AO VIVO
            </span>
          ) : (
            <span className="live-badge">OFFLINE</span>
          )}
          <span className="viewers">
            <Users size={14} /> {live.viewerCount}
          </span>
        </div>
        <div className="sp-actions">
          <button type="button" className="btn primary" onClick={share}>
            <MonitorUp size={15} /> Compartilhar no Palco
          </button>
          {!mod.isModerator && (
            <button type="button" className="btn tiny" onClick={() => setShowLogin(true)} title="Moderador">
              <ShieldCheck size={13} />
            </button>
          )}
        </div>
      </header>
      <Sidebar
        live={live}
        profile={profile}
        onJoin={(p) => {
          setProfile(p);
          live.join(p);
        }}
        token={mod.token}
        onRequestLogin={() => setShowLogin(true)}
        compact
        showModerationTab={false}
      />
      {toast && (
        <div className="toast" role="status" onClick={() => setToast(null)}>
          {toast}
        </div>
      )}
      {showLogin && <ModeratorModal onSubmit={mod.login} onClose={() => setShowLogin(false)} />}
    </div>
  );
}
