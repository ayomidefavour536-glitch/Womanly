import { config } from './config.js';
import { SYSTEM_PROMPT } from './prompts.js';

const TIMEOUT_MS = 30_000;

async function postJson(url, headers, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`HTTP ${res.status}: ${text.slice(0, 300)}`);
  }
  return res.json();
}

// Groq and OpenRouter share the OpenAI-compatible format
async function openAiCompatible({ url, key, model, messages, extra = {}, headers = {} }) {
  const data = await postJson(
    url,
    { Authorization: `Bearer ${key}`, ...headers },
    {
      model,
      messages: [{ role: 'system', content: SYSTEM_PROMPT }, ...messages],
      temperature: 0.4,
      max_tokens: 900,
      ...extra,
    }
  );
  const text = data?.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error('Empty response');
  return text;
}

const providers = [
  {
    name: 'Groq',
    enabled: () => !!config.groq.key,
    run: (messages) =>
      openAiCompatible({
        url: 'https://api.groq.com/openai/v1/chat/completions',
        key: config.groq.key,
        model: config.groq.model,
        messages,
        extra: { reasoning_effort: 'low' },
      }),
  },
  {
    name: 'Gemini',
    enabled: () => !!config.gemini.key,
    run: async (messages) => {
      const data = await postJson(
        `https://generativelanguage.googleapis.com/v1beta/models/${config.gemini.model}:generateContent`,
        { 'x-goog-api-key': config.gemini.key },
        {
          systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
          contents: messages.map((m) => ({
            role: m.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: m.content }],
          })),
          generationConfig: { temperature: 0.4, maxOutputTokens: 900 },
        }
      );
      const text = data?.candidates?.[0]?.content?.parts
        ?.map((p) => p.text || '')
        .join('')
        .trim();
      if (!text) throw new Error('Empty response');
      return text;
    },
  },
  {
    name: 'OpenRouter',
    enabled: () => !!config.openrouter.key,
    run: (messages) =>
      openAiCompatible({
        url: 'https://openrouter.ai/api/v1/chat/completions',
        key: config.openrouter.key,
        model: config.openrouter.model,
        messages,
        headers: { 'X-Title': 'Womanly' },
      }),
  },
];

/** Tries Groq first, then Gemini, then OpenRouter. */
export async function askAI(messages) {
  for (const p of providers) {
    if (!p.enabled()) continue;
    try {
      const reply = await p.run(messages);
      console.log(`[AI] answered by ${p.name}`);
      return reply;
    } catch (err) {
      console.warn(`[AI] ${p.name} failed: ${err.message}`);
    }
  }
  throw new Error('All AI providers failed');
}
