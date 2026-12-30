import { useEffect, useRef, useState } from 'react';
import {
  AiError,
  PROVIDERS,
  chatWithFallback,
  envKey,
  fallbackModels,
  getProvider,
  isTinyModel,
  listModels,
  loadAiSettings,
  missingSetting,
  providerSettings,
  saveAiSettings,
  type AiSettings,
  type ModelInfo,
  type ProviderId,
} from '../story/llm';
import {
  CUSTOM_LENGTH_RANGE,
  STORY_LENGTHS,
  cleanScript,
  externalFixPrompt,
  externalPrompt,
  projectForStory,
  repairMessages,
  scriptIssues,
  storyMessages,
  type CleanNotes,
  type StoryLength,
  type VideoKind,
  type StoryLengthChoice,
} from '../story/prompt';
import { holdUndoStep, releaseUndoStep, useEditor } from '../store';
import { useLibrary } from '../library';

type Status =
  | { state: 'idle' }
  | { state: 'writing'; model: string; attempt: number; fixing?: number }
  /** `fixed`: how many problems the AI corrected in a second pass; `left`: how many remain. */
  | { state: 'done'; model: string; fixed?: number; left?: number }
  | { state: 'error'; message: string };

function AiSettingsForm({ settings, onChange }: { settings: AiSettings; onChange(s: AiSettings): void }) {
  const provider = getProvider(settings.provider);
  const [models, setModels] = useState<ModelInfo[]>([]);
  const [listing, setListing] = useState<string | null>(null);

  const findModels = async (current: AiSettings) => {
    setListing('Looking for models…');
    try {
      const found = await listModels(current);
      setModels(found);
      const free = found.filter((m) => m.free);
      const keep = free.some((m) => m.id === current.model) && !isTinyModel(current.model);
      if (current.provider === 'openrouter' && !keep && free.length) {
        onChange({ ...current, model: free[0].id });
      }
      const qwen = free.filter((m) => /qwen/i.test(m.id)).length;
      setListing(
        free.length
          ? `${free.length} free model(s) right now${qwen ? `, ${qwen} of them Qwen` : ', none of them Qwen'}.`
          : `${found.length} model(s) found${current.provider === 'openrouter' ? ', none free right now' : ''}.`,
      );
    } catch (error) {
      setListing(error instanceof AiError ? error.message : 'This service does not list its models; type a model name.');
    }
  };

  // OpenRouter's free list changes, so pick a current free model when none is chosen yet.
  useEffect(() => {
    if (settings.provider === 'openrouter' && (!settings.model || isTinyModel(settings.model))) void findModels(settings);
    // Only on opening the settings.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const chooseProvider = (id: ProviderId) => {
    const next = providerSettings(id, settings.keys);
    onChange(next);
    setModels([]);
    setListing(null);
    if (id === 'openrouter') void findModels(next);
  };

  return (
    <div className="ai-settings">
      <label>
        AI service
        <select value={settings.provider} onChange={(e) => chooseProvider(e.target.value as ProviderId)}>
          {PROVIDERS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <p className="hint">
        {provider.note}{' '}
        {provider.keyUrl && (
          <a href={provider.keyUrl} target="_blank" rel="noreferrer">
            Get a key
          </a>
        )}
      </p>
      {provider.needsKey && (
        <label>
          API key
          <input
            type="password"
            autoComplete="off"
            value={settings.keys[settings.provider] ?? ''}
            placeholder={envKey(settings.provider) ? 'Using the key from .env.local' : 'Paste your key'}
            onChange={(e) => onChange({ ...settings, keys: { ...settings.keys, [settings.provider]: e.target.value } })}
          />
        </label>
      )}
      <label>
        Model
        <span className="model-row">
          <input
            list="ai-models"
            value={settings.model}
            placeholder="Model name"
            onChange={(e) => onChange({ ...settings, model: e.target.value })}
          />
          <button onClick={() => void findModels(settings)}>
            {settings.provider === 'openrouter' ? 'Find free models' : 'List models'}
          </button>
        </span>
        <datalist id="ai-models">
          {models.map((m) => (
            <option key={m.id} value={m.id}>
              {m.free ? 'free' : ''}
            </option>
          ))}
        </datalist>
      </label>
      {listing && <p className="hint">{listing}</p>}
      {isTinyModel(settings.model) && (
        <p className="error">This model is very small and often fails to write a script. Pick a bigger one.</p>
      )}
      <label>
        Address
        <input value={settings.baseUrl} onChange={(e) => onChange({ ...settings, baseUrl: e.target.value })} />
      </label>
      <p className="hint">
        {envKey(settings.provider)
          ? 'A key from .env.local is used unless you type another here. '
          : 'Tip: put the key in .env.local (e.g. OPENROUTER_API_KEY=…) to have it filled in for you. '}
        A key typed here is saved only in this browser. Keys are sent only to the service above.
      </p>
    </div>
  );
}

/**
 * "Write with AI": a short idea goes to a language model, which writes the whole script. The answer
 * streams into the script box as it is written, so it can be read, edited and then built as usual.
 */
export function StoryPanel({
  idea,
  onIdea,
  scriptText,
  onScript,
  onBusy,
}: {
  idea: string;
  onIdea(idea: string): void;
  scriptText: string;
  onScript(text: string): void;
  onBusy(busy: boolean): void;
}) {
  const [settings, setSettings] = useState(loadAiSettings);
  const scene = useEditor((s) => s.project.scene);
  const characters = scene.entities.filter((e) => e.kind === 'character').map((e) => e.name);
  const [showSettings, setShowSettings] = useState(() => missingSetting(loadAiSettings()) !== null);
  const [length, setLength] = useState<StoryLength | 'custom'>('short');
  const [customSeconds, setCustomSeconds] = useState(90);
  const lengthChoice: StoryLengthChoice = length === 'custom' ? { seconds: customSeconds } : length;
  const [otherAi, setOtherAi] = useState(false);
  const [useCast, setUseCast] = useState(true);
  const [useMine, setUseMine] = useState(true);
  const mine = useLibrary();
  const [narrator, setNarrator] = useState(true);
  const [animalsTalk, setAnimalsTalk] = useState(false);
  // What kind of video: a story with characters (maybe with a few graphics), or motion graphics only.
  const [kind, setKind] = useState<VideoKind>(() => (localStorage.getItem('animation-studio-video-kind') === 'graphics' ? 'graphics' : 'story'));
  const [withGraphics, setWithGraphics] = useState(() => localStorage.getItem('animation-studio-story-graphics') === '1');
  const chooseKind = (next: VideoKind) => {
    setKind(next);
    localStorage.setItem('animation-studio-video-kind', next);
  };
  const graphicsOnly = kind === 'graphics';
  // A graphics video may have characters (3D or the user's own 2D drawings) presenting in front of it.
  const [presenters, setPresenters] = useState(() => localStorage.getItem('animation-studio-graphics-presenters') === '1');
  const castOffered = !graphicsOnly || presenters;
  const [status, setStatus] = useState<Status>({ state: 'idle' });
  const [before, setBefore] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  const writing = status.state === 'writing';

  useEffect(() => () => abort.current?.abort(), []);

  const changeSettings = (next: AiSettings) => {
    setSettings(next);
    saveAiSettings(next);
  };

  /** The AI is told everything the app can show, plus who and what is in this project. */
  const buildMessages = () => {
    const project = projectForStory(scene);
    if (graphicsOnly) {
      return storyMessages({
        kind,
        idea,
        length: lengthChoice,
        narrator,
        presenters,
        characters: presenters && useCast ? project.characters : [],
        imported: presenters && useMine ? project.imported : [],
      });
    }
    return storyMessages({
      idea,
      length: lengthChoice,
      narrator,
      animalsTalk,
      characters: useCast ? project.characters : [],
      imported: useMine ? project.imported : [],
      setting: project.setting,
      graphics: withGraphics,
    });
  };

  const write = async () => {
    const missing = missingSetting(settings);
    if (missing) {
      setShowSettings(true);
      setStatus({ state: 'error', message: missing });
      return;
    }
    const controller = new AbortController();
    abort.current = controller;
    setBefore(scriptText);
    // Everything the AI writes, repairs included, is undone in one step.
    holdUndoStep('script');
    const chosen = settings.model.trim();
    setStatus({ state: 'writing', model: chosen, attempt: 0 });
    onBusy(true);
    let raw = '';
    // The script box follows the answer as it streams in, a few times a second (tidying it each time
    // is work that grows with the answer).
    let shownAt = 0;
    let showTimer: ReturnType<typeof setTimeout> | undefined;
    const showSoon = () => {
      if (showTimer) return;
      showTimer = setTimeout(() => {
        showTimer = undefined;
        shownAt = performance.now();
        onScript(cleanScript(raw));
      }, Math.max(0, 250 - (performance.now() - shownAt)));
    };
    const stopShowing = () => {
      clearTimeout(showTimer);
      showTimer = undefined;
    };
    try {
      // Free OpenRouter models are often busy: line up a few good free ones to fall back on.
      let models = [chosen];
      if (settings.provider === 'openrouter') {
        const listed = await listModels(settings, controller.signal).catch(() => []);
        models = fallbackModels(chosen, listed);
      }
      const messages = buildMessages();
      const result = await chatWithFallback(settings, messages, models, {
        signal: controller.signal,
        onTry: (model, attempt) => {
          stopShowing();
          raw = '';
          if (attempt > 0) onScript(scriptText);
          setStatus({ state: 'writing', model, attempt });
        },
        onText: (chunk) => {
          raw += chunk;
          showSoon();
        },
      });
      stopShowing();
      const notes: CleanNotes = { dropped: [], commented: [] };
      let script = cleanScript(raw, notes);
      onScript(script);
      // An answer that hit the length limit lost its ending: the repair round asks for a shorter one.
      const CUT_OFF = 'The script stopped before its end because the answer was too long. Write the whole story again a little shorter, so it reaches its ending.';
      let issues = [...(result.cutOff ? [CUT_OFF] : []), ...scriptIssues(script, notes, scene.world)];
      let fixed: number | undefined;
      if (issues.length) {
        // One round of self-repair: the AI is shown what the app could not use and rewrites the script.
        setStatus({ state: 'writing', model: result.model, attempt: 0, fixing: issues.length });
        const first = raw;
        raw = '';
        try {
          const second = await chatWithFallback(settings, repairMessages(messages, first, issues), [result.model], {
            signal: controller.signal,
            onTry: () => {
              raw = '';
            },
            onText: (chunk) => {
              raw += chunk;
              showSoon();
            },
          });
          stopShowing();
          const again: CleanNotes = { dropped: [], commented: [] };
          const repaired = cleanScript(raw, again);
          const left = [...(second.cutOff ? [CUT_OFF] : []), ...scriptIssues(repaired, again, scene.world)];
          // Keep whichever version has fewer problems.
          if (repaired.trim() && left.length < issues.length) {
            fixed = issues.length - left.length;
            script = repaired;
            issues = left;
          }
        } catch (error) {
          if (controller.signal.aborted) throw error;
        }
        stopShowing();
        onScript(script);
      }
      setStatus({ state: 'done', model: result.model, fixed, left: issues.length });
    } catch (error) {
      if (controller.signal.aborted) setStatus({ state: 'idle' });
      else setStatus({ state: 'error', message: error instanceof Error ? error.message : String(error) });
    } finally {
      stopShowing();
      releaseUndoStep();
      abort.current = null;
      onBusy(false);
    }
  };

  const undo = () => {
    if (before === null) return;
    onScript(before);
    setBefore(null);
  };

  return (
    <section className="story-panel">
      <textarea
        rows={3}
        value={idea}
        disabled={writing}
        placeholder={
          graphicsOnly
            ? 'Say what the video is about, e.g. “A 1-minute promo for our new coffee shop: fresh beans, cosy seats, open late.”'
            : 'Tell the story in a sentence or two, e.g. “A shy robot wants to join the school dance, and her best friend helps her.”'
        }
        onChange={(e) => onIdea(e.target.value)}
      />
      <div className="story-options">
        <select value={kind} disabled={writing} title="What kind of video the AI writes" onChange={(e) => chooseKind(e.target.value as VideoKind)}>
          <option value="story">Story with characters</option>
          <option value="graphics">Motion graphics video</option>
        </select>
        <select
          value={length}
          disabled={writing}
          title="How long the finished video should be"
          onChange={(e) => setLength(e.target.value as StoryLength | 'custom')}
        >
          {(Object.keys(STORY_LENGTHS) as StoryLength[]).map((l) => (
            <option key={l} value={l}>
              {STORY_LENGTHS[l].label}
            </option>
          ))}
          <option value="custom">Custom length…</option>
        </select>
        {length === 'custom' && <CustomLength seconds={customSeconds} disabled={writing} onChange={setCustomSeconds} />}
        <label className="inline">
          <input type="checkbox" checked={narrator} disabled={writing} onChange={(e) => setNarrator(e.target.checked)} />
          Narrator
        </label>
        {!graphicsOnly && (
          <label className="inline" title="Titles, name tags, stickers, comic bubbles and confetti over the picture">
            <input
              type="checkbox"
              checked={withGraphics}
              disabled={writing}
              onChange={(e) => {
                setWithGraphics(e.target.checked);
                localStorage.setItem('animation-studio-story-graphics', e.target.checked ? '1' : '0');
              }}
            />
            Add graphics
          </label>
        )}
        {graphicsOnly && (
          <label className="inline" title="Characters (3D, or your own 2D drawings) who stand and talk in front of the graphics">
            <input
              type="checkbox"
              checked={presenters}
              disabled={writing}
              onChange={(e) => {
                setPresenters(e.target.checked);
                localStorage.setItem('animation-studio-graphics-presenters', e.target.checked ? '1' : '0');
              }}
            />
            With characters
          </label>
        )}
        {!graphicsOnly && (
          <label className="inline" title="Off: animals only make their own sounds (a bark, a moo) and the people and the narrator tell the story.">
            <input type="checkbox" checked={animalsTalk} disabled={writing} onChange={(e) => setAnimalsTalk(e.target.checked)} />
            Animals can talk
          </label>
        )}
        {castOffered && characters.length > 0 && (
          <label className="inline" title={characters.join(', ')}>
            <input type="checkbox" checked={useCast} disabled={writing} onChange={(e) => setUseCast(e.target.checked)} />
            Use {characters.length === 1 ? characters[0] : 'the characters in the scene'}
          </label>
        )}
        {castOffered && mine.length > 0 && (
          <label className="inline" title={`The AI may cast your imported characters: ${mine.map((m) => m.name).join(', ')}`}>
            <input type="checkbox" checked={useMine} disabled={writing} onChange={(e) => setUseMine(e.target.checked)} />
            Offer my characters
          </label>
        )}
        <span className="spacer" />
        <button
          className="link"
          title="Write the script in ChatGPT, Gemini, Claude or any other AI chat, then paste it back here"
          onClick={() => setOtherAi((o) => !o)}
        >
          Use another AI app {otherAi ? '▴' : '▾'}
        </button>
        <button className="link" onClick={() => setShowSettings((s) => !s)}>
          AI settings {showSettings ? '▴' : '▾'}
        </button>
        {before !== null && !writing && (
          <button onClick={undo} title="Put back the script you had before the AI wrote this one">
            Restore previous script
          </button>
        )}
        {writing ? (
          <button onClick={() => abort.current?.abort()}>Stop</button>
        ) : (
          <button className="primary" disabled={!idea.trim()} onClick={() => void write()}>
            {scriptText.trim() ? 'Rewrite script' : 'Write script'}
          </button>
        )}
      </div>
      {otherAi && (
        <OtherAiApp
          idea={idea}
          prompt={() => externalPrompt(buildMessages())}
          world={scene.world}
          onScript={(text) => {
            setBefore(scriptText);
            onScript(text);
          }}
        />
      )}
      {showSettings && <AiSettingsForm settings={settings} onChange={changeSettings} />}
      {status.state === 'writing' && (
        <p className="hint">
          {status.attempt > 0 && `${status.attempt} model${status.attempt > 1 ? 's were' : ' was'} busy, so trying another. `}
          {status.fixing
            ? `Fixing ${status.fixing} problem${status.fixing > 1 ? 's' : ''} the app found… ${status.model} is rewriting the script.`
            : `Writing with ${status.model}… free models can take a minute or two to start; you can read along below.`}
        </p>
      )}
      {status.state === 'done' && (
        <p className="hint">
          Written by {status.model}
          {status.model !== settings.model.trim() ? ` because ${settings.model} was busy` : ''}
          {status.fixed ? `, which then fixed ${status.fixed} problem${status.fixed > 1 ? 's' : ''} the app found` : ''}.
          {status.left ? ` ${status.left} small problem${status.left > 1 ? 's are' : ' is'} left; building will list them.` : ''} Read it
          through, change anything you like, then build the scene.
        </p>
      )}
      {status.state === 'error' && <p className="error">{status.message}</p>}
    </section>
  );
}

/** Minutes and seconds for a custom video length; kept within 15 s to 10 min once the field is left. */
function CustomLength({ seconds, disabled, onChange }: { seconds: number; disabled: boolean; onChange(seconds: number): void }) {
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  const whole = (text: string) => Math.max(0, Math.floor(Number(text) || 0));
  const settle = () => onChange(Math.min(Math.max(seconds, CUSTOM_LENGTH_RANGE.min), CUSTOM_LENGTH_RANGE.max));
  return (
    <span className="custom-length" title="From 15 seconds to 10 minutes">
      <input
        type="number"
        min={0}
        max={10}
        value={minutes}
        disabled={disabled}
        aria-label="Minutes"
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(Math.min(whole(e.target.value), 10) * 60 + rest)}
        onBlur={settle}
      />
      min
      <input
        type="number"
        min={0}
        max={59}
        step={5}
        value={rest}
        disabled={disabled}
        aria-label="Seconds"
        onFocus={(e) => e.target.select()}
        onChange={(e) => onChange(minutes * 60 + Math.min(whole(e.target.value), 59))}
        onBlur={settle}
      />
      s
    </span>
  );
}

function download(text: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/plain' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/**
 * Writing the script in another AI app: copy a prompt that explains the whole script format (with this
 * app's places, props and moves), paste it there, then paste the reply back. The reply is tidied as the
 * built-in AI's is, and anything the app cannot use is listed, with a follow-up to send back.
 */
function OtherAiApp({ idea, prompt, world, onScript }: { idea: string; prompt(): string; world?: string; onScript(text: string): void }) {
  const [reply, setReply] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [issues, setIssues] = useState<string[]>([]);

  const copy = async (text: string, what: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setNote(`${what} copied. Paste it into the other AI app.`);
    } catch {
      download(text, 'animation-script-prompt.txt');
      setNote('Copying was blocked, so the prompt was saved as a text file instead.');
    }
  };

  const use = () => {
    const notes: CleanNotes = { dropped: [], commented: [] };
    const script = cleanScript(reply, notes);
    if (!script.trim()) {
      setNote('That does not look like a script. Paste the whole reply from the other AI app.');
      setIssues([]);
      return;
    }
    onScript(script);
    const found = scriptIssues(script, notes, world);
    setIssues(found);
    setNote(
      found.length
        ? `The script is in the box below. The app could not use ${found.length} part${found.length > 1 ? 's' : ''}: copy the fix-up request, send it to the other AI, and paste its new reply here.`
        : 'The script is in the box below. Read it through, then build the scene.',
    );
  };

  return (
    <div className="other-ai">
      <ol>
        <li>
          Write your story idea above and pick the length, then{' '}
          <button disabled={!idea.trim()} onClick={() => void copy(prompt(), 'The prompt was')}>
            Copy prompt
          </button>{' '}
          <button disabled={!idea.trim()} onClick={() => download(prompt(), 'animation-script-prompt.txt')}>
            Save as .txt
          </button>
          {!idea.trim() && <span className="hint"> (write the idea first)</span>}
        </li>
        <li>Paste it into ChatGPT, Gemini, Claude, Copilot or any other AI chat and send it.</li>
        <li>
          Copy the AI's whole reply and paste it here:
          <textarea
            rows={4}
            value={reply}
            placeholder={'Title: …\nCast: …\nScene: …'}
            onChange={(e) => setReply(e.target.value)}
          />
          <button className="primary" disabled={!reply.trim()} onClick={use}>
            Use this script
          </button>
          {issues.length > 0 && (
            <button onClick={() => void copy(externalFixPrompt(issues), 'The fix-up request was')}>Copy fix-up request</button>
          )}
        </li>
      </ol>
      {note && <p className="hint">{note}</p>}
      {issues.length > 0 && (
        <ul className="issues">
          {issues.map((issue) => (
            <li key={issue}>{issue}</li>
          ))}
        </ul>
      )}
    </div>
  );
}
