import { useEffect, useState, type ReactNode } from 'react';
import { FONTS, isFullFrame, keyedPose, revealsText } from '../engine/motionGraphics';
import { formatTime } from '../engine/time';
import type { Graphic, GraphicEffect, GraphicFont, GraphicKind, GraphicLoop, GraphicPattern, GraphicShape, GraphicTransition } from '../engine/types';
import { useEditor } from '../store';
import { DraftInput, NumberInput } from './fields';

const KIND_NAMES: Record<GraphicKind, string> = {
  text: 'Text',
  lowerThird: 'Lower third',
  banner: 'Banner',
  bubble: 'Speech bubble',
  thought: 'Thought bubble',
  callout: 'Callout',
  shape: 'Shape',
  sticker: 'Sticker',
  counter: 'Counter',
  progress: 'Progress bar',
  confetti: 'Confetti',
  transition: 'Transition',
  backdrop: 'Background',
};

const EFFECT_NAMES: Record<GraphicEffect, string> = {
  none: 'None (cut)',
  fade: 'Fade',
  pop: 'Pop',
  zoom: 'Zoom',
  'slide-left': 'Slide from the left',
  'slide-right': 'Slide from the right',
  'slide-up': 'Slide from above',
  'slide-down': 'Slide from below',
  spin: 'Spin',
  drop: 'Drop and bounce',
  wipe: 'Wipe',
  blur: 'Blur',
  typewriter: 'Typewriter',
  words: 'Word by word',
  letters: 'Letters rise',
};

const LOOP_NAMES: Record<GraphicLoop, string> = {
  none: 'None',
  pulse: 'Pulse',
  float: 'Float',
  wiggle: 'Wiggle',
  shake: 'Shake',
  flash: 'Blink',
  spin: 'Spin',
  bounce: 'Bounce',
};

const FONT_NAMES: Record<GraphicFont, string> = { sans: 'Clean', rounded: 'Rounded', serif: 'Classic', mono: 'Typewriter', comic: 'Comic', impact: 'Poster' };
const SHAPE_NAMES: Record<GraphicShape, string> = { rect: 'Box', round: 'Rounded box', circle: 'Circle', star: 'Star', heart: 'Heart', burst: 'Comic burst', arrow: 'Arrow', line: 'Line' };
const TRANSITION_NAMES: Record<GraphicTransition, string> = { wipe: 'Wipe', iris: 'Iris (circle)', slide: 'Slide', flash: 'Flash', bars: 'Bars' };
const PATTERN_NAMES: Record<GraphicPattern, string> = { plain: 'Plain colour', gradient: 'Gradient', rays: 'Sun rays', dots: 'Dots', grid: 'Grid', stripes: 'Stripes', bokeh: 'Soft lights' };
const STICKERS = ['⭐', '❤️', '❗', '❓', '💡', '😂', '😮', '😢', '😡', '👍', '🔥', '✨', '💤', '🎉', '💥', '💨', '🎵', '✔️', '❌', '➡️'];

/** "rgba(14, 20, 34, 0.86)" or "#0e1422" → its colour as #rrggbb and its opacity. */
export function splitColor(css: string): { hex: string; alpha: number } {
  const hex = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(css.trim());
  if (hex) return { hex: `#${hex[1].toLowerCase()}`, alpha: hex[2] ? parseInt(hex[2], 16) / 255 : 1 };
  const rgb = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(css.trim());
  if (rgb) {
    const to = (n: string) => Math.min(255, Number(n)).toString(16).padStart(2, '0');
    return { hex: `#${to(rgb[1])}${to(rgb[2])}${to(rgb[3])}`, alpha: rgb[4] === undefined ? 1 : Number(rgb[4]) };
  }
  return { hex: '#ffffff', alpha: 1 };
}

/** A colour with an opacity, as CSS. */
export function joinColor(hex: string, alpha: number): string {
  if (alpha >= 0.999) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${Math.round(alpha * 100) / 100})`;
}

/** A colour picker with an opacity slider beside it. */
function ColorField({ label, value, onChange, title }: { label: string; value: string; onChange(css: string): void; title?: string }) {
  const { hex, alpha } = splitColor(value);
  return (
    <div className="field color-field" title={title}>
      <label>{label}</label>
      <input type="color" value={hex} aria-label={`${label} colour`} onChange={(e) => onChange(joinColor(e.target.value, alpha))} />
      <input type="range" min={0} max={1} step={0.05} value={alpha} aria-label={`${label} opacity`} title="See-through ↔ solid" onChange={(e) => onChange(joinColor(hex, Number(e.target.value)))} />
    </div>
  );
}

function Field({ label, children, title }: { label: string; children: ReactNode; title?: string }) {
  return (
    <div className="field" title={title}>
      <label>{label}</label>
      {children}
    </div>
  );
}

/** Text typed into a box is saved as you go, in one undo step. */
function TextBox({ value, onChange, rows = 2, label }: { value: string; onChange(v: string): void; rows?: number; label: string }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <textarea
      className="graphic-text"
      rows={rows}
      value={draft}
      aria-label={label}
      onChange={(e) => {
        setDraft(e.target.value);
        onChange(e.target.value);
      }}
    />
  );
}

/** Everything about the selected motion graphic. */
export function GraphicInspector({ graphic: g }: { graphic: Graphic }) {
  const time = useEditor((s) => s.time);
  const fps = useEditor((s) => s.project.scene.fps);
  const duration = useEditor((s) => s.project.scene.duration);
  const entities = useEditor((s) => s.project.scene.entities);
  const characters = entities.filter((e) => e.kind === 'character');
  const { updateGraphic, placeGraphic, keyGraphic, removeGraphicKey, removeGraphic, duplicateGraphic, moveGraphicLayer, setTime } = useEditor.getState();
  const set = (patch: Partial<Graphic>) => updateGraphic(g.id, patch);
  const local = Math.min(Math.max(time - g.start, 0), g.duration);
  const pose = keyedPose(g, local);
  const showing = time >= g.start && time <= g.start + g.duration;
  const fullFrame = isFullFrame(g);
  const boxed = ['banner', 'shape', 'progress', 'confetti'].includes(g.kind);
  const wraps = ['bubble', 'thought', 'callout'].includes(g.kind);

  return (
    <>
      <h2>Motion graphic · {KIND_NAMES[g.kind]}</h2>
      <div className="field">
        <label>Name</label>
        <DraftInput value={g.name} onCommit={(name) => name.trim() && set({ name: name.trim() })} />
      </div>
      {!showing && (
        <p className="hint">
          Not on screen at the playhead.{' '}
          <button className="link" onClick={() => setTime(g.start + Math.min(g.duration / 2, g.enterTime + 0.5))}>
            Go to it
          </button>
        </p>
      )}

      {/* What it says or shows. */}
      {g.kind === 'sticker' ? (
        <>
          <Field label="Sticker">
            <DraftInput value={g.text} onCommit={(text) => set({ text })} />
          </Field>
          <div className="sticker-picks" role="group" aria-label="Stickers">
            {STICKERS.map((s) => (
              <button key={s} className={g.text === s ? 'active' : ''} onClick={() => set({ text: s })}>
                {s}
              </button>
            ))}
          </div>
        </>
      ) : g.kind === 'counter' ? (
        <div className="graphic-grid-fields">
          <Field label="From">
            <NumberInput value={g.from ?? 0} step={1} onCommit={(from) => set({ from })} />
          </Field>
          <Field label="To">
            <NumberInput value={g.to ?? 100} step={1} onCommit={(to) => set({ to })} />
          </Field>
          <Field label="Decimals">
            <NumberInput value={g.decimals ?? 0} min={0} max={4} step={1} onCommit={(decimals) => set({ decimals: Math.round(decimals) })} />
          </Field>
          <Field label="Before">
            <DraftInput value={g.prefix ?? ''} onCommit={(prefix) => set({ prefix })} />
          </Field>
          <Field label="After">
            <DraftInput value={g.suffix ?? ''} onCommit={(suffix) => set({ suffix })} />
          </Field>
        </div>
      ) : g.kind === 'progress' ? (
        <>
          <Field label="Label">
            <DraftInput value={g.subtext ?? ''} onCommit={(subtext) => set({ subtext })} />
          </Field>
          <div className="graphic-grid-fields">
            <Field label="From %">
              <NumberInput value={g.from ?? 0} min={0} max={100} step={5} onCommit={(from) => set({ from })} />
            </Field>
            <Field label="To %">
              <NumberInput value={g.to ?? 100} min={0} max={100} step={5} onCommit={(to) => set({ to })} />
            </Field>
          </div>
        </>
      ) : g.kind === 'confetti' || fullFrame ? null : (
        <>
            <Field label={g.kind === 'shape' ? 'Text inside' : 'Text'}>
              <TextBox value={g.text} label="Text" onChange={(text) => set({ text })} rows={g.kind === 'bubble' || g.kind === 'thought' ? 3 : 2} />
            </Field>
            {g.kind === 'lowerThird' && (
              <Field label="Second line">
                <DraftInput value={g.subtext ?? ''} onCommit={(subtext) => set({ subtext })} />
              </Field>
            )}
        </>
      )}
      {g.kind === 'shape' && (
        <Field label="Shape">
          <select value={g.shape ?? 'round'} onChange={(e) => set({ shape: e.target.value as GraphicShape })}>
            {Object.entries(SHAPE_NAMES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {g.kind === 'backdrop' && (
        <Field label="Pattern">
          <select value={g.pattern ?? 'plain'} onChange={(e) => set({ pattern: e.target.value as GraphicPattern })}>
            {Object.entries(PATTERN_NAMES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}
      {g.kind === 'transition' && (
        <Field label="Style">
          <select value={g.transition ?? 'wipe'} onChange={(e) => set({ transition: e.target.value as GraphicTransition })}>
            {Object.entries(TRANSITION_NAMES).map(([id, name]) => (
              <option key={id} value={id}>
                {name}
              </option>
            ))}
          </select>
        </Field>
      )}

      <h2>Look</h2>
      {!['sticker', 'confetti', 'transition', 'backdrop'].includes(g.kind) && (
        <>
          <Field label="Font">
            <select value={g.font} onChange={(e) => set({ font: e.target.value as GraphicFont })} style={{ fontFamily: FONTS[g.font] }}>
              {Object.entries(FONT_NAMES).map(([id, name]) => (
                <option key={id} value={id} style={{ fontFamily: FONTS[id as GraphicFont] }}>
                  {name}
                </option>
              ))}
            </select>
          </Field>
          <label className="check">
            <input type="checkbox" checked={g.bold} onChange={(e) => set({ bold: e.target.checked })} /> Bold
          </label>
        </>
      )}
      {g.kind !== 'confetti' && !fullFrame && (
        <Field label={g.kind === 'sticker' ? 'Size' : 'Letter size'} title="Height of the letters, as a share of the picture's height">
          <input type="range" min={0.02} max={g.kind === 'sticker' ? 0.5 : 0.25} step={0.005} value={g.size} onChange={(e) => set({ size: Number(e.target.value) })} />
        </Field>
      )}
      {(boxed || wraps) && (
        <div className="graphic-grid-fields">
          <Field label={wraps ? 'Max width' : 'Width'} title="As a share of the picture's height">
            <NumberInput value={g.width} min={0.05} max={4} step={0.05} onCommit={(width) => set({ width })} />
          </Field>
          {boxed && (
            <Field label="Height">
              <NumberInput value={g.height} min={0.01} max={3} step={0.05} onCommit={(height) => set({ height })} />
            </Field>
          )}
        </div>
      )}
      {g.kind !== 'confetti' && (
        <ColorField label={fullFrame || g.kind === 'shape' ? (g.kind === 'backdrop' ? 'Colour' : 'Fill') : 'Text'} value={g.color} onChange={(color) => set({ color })} />
      )}
      {!['sticker', 'confetti', 'counter', 'text'].includes(g.kind) && !(g.kind === 'transition' && g.transition !== 'slide') && !(g.kind === 'backdrop' && g.pattern === 'plain') && (
        <ColorField label={g.kind === 'shape' ? 'Outline' : g.kind === 'backdrop' ? 'Second colour' : 'Accent'} value={g.accent} onChange={(accent) => set({ accent })} />
      )}
      {['text', 'counter', 'lowerThird', 'banner', 'bubble', 'thought', 'callout', 'progress'].includes(g.kind) && (
        <>
          <label className="check">
            <input
              type="checkbox"
              checked={!!g.background}
              onChange={(e) => set({ background: e.target.checked ? (g.kind === 'bubble' || g.kind === 'thought' ? '#ffffff' : 'rgba(14, 20, 34, 0.85)') : undefined })}
            />{' '}
            {g.kind === 'bubble' || g.kind === 'thought' || g.kind === 'lowerThird' || g.kind === 'banner' || g.kind === 'progress' || g.kind === 'callout' ? 'Own background colour' : 'Box behind the text'}
          </label>
          {g.background && <ColorField label="Background" value={g.background} onChange={(background) => set({ background })} />}
        </>
      )}

      {!fullFrame && (
        <>
          <h2>Place</h2>
          {characters.length > 0 && (
            <Field label={g.kind === 'callout' ? 'Points at' : 'Follows'} title="Stays with a character as they and the camera move">
              <select value={g.follow ?? ''} onChange={(e) => set({ follow: e.target.value || undefined, offset: undefined })}>
                <option value="">{g.kind === 'callout' ? 'A spot (drag the line’s end)' : 'No one (stays put)'}</option>
                {characters.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {g.follow && g.kind !== 'callout' && <p className="hint">Drag it in the picture to set where it sits beside them.</p>}
          {(!g.follow || g.kind === 'callout') && (
            <div className="graphic-grid-fields">
              <Field label="Across %">
                <NumberInput value={Math.round(pose.x * 1000) / 10} step={1} onCommit={(x) => placeGraphic(g.id, { x: x / 100 })} />
              </Field>
              <Field label="Down %">
                <NumberInput value={Math.round(pose.y * 1000) / 10} step={1} onCommit={(y) => placeGraphic(g.id, { y: y / 100 })} />
              </Field>
            </div>
          )}
          <div className="graphic-grid-fields">
            <Field label="Size ×">
              <NumberInput value={Math.round(pose.scale * 100) / 100} min={0.05} max={20} step={0.05} onCommit={(scale) => placeGraphic(g.id, { scale })} />
            </Field>
            <Field label="Turn °">
              <NumberInput value={Math.round(pose.rotation)} step={5} onCommit={(rotation) => placeGraphic(g.id, { rotation })} />
            </Field>
          </div>
        </>
      )}
      <Field label="Opacity">
        <input type="range" min={0} max={1} step={0.05} value={pose.opacity} onChange={(e) => placeGraphic(g.id, { opacity: Number(e.target.value) })} />
      </Field>

      <h2>Timing</h2>
      <div className="graphic-grid-fields">
        <Field label="Starts (s)">
          <NumberInput value={Math.round(g.start * 100) / 100} min={0} max={duration} step={0.1} onCommit={(start) => set({ start: Math.min(start, duration - 0.1) })} />
        </Field>
        <Field label="Lasts (s)">
          <NumberInput value={Math.round(g.duration * 100) / 100} min={0.1} max={600} step={0.1} onCommit={(d) => set({ duration: d })} />
        </Field>
      </div>

      {!fullFrame && g.kind !== 'confetti' && (
        <>
          <h2>Animation</h2>
          <div className="graphic-grid-fields effects">
            <Field label="Comes in">
              <select value={g.enter} onChange={(e) => set({ enter: e.target.value as GraphicEffect })}>
                {effectOptions(g.kind)}
              </select>
            </Field>
            <Field label="in (s)">
              <NumberInput value={g.enterTime} min={0} max={10} step={0.1} onCommit={(enterTime) => set({ enterTime })} />
            </Field>
            <Field label="Goes out">
              <select value={g.exit} onChange={(e) => set({ exit: e.target.value as GraphicEffect })}>
                {effectOptions(g.kind)}
              </select>
            </Field>
            <Field label="in (s)">
              <NumberInput value={g.exitTime} min={0} max={10} step={0.1} onCommit={(exitTime) => set({ exitTime })} />
            </Field>
          </div>
          <Field label="While on" title="A movement repeated while it is on screen">
            <select value={g.loop} onChange={(e) => set({ loop: e.target.value as GraphicLoop })}>
              {Object.entries(LOOP_NAMES).map(([id, name]) => (
                <option key={id} value={id}>
                  {name}
                </option>
              ))}
            </select>
          </Field>

          <h3 className="sub">Keyframes</h3>
          <p className="hint">
            {g.keys?.length
              ? 'It moves between these keys. Dragging it in the picture, or changing its place or size, sets a key at the playhead.'
              : 'Add a key, move the playhead, then drag the graphic to animate it along a path.'}
          </p>
          <button disabled={!showing} onClick={() => keyGraphic(g.id)} title="Remember its place, size, turn and opacity at the playhead">
            ◆ Key at playhead
          </button>
          {!!g.keys?.length && (
            <ul className="graphic-keys">
              {g.keys.map((k) => (
                <li key={k.time}>
                  <button className="link" onClick={() => setTime(g.start + k.time)}>
                    ◆ {formatTime(g.start + k.time, fps)}
                  </button>
                  <span className="muted">
                    {Math.round(k.x * 100)}%, {Math.round(k.y * 100)}% · ×{k.scale.toFixed(2)}
                  </span>
                  <button className="icon" aria-label="Remove this key" title="Remove this key" onClick={() => removeGraphicKey(g.id, k.time)}>
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}

      <div className="graphic-actions">
        <button onClick={() => duplicateGraphic(g.id)}>Duplicate</button>
        <button onClick={() => moveGraphicLayer(g.id, 1)} title="Draw it in front of the graphic above it in the list">
          Bring forward
        </button>
        <button onClick={() => moveGraphicLayer(g.id, -1)} title="Draw it behind the graphic below it in the list">
          Send back
        </button>
        <button className="danger" onClick={() => removeGraphic(g.id)}>
          Delete
        </button>
      </div>
    </>
  );
}

/** Effects to choose from: the text reveals only for graphics with words. */
function effectOptions(kind: GraphicKind) {
  return (Object.entries(EFFECT_NAMES) as [GraphicEffect, string][])
    .filter(([id]) => revealsText(kind) || !['typewriter', 'words', 'letters'].includes(id))
    .map(([id, name]) => (
      <option key={id} value={id}>
        {name}
      </option>
    ));
}
