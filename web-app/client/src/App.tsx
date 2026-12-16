import { useEffect, useState } from 'react';
import StudioPage from './pages/StudioPage';
import OverlayPage from './pages/OverlayPage';
import TeamsStagePage from './pages/TeamsStagePage';
import TeamsSidePanelPage from './pages/TeamsSidePanelPage';
import MobileCamPage from './pages/MobileCamPage';

function currentPath(): string {
  const p = window.location.pathname.replace(/\/+$/, '');
  return p === '' ? '/' : p.toLowerCase();
}

/** Roteamento mínimo baseado em window.location.pathname (sem biblioteca de rotas). */
export default function App() {
  const [path, setPath] = useState(currentPath);

  useEffect(() => {
    const onPop = () => setPath(currentPath());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  switch (path) {
    case '/overlay':
      return <OverlayPage />;
    case '/teams-stage':
      return <TeamsStagePage />;
    case '/teams-sidepanel':
      return <TeamsSidePanelPage />;
    case '/mobile-cam':
      return <MobileCamPage />;
    default:
      return <StudioPage />;
  }
}
