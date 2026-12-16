import type { ChatMessage, PublicConfig } from '../types';

export const MOD_TOKEN_KEY = 'osmo.modToken';

export function getStoredToken(): string | null {
  try {
    return sessionStorage.getItem(MOD_TOKEN_KEY);
  } catch {
    return null;
  }
}

export function storeToken(token: string | null): void {
  try {
    if (token) sessionStorage.setItem(MOD_TOKEN_KEY, token);
    else sessionStorage.removeItem(MOD_TOKEN_KEY);
  } catch {
    /* storage indisponível (iframe do Teams com cookies bloqueados) */
  }
}

export const DEFAULT_CONFIG: PublicConfig = {
  whepUrl: '',
  hlsFallbackUrl: '',
  flvFallbackUrl: '',
  streamApp: 'live',
  streamName: 'treinamento',
  rtmpPublishExample: '',
};

export async function fetchConfig(): Promise<PublicConfig> {
  const res = await fetch('/api/config');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return { ...DEFAULT_CONFIG, ...((await res.json()) as Partial<PublicConfig>) };
}

export async function fetchMessages(): Promise<ChatMessage[]> {
  const res = await fetch('/api/messages');
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = (await res.json()) as unknown;
  const list = Array.isArray(data) ? data : (data as { messages?: unknown }).messages;
  return Array.isArray(list) ? list.map(normalizeMessage).filter(notNull) : [];
}

export async function loginModerator(pin: string): Promise<string> {
  const res = await fetch('/api/auth/moderator', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  if (!res.ok) throw new Error(res.status === 401 ? 'PIN incorreto.' : `Falha na autenticação (HTTP ${res.status}).`);
  const data = (await res.json()) as { ok?: boolean; token?: string };
  if (!data.token) throw new Error('Resposta inválida do servidor.');
  return data.token;
}

export async function authedPost<T = unknown>(path: string, token: string, body?: unknown): Promise<T> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(body ?? {}),
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

export async function authedGet<T = unknown>(path: string, token: string): Promise<T> {
  const res = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
  const data = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new Error(data.error || data.message || `HTTP ${res.status}`);
  return data;
}

function notNull<T>(v: T | null): v is T {
  return v !== null;
}

/** Aceita camelCase (contrato) e snake_case (defensivo). */
export function normalizeMessage(raw: unknown): ChatMessage | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (r.id === undefined || r.id === null) return null;
  return {
    id: String(r.id),
    authorName: String(r.authorName ?? r.author_name ?? 'Anônimo'),
    department: String(r.department ?? ''),
    text: String(r.text ?? ''),
    isQuestion: Boolean(r.isQuestion ?? r.is_question),
    isAnswered: Boolean(r.isAnswered ?? r.is_answered),
    createdAt: String(r.createdAt ?? r.created_at ?? new Date().toISOString()),
  };
}

export function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
}

export function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`;
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.floor(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(sec).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
}
