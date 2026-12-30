import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from './dialogFocus';
import { audioEngine } from '../audio/engine';
import { DEFAULT_VOICE, SPEEDS, TTS_VOICES, subscribeTts, synthesize, ttsStatusText, type TtsStatus } from '../audio/tts';
import { prepareVoice } from '../audio/voice';
import { DIALOGUE, type DialogueCategory } from '../dialogue/library';
import { getMotion } from '../engine/motions';
import type { CharacterEntity } from '../engine/types';
import { useEditor } from '../store';
import { EXPRESSION_LABELS } from './labels';

const TOTAL_LINES = DIALOGUE.reduce((n, c) => n + c.lines.length, 0);


export function DialogueLibrary({ entity, onClose }: { entity: CharacterEntity; onClose(): void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>();
  const [categoryId, setCategoryId] = useState(DIALOGUE[0].id);
  const [search, setSearch] = useState('');
  const [text, setText] = useState('');
  const [lineCategory, setLineCategory] = useState<DialogueCategory | null>(null);
  const [voice, setVoice] = useState(entity.ttsVoice ?? DEFAULT_VOICE);
  const [speed, setSpeed] = useState(1);
  const [withMotion, setWithMotion] = useState(true);
  const [withExpression, setWithExpression] = useState(true);
  const [status, setStatus] = useState<TtsStatus>({ state: 'idle' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const lastSpoken = useRef<{ key: string; file: Blob } | null>(null);

  useEffect(() => subscribeTts(setStatus), []);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const query = search.trim().toLowerCase();
  const category = DIALOGUE.find((c) => c.id === categoryId)!;
  const results = query
    ? DIALOGUE.flatMap((c) => c.lines.filter((l) => l.toLowerCase().includes(query)).map((line) => ({ line, category: c })))
    : category.lines.map((line) => ({ line, category }));

  // Typed lines have no category, so they get general talking gestures and no particular expression.
  const motionId = lineCategory?.motion ?? 'talk';
  const expression = lineCategory?.expression;

  /** Speaks the current line, reusing the last result if nothing changed since the preview. */
  const speak = async (): Promise<Blob> => {
    const key = `${voice}|${speed}|${text}`;
    if (lastSpoken.current?.key === key) return lastSpoken.current.file;
    const file = await synthesize(text.trim(), voice, speed);
    lastSpoken.current = { key, file };
    return file;
  };

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  const preview = () => run(async () => audioEngine.preview(await speak()));

  const add = () =>
    run(async () => {
      const prepared = await prepareVoice(await speak(), text.trim());
      const { patchEntity, addVoice } = useEditor.getState();
      patchEntity(entity.id, { ttsVoice: voice });
      addVoice(entity.id, prepared, {
        motion: withMotion ? motionId : undefined,
        expression: withExpression ? expression : undefined,
      });
      onClose();
    });

  const message = ttsStatusText(status);
  const canSpeak = text.trim().length > 0 && !busy;

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="modal dialogue" role="dialog" aria-modal="true" aria-label="Dialogue library">
        <header>
          <h3>Dialogue library — {entity.name}</h3>
          <span className="muted">{TOTAL_LINES} ready-made lines</span>
          <button className="icon close" onClick={onClose} title="Close (Esc)" aria-label="Close">
            ×
          </button>
        </header>

        <div className="dialogue-body">
          <ul className="category-list">
            {DIALOGUE.map((c) => (
              <li
                key={c.id}
                className={!query && c.id === categoryId ? 'selected' : ''}
                onClick={() => {
                  setCategoryId(c.id);
                  setSearch('');
                }}
              >
                {c.name}
                <span className="muted">{c.lines.length}</span>
              </li>
            ))}
          </ul>

          <div className="line-pane">
            <input
              type="search"
              placeholder="Search all lines…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <ul className="line-list">
              {results.map(({ line, category: c }) => (
                <li
                  key={`${c.id}-${line}`}
                  className={text === line && lineCategory === c ? 'selected' : ''}
                  onClick={() => {
                    setText(line);
                    setLineCategory(c);
                  }}
                  onDoubleClick={() => void preview()}
                >
                  {line}
                  {query && <span className="muted"> · {c.name}</span>}
                </li>
              ))}
              {results.length === 0 && <li className="hint">No lines match. Type your own below.</li>}
            </ul>
          </div>
        </div>

        <div className="dialogue-footer">
          <label className="stack">
            Line to speak (pick one above, edit it, or type your own)
            <textarea
              rows={2}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                if (!lineCategory?.lines.includes(e.target.value)) setLineCategory(null);
              }}
            />
          </label>
          <div className="options-row">
            <label className="inline">
              Voice
              <select value={voice} onChange={(e) => setVoice(e.target.value)}>
                {TTS_VOICES.map((v) => (
                  <option key={v.id} value={v.id}>
                    {v.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="inline">
              Speed
              <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
                {SPEEDS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="options-row">
            <label className="inline">
              <input type="checkbox" checked={withMotion} onChange={(e) => setWithMotion(e.target.checked)} />
              Body: {getMotion(motionId)?.name}
            </label>
            {expression && (
              <label className="inline">
                <input type="checkbox" checked={withExpression} onChange={(e) => setWithExpression(e.target.checked)} />
                Face: {EXPRESSION_LABELS[expression]}
              </label>
            )}
          </div>
          {busy && message && <p className="hint">{message}</p>}
          {error && <p className="error">Could not create the voice: {error}</p>}
          <div className="button-row end">
            <button onClick={() => void preview()} disabled={!canSpeak}>
              ▶ Preview
            </button>
            <button className="primary" onClick={() => void add()} disabled={!canSpeak}>
              Add at playhead
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
