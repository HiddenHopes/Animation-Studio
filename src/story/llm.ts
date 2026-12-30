import type { ChatMessage } from './prompt';

/** Services that speak the OpenAI chat-completions protocol, which Qwen and most others offer. */
export type ProviderId = 'dashscope' | 'openrouter' | 'custom';

export interface Provider {
  id: ProviderId;
  label: string;
  baseUrl: string;
  model: string;
  needsKey: boolean;
  keyUrl?: string;
  note: string;
}

export const PROVIDERS: Provider[] = [
  {
    id: 'openrouter',
    label: 'OpenRouter – free models',
    baseUrl: 'https://openrouter.ai/api/v1',
    model: '',
    needsKey: true,
    keyUrl: 'https://openrouter.ai/keys',
    note: 'Free account. Models ending in “:free” cost nothing but are rate-limited, and the list changes over time.',
  },
  {
    id: 'dashscope',
    label: 'Qwen – Alibaba Model Studio',
    baseUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1',
    model: 'qwen-plus',
    needsKey: true,
    keyUrl: 'https://modelstudio.console.alibabacloud.com/',
    note: 'New accounts get a free trial credit (Singapore region). Create an API key in Model Studio.',
  },
  {
    id: 'custom',
    label: 'Other (OpenAI-compatible, e.g. Ollama)',
    baseUrl: 'http://localhost:11434/v1',
    model: 'qwen3:8b',
    needsKey: false,
    note: 'For a model on your own PC with Ollama: install it, run “ollama pull qwen3:8b”, and keep it running.',
  },
];

export const getProvider = (id: ProviderId) => PROVIDERS.find((p) => p.id === id) ?? PROVIDERS[0];

export interface AiSettings {
  provider: ProviderId;
  baseUrl: string;
  model: string;
  /** API keys per provider. Kept only in this browser, never in project files. */
  keys: Partial<Record<ProviderId, string>>;
}

const STORAGE_KEY = 'animation-studio-ai';

export function providerSettings(id: ProviderId, keys: AiSettings['keys'] = {}): AiSettings {
  const p = getProvider(id);
  return { provider: p.id, baseUrl: p.baseUrl, model: p.model, keys };
}

export function loadAiSettings(): AiSettings {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as Partial<AiSettings> | null;
    if (saved?.provider) return { ...providerSettings(saved.provider), ...saved, keys: saved.keys ?? {} };
  } catch {
    // Unreadable settings: start again from the defaults.
  }
  return providerSettings('openrouter');
}

export function saveAiSettings(settings: AiSettings) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Storage full or blocked: the settings still work until the page is closed.
  }
}

const ENV_KEYS: Partial<Record<ProviderId, string>> = typeof __AI_ENV_KEYS__ !== 'undefined' ? __AI_ENV_KEYS__ : {};

/** The key for a service from .env.local, if the dev server provided one. */
export function envKey(provider: ProviderId): string | undefined {
  return ENV_KEYS[provider]?.trim() || undefined;
}

/** The key to use: one typed in the app wins, else the one from .env.local. */
export function apiKey(settings: AiSettings): string | undefined {
  return settings.keys[settings.provider]?.trim() || envKey(settings.provider);
}

/** What is still missing before a request can be sent, if anything. */
export function missingSetting(settings: AiSettings): string | null {
  if (!settings.baseUrl.trim()) return 'Enter the service address in AI settings.';
  if (!settings.model.trim()) return 'Choose a model in AI settings.';
  if (getProvider(settings.provider).needsKey && !apiKey(settings)) {
    return 'Paste your API key in AI settings (or put it in .env.local).';
  }
  return null;
}

export class AiError extends Error {
  /** True when another model might succeed where this one failed (busy, out of quota, no answer). */
  constructor(
    message: string,
    readonly tryAnother = false,
    /** The model was busy or out of free quota (HTTP 429 or 402). */
    readonly busy = false,
  ) {
    super(message);
  }
}

const endpoint = (settings: AiSettings, path: string) => `${settings.baseUrl.trim().replace(/\/+$/, '')}${path}`;

function headers(settings: AiSettings): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json' };
  const key = apiKey(settings);
  if (key) h.Authorization = `Bearer ${key}`;
  if (settings.provider === 'openrouter') h['X-Title'] = 'Animation Studio';
  return h;
}

async function request(settings: AiSettings, path: string, init: RequestInit): Promise<Response> {
  const url = endpoint(settings, path);
  let response: Response;
  try {
    response = await fetch(url, { ...init, headers: headers(settings) });
  } catch (error) {
    if (init.signal?.aborted) throw error;
    let host = url;
    try {
      host = new URL(url).host;
    } catch {
      throw new AiError('The service address is not a valid web address.');
    }
    throw new AiError(
      `Could not reach ${host}. Check your internet connection (or that the local server is running). ` +
        'If it still fails, this service may not accept requests from a web page.',
    );
  }
  if (!response.ok) {
    const auth = response.status === 401 || response.status === 403;
    // Anything but a refused key can be one model's own problem (busy, gone, or a model that cannot
    // write plain text and rejects the request with a 400), so another model is worth a try.
    const busy = response.status === 429 || response.status === 402;
    throw new AiError(await describeError(response, settings), !auth, busy);
  }
  return response;
}

async function describeError(response: Response, settings: AiSettings): Promise<string> {
  let detail = '';
  try {
    const body = (await response.json()) as { error?: { message?: string } | string; message?: string };
    detail = (typeof body.error === 'string' ? body.error : body.error?.message) ?? body.message ?? '';
  } catch {
    // Not JSON; the status says enough.
  }
  const suffix = detail ? ` (${detail})` : '';
  switch (response.status) {
    case 401:
    case 403:
      return `The API key was not accepted${suffix}.`;
    case 402:
    case 429:
      return `The service is busy or the free quota is used up${suffix}. Wait a minute, or pick another model.`;
    case 404:
      return `Model “${settings.model}” or the service address was not found${suffix}.`;
    default:
      return `The AI service answered with an error ${response.status}${suffix}.`;
  }
}

/** Splits a server-sent-events stream into the JSON objects of its "data:" lines. */
export function sseReader(onData: (data: unknown) => void): (chunk: string) => void {
  let buffer = '';
  return (chunk) => {
    buffer += chunk;
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (!data || data === '[DONE]') continue;
      try {
        onData(JSON.parse(data));
      } catch {
        // A keep-alive or malformed event; skip it.
      }
    }
  };
}

interface Completion {
  model?: string;
  choices?: {
    delta?: { content?: string | null; reasoning?: string | null };
    message?: { content?: string | null; reasoning?: string | null };
    finish_reason?: string | null;
  }[];
  error?: { message?: string } | string;
}

/** OpenRouter's router that sends a request to whichever free model is available. */
export const OPENROUTER_FREE_ROUTER = 'openrouter/free';

/** The request body; on OpenRouter, hidden "thinking" is kept short. */
export function chatBody(settings: AiSettings, messages: ChatMessage[]) {
  const body: Record<string, unknown> = {
    model: settings.model.trim(),
    messages,
    stream: true,
    temperature: 0.9,
    max_tokens: 8000,
  };
  // Thinking models can spend the whole answer on reasoning and return no script.
  if (settings.provider === 'openrouter') body.reasoning = { effort: 'low', exclude: true };
  return body;
}

export interface ChatResult {
  text: string;
  /** The model that answered, which can differ from the chosen one after a fallback. */
  model: string;
  /** The answer reached the length limit and stopped before its end. */
  cutOff?: boolean;
}

/** How long a model may take before its answer starts, and how long it may then go quiet, in ms. */
export const AI_WAIT = { first: 120_000, quiet: 60_000 };

/** Sends a chat and streams the answer's text to onText as it arrives; resolves with the whole answer. */
export async function streamChat(
  settings: AiSettings,
  messages: ChatMessage[],
  { signal, onText }: { signal?: AbortSignal; onText(chunk: string): void },
): Promise<ChatResult> {
  // Free models sometimes stop answering without closing the connection: after a while with nothing
  // coming, this attempt is given up (and the next model tried), unless the user stopped it.
  const attempt = new AbortController();
  const stop = () => attempt.abort();
  signal?.addEventListener('abort', stop);
  if (signal?.aborted) attempt.abort();
  let stalled = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wait = (ms: number) => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      stalled = true;
      attempt.abort();
    }, ms);
  };
  const name = settings.model.trim();
  const gaveUp = () => new AiError(`${name} stopped answering.`, true);
  try {
    wait(AI_WAIT.first);
    return await readChat(settings, messages, attempt.signal, onText, () => wait(AI_WAIT.quiet));
  } catch (error) {
    if (signal?.aborted) throw error;
    if (stalled) throw gaveUp();
    if (error instanceof AiError) throw error;
    // The connection dropped part way: another model may well manage.
    throw new AiError(`The connection to ${name} was lost (${error instanceof Error ? error.message : String(error)}).`, true);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
  }
}

async function readChat(
  settings: AiSettings,
  messages: ChatMessage[],
  signal: AbortSignal,
  onText: (chunk: string) => void,
  alive: () => void,
): Promise<ChatResult> {
  const response = await request(settings, '/chat/completions', {
    method: 'POST',
    signal,
    body: JSON.stringify(chatBody(settings, messages)),
  });
  alive();

  let text = '';
  let model = settings.model.trim();
  let thought = false;
  let finish: string | null | undefined;
  let failure: string | undefined;
  const take = (json: unknown) => {
    const c = json as Completion;
    if (c.error) failure = typeof c.error === 'string' ? c.error : (c.error.message ?? 'unknown error');
    if (c.model) model = c.model;
    const choice = c.choices?.[0];
    if (choice?.finish_reason) finish = choice.finish_reason;
    if (choice?.delta?.reasoning || choice?.message?.reasoning) thought = true;
    const piece = choice?.delta?.content ?? choice?.message?.content ?? '';
    if (piece) {
      text += piece;
      onText(piece);
    }
  };

  if (!(response.headers.get('content-type') ?? '').includes('event-stream')) {
    // Some servers ignore "stream" and answer in one piece.
    take(await response.json());
  } else if (response.body) {
    const feed = sseReader(take);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      // Anything at all (keep-alive comments included) shows the model is still at work.
      alive();
      feed(value);
    }
    feed('\n');
  }

  if (failure) throw new AiError(`${model} stopped with an error: ${failure}`, true);
  if (!text.trim()) {
    throw new AiError(
      thought || finish === 'length'
        ? `${model} used its whole answer on thinking and wrote no script.`
        : `${model} sent back an empty answer.`,
      true,
    );
  }
  return { text, model, ...(finish === 'length' && { cutOff: true }) };
}

/**
 * Tries each model in turn until one writes an answer. Free models are often busy, so a story is not
 * lost because the first choice is. onTry is called before each attempt (to reset partial text).
 */
export async function chatWithFallback(
  settings: AiSettings,
  messages: ChatMessage[],
  models: string[],
  { signal, onText, onTry }: { signal?: AbortSignal; onText(chunk: string): void; onTry(model: string, attempt: number): void },
): Promise<ChatResult> {
  const errors: AiError[] = [];
  for (const [i, model] of models.entries()) {
    onTry(model, i);
    try {
      return await streamChat({ ...settings, model }, messages, { signal, onText });
    } catch (error) {
      if (signal?.aborted || !(error instanceof AiError) || !error.tryAnother) throw error;
      if (error.busy) busyAt.set(model, Date.now());
      errors.push(error);
    }
  }
  if (errors.length === 1) throw new AiError(`${errors[0].message} Wait a minute, or pick another model.`);
  throw new AiError(
    `None of the ${errors.length} models I tried could write the script right now (last: ${errors.at(-1)?.message}). ` +
      'Free models get busy; wait a minute and try again.',
  );
}

/** Models with fewer parameters than this (in billions) are too small to write a usable script. */
const MIN_BILLIONS = 7;

/** "liquid/lfm-3-1.7b" → true. Names without a size are given the benefit of the doubt. */
export function isTinyModel(id: string): boolean {
  const size = /(\d+(?:\.\d+)?)b(?![a-z])/i.exec(id.split('/').pop() ?? id);
  return !!size && parseFloat(size[1]) < MIN_BILLIONS;
}

/** When each model last answered "busy", so the next story tries it last. */
const busyAt = new Map<string, number>();
const BUSY_FOR_MS = 10 * 60_000;

export function recentlyBusy(model: string, now = Date.now()): boolean {
  const at = busyAt.get(model);
  return at !== undefined && now - at < BUSY_FOR_MS;
}

/** Forgets which models were busy (for tests). */
export function forgetBusy() {
  busyAt.clear();
}

/**
 * The chosen model, then up to `extra` other good free models to fall back on (OpenRouter only), the
 * ones that were busy a moment ago last, and finally OpenRouter's router, which picks any free model
 * that is up. A busy model refuses in under a second, so a long list costs little.
 */
export function fallbackModels(chosen: string, models: ModelInfo[], extra = 8): string[] {
  const good = models.filter((m) => m.free && m.id !== chosen && m.id !== OPENROUTER_FREE_ROUTER && !isTinyModel(m.id));
  const others = [...good.filter((m) => !recentlyBusy(m.id)), ...good.filter((m) => recentlyBusy(m.id))]
    .slice(0, extra)
    .map((m) => m.id);
  const router = chosen !== OPENROUTER_FREE_ROUTER && models.some((m) => m.id === OPENROUTER_FREE_ROUTER) ? [OPENROUTER_FREE_ROUTER] : [];
  return [chosen, ...others, ...router];
}

export interface ModelInfo {
  id: string;
  free: boolean;
}

interface ListedModel {
  id: string;
  pricing?: { prompt?: string; completion?: string };
  architecture?: { output_modalities?: string[] };
}

/** The models the service offers; free ones (and Qwen among them) first. */
export async function listModels(settings: AiSettings, signal?: AbortSignal): Promise<ModelInfo[]> {
  const response = await request(settings, '/models', { signal });
  const body = (await response.json()) as { data?: ListedModel[]; models?: { name: string }[] };
  const listed: ListedModel[] = body.data ?? body.models?.map((m) => ({ id: m.name })) ?? [];
  // Leave out music and image generators, and "~…-latest" aliases that duplicate other entries.
  const writers = listed.filter(
    (m) => !m.id.startsWith('~') && (m.architecture?.output_modalities ?? ['text']).every((o) => o === 'text'),
  );
  const models: ModelInfo[] = writers.map((m) => {
    const pricing = m.pricing;
    return {
      id: m.id,
      free: m.id.endsWith(':free') || (Number(pricing?.prompt) === 0 && Number(pricing?.completion) === 0 && !!pricing),
    };
  });
  return models.sort((a, b) => rank(a) - rank(b) || b.id.localeCompare(a.id));
}

/** Families that write good dialogue, best first; others follow. */
const PREFERRED = [/qwen/i, /gemma/i, /glm/i, /llama/i, /mistral|deepseek/i, /nemotron/i];

function rank(m: ModelInfo): number {
  // The free router picks a different, sometimes tiny, model each time: never a first choice.
  if (m.id === OPENROUTER_FREE_ROUTER) return 50;
  const family = PREFERRED.findIndex((re) => re.test(m.id));
  return (m.free ? 0 : 100) + (isTinyModel(m.id) ? 20 : 0) + (family < 0 ? PREFERRED.length : family);
}
