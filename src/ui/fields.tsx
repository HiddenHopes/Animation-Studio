import { useEffect, useRef, useState } from 'react';

/** Text field that edits freely and only commits on blur or Enter. */
export function DraftInput({ value, onCommit, numeric }: { value: string; onCommit(v: string): void; numeric?: boolean }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft !== null && draft !== value) onCommit(draft);
    setDraft(null);
  };
  return (
    <input
      type="text"
      inputMode={numeric ? 'decimal' : 'text'}
      value={draft ?? value}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
        if (e.key === 'Escape') {
          setDraft(null);
          e.currentTarget.blur();
        }
      }}
    />
  );
}

const show = (n: number) => String(Math.round(n * 1000) / 1000);

/** How far one step goes with the keys held: Shift for ten steps, Alt for a tenth of one. */
export function stepSize(step: number, keys: { shiftKey: boolean; altKey: boolean }): number {
  return keys.shiftKey ? step * 10 : keys.altKey ? step / 10 : step;
}

/** The value moved by `delta`, kept in range and rounded so 0.1 + 0.2 shows as 0.3. */
export function nudge(value: number, delta: number, min?: number, max?: number): number {
  let n = Math.round((value + delta) * 1e6) / 1e6;
  if (min !== undefined) n = Math.max(min, n);
  if (max !== undefined) n = Math.min(max, n);
  return n;
}

/** Pixels of sideways drag per step when scrubbing a number. */
const SCRUB_PX = 4;

/**
 * A number field that is quick to change without typing:
 * the ▲▼ buttons (hold to repeat), the mouse wheel or the arrow keys while it is focused,
 * or a sideways drag on the field. Shift moves ten steps, Alt a tenth of one.
 * Clicking without dragging puts the cursor in it to type a value.
 */
export function NumberInput({
  value,
  onCommit,
  min,
  max,
  step = 0.1,
  title,
}: {
  value: number;
  onCommit(n: number): void;
  min?: number;
  max?: number;
  step?: number;
  title?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const [scrubbing, setScrubbing] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  // Handlers outside React's render (wheel, timers, drags) read the latest props from here.
  const latest = useRef({ value, onCommit, min, max, step });
  latest.current = { value, onCommit, min, max, step };

  const setTo = (n: number) => {
    const { value: now, onCommit: commit, min: lo, max: hi } = latest.current;
    const next = nudge(n, 0, lo, hi);
    if (next !== now) {
      latest.current.value = next;
      commit(next);
    }
  };
  const stepBy = (steps: number, keys: { shiftKey: boolean; altKey: boolean }) => {
    setDraft(null);
    setTo(latest.current.value + steps * stepSize(latest.current.step, keys));
    // Keep the text selected so typing next replaces the stepped value.
    const el = input.current;
    if (el && document.activeElement === el) requestAnimationFrame(() => el.select());
  };

  const commitDraft = () => {
    if (draft !== null) {
      const n = parseFloat(draft);
      if (Number.isFinite(n)) setTo(n);
    }
    setDraft(null);
  };

  // React's wheel listener is passive, so the page would scroll too; this one is not.
  useEffect(() => {
    const el = input.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (document.activeElement !== el || e.deltaY === 0) return;
      e.preventDefault();
      stepBy(e.deltaY < 0 ? 1 : -1, e);
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Drag sideways on an unfocused field to scrub; a plain click focuses it for typing.
  const onPointerDown = (e: React.PointerEvent<HTMLInputElement>) => {
    const el = e.currentTarget;
    if (e.button !== 0 || document.activeElement === el) return;
    e.preventDefault();
    const startX = e.clientX;
    const startValue = latest.current.value;
    let moved = false;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - startX;
      if (!moved && Math.abs(dx) < 3) return;
      if (!moved) setScrubbing(true);
      moved = true;
      setTo(startValue + Math.round(dx / SCRUB_PX) * stepSize(latest.current.step, ev));
    };
    const up = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
      setScrubbing(false);
      if (!moved) {
        el.focus();
        el.select();
      }
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
  };

  return (
    <span className={`num ${scrubbing ? 'scrubbing' : ''}`}>
      <input
        ref={input}
        type="text"
        inputMode="decimal"
        title={title ?? 'Drag sideways, scroll or use ↑↓ to change · Shift ×10 · Alt ×0.1'}
        value={draft ?? show(value)}
        onChange={(e) => setDraft(e.target.value)}
        onPointerDown={onPointerDown}
        onBlur={commitDraft}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            e.preventDefault();
            commitDraft();
            stepBy(e.key === 'ArrowUp' ? 1 : -1, e);
          } else if (e.key === 'Enter') e.currentTarget.blur();
          else if (e.key === 'Escape') {
            setDraft(null);
            e.currentTarget.blur();
          }
        }}
      />
      <span className="spin">
        <SpinButton up onStep={(keys) => stepBy(1, keys)} />
        <SpinButton onStep={(keys) => stepBy(-1, keys)} />
      </span>
    </span>
  );
}

/** One ▲ or ▼ button: a click steps once, holding it keeps stepping faster. */
function SpinButton({ up, onStep }: { up?: boolean; onStep(keys: { shiftKey: boolean; altKey: boolean }): void }) {
  const timer = useRef<number | undefined>(undefined);
  const stop = () => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
  };
  useEffect(() => stop, []);
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-label={up ? 'Increase' : 'Decrease'}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        const keys = { shiftKey: e.shiftKey, altKey: e.altKey };
        onStep(keys);
        let delay = 400;
        const repeat = () => {
          onStep(keys);
          delay = Math.max(40, delay * 0.8);
          timer.current = window.setTimeout(repeat, delay);
        };
        timer.current = window.setTimeout(repeat, delay);
      }}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
    >
      {up ? '▴' : '▾'}
    </button>
  );
}
