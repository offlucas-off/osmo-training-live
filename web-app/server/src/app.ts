import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import cors from 'cors';
import express, { type Express } from 'express';
import { Server as IOServer } from 'socket.io';
import type { Config } from './config.js';
import { Store } from './db.js';
import { RestreamManager, type SpawnFn } from './restream.js';
import { createRouter } from './routes.js';
import { attachSocket } from './socket.js';
import { mediaProxy } from './remote.js';
import { type AppContext, TokenStore, probeSrs, setStreamActive } from './state.js';

export interface CreateServerOptions {
  /** Sonda a API do SRS no boot para descobrir se já há publicação ativa. */
  syncSrs?: boolean;
  spawnFn?: SpawnFn;
  /** Diretórios candidatos para os assets do SPA (default: autodetect). */
  staticCandidates?: string[];
}

export interface ServerHandle {
  app: Express;
  httpServer: http.Server;
  io: IOServer;
  ctx: AppContext;
  staticDir: string | null;
  close(): Promise<void>;
}

const SPA_ROUTES = ['/', '/overlay', '/teams-stage', '/teams-sidepanel', '/mobile-cam'];

export function findStaticDir(config: Config, candidates?: string[]): string | null {
  const here = import.meta.dirname;
  const list = candidates ?? [
    ...(config.staticDir ? [config.staticDir] : []),
    path.resolve(here, '../../client/dist'), // web-app/server/{src,dist} -> web-app/client/dist
    path.resolve(here, '../public'), // web-app/server/public
    path.resolve(process.cwd(), 'public'),
  ];
  for (const dir of list) {
    if (fs.existsSync(path.join(dir, 'index.html'))) return dir;
  }
  return null;
}

export function createServer(config: Config, opts: CreateServerOptions = {}): ServerHandle {
  const app = express();
  const httpServer = http.createServer(app);
  const io = new IOServer(httpServer, { cors: { origin: true, credentials: true } });
  const store = new Store(config.dbPath);
  const restream = new RestreamManager(config.srsRtmpLocalUrl, opts.spawnFn);

  const ctx: AppContext = {
    config,
    store,
    tokens: new TokenStore(),
    io,
    restream,
    stream: { active: false, startedAt: null },
  };

  // Restaura estado persistido (o probe do SRS, se habilitado, corrige em seguida).
  if (store.getState('stream_active') === '1') {
    ctx.stream.active = true;
    ctx.stream.startedAt = new Date().toISOString();
  }
  if (opts.syncSrs) {
    void probeSrs(ctx).then((active) => {
      if (active !== null && active !== ctx.stream.active) setStreamActive(ctx, active);
    });
  }

  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '64kb' }));
  app.use(mediaProxy(config.srsHttpUrl));
  app.use('/api', createRouter(ctx));
  app.use('/api', (_req, res) => {
    res.status(404).json({ ok: false, error: 'Rota não encontrada.' });
  });

  const staticDir = findStaticDir(config, opts.staticCandidates);
  if (staticDir) {
    const indexHtml = path.join(staticDir, 'index.html');
    app.use(express.static(staticDir, { index: false, maxAge: '1h' }));
    app.get(SPA_ROUTES, (_req, res) => res.sendFile(indexHtml));
    // Fallback genérico do SPA (rotas de cliente sem extensão).
    app.get(/^\/(?!api\/|socket\.io\/)[^.]*$/, (_req, res) => res.sendFile(indexHtml));
  }

  attachSocket(io, ctx);

  return {
    app,
    httpServer,
    io,
    ctx,
    staticDir,
    async close() {
      restream.shutdown();
      await io.close();
      if (httpServer.listening) {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      try {
        store.close();
      } catch {
        /* já fechado */
      }
    },
  };
}
