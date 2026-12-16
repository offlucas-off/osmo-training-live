import { useMemo, useState } from 'react';
import { HelpCircle, MessageCircle, ShieldCheck } from 'lucide-react';
import type { Profile } from '../types';
import type { LiveState } from '../hooks/useLive';
import { Composer, JoinBar, MessageList } from './Chat';
import ModerationPanel from './ModerationPanel';

type Tab = 'chat' | 'questions' | 'mod';

interface Props {
  live: LiveState;
  profile: Profile | null;
  onJoin: (p: Profile) => void;
  token: string | null;
  onRequestLogin: () => void;
  compact?: boolean;
  /** Exibe a aba "Gravações / Moderação". */
  showModerationTab?: boolean;
}

export default function Sidebar({ live, profile, onJoin, token, onRequestLogin, compact, showModerationTab = true }: Props) {
  const [tab, setTab] = useState<Tab>('chat');
  const isModerator = token !== null;

  const openQuestions = useMemo(() => live.messages.filter((m) => m.isQuestion && !m.isAnswered), [live.messages]);
  const questionList = useMemo(
    () =>
      [...live.messages.filter((m) => m.isQuestion)].sort((a, b) => {
        if (a.isAnswered !== b.isAnswered) return a.isAnswered ? 1 : -1;
        return a.createdAt.localeCompare(b.createdAt);
      }),
    [live.messages],
  );

  const listProps = {
    isModerator,
    lowerThirdId: live.lowerThird?.id ?? null,
    onPin: live.pinLowerThird,
    onToggleAnswered: live.toggleAnswered,
    onDelete: live.deleteMessage,
    compact,
  };

  return (
    <aside className={`sidebar${compact ? ' compact' : ''}`}>
      <JoinBar profile={profile} onJoin={onJoin} compact={compact} />

      <nav className="tabs" role="tablist">
        <button type="button" role="tab" aria-selected={tab === 'chat'} className={tab === 'chat' ? 'active' : ''} onClick={() => setTab('chat')}>
          <MessageCircle size={14} /> Chat ao Vivo
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={tab === 'questions'}
          className={tab === 'questions' ? 'active' : ''}
          onClick={() => setTab('questions')}
        >
          <HelpCircle size={14} /> Fila de Dúvidas ({openQuestions.length})
        </button>
        {showModerationTab && (
          <button type="button" role="tab" aria-selected={tab === 'mod'} className={tab === 'mod' ? 'active' : ''} onClick={() => setTab('mod')}>
            <ShieldCheck size={14} /> Gravações / Moderação
          </button>
        )}
      </nav>

      <div className="tab-body">
        {tab === 'chat' && (
          <MessageList {...listProps} messages={live.messages} emptyText="Nenhuma mensagem ainda. Seja o primeiro!" />
        )}
        {tab === 'questions' && (
          <MessageList {...listProps} messages={questionList} emptyText="Nenhuma dúvida na fila." />
        )}
        {tab === 'mod' && showModerationTab && (
          <ModerationPanel
            config={live.config}
            token={token}
            hasLowerThird={live.lowerThird !== null}
            onClearLowerThird={live.clearLowerThird}
            onRequestLogin={onRequestLogin}
          />
        )}
      </div>

      {tab !== 'mod' && (
        <>
          {live.chatError && <div className="chat-error">{live.chatError}</div>}
          <Composer disabled={!profile} onSend={live.sendMessage} />
        </>
      )}
    </aside>
  );
}
