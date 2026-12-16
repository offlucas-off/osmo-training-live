import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { io, type Socket } from 'socket.io-client';
import type { ChatMessage, Profile, PublicConfig } from '../types';
import { DEFAULT_CONFIG, fetchConfig, fetchMessages, normalizeMessage } from '../lib/api';

export interface LiveState {
  config: PublicConfig;
  configError: string | null;
  connected: boolean;
  messages: ChatMessage[];
  lowerThird: ChatMessage | null;
  streamActive: boolean;
  viewerCount: number;
  joined: boolean;
  chatError: string | null;
  join: (p: Profile) => void;
  sendMessage: (text: string, isQuestion: boolean) => void;
  pinLowerThird: (messageId: string) => void;
  clearLowerThird: () => void;
  toggleAnswered: (messageId: string) => void;
  deleteMessage: (messageId: string) => void;
}

interface Options {
  /** Token do moderador (para eventos mod:*). */
  token?: string | null;
  /** Perfil já salvo: faz user:join automaticamente. */
  profile?: Profile | null;
}

function resolveLowerThird(raw: unknown, messages: ChatMessage[]): ChatMessage | null {
  if (!raw) return null;
  if (typeof raw === 'string') return messages.find((m) => m.id === raw) ?? null;
  if (typeof raw === 'object') {
    const r = raw as Record<string, unknown>;
    if (typeof r.text === 'string' || typeof r.authorName === 'string') return normalizeMessage(raw);
    const ref = r.messageId ?? r.id;
    if (ref !== undefined) return messages.find((m) => m.id === String(ref)) ?? null;
  }
  return null;
}

export function useLive(options: Options = {}): LiveState {
  const { token = null, profile = null } = options;
  const [config, setConfig] = useState<PublicConfig>(DEFAULT_CONFIG);
  const [configError, setConfigError] = useState<string | null>(null);
  const [connected, setConnected] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [lowerThird, setLowerThird] = useState<ChatMessage | null>(null);
  const [streamActive, setStreamActive] = useState(false);
  const [viewerCount, setViewerCount] = useState(0);
  const [joined, setJoined] = useState(false);
  const [chatError, setChatError] = useState<string | null>(null);
  const errTimer = useRef<number | undefined>(undefined);

  const socketRef = useRef<Socket | null>(null);
  const messagesRef = useRef<ChatMessage[]>([]);
  const profileRef = useRef<Profile | null>(profile);
  const tokenRef = useRef<string | null>(token);
  profileRef.current = profile;
  tokenRef.current = token;

  const setMsgs = useCallback((updater: (prev: ChatMessage[]) => ChatMessage[]) => {
    setMessages((prev) => {
      const next = updater(prev);
      messagesRef.current = next;
      return next;
    });
  }, []);

  // Configuração pública (URLs WHEP/HLS).
  useEffect(() => {
    let alive = true;
    fetchConfig()
      .then((c) => alive && (setConfig(c), setConfigError(null)))
      .catch((e: Error) => alive && setConfigError(`Não foi possível carregar /api/config (${e.message}).`));
    return () => {
      alive = false;
    };
  }, []);

  // Socket.io
  useEffect(() => {
    const socket = io({ transports: ['websocket', 'polling'] });
    socketRef.current = socket;

    const doJoin = () => {
      const p = profileRef.current;
      if (p && p.name.trim()) {
        socket.emit('user:join', { name: p.name.trim(), department: p.department.trim() });
        setJoined(true);
      }
    };

    socket.on('connect', () => {
      setConnected(true);
      doJoin();
    });
    socket.on('disconnect', () => setConnected(false));

    socket.on('state:init', (payload: Record<string, unknown>) => {
      const list = Array.isArray(payload?.messages)
        ? (payload.messages as unknown[]).map(normalizeMessage).filter((m): m is ChatMessage => m !== null)
        : [];
      setMsgs(() => list);
      setLowerThird(resolveLowerThird(payload?.lowerThird, list));
      if (typeof payload?.streamActive === 'boolean') setStreamActive(payload.streamActive);
      if (typeof payload?.viewerCount === 'number') setViewerCount(payload.viewerCount);
    });

    socket.on('chat:message', (raw: unknown) => {
      const m = normalizeMessage(raw);
      if (!m) return;
      setMsgs((prev) => (prev.some((x) => x.id === m.id) ? prev : [...prev, m]));
    });
    socket.on('chat:updated', (raw: unknown) => {
      const m = normalizeMessage(raw);
      if (!m) return;
      setMsgs((prev) => prev.map((x) => (x.id === m.id ? m : x)));
      setLowerThird((cur) => (cur && cur.id === m.id ? m : cur));
    });
    socket.on('chat:deleted', (payload: { messageId?: string; id?: string }) => {
      const id = String(payload?.messageId ?? payload?.id ?? '');
      if (!id) return;
      setMsgs((prev) => prev.filter((x) => x.id !== id));
      setLowerThird((cur) => (cur && cur.id === id ? null : cur));
    });
    socket.on('lower-third:updated', (payload: { lowerThird?: unknown }) => {
      setLowerThird(resolveLowerThird(payload?.lowerThird, messagesRef.current));
    });
    socket.on('stream:status', (payload: { active?: boolean }) => setStreamActive(Boolean(payload?.active)));
    socket.on('chat:error', (payload: { message?: string }) => {
      setChatError(payload?.message ?? 'Erro ao enviar.');
      window.clearTimeout(errTimer.current);
      errTimer.current = window.setTimeout(() => setChatError(null), 4000);
    });
    socket.on('viewers:count', (payload: { count?: number }) => setViewerCount(Number(payload?.count ?? 0)));

    // Fallback REST caso o state:init demore (ex.: proxy sem WebSocket).
    fetchMessages()
      .then((list) => messagesRef.current.length === 0 && setMsgs(() => list))
      .catch(() => undefined);

    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
    };
  }, [setMsgs]);

  // Se o perfil for definido depois da conexão, entra na sala.
  const join = useCallback((p: Profile) => {
    profileRef.current = p;
    const s = socketRef.current;
    if (s && p.name.trim()) {
      s.emit('user:join', { name: p.name.trim(), department: p.department.trim() });
      setJoined(true);
    }
  }, []);

  useEffect(() => {
    if (profile && profile.name.trim() && socketRef.current?.connected) join(profile);
  }, [profile, join]);

  const sendMessage = useCallback((text: string, isQuestion: boolean) => {
    const t = text.trim();
    if (!t) return;
    socketRef.current?.emit('chat:send', { text: t, isQuestion });
  }, []);

  const pinLowerThird = useCallback((messageId: string) => {
    socketRef.current?.emit('mod:pin-lower-third', { messageId, token: tokenRef.current });
  }, []);
  const clearLowerThird = useCallback(() => {
    socketRef.current?.emit('mod:clear-lower-third', { token: tokenRef.current });
  }, []);
  const toggleAnswered = useCallback((messageId: string) => {
    socketRef.current?.emit('mod:toggle-answered', { messageId, token: tokenRef.current });
  }, []);
  const deleteMessage = useCallback((messageId: string) => {
    socketRef.current?.emit('mod:delete-message', { messageId, token: tokenRef.current });
  }, []);

  return useMemo(
    () => ({
      config,
      configError,
      connected,
      messages,
      lowerThird,
      streamActive,
      viewerCount,
      joined,
      chatError,
      join,
      sendMessage,
      pinLowerThird,
      clearLowerThird,
      toggleAnswered,
      deleteMessage,
    }),
    [
      config,
      configError,
      connected,
      messages,
      lowerThird,
      streamActive,
      viewerCount,
      joined,
      chatError,
      join,
      sendMessage,
      pinLowerThird,
      clearLowerThird,
      toggleAnswered,
      deleteMessage,
    ],
  );
}
