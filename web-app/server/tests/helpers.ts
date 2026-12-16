import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { io as ioClient, type Socket } from 'socket.io-client';
import { createServer, type CreateServerOptions, type ServerHandle } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import type { SpawnFn } from '../src/restream.js';

export interface TestServer extends ServerHandle {
  baseUrl: string;
  tmp: string;
  config: Config;
  cleanup(): Promise<void>;
}

export async function startTestServer(
  env: Record<string, string> = {},
  opts: CreateServerOptions = {},
): Promise<TestServer> {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'osmo-test-'));
  const config = loadConfig({
    DB_PATH: path.join(tmp, 'db.sqlite'),
    DVR_DIR: path.join(tmp, 'dvr'),
    STATIC_DIR: '',
    ...env,
  } as NodeJS.ProcessEnv);
  const handle = createServer(config, { staticCandidates: [], ...opts });
  await new Promise<void>((resolve) => handle.httpServer.listen(0, '127.0.0.1', resolve));
  const port = (handle.httpServer.address() as AddressInfo).port;
  return {
    ...handle,
    close: handle.close,
    baseUrl: `http://127.0.0.1:${port}`,
    tmp,
    config,
    async cleanup() {
      await handle.close();
      fs.rmSync(tmp, { recursive: true, force: true });
    },
  };
}

export async function login(baseUrl: string, pin = '1234'): Promise<string> {
  const res = await fetch(`${baseUrl}/api/auth/moderator`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ pin }),
  });
  const body = (await res.json()) as { token: string };
  return body.token;
}

export function connect(baseUrl: string): Promise<Socket> {
  return new Promise((resolve, reject) => {
    const s = ioClient(baseUrl, { transports: ['websocket'], forceNew: true });
    s.once('connect', () => resolve(s));
    s.once('connect_error', reject);
  });
}

export function once<T = unknown>(socket: Socket, event: string, timeoutMs = 3000): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout esperando ${event}`)), timeoutMs);
    socket.once(event, (data: T) => {
      clearTimeout(t);
      resolve(data);
    });
  });
}

export function emitAck<T = { ok: boolean; error?: string }>(
  socket: Socket,
  event: string,
  payload: unknown,
): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`timeout ack ${event}`)), 3000);
    socket.emit(event, payload, (res: T) => {
      clearTimeout(t);
      resolve(res);
    });
  });
}

export interface FakeSpawn {
  fn: SpawnFn;
  calls: Array<{ command: string; args: string[] }>;
  killed: string[];
}

/** spawn falso: simula ffmpeg presente ou ausente (ENOENT). */
export function fakeSpawn(mode: 'ok' | 'enoent'): FakeSpawn {
  const calls: FakeSpawn['calls'] = [];
  const killed: string[] = [];
  const fn = ((command: string, args: string[]) => {
    calls.push({ command, args });
    const child = new EventEmitter() as EventEmitter & {
      pid?: number;
      stderr: EventEmitter;
      kill: (sig?: string) => boolean;
    };
    child.stderr = new EventEmitter();
    child.pid = 4242;
    child.kill = (sig = 'SIGTERM') => {
      killed.push(sig);
      setImmediate(() => child.emit('exit', null, sig));
      return true;
    };
    setImmediate(() => {
      if (mode === 'enoent') {
        const err = new Error('spawn ffmpeg ENOENT') as NodeJS.ErrnoException;
        err.code = 'ENOENT';
        child.emit('error', err);
      } else {
        child.emit('spawn');
      }
    });
    return child;
  }) as unknown as SpawnFn;
  return { fn, calls, killed };
}
