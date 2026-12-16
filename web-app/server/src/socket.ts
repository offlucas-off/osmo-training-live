import crypto from 'node:crypto';
import type { Server as IOServer, Socket } from 'socket.io';
import type { ChatMessage } from './db.js';
import {
  type AppContext,
  getLowerThird,
  setLowerThird,
  viewerCount,
} from './state.js';

const MAX_NAME = 60;
const MAX_DEPT = 60;
const MAX_TEXT = 500;
const MIN_INTERVAL_MS = 400;

type Ack = (res: { ok: boolean; error?: string }) => void;

function clean(v: unknown, max: number): string {
  return typeof v === 'string' ? v.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, max) : '';
}

export function attachSocket(io: IOServer, ctx: AppContext): void {
  const emitCount = () => io.emit('viewers:count', { count: viewerCount(ctx) });

  io.on('connection', (socket: Socket) => {
    const reply = (ack: unknown, res: { ok: boolean; error?: string }) => {
      if (typeof ack === 'function') (ack as Ack)(res);
      if (!res.ok && res.error) socket.emit('chat:error', { message: res.error });
    };
    let lastSent = 0;

    socket.emit('state:init', {
      messages: ctx.store.listMessages(200),
      lowerThird: getLowerThird(ctx),
      streamActive: ctx.stream.active,
      viewerCount: viewerCount(ctx),
    });
    emitCount();

    socket.on('user:join', (payload: { name?: unknown; department?: unknown } | undefined, ack?: unknown) => {
      const name = clean(payload?.name, MAX_NAME);
      const department = clean(payload?.department, MAX_DEPT);
      if (!name) return reply(ack, { ok: false, error: 'Informe seu nome.' });
      socket.data.user = { name, department: department || 'Geral' };
      reply(ack, { ok: true });
    });

    socket.on('chat:send', (payload: { text?: unknown; isQuestion?: unknown } | undefined, ack?: unknown) => {
      const user = socket.data.user as { name: string; department: string } | undefined;
      if (!user) return reply(ack, { ok: false, error: 'Entre com seu nome antes de enviar mensagens.' });
      const text = clean(payload?.text, MAX_TEXT);
      if (!text) return reply(ack, { ok: false, error: 'Mensagem vazia.' });
      const now = Date.now();
      if (now - lastSent < MIN_INTERVAL_MS) return reply(ack, { ok: false, error: 'Aguarde um instante.' });
      lastSent = now;
      const msg: ChatMessage = {
        id: crypto.randomUUID(),
        authorName: user.name,
        department: user.department,
        text,
        isQuestion: payload?.isQuestion === true,
        isAnswered: false,
        createdAt: new Date(now).toISOString(),
      };
      ctx.store.insertMessage(msg);
      io.emit('chat:message', msg);
      reply(ack, { ok: true });
    });

    const moderated = <T extends { token?: unknown }>(
      handler: (p: T, ack: unknown) => void,
    ): ((p: T | undefined, ack?: unknown) => void) => {
      return (p, ack) => {
        if (!p || !ctx.tokens.isValid(p.token)) {
          return reply(ack, { ok: false, error: 'Não autorizado: faça login como moderador.' });
        }
        handler(p, ack);
      };
    };

    socket.on(
      'mod:toggle-answered',
      moderated<{ messageId?: unknown; token?: unknown }>((p, ack) => {
        const id = typeof p.messageId === 'string' ? p.messageId : '';
        const msg = ctx.store.toggleAnswered(id);
        if (!msg) return reply(ack, { ok: false, error: 'Mensagem não encontrada.' });
        io.emit('chat:updated', msg);
        if (ctx.store.getState('lower_third_id') === id) {
          io.emit('lower-third:updated', { lowerThird: msg });
        }
        reply(ack, { ok: true });
      }),
    );

    socket.on(
      'mod:pin-lower-third',
      moderated<{ messageId?: unknown; token?: unknown }>((p, ack) => {
        const id = typeof p.messageId === 'string' ? p.messageId : '';
        if (!ctx.store.getMessage(id)) return reply(ack, { ok: false, error: 'Mensagem não encontrada.' });
        setLowerThird(ctx, id);
        reply(ack, { ok: true });
      }),
    );

    socket.on(
      'mod:clear-lower-third',
      moderated<{ token?: unknown }>((_p, ack) => {
        setLowerThird(ctx, null);
        reply(ack, { ok: true });
      }),
    );

    socket.on(
      'mod:delete-message',
      moderated<{ messageId?: unknown; token?: unknown }>((p, ack) => {
        const id = typeof p.messageId === 'string' ? p.messageId : '';
        if (!ctx.store.softDelete(id)) return reply(ack, { ok: false, error: 'Mensagem não encontrada.' });
        io.emit('chat:deleted', { messageId: id });
        if (ctx.store.getState('lower_third_id') === id) setLowerThird(ctx, null);
        reply(ack, { ok: true });
      }),
    );

    socket.on('disconnect', () => {
      // o socket já foi removido do namespace neste ponto
      emitCount();
    });
  });
}
