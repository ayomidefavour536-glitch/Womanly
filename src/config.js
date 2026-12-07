import 'dotenv/config';

export const config = {
  port: Number(process.env.PORT) || 3000,
  authDir: process.env.AUTH_DIR || './data/auth_info',
  botName: 'Womanly',
  groq: {
    key: process.env.GROQ_API_KEY,
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },
  gemini: {
    key: process.env.GEMINI_API_KEY,
    model: process.env.GEMINI_MODEL || 'gemini-2.5-flash',
  },
  openrouter: {
    key: process.env.OPENROUTER_API_KEY,
    model: process.env.OPENROUTER_MODEL || 'openai/gpt-oss-120b',
  },
  historyLimit: 10, // messages kept per user for context
  historyTtlMs: 30 * 60 * 1000, // forget a chat after 30 min of silence
  rateLimitPerMin: 12,
};
