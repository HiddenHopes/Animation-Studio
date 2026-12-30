import { loadEnv } from 'vite';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

/**
 * AI keys from .env.local (OPENROUTER_API_KEY, DASHSCOPE_API_KEY, AI_API_KEY) become the Story AI's
 * default keys. Only on the local dev server: a production build would publish them to every visitor.
 */
function aiKeys(command: string, mode: string): Record<string, string> {
  if (command !== 'serve' || mode === 'test') return {};
  const env = loadEnv(mode, process.cwd(), '');
  const pick = (...names: string[]) => names.map((n) => env[n]?.trim()).find(Boolean);
  const keys = {
    openrouter: pick('OPENROUTER_API_KEY', 'VITE_OPENROUTER_API_KEY'),
    dashscope: pick('DASHSCOPE_API_KEY', 'QWEN_API_KEY', 'VITE_DASHSCOPE_API_KEY'),
    custom: pick('AI_API_KEY', 'VITE_AI_API_KEY'),
  };
  return Object.fromEntries(Object.entries(keys).filter((e): e is [string, string] => !!e[1]));
}

/**
 * "Cross-origin isolation" lets the voice model use several CPU cores at once (it needs SharedArrayBuffer),
 * which makes recording voices several times faster. "credentialless" still lets the page fetch the model
 * and talk to AI services on other sites. Whatever hosts the built app should send the same two headers.
 */
const ISOLATION_HEADERS = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'credentialless',
};

export default defineConfig(({ command, mode }) => ({
  plugins: [react()],
  server: { headers: ISOLATION_HEADERS },
  preview: { headers: ISOLATION_HEADERS },
  define: { __AI_ENV_KEYS__: JSON.stringify(aiKeys(command, mode)) },
  // The TTS worker imports a library that splits into several chunks, which needs ES module workers.
  worker: { format: 'es' },
  test: {
    include: ['src/**/*.test.ts'],
  },
}));
