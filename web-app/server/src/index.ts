import 'dotenv/config';
import { createServer } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
const server = createServer(config, { syncSrs: true });

server.httpServer.listen(config.port, '0.0.0.0', () => {
  console.log(`[osmo-training] servidor em http://0.0.0.0:${config.port}`);
  console.log(`[osmo-training] SPA estático: ${server.staticDir ?? '(não encontrado — modo API apenas)'}`);
  if (config.streamKey === 'osmo-treino-2026' || config.moderatorPin === '1234') {
    console.warn('[osmo-training] AVISO: STREAM_KEY/MODERATOR_PIN padrão em uso. Altere-os no .env em produção.');
  }
});

const shutdown = (signal: string) => {
  console.log(`[osmo-training] ${signal} recebido, encerrando...`);
  server.close().finally(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
};
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
