import { useEffect } from 'react';
import VideoPlayer from '../components/VideoPlayer';
import { useLive } from '../hooks/useLive';
import { initTeams } from '../lib/teams';

/** Teams Nível 4 — conteúdo exibido no palco da reunião (Share to Stage). */
export default function TeamsStagePage() {
  const live = useLive();

  useEffect(() => {
    document.documentElement.classList.add('bare');
    void initTeams();
    return () => document.documentElement.classList.remove('bare');
  }, []);

  return (
    <div className="overlay-root">
      <VideoPlayer
        config={live.config}
        lowerThird={live.lowerThird}
        streamActive={live.streamActive}
        showChrome={false}
        controls
        startMuted={false}
      />
    </div>
  );
}
