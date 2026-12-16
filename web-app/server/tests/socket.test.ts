import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { io as ioClient, type Socket } from 'socket.io-client';
import { Store } from '../src/db.js';
import { connect, emitAck, login, once, startTestServer, type TestServer } from './helpers.js';

interface Msg {
  id: string;
  authorName: string;
  department: string;
  text: string;
  isQuestion: boolean;
  isAnswered: boolean;
  createdAt: string;
}

describe('Store (node:sqlite)', () => {
  it('persiste, ordena, faz soft delete e toggle', () => {
    const st = new Store(':memory:');
    const mk = (id: string, t: string): Msg => ({
      id, authorName: 'A', department: 'TI', text: id, isQuestion: false, isAnswered: false, createdAt: t,
    });
    st.insertMessage(mk('b', '2026-01-01T00:00:02.000Z'));
    st.insertMessage(mk('a', '2026-01-01T00:00:01.000Z'));
    st.insertMessage(mk('c', '2026-01-01T00:00:03.000Z'));
    assert.deepEqual(st.listMessages().map((m) => m.id), ['a', 'b', 'c']);
    assert.equal(st.toggleAnswered('a')?.isAnswered, true);
    assert.equal(st.toggleAnswered('a')?.isAnswered, false);
    assert.equal(st.softDelete('b'), true);
    assert.equal(st.softDelete('b'), false);
    assert.deepEqual(st.listMessages().map((m) => m.id), ['a', 'c']);
    assert.equal(st.getMessage('b'), null);
    st.setState('k', 'v');
    st.setState('k', 'v2');
    assert.equal(st.getState('k'), 'v2');
    st.setState('k', null);
    assert.equal(st.getState('k'), null);
    st.close();
  });

  it('limita às 200 mais recentes em ordem ASC', () => {
    const st = new Store(':memory:');
    for (let i = 0; i < 250; i++) {
      st.insertMessage({
        id: `m${i}`, authorName: 'A', department: 'D', text: 'x', isQuestion: false, isAnswered: false,
        createdAt: new Date(Date.UTC(2026, 0, 1, 0, 0, i)).toISOString(),
      });
    }
    const l = st.listMessages(200);
    assert.equal(l.length, 200);
    assert.equal(l[0].id, 'm50');
    assert.equal(l[199].id, 'm249');
    st.close();
  });
});

describe('Socket.io', () => {
  let s: TestServer;
  const sockets: Socket[] = [];
  before(async () => {
    s = await startTestServer();
  });
  after(async () => {
    for (const k of sockets) k.disconnect();
    await s.cleanup();
  });

  const conn = async () => {
    const sock = await connect(s.baseUrl);
    sockets.push(sock);
    return sock;
  };
  // registra listener ANTES de emitir (state:init chega logo após conectar)
  const connInit = () =>
    new Promise<{ sock: Socket; init: Record<string, unknown> }>((resolve, reject) => {
      const sock = ioClient(s.baseUrl, { transports: ['websocket'], forceNew: true });
      sockets.push(sock);
      sock.once('state:init', (init: Record<string, unknown>) => resolve({ sock, init }));
      sock.once('connect_error', reject);
    });

  it('envia state:init ao conectar', async () => {
    const { init } = await connInit();
    assert.deepEqual(Object.keys(init).sort(), ['lowerThird', 'messages', 'streamActive', 'viewerCount']);
    assert.deepEqual(init.messages, []);
    assert.equal(init.lowerThird, null);
    assert.equal(init.streamActive, false);
    assert.ok((init.viewerCount as number) >= 1);
  });

  it('chat: exige join, valida texto, faz broadcast e persiste', async () => {
    const a = await conn();
    const b = await conn();
    const noJoin = await emitAck<{ ok: boolean }>(a, 'chat:send', { text: 'oi' });
    assert.equal(noJoin.ok, false);

    assert.equal((await emitAck<{ ok: boolean }>(a, 'user:join', { name: '', department: 'x' })).ok, false);
    assert.equal((await emitAck<{ ok: boolean }>(a, 'user:join', { name: 'Ana', department: 'RH' })).ok, true);
    assert.equal((await emitAck<{ ok: boolean }>(a, 'chat:send', { text: '   ' })).ok, false);

    const pBroadcast = once<Msg>(b, 'chat:message');
    const ack = await emitAck<{ ok: boolean }>(a, 'chat:send', { text: 'Como solicito acesso?', isQuestion: true });
    assert.equal(ack.ok, true);
    const m = await pBroadcast;
    assert.equal(m.authorName, 'Ana');
    assert.equal(m.department, 'RH');
    assert.equal(m.isQuestion, true);
    assert.equal(m.isAnswered, false);
    assert.ok(m.id && m.createdAt);

    const list = (await (await fetch(`${s.baseUrl}/api/messages`)).json()) as Msg[];
    assert.ok(list.some((x) => x.id === m.id));

    // novo cliente recebe histórico no state:init
    const { init } = await connInit();
    assert.ok((init.messages as Msg[]).some((x) => x.id === m.id));
  });

  it('limita tamanho do texto a 500 chars', async () => {
    const a = await conn();
    await emitAck(a, 'user:join', { name: 'Bia', department: 'TI' });
    await new Promise((r) => setTimeout(r, 450));
    const p = once<Msg>(a, 'chat:message');
    await emitAck(a, 'chat:send', { text: 'x'.repeat(900) });
    assert.equal((await p).text.length, 500);
  });

  it('ações de moderação exigem token válido', async () => {
    const a = await conn();
    for (const [ev, payload] of [
      ['mod:toggle-answered', { messageId: 'x', token: 'falso' }],
      ['mod:pin-lower-third', { messageId: 'x', token: 'falso' }],
      ['mod:clear-lower-third', { token: 'falso' }],
      ['mod:delete-message', { messageId: 'x' }],
    ] as const) {
      const r = await emitAck<{ ok: boolean; error?: string }>(a, ev, payload);
      assert.equal(r.ok, false, ev);
      assert.match(r.error ?? '', /autorizado/);
    }
  });

  it('moderador: responder, destacar, limpar e remover', async () => {
    const token = await login(s.baseUrl);
    const user = await conn();
    const mod = await conn();
    const watcher = await conn();
    await emitAck(user, 'user:join', { name: 'Caio', department: 'Vendas' });
    await new Promise((r) => setTimeout(r, 450));
    const pm = once<Msg>(watcher, 'chat:message');
    await emitAck(user, 'chat:send', { text: 'Pergunta moderada', isQuestion: true });
    const msg = await pm;

    // toggle answered
    let pu = once<Msg>(watcher, 'chat:updated');
    assert.equal((await emitAck<{ ok: boolean }>(mod, 'mod:toggle-answered', { messageId: msg.id, token })).ok, true);
    assert.equal((await pu).isAnswered, true);
    pu = once<Msg>(watcher, 'chat:updated');
    await emitAck(mod, 'mod:toggle-answered', { messageId: msg.id, token });
    assert.equal((await pu).isAnswered, false);

    // pin lower-third
    let plt = once<{ lowerThird: Msg | null }>(watcher, 'lower-third:updated');
    assert.equal((await emitAck<{ ok: boolean }>(mod, 'mod:pin-lower-third', { messageId: msg.id, token })).ok, true);
    assert.equal((await plt).lowerThird?.id, msg.id);
    const health = (await (await fetch(`${s.baseUrl}/api/health`)).json()) as { activeLowerThird: Msg | null };
    assert.equal(health.activeLowerThird?.id, msg.id);
    const { init } = await connInit();
    assert.equal((init.lowerThird as Msg).id, msg.id);

    // clear
    plt = once(watcher, 'lower-third:updated');
    await emitAck(mod, 'mod:clear-lower-third', { token });
    assert.equal((await plt).lowerThird, null);

    // pin de novo e delete limpa o lower-third
    plt = once(watcher, 'lower-third:updated');
    await emitAck(mod, 'mod:pin-lower-third', { messageId: msg.id, token });
    assert.equal((await plt).lowerThird?.id, msg.id);
    plt = once(watcher, 'lower-third:updated');
    const pd = once<{ messageId: string }>(watcher, 'chat:deleted');
    assert.equal((await emitAck<{ ok: boolean }>(mod, 'mod:delete-message', { messageId: msg.id, token })).ok, true);
    assert.equal((await pd).messageId, msg.id);
    assert.equal((await plt).lowerThird, null);
    const list = (await (await fetch(`${s.baseUrl}/api/messages`)).json()) as Msg[];
    assert.ok(!list.some((x) => x.id === msg.id));

    // mensagem inexistente
    const nf = await emitAck<{ ok: boolean }>(mod, 'mod:delete-message', { messageId: 'nao-existe', token });
    assert.equal(nf.ok, false);
  });

  it('stream:status é emitido pelos hooks do SRS', async () => {
    const w = await conn();
    const p = once<{ active: boolean; startedAt: string | null }>(w, 'stream:status');
    await fetch(`${s.baseUrl}/api/srs/on-publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ param: '?key=osmo-treino-2026', app: 'live', stream: 'treinamento' }),
    });
    const on = await p;
    assert.equal(on.active, true);
    assert.ok(on.startedAt && !Number.isNaN(Date.parse(on.startedAt)));

    const p2 = once<{ active: boolean; startedAt: string | null }>(w, 'stream:status');
    await fetch(`${s.baseUrl}/api/srs/on-unpublish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.deepEqual(await p2, { active: false, startedAt: null });
  });

  it('viewers:count reflete conexões e desconexões', async () => {
    const a = await conn();
    const p = once<{ count: number }>(a, 'viewers:count');
    const b = await conn();
    const up = await p;
    assert.ok(up.count >= 2);
    const p2 = new Promise<{ count: number }>((resolve) => {
      const h = (d: { count: number }) => {
        if (d.count < up.count) {
          a.off('viewers:count', h);
          resolve(d);
        }
      };
      a.on('viewers:count', h);
    });
    b.disconnect();
    assert.ok((await p2).count < up.count);
  });
});
