/** AI service keys from .env.local, filled in by the dev server (see vite.config.ts); empty in builds. */
declare const __AI_ENV_KEYS__: Partial<Record<'openrouter' | 'dashscope' | 'custom', string>>;
