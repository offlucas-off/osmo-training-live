import type { ChatMessage } from '../types';

interface Props {
  lowerThird: ChatMessage | null;
  /** Escala compacta (sidebar/side panel). */
  compact?: boolean;
  /** Modo overlay isolado (OBS chroma): posiciona ao fundo do viewport. */
  standalone?: boolean;
}

/** Faixa de texto animada (lower-third) exibida sobre o vídeo. */
export default function LowerThirdOverlay({ lowerThird, compact, standalone }: Props) {
  if (!lowerThird) return null;
  const cls = ['lower-third', compact ? 'compact' : '', standalone ? 'standalone' : ''].filter(Boolean).join(' ');
  return (
    <div className={cls} key={lowerThird.id} role="status" aria-live="polite">
      <div className="lt-accent" />
      <div className="lt-body">
        <div className="lt-meta">
          {lowerThird.isQuestion && <span className="lt-tag">DÚVIDA</span>}
          <span className="lt-author">{lowerThird.authorName}</span>
          {lowerThird.department && <span className="lt-dept">{lowerThird.department}</span>}
        </div>
        <div className="lt-text">{lowerThird.text}</div>
      </div>
    </div>
  );
}
