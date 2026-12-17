import express from 'express';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { createAdapter } from './adapters/index.js';
import { buildRouter, adapterErrorHandler } from './routes/api.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '../dist');

async function main() {
  const resolution = await createAdapter();
  const app = express();
  app.disable('x-powered-by');
  app.use(cors());
  app.use(express.json({ limit: '1mb' }));

  app.use('/api/v1', buildRouter());
  app.use('/api', adapterErrorHandler);

  // Статика собранного frontend
  if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => res.sendFile(path.join(distDir, 'index.html')));
  } else {
    app.get('/', (_req, res) =>
      res
        .status(200)
        .send(
          '<!doctype html><html lang="ru"><meta charset="utf-8"><title>КАМАЗ — In.Plan</title>' +
            '<body style="font-family:Manrope,Arial;background:#f4f6fa;color:#04143a;padding:40px">' +
            '<h1>КАМАЗ — сквозное планирование производства</h1>' +
            '<p>Frontend не собран. Выполните <code>npm run build</code> или используйте <code>npm run dev</code>.</p>' +
            '<p><a href="/api/v1/health">Проверить API</a></p></body></html>',
        ),
    );
  }

  app.use(adapterErrorHandler);

  app.listen(config.port, '0.0.0.0', () => {
    // eslint-disable-next-line no-console
    console.log(
      `[kamaz-dashboard] источник=${resolution.adapter.kind} (запрошен ${resolution.requested}) ` +
        `порт=${config.port} ${resolution.warning ? 'WARNING: ' + resolution.warning : ''}`,
    );
  });
}

main().catch((e) => {
  // eslint-disable-next-line no-console
  console.error('[kamaz-dashboard] не удалось запустить сервер:', e);
  process.exit(1);
});
