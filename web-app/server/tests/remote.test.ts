import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import { isMediaPath } from '../src/remote.js';
import { login, startTestServer, type TestServer } from './helpers.js';

const CF = { 'cf-connecting-ip': '203.0.113.7' };

describe('acesso pelo túnel (Cf-Connecting-Ip)', () => {
  let s: TestServer;
  before(async () => {
    s = await startTestServer();
    const d = path.join(s.config.dvrDir, 'live', 'treinamento');
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(path.join(d, '1.mp4'), 'mp4');
  });
  after(() => s.cleanup());

  it('/api/config manda o remoto direto para o HLS relativo, sem WHEP', async () => {
    const local = (await (await fetch(`${s.baseUrl}/api/config`)).json()) as Record<string, string>;
    assert.notEqual(local.whepUrl, '');
    const remote = (await (await fetch(`${s.baseUrl}/api/config`, { headers: CF })).json()) as Record<string, string>;
    assert.equal(remote.whepUrl, '');
    assert.equal(remote.hlsFallbackUrl, '/live/treinamento.m3u8');
    assert.equal(remote.flvFallbackUrl, '/live/treinamento.flv');
  });

  it('hooks do SRS só aceitam chamadas locais', async () => {
    const body = JSON.stringify({ param: `?key=${s.config.streamKey}` });
    const headers = { 'content-type': 'application/json' };
    const remote = await fetch(`${s.baseUrl}/api/srs/on-publish`, { method: 'POST', headers: { ...headers, ...CF }, body });
    assert.equal(remote.status, 403);
    const unpub = await fetch(`${s.baseUrl}/api/srs/on-unpublish`, { method: 'POST', headers: { ...headers, ...CF }, body: '{}' });
    assert.equal(unpub.status, 403);
    const local = await fetch(`${s.baseUrl}/api/srs/on-publish`, { method: 'POST', headers, body });
    assert.equal(local.status, 200);
  });

  it('gravações: livres na LAN, só moderador pela internet (header ou ?token=)', async () => {
    assert.equal((await fetch(`${s.baseUrl}/api/recordings`)).status, 200);
    assert.equal((await fetch(`${s.baseUrl}/api/recordings`, { headers: CF })).status, 401);
    const dl = `${s.baseUrl}/api/recordings/download?path=${encodeURIComponent('live/treinamento/1.mp4')}`;
    assert.equal((await fetch(dl, { headers: CF })).status, 401);

    const token = await login(s.baseUrl);
    const list = await fetch(`${s.baseUrl}/api/recordings`, { headers: { ...CF, authorization: `Bearer ${token}` } });
    assert.equal(list.status, 200);
    const file = await fetch(`${dl}&token=${encodeURIComponent(token)}`, { headers: CF });
    assert.equal(file.status, 200);
    assert.equal(await file.text(), 'mp4');
    assert.equal((await fetch(`${dl}&token=errado`, { headers: CF })).status, 401);
  });
});

describe('limite de tentativas de PIN', () => {
  let s: TestServer;
  before(async () => {
    s = await startTestServer();
  });
  after(() => s.cleanup());

  it('bloqueia com 429 após 10 tentativas por IP, sem afetar outro IP', async () => {
    const tryPin = (ip: string) =>
      fetch(`${s.baseUrl}/api/auth/moderator`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'cf-connecting-ip': ip },
        body: JSON.stringify({ pin: '0000' }),
      });
    for (let i = 0; i < 10; i++) assert.equal((await tryPin('198.51.100.1')).status, 401);
    const blocked = await tryPin('198.51.100.1');
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers.get('retry-after')) > 0);
    assert.equal((await tryPin('198.51.100.2')).status, 401);
  });
});

describe('proxy de mídia /live/* → SRS', () => {
  let s: TestServer;
  let srs: http.Server;
  const seen: string[] = [];
  before(async () => {
    srs = http.createServer((req, res) => {
      seen.push(req.url ?? '');
      if (req.url === '/live/treinamento.m3u8') {
        res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n');
      } else if (req.url === '/live/treinamento.m3u8?hls_ctx=abc') {
        res.writeHead(200, { 'content-type': 'application/vnd.apple.mpegurl' });
        res.end('#EXTM3U\n#variante\n');
      } else if (req.url === '/live/treinamento-3.ts') {
        res.writeHead(200, { 'content-type': 'video/mp2t' });
        res.end('TS');
      } else {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((r) => srs.listen(0, '127.0.0.1', r));
    const port = (srs.address() as AddressInfo).port;
    s = await startTestServer({ SRS_HTTP_URL: `http://127.0.0.1:${port}` });
  });
  after(async () => {
    await s.cleanup();
    await new Promise<void>((r) => srs.close(() => r()));
  });

  it('repassa playlist (sem cache) e segmento (com cache)', async () => {
    const m3u8 = await fetch(`${s.baseUrl}/live/treinamento.m3u8`, { headers: CF });
    assert.equal(m3u8.status, 200);
    assert.equal(await m3u8.text(), '#EXTM3U\n');
    assert.match(m3u8.headers.get('content-type') ?? '', /mpegurl/);
    assert.match(m3u8.headers.get('cache-control') ?? '', /no-cache/);
    const v = await fetch(`${s.baseUrl}/live/treinamento.m3u8?hls_ctx=abc`);
    assert.equal(await v.text(), '#EXTM3U\n#variante\n', 'a query hls_ctx precisa chegar ao SRS');
    const ts = await fetch(`${s.baseUrl}/live/treinamento-3.ts`);
    assert.equal(await ts.text(), 'TS');
    assert.match(ts.headers.get('cache-control') ?? '', /max-age=60/);
  });

  it('não expõe outros arquivos do SRS', async () => {
    const before = seen.length;
    for (const p of ['/live/../console/index.html', '/players/srs_player.html', '/live/x.html', '/live/a/b.m3u8']) {
      const r = await fetch(`${s.baseUrl}${p}`);
      assert.notEqual(r.status, 200, p);
    }
    assert.equal(seen.length, before, 'nada deveria chegar ao SRS');
    assert.equal(isMediaPath('/live/treinamento.flv'), true);
    assert.equal(isMediaPath('/live/treinamento.m3u8?x=1'), false);
  });

  it('502 quando o SRS está fora', async () => {
    const off = await startTestServer({ SRS_HTTP_URL: 'http://127.0.0.1:9' });
    try {
      assert.equal((await fetch(`${off.baseUrl}/live/treinamento.m3u8`)).status, 502);
    } finally {
      await off.cleanup();
    }
  });
});
