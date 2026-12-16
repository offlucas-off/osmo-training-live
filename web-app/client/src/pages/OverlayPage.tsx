import { useEffect } from 'react';
import VideoPlayer from '../components/VideoPlayer';
import LowerThirdOverlay from '../components/LowerThirdOverlay';
import { useLive } from '../hooks/useLive';

/**
 * Teams Nível 2 — Browser Source do OBS / NDI.
 *  /overlay             -> vídeo limpo + lower-third (zero UI)
 *  /overlay?chroma=1    -> SOMENTE a faixa animada, fundo transparente
 *  /overlay?chroma=green-> SOMENTE a faixa, fundo verde (#00ff00) para chroma key
 *  /overlay?audio=1     -> vídeo com áudio (padrão: mudo)
 */
export default function OverlayPage() {
  const params = new URLSearchParams(window.location.search);
  const chromaParam = params.get('chroma');
  const chroma = chromaParam !== null && chromaParam !== '0' && chromaParam !== 'false';
  const green = chromaParam === 'green';
  const withAudio = params.get('audio') === '1';
  const live = useLive();

  useEffect(() => {
    const root = document.documentElement;
    root.classList.add('bare');
    if (chroma) root.classList.add(green ? 'chroma-green' : 'chroma-transparent');
    return () => root.classList.remove('bare', 'chroma-green', 'chroma-transparent');
  }, [chroma, green]);

  if (chroma) {
    return (
      <div className="overlay-root chroma">
        <LowerThirdOverlay lowerThird={live.lowerThird} standalone />
      </div>
    );
  }

  return (
    <div className="overlay-root">
      <VideoPlayer
        config={live.config}
        lowerThird={live.lowerThird}
        streamActive={live.streamActive}
        showChrome={false}
        startMuted={!withAudio}
      />
    </div>
  );
}
