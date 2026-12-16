import crypto from 'node:crypto';
import type { Server as IOServer } from 'socket.io';
import type { Config } from './config.js';
import { STREAM_NAME } from './config.js';
import type { ChatMessage, Store } from './db.js';
import type { RestreamManager } from './restream.js';

const TOKEN_TTL_MS = 12 * 60 * 60 * 1000;

/** Sessões de moderador mantidas em memória (token aleatório com expiração). */
export class TokenStore {
  private tokens = new Map<string, number>();

  issue(): string {
    const token = crypto.randomBytes(32).toString('hex');
    this.tokens.set(token, Date.now() + TOKEN_TTL_MS);
    return token;
  }

  isValid(token: unknown): boolean {
    if (typeof token !== 'string' || token === '') return false;
    const exp = this.tokens.get(token);
    if (exp === undefined) return false;
    if (exp < Date.now()) {
      this.tokens.delete(token);
      return false;
    }
    return true;
  }
}

/** Comparação em tempo constante de strings. */
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

export interface AppContext {
  config: Config;
  store: Store;
  tokens: TokenStore;
  io: IOServer;
  restream: RestreamManager;
  stream: { active: boolean; startedAt: string | null };
}

export function viewerCount(ctx: AppContext): number {
  return ctx.io.of('/').sockets.size;
}

export function getLowerThird(ctx: AppContext): ChatMessage | null {
  const id = ctx.store.getState('lower_third_id');
  if (!id) return null;
  return ctx.store.getMessage(id);
}

export function setLowerThird(ctx: AppContext, id: string | null): ChatMessage | null {
  ctx.store.setState('lower_third_id', id);
  const lt = id ? getLowerThird(ctx) : null;
  ctx.io.emit('lower-third:updated', { lowerThird: lt });
  return lt;
}

export function setStreamActive(ctx: AppContext, active: boolean): void {
  const changed = ctx.stream.active !== active;
  ctx.stream.active = active;
  if (active) {
    if (changed || !ctx.stream.startedAt) ctx.stream.startedAt = new Date().toISOString();
  } else {
    ctx.stream.startedAt = null;
  }
  ctx.store.setState('stream_active', active ? '1' : '0');
  ctx.io.emit('stream:status', { active: ctx.stream.active, startedAt: ctx.stream.startedAt });
}

/** Consulta a API do SRS para saber se o stream já está publicando (ex.: backend reiniciou no meio da live). */
export async function probeSrs(ctx: AppContext, timeoutMs = 1500): Promise<boolean | null> {
  try {
    const url = `${ctx.config.srsApiUrl.replace(/\/+$/, '')}/api/v1/streams/`;
    const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
    if (!res.ok) return null;
    const body = (await res.json()) as { streams?: Array<{ name?: string; publish?: { active?: boolean } }> };
    const list = Array.isArray(body.streams) ? body.streams : [];
    return list.some((s) => s.name === STREAM_NAME && s.publish?.active === true);
  } catch {
    return null;
  }
}
