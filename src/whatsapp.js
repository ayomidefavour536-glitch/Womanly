import makeWASocket, {
  useMultiFileAuthState,
  DisconnectReason,
  fetchLatestBaileysVersion,
  Browsers,
} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import fs from 'node:fs';
import { config } from './config.js';
import { askAI } from './ai.js';
import { isGreeting, greetingMessage } from './prompts.js';

const logger = pino({ level: 'silent' });

// Shared with the dashboard
export const wa = {
  status: 'starting', // starting | qr | connected | disconnected
  qr: null, // data URL of the QR image
  user: null, // connected number
};

let sock = null;
let restartTimer = null;

// ---- per-user chat memory + rate limiting + sequential processing ----
const histories = new Map(); // jid -> { messages: [], updatedAt }
const hits = new Map(); // jid -> [timestamps]
const queues = new Map(); // jid -> Promise

function getHistory(jid) {
  const h = histories.get(jid);
  if (!h || Date.now() - h.updatedAt > config.historyTtlMs) {
    const fresh = { messages: [], updatedAt: Date.now() };
    histories.set(jid, fresh);
    return fresh;
  }
  return h;
}

function pushHistory(jid, role, content) {
  const h = getHistory(jid);
  h.messages.push({ role, content });
  if (h.messages.length > config.historyLimit) {
    h.messages = h.messages.slice(-config.historyLimit);
  }
  h.updatedAt = Date.now();
}

function rateLimited(jid) {
  const now = Date.now();
  const recent = (hits.get(jid) || []).filter((t) => now - t < 60_000);
  recent.push(now);
  hits.set(jid, recent);
  return recent.length > config.rateLimitPerMin;
}

setInterval(() => {
  const now = Date.now();
  for (const [jid, h] of histories) {
    if (now - h.updatedAt > config.historyTtlMs) histories.delete(jid);
  }
}, 10 * 60 * 1000).unref();

// ---- helpers ----
function extractText(msg) {
  const m = msg.message;
  if (!m) return '';
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    ''
  ).trim();
}

function scheduleRestart(delay = 3000) {
  if (restartTimer) return;
  restartTimer = setTimeout(() => {
    restartTimer = null;
    startWhatsApp().catch((e) => console.error('[WA] restart failed:', e));
  }, delay);
}

async function handleMessage(msg) {
  const jid = msg.key.remoteJid;
  const name = msg.pushName?.trim() || 'there';
  const text = extractText(msg);

  await sock.readMessages([msg.key]).catch(() => {});

  if (!text) {
    await sock.sendMessage(
      jid,
      { text: `Hi ${name}, I can only read text messages for now. Please type your health question. 💜` },
      { quoted: msg }
    );
    return;
  }

  if (isGreeting(text)) {
    await sock.sendMessage(jid, { text: greetingMessage(name) }, { quoted: msg });
    return;
  }

  if (rateLimited(jid)) {
    await sock.sendMessage(jid, { text: 'You are sending messages very fast. Please wait a moment and try again. ⏳' });
    return;
  }

  await sock.sendPresenceUpdate('composing', jid).catch(() => {});

  try {
    pushHistory(jid, 'user', text);
    const reply = await askAI(getHistory(jid).messages);
    pushHistory(jid, 'assistant', reply);
    await sock.sendMessage(jid, { text: reply }, { quoted: msg });
  } catch (err) {
    console.error('[WA] AI error:', err.message);
    // drop the unanswered user message so history stays clean
    getHistory(jid).messages.pop();
    await sock.sendMessage(jid, {
      text: "Sorry, I'm having trouble answering right now. Please try again in a moment. 🙏",
    });
  } finally {
    await sock.sendPresenceUpdate('paused', jid).catch(() => {});
  }
}

// ---- main ----
export async function startWhatsApp() {
  fs.mkdirSync(config.authDir, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(config.authDir);

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    /* fall back to Baileys' bundled version */
  }

  sock = makeWASocket({
    ...(version && { version }),
    auth: state,
    logger,
    browser: Browsers.macOS('Chrome'),
    markOnlineOnConnect: false,
    syncFullHistory: false,
  });

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async ({ connection, lastDisconnect, qr }) => {
    if (qr) {
      wa.qr = await QRCode.toDataURL(qr, { width: 320, margin: 1 });
      wa.status = 'qr';
      wa.user = null;
    }

    if (connection === 'open') {
      wa.status = 'connected';
      wa.qr = null;
      wa.user = sock.user?.id?.split(':')[0]?.split('@')[0] || null;
      console.log('[WA] connected as', wa.user);
    }

    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      wa.user = null;
      wa.qr = null;
      wa.status = 'disconnected';
      console.log('[WA] connection closed, code:', code);

      if (code === DisconnectReason.loggedOut) {
        // Session invalid / user logged out: wipe it and show a fresh QR
        fs.rmSync(config.authDir, { recursive: true, force: true });
        scheduleRestart(1000);
      } else {
        scheduleRestart(3000);
      }
    }
  });

  sock.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    for (const msg of messages) {
      const jid = msg.key.remoteJid;
      if (!jid || msg.key.fromMe || !msg.message) continue;
      if (jid.endsWith('@g.us') || jid === 'status@broadcast' || jid.endsWith('@newsletter')) continue;

      // process each user's messages one at a time
      const prev = queues.get(jid) || Promise.resolve();
      const next = prev
        .then(() => handleMessage(msg))
        .catch((e) => console.error('[WA] handler error:', e));
      queues.set(jid, next);
      next.finally(() => {
        if (queues.get(jid) === next) queues.delete(jid);
      });
    }
  });
}

export async function logoutWhatsApp() {
  try {
    await sock?.logout(); // triggers 'close' with loggedOut -> auth wiped -> new QR
  } catch {
    fs.rmSync(config.authDir, { recursive: true, force: true });
    try { sock?.end(); } catch {}
    scheduleRestart(1000);
  }
}
