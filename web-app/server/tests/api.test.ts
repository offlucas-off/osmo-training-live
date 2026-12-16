import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../src/config.js';
import { parseKeyParam, resolveRecordingPath, scanRecordings } from '../src/routes.js';
import { buildFfmpegArgs, maskTarget, validateRtmpUrl } from '../src/restream.js';
import { fakeSpawn, login, startTestServer, type TestServer } from './helpers.js';

const J = { 'content-type': 'application/json' };

describe('config', () => {
  it('usa os defaults do contrato', () => {
    const c = loadConfig({} as NodeJS.ProcessEnv);
    assert.equal(c.port, 3000);
    assert.equal(c.streamKey, 'osmo-treino-2026');
    assert.equal(c.moderatorPin, '1234');
    assert.equal(c.whepUrl, 'http://localhost:1985/rtc/v1/whep/?app=live&stream=lumen');
    assert.equal(c.hlsFallbackUrl, 'http://localhost:8080/live/lumen.m3u8');
    assert.equal(c.flvFallbackUrl, 'http://localhost:8080/live/lumen.flv');
    assert.equal(c.srsApiUrl, 'http://127.0.0.1:1985');
    assert.equal(c.whipUrl, 'http://127.0.0.1:1985/rtc/v1/whip/?app=live&stream=lumen');
    assert.equal(c.srsRtmpLocalUrl, 'rtmp://127.0.0.1:1935/live/lumen');
    assert.equal(c.dbPath, './data/training.sqlite');
    assert.equal(c.dvrDir, './data/dvr');
  });
  it('respeita variáveis de ambiente', () => {
    const c = loadConfig({ PORT: '4000', STREAM_KEY: 'k', MODERATOR_PIN: '9' } as NodeJS.ProcessEnv);
    assert.equal(c.port, 4000);
    assert.equal(c.streamKey, 'k');
    assert.equal(c.moderatorPin, '9');
  });
});

describe('helpers puros', () => {
  it('parseKeyParam', () => {
    assert.equal(parseKeyParam('?key=abc'), 'abc');
    assert.equal(parseKeyParam('?foo=1&key=a%20b'), 'a b');
    assert.equal(parseKeyParam('key=zzz'), 'zzz');
    assert.equal(parseKeyParam(''), null);
    assert.equal(parseKeyParam('?foo=1'), null);
    assert.equal(parseKeyParam(undefined), null);
  });
  it('validateRtmpUrl aceita só rtmp/rtmps', () => {
    assert.equal(validateRtmpUrl('rtmps://x.teams.com:443/live/'), 'rtmps://x.teams.com:443/live');
    assert.equal(validateRtmpUrl('rtmp://1.2.3.4/app'), 'rtmp://1.2.3.4/app');
    for (const bad of ['http://x/y', 'ftp://x', 'nao-e-url', '', undefined, 42]) {
      assert.throws(() => validateRtmpUrl(bad), /URL|Informe/);
    }
  });
  it('buildFfmpegArgs copy e h264', () => {
    const copy = buildFfmpegArgs('rtmp://in', 'rtmps://out/k', 'copy');
    assert.deepEqual(copy.slice(copy.indexOf('-c:v'), copy.indexOf('-c:v') + 2), ['-c:v', 'copy']);
    assert.ok(copy.includes('aac') && copy.includes('128k'));
    assert.equal(copy.at(-1), 'rtmps://out/k');
    const h = buildFfmpegArgs('rtmp://in', 'rtmps://out/k', 'h264');
    assert.ok(h.includes('libx264') && h.includes('zerolatency'));
    assert.equal(h[h.indexOf('-bf') + 1], '0');
  });
  it('maskTarget esconde a chave', () => {
    assert.equal(maskTarget('rtmps://h:443/app'), 'rtmps://h:443/app/***');
    assert.equal(maskTarget('rtmps://h:443/app/EMBUTIDA', false), 'rtmps://h:443/***');
    assert.ok(!maskTarget('rtmps://h:443/app/EMBUTIDA', false).includes('EMBUTIDA'));
  });
});

describe('API REST', () => {
  let s: TestServer;
  before(async () => {
    s = await startTestServer();
  });
  after(() => s.cleanup());

  it('GET /api/health', async () => {
    const r = await fetch(`${s.baseUrl}/api/health`);
    assert.equal(r.status, 200);
    assert.deepEqual(await r.json(), { ok: true, streamActive: false, viewerCount: 0, activeLowerThird: null });
  });

  it('GET /api/config não vaza STREAM_KEY nem MODERATOR_PIN', async () => {
    const r = await fetch(`${s.baseUrl}/api/config`);
    const text = await r.text();
    assert.ok(!text.includes(s.config.streamKey), 'vazou stream key');
    assert.ok(!text.includes('"1234"'), 'vazou PIN');
    const body = JSON.parse(text);
    assert.equal(body.streamApp, 'live');
    assert.equal(body.streamName, 'lumen');
    assert.equal(body.whipProxyUrl, '/api/mobile/whip');
    assert.equal(body.whepUrl, s.config.whepUrl);
    assert.equal(body.hlsFallbackUrl, s.config.hlsFallbackUrl);
    assert.equal(body.flvFallbackUrl, s.config.flvFallbackUrl);
    assert.equal(body.rtmpPublishExample, 'rtmp://<HOST_IP>:1935/live/lumen?key=<STREAM_KEY>');
  });

  it('POST /api/auth/moderator', async () => {
    const bad = await fetch(`${s.baseUrl}/api/auth/moderator`, { method: 'POST', headers: J, body: '{"pin":"0000"}' });
    assert.equal(bad.status, 401);
    const none = await fetch(`${s.baseUrl}/api/auth/moderator`, { method: 'POST', headers: J, body: '{}' });
    assert.equal(none.status, 401);
    const ok = await fetch(`${s.baseUrl}/api/auth/moderator`, { method: 'POST', headers: J, body: '{"pin":"1234"}' });
    assert.equal(ok.status, 200);
    const body = (await ok.json()) as { ok: boolean; token: string };
    assert.equal(body.ok, true);
    assert.match(body.token, /^[0-9a-f]{64}$/);
  });

  it('SRS on-publish valida a key e on-unpublish desativa', async () => {
    const hook = (p: string, extra = {}) =>
      fetch(`${s.baseUrl}/api/srs/on-publish`, {
        method: 'POST',
        headers: J,
        body: JSON.stringify({ action: 'on_publish', app: 'live', stream: 'lumen', param: p, ...extra }),
      });
    const bad = await hook('?key=errada');
    assert.equal(bad.status, 403);
    assert.deepEqual(await bad.json(), { code: 1, message: 'Invalid stream key' });
    assert.equal((await hook('')).status, 403);
    assert.equal(s.ctx.stream.active, false);

    // Chave certa, canal errado (ex.: endereço antigo /live/treinamento): recusado.
    const wrong = await hook('?key=osmo-treino-2026', { stream: 'treinamento' });
    assert.equal(wrong.status, 403);
    assert.equal(s.ctx.stream.active, false);

    const ok = await hook('?key=osmo-treino-2026');
    assert.equal(ok.status, 200);
    assert.deepEqual(await ok.json(), { code: 0 });
    assert.equal(s.ctx.stream.active, true);
    assert.equal(((await (await fetch(`${s.baseUrl}/api/health`)).json()) as { streamActive: boolean }).streamActive, true);

    // Unpublish de outro canal não derruba o canal principal.
    await fetch(`${s.baseUrl}/api/srs/on-unpublish`, { method: 'POST', headers: J, body: JSON.stringify({ app: 'live', stream: 'outro' }) });
    assert.equal(s.ctx.stream.active, true);

    const off = await fetch(`${s.baseUrl}/api/srs/on-unpublish`, { method: 'POST', headers: J, body: '{}' });
    assert.equal(off.status, 200);
    assert.deepEqual(await off.json(), { code: 0 });
    assert.equal(s.ctx.stream.active, false);
  });

  it('GET /api/messages retorna lista vazia e rota desconhecida dá 404 JSON', async () => {
    assert.deepEqual(await (await fetch(`${s.baseUrl}/api/messages`)).json(), []);
    const r = await fetch(`${s.baseUrl}/api/nada`);
    assert.equal(r.status, 404);
  });
});

describe('gravações (DVR)', () => {
  let s: TestServer;
  before(async () => {
    s = await startTestServer();
    const d = path.join(s.config.dvrDir, 'live', 'sub');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, 'treino.mp4'), 'abc');
    fs.writeFileSync(path.join(s.config.dvrDir, 'raiz.flv'), 'flvdata');
    fs.writeFileSync(path.join(s.config.dvrDir, 'ignorar.txt'), 'x');
    fs.writeFileSync(path.join(s.tmp, 'segredo.mp4'), 'SEGREDO');
  });
  after(() => s.cleanup());

  it('lista mp4/flv recursivamente', async () => {
    const body = (await (await fetch(`${s.baseUrl}/api/recordings`)).json()) as {
      recordings: Array<{ name: string; relativePath: string; sizeBytes: number; modifiedAt: string }>;
    };
    const paths = body.recordings.map((r) => r.relativePath).sort();
    assert.deepEqual(paths, ['live/sub/treino.mp4', 'raiz.flv']);
    const mp4 = body.recordings.find((r) => r.name === 'treino.mp4')!;
    assert.equal(mp4.sizeBytes, 3);
    assert.ok(!Number.isNaN(Date.parse(mp4.modifiedAt)));
  });

  it('lista vazia se DVR_DIR não existe', () => {
    assert.deepEqual(scanRecordings(path.join(s.tmp, 'inexistente')), []);
  });

  it('download seguro', async () => {
    const ok = await fetch(`${s.baseUrl}/api/recordings/download?path=${encodeURIComponent('live/sub/treino.mp4')}`);
    assert.equal(ok.status, 200);
    assert.equal(await ok.text(), 'abc');
  });

  it('bloqueia path traversal', async () => {
    const attempts = [
      '../segredo.mp4',
      '..\\segredo.mp4',
      '%2e%2e/segredo.mp4',
      'live/../../segredo.mp4',
      path.join(s.tmp, 'segredo.mp4'),
      '/etc/passwd.mp4',
      'ignorar.txt',
      'raiz.flv\0.txt',
      '',
    ];
    for (const a of attempts) {
      const r = await fetch(`${s.baseUrl}/api/recordings/download?path=${encodeURIComponent(a)}`);
      assert.equal(r.status, 400, `deveria bloquear: ${a}`);
      assert.ok(!(await r.text()).includes('SEGREDO'));
    }
    const noParam = await fetch(`${s.baseUrl}/api/recordings/download`);
    assert.equal(noParam.status, 400);
    assert.equal(resolveRecordingPath(s.config.dvrDir, '../segredo.mp4'), null);
    assert.equal(resolveRecordingPath(s.config.dvrDir, 'raiz.flv') !== null, true);
  });
});

describe('restream Teams RTMP-In', () => {
  it('exige token de moderador', async () => {
    const s = await startTestServer();
    try {
      for (const [m, p] of [
        ['POST', 'start'],
        ['POST', 'stop'],
        ['GET', 'status'],
      ]) {
        const r = await fetch(`${s.baseUrl}/api/teams/restream/${p}`, { method: m, headers: J, body: m === 'POST' ? '{}' : undefined });
        assert.equal(r.status, 401, `${m} ${p}`);
      }
      const r = await fetch(`${s.baseUrl}/api/teams/restream/status`, { headers: { authorization: 'Bearer falso' } });
      assert.equal(r.status, 401);
    } finally {
      await s.cleanup();
    }
  });

  it('valida URL, inicia, bloqueia duplo start, para', async () => {
    const fs_ = fakeSpawn('ok');
    const s = await startTestServer({}, { spawnFn: fs_.fn });
    try {
      const token = await login(s.baseUrl);
      const H = { ...J, authorization: `Bearer ${token}` };
      const post = (p: string, b: unknown) =>
        fetch(`${s.baseUrl}/api/teams/restream/${p}`, { method: 'POST', headers: H, body: JSON.stringify(b) });

      const bad = await post('start', { url: 'http://x/y', streamKey: 'k' });
      assert.equal(bad.status, 400);
      assert.equal(((await bad.json()) as { code: string }).code, 'invalid_url');
      assert.equal(fs_.calls.length, 0);

      const stopIdle = await post('stop', {});
      assert.equal(stopIdle.status, 409);

      const ok = await post('start', { url: 'rtmps://ingest.teams.test:443/live/', streamKey: 'SEGREDOTEAMS', mode: 'h264' });
      assert.equal(ok.status, 200);
      const text = await ok.text();
      assert.ok(!text.includes('SEGREDOTEAMS'), 'status não pode vazar chave');
      const body = JSON.parse(text);
      assert.equal(body.status.running, true);
      assert.equal(body.status.mode, 'h264');
      assert.equal(fs_.calls.length, 1);
      const args = fs_.calls[0].args;
      assert.equal(args[args.indexOf('-i') + 1], 'rtmp://127.0.0.1:1935/live/lumen');
      assert.equal(args.at(-1), 'rtmps://ingest.teams.test:443/live/SEGREDOTEAMS');
      assert.ok(args.includes('zerolatency') && args.includes('-bf'));

      const dup = await post('start', { url: 'rtmps://a/b', streamKey: 'k' });
      assert.equal(dup.status, 409);

      const st = await fetch(`${s.baseUrl}/api/teams/restream/status`, { headers: H });
      assert.equal(((await st.json()) as { status: { running: boolean } }).status.running, true);

      const stop = await post('stop', {});
      assert.equal(stop.status, 200);
      assert.equal(((await stop.json()) as { status: { running: boolean } }).status.running, false);
      assert.deepEqual(fs_.killed.slice(0, 1), ['SIGTERM']);
    } finally {
      await s.cleanup();
    }
  });

  it('usa -c:v copy por padrão', async () => {
    const fs_ = fakeSpawn('ok');
    const s = await startTestServer({}, { spawnFn: fs_.fn });
    try {
      const token = await login(s.baseUrl);
      const r = await fetch(`${s.baseUrl}/api/teams/restream/start`, {
        method: 'POST',
        headers: { ...J, authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: 'rtmp://h/app', streamKey: 'k' }),
      });
      assert.equal(r.status, 200);
      const a = fs_.calls[0].args;
      assert.equal(a[a.indexOf('-c:v') + 1], 'copy');
      assert.equal(a[a.indexOf('-c:a') + 1], 'aac');
      assert.equal(a[a.indexOf('-b:a') + 1], '128k');
    } finally {
      await s.cleanup();
    }
  });

  it('erro claro se ffmpeg não está instalado', async () => {
    const s = await startTestServer({}, { spawnFn: fakeSpawn('enoent').fn });
    try {
      const token = await login(s.baseUrl);
      const r = await fetch(`${s.baseUrl}/api/teams/restream/start`, {
        method: 'POST',
        headers: { ...J, authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: 'rtmp://h/app', streamKey: 'k' }),
      });
      assert.equal(r.status, 500);
      const b = (await r.json()) as { code: string; error: string };
      assert.equal(b.code, 'ffmpeg_not_installed');
      assert.match(b.error, /ffmpeg/);
      const st = await fetch(`${s.baseUrl}/api/teams/restream/status`, {
        headers: { authorization: `Bearer ${token}` },
      });
      assert.equal(((await st.json()) as { status: { running: boolean } }).status.running, false);
    } finally {
      await s.cleanup();
    }
  });
});

describe('proxy WHIP /api/mobile/whip', () => {
  let s: TestServer;
  let srs: http.Server;
  let received: { url?: string; ct?: string; body: string } = { body: '' };
  const SDP = 'v=0\r\no=- 1 1 IN IP4 127.0.0.1\r\ns=-\r\n';

  before(async () => {
    srs = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        received = { url: req.url, ct: req.headers['content-type'], body };
        res.statusCode = 201;
        res.setHeader('Content-Type', 'application/sdp');
        res.end('v=0\r\ns=answer\r\n');
      });
    });
    await new Promise<void>((r) => srs.listen(0, '127.0.0.1', r));
    const port = (srs.address() as AddressInfo).port;
    s = await startTestServer({ WHIP_URL: `http://127.0.0.1:${port}/rtc/v1/whip/?app=live&stream=lumen` });
  });
  after(async () => {
    await s.cleanup();
    await new Promise((r) => srs.close(r));
  });

  const whip = (headers: Record<string, string>, body = SDP) =>
    fetch(`${s.baseUrl}/api/mobile/whip`, { method: 'POST', headers: { 'content-type': 'application/sdp', ...headers }, body });

  it('401 sem stream key', async () => {
    assert.equal((await whip({})).status, 401);
  });
  it('403 com stream key errada (x-stream-key e Bearer)', async () => {
    assert.equal((await whip({ 'x-stream-key': 'errada' })).status, 403);
    assert.equal((await whip({ authorization: 'Bearer errada' })).status, 403);
    assert.equal(received.url, undefined);
  });
  it('400 se corpo não é SDP', async () => {
    assert.equal((await whip({ 'x-stream-key': 'osmo-treino-2026' }, 'lixo')).status, 400);
  });
  it('encaminha SDP ao SRS com key e devolve answer (x-stream-key)', async () => {
    const r = await whip({ 'x-stream-key': 'osmo-treino-2026' });
    assert.equal(r.status, 201);
    assert.match(r.headers.get('content-type') ?? '', /application\/sdp/);
    assert.equal(await r.text(), 'v=0\r\ns=answer\r\n');
    assert.equal(received.url, '/rtc/v1/whip/?app=live&stream=lumen&key=osmo-treino-2026');
    assert.equal(received.ct, 'application/sdp');
    assert.equal(received.body, SDP);
  });
  it('aceita Authorization: Bearer e text/plain', async () => {
    const r = await fetch(`${s.baseUrl}/api/mobile/whip`, {
      method: 'POST',
      headers: { 'content-type': 'text/plain', authorization: 'Bearer osmo-treino-2026' },
      body: SDP,
    });
    assert.equal(r.status, 201);
  });
  it('502 se o SRS está fora', async () => {
    const s2 = await startTestServer({ WHIP_URL: 'http://127.0.0.1:1/rtc/v1/whip/' });
    try {
      const r = await fetch(`${s2.baseUrl}/api/mobile/whip`, {
        method: 'POST',
        headers: { 'content-type': 'application/sdp', 'x-stream-key': 'osmo-treino-2026' },
        body: SDP,
      });
      assert.equal(r.status, 502);
      assert.match(((await r.json()) as { error: string }).error, /SRS/);
    } finally {
      await s2.cleanup();
    }
  });
});

describe('servir SPA estático', () => {
  it('serve index.html nas rotas do SPA e assets; /api segue JSON', async () => {
    const dist = fs.mkdtempSync(path.join(fs.realpathSync(process.env.TEMP ?? '/tmp'), 'osmo-dist-'));
    fs.writeFileSync(path.join(dist, 'index.html'), '<html>SPA</html>');
    fs.mkdirSync(path.join(dist, 'assets'));
    fs.writeFileSync(path.join(dist, 'assets', 'a.js'), 'console.log(1)');
    const s = await startTestServer({}, { staticCandidates: [dist] });
    try {
      for (const p of ['/', '/overlay', '/overlay?chroma=1', '/teams-stage', '/teams-sidepanel', '/mobile-cam']) {
        const r = await fetch(`${s.baseUrl}${p}`);
        assert.equal(r.status, 200, p);
        assert.equal(await r.text(), '<html>SPA</html>', p);
      }
      assert.equal(await (await fetch(`${s.baseUrl}/assets/a.js`)).text(), 'console.log(1)');
      assert.equal((await fetch(`${s.baseUrl}/api/health`)).headers.get('content-type')?.includes('json'), true);
      assert.equal((await fetch(`${s.baseUrl}/api/inexistente`)).status, 404);
    } finally {
      await s.cleanup();
      fs.rmSync(dist, { recursive: true, force: true });
    }
  });
});
