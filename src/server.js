import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config.js';
import { wa, logoutWhatsApp } from './whatsapp.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export function startServer() {
  const app = express();
  app.use(express.json());
  app.use(express.static(path.join(__dirname, '../public')));

  // Keep-alive / uptime endpoint for cron jobs
  app.get('/api/healthz', (_req, res) => {
    res.json({
      status: 'ok',
      whatsapp: wa.status,
      uptime: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
    });
  });

  // Dashboard data
  app.get('/api/status', (_req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ status: wa.status, qr: wa.qr, user: wa.user });
  });

  app.post('/api/logout', async (_req, res) => {
    await logoutWhatsApp();
    res.json({ ok: true });
  });

  app.listen(config.port, '0.0.0.0', () => {
    console.log(`[Server] Dashboard running on port ${config.port}`);
  });
}
