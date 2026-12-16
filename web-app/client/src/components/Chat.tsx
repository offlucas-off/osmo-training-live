import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, HelpCircle, MessageSquareText, Pin, Send, Trash2, Undo2 } from 'lucide-react';
import type { ChatMessage, Profile } from '../types';
import { formatTime } from '../lib/api';

/* ---------- Barra de entrada (Nome + Setor) ---------- */

interface JoinProps {
  profile: Profile | null;
  onJoin: (p: Profile) => void;
  compact?: boolean;
}

export function JoinBar({ profile, onJoin, compact }: JoinProps) {
  const [name, setName] = useState(profile?.name ?? '');
  const [department, setDepartment] = useState(profile?.department ?? '');
  const [editing, setEditing] = useState(!profile);

  useEffect(() => {
    if (profile) {
      setName(profile.name);
      setDepartment(profile.department);
    }
  }, [profile]);

  if (profile && !editing) {
    return (
      <div className="join-bar joined">
        <div>
          <strong>{profile.name}</strong>
          {profile.department && <span className="muted"> · {profile.department}</span>}
        </div>
        <button type="button" className="link-btn" onClick={() => setEditing(true)}>
          Alterar
        </button>
      </div>
    );
  }

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    onJoin({ name: name.trim(), department: department.trim() });
    setEditing(false);
  };

  return (
    <form className={`join-bar${compact ? ' compact' : ''}`} onSubmit={submit}>
      <input
        className="input"
        placeholder="Nome"
        value={name}
        maxLength={60}
        onChange={(e) => setName(e.target.value)}
        aria-label="Nome"
        required
      />
      <input
        className="input"
        placeholder="Setor"
        value={department}
        maxLength={60}
        onChange={(e) => setDepartment(e.target.value)}
        aria-label="Setor"
      />
      <button type="submit" className="btn primary" disabled={!name.trim()}>
        Entrar
      </button>
    </form>
  );
}

/* ---------- Lista de mensagens ---------- */

interface ListProps {
  messages: ChatMessage[];
  isModerator: boolean;
  lowerThirdId: string | null;
  onPin: (id: string) => void;
  onToggleAnswered: (id: string) => void;
  onDelete: (id: string) => void;
  emptyText: string;
  compact?: boolean;
}

export function MessageList({
  messages,
  isModerator,
  lowerThirdId,
  onPin,
  onToggleAnswered,
  onDelete,
  emptyText,
  compact,
}: ListProps) {
  const endRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);

  useEffect(() => {
    const el = listRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages]);

  const onScroll = () => {
    const el = listRef.current;
    if (el) stickRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 60;
  };

  return (
    <div className="message-list" ref={listRef} onScroll={onScroll}>
      {messages.length === 0 && (
        <div className="empty">
          <MessageSquareText size={28} />
          <span>{emptyText}</span>
        </div>
      )}
      {messages.map((m) => (
        <article
          key={m.id}
          className={`msg${m.isQuestion ? ' question' : ''}${m.isAnswered ? ' answered' : ''}${
            lowerThirdId === m.id ? ' on-air' : ''
          }`}
        >
          <header className="msg-head">
            <strong className="msg-author">{m.authorName}</strong>
            {m.department && <span className="msg-dept">{m.department}</span>}
            <time className="msg-time">{formatTime(m.createdAt)}</time>
          </header>
          {(m.isQuestion || m.isAnswered || lowerThirdId === m.id) && (
            <div className="msg-badges">
              {m.isQuestion && (
                <span className="chip question">
                  <HelpCircle size={12} /> Dúvida
                </span>
              )}
              {m.isAnswered && (
                <span className="chip answered">
                  <CheckCircle2 size={12} /> Respondida
                </span>
              )}
              {lowerThirdId === m.id && <span className="chip onair">Na tela</span>}
            </div>
          )}
          <p className="msg-text">{m.text}</p>
          {isModerator && (
            <div className={`msg-actions${compact ? ' compact' : ''}`}>
              <button type="button" className="btn tiny" onClick={() => onPin(m.id)}>
                <Pin size={13} /> Destacar na Tela
              </button>
              <button type="button" className="btn tiny" onClick={() => onToggleAnswered(m.id)}>
                {m.isAnswered ? <Undo2 size={13} /> : <CheckCircle2 size={13} />} Marcar Respondida
              </button>
              <button type="button" className="btn tiny danger" onClick={() => onDelete(m.id)}>
                <Trash2 size={13} /> Remover
              </button>
            </div>
          )}
        </article>
      ))}
      <div ref={endRef} />
    </div>
  );
}

/* ---------- Composer ---------- */

interface ComposerProps {
  disabled: boolean;
  onSend: (text: string, isQuestion: boolean) => void;
}

export function Composer({ disabled, onSend }: ComposerProps) {
  const [text, setText] = useState('');
  const [isQuestion, setIsQuestion] = useState(false);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim() || disabled) return;
    onSend(text, isQuestion);
    setText('');
    setIsQuestion(false);
  };

  return (
    <form className="composer" onSubmit={submit}>
      <label className={`toggle${isQuestion ? ' on' : ''}`}>
        <input type="checkbox" checked={isQuestion} onChange={(e) => setIsQuestion(e.target.checked)} />
        <HelpCircle size={14} />
        Marcar como Dúvida
      </label>
      <div className="composer-row">
        <input
          className="input"
          placeholder={disabled ? 'Informe seu nome para participar' : isQuestion ? 'Escreva sua dúvida…' : 'Escreva uma mensagem…'}
          value={text}
          maxLength={500}
          disabled={disabled}
          onChange={(e) => setText(e.target.value)}
        />
        <button type="submit" className="btn primary icon-only" disabled={disabled || !text.trim()} aria-label="Enviar">
          <Send size={16} />
        </button>
      </div>
    </form>
  );
}
