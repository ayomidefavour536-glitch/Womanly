import { startServer } from './server.js';
import { startWhatsApp } from './whatsapp.js';

process.on('unhandledRejection', (e) => console.error('[unhandledRejection]', e));
process.on('uncaughtException', (e) => console.error('[uncaughtException]', e));

startServer();
startWhatsApp().catch((e) => console.error('[WA] failed to start:', e));
