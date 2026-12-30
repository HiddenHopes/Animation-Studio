import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { replaceToken, scriptTokens, tokenAt, type ScriptToken } from '../script/tokens';

interface Props {
  value: string;
  onChange(text: string): void;
  disabled?: boolean;
  placeholder?: string;
  sceneWorld?: string;
}

/**
 * The script's text box. Everything that is picked from a list rather than written freely (who
 * speaks, places, weather, music, kinds, props, sounds and directions in brackets) is lightly
 * marked; clicking it opens a dropdown of what it can be changed to. Dialogue is typed as usual.
 */
export function ScriptTextBox({ value, onChange, disabled, placeholder, sceneWorld }: Props) {
  const area = useRef<HTMLTextAreaElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const tokens = useMemo(() => scriptTokens(value, sceneWorld), [value, sceneWorld]);
  const [open, setOpen] = useState<{ token: ScriptToken; left: number; top: number } | null>(null);
  const caret = useRef<number | null>(null);

  // The marks sit behind the text: keep them scrolled with it.
  const syncScroll = () => {
    if (layer.current && area.current) layer.current.scrollTop = area.current.scrollTop;
  };
  useLayoutEffect(syncScroll, [value]);
  // After a choice, the caret goes just after the new words.
  useLayoutEffect(() => {
    if (caret.current === null || !area.current) return;
    area.current.focus();
    area.current.setSelectionRange(caret.current, caret.current);
    caret.current = null;
  }, [value]);

  const openAt = (position: number) => {
    const token = tokenAt(tokens, position);
    if (!token || !layer.current || !box.current) return setOpen(null);
    const mark = layer.current.querySelector<HTMLElement>(`[data-token="${tokens.indexOf(token)}"]`);
    if (!mark) return setOpen(null);
    const r = mark.getBoundingClientRect();
    const b = box.current.getBoundingClientRect();
    setOpen({ token, left: Math.max(0, Math.min(r.left - b.left, b.width - 280)), top: r.bottom - b.top + 4 });
  };

  const choose = (choice: string) => {
    if (!open) return;
    const next = replaceToken(value, open.token, choice);
    caret.current = next.caret;
    setOpen(null);
    onChange(next.text);
  };

  // The marked copy of the text, wrapped exactly like the text box.
  const pieces: ReactNode[] = [];
  let at = 0;
  tokens.forEach((t, i) => {
    if (t.start > at) pieces.push(value.slice(at, t.start));
    pieces.push(
      <mark key={i} data-token={i} className={`tok tok-${t.kind}${open?.token === t ? ' open' : ''}`}>
        {value.slice(t.start, t.end)}
      </mark>,
    );
    at = t.end;
  });
  pieces.push(value.slice(at) + '\n');

  return (
    <div className="script-box" ref={box}>
      <div className="script-marks" ref={layer} aria-hidden>
        {pieces}
      </div>
      <textarea
        ref={area}
        spellCheck
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onScroll={syncScroll}
        onChange={(e) => {
          setOpen(null);
          onChange(e.target.value);
        }}
        onKeyDown={() => open && setOpen(null)}
        onClick={(e) => {
          const t = e.currentTarget;
          if (t.selectionStart !== t.selectionEnd) return setOpen(null);
          openAt(t.selectionStart);
        }}
      />
      {open && <ChoiceMenu token={open.token} left={open.left} top={open.top} onChoose={choose} onClose={() => setOpen(null)} />}
    </div>
  );
}

const KIND_TITLES: Record<ScriptToken['kind'], string> = {
  speaker: 'Who says it',
  place: 'Place',
  light: 'Time of day',
  weather: 'Weather',
  wind: 'Wind',
  music: 'Music',
  kind: 'Character',
  prop: 'Prop',
  where: 'Where it starts',
  sound: 'Sound effect',
  transition: 'Between scenes',
  animals: 'Animals',
  pause: 'Pause',
  direction: 'Direction',
  graphic: 'Motion graphic',
  graphicOption: 'Graphic option',
  bubbles: 'Speech bubbles',
};

function ChoiceMenu({ token, left, top, onChoose, onClose }: { token: ScriptToken; left: number; top: number; onChoose(choice: string): void; onClose(): void }) {
  const [filter, setFilter] = useState('');
  const menu = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => input.current?.focus(), []);
  // A press anywhere else closes it (the press that opens another one happens after).
  useEffect(() => {
    const away = (e: PointerEvent) => !menu.current?.contains(e.target as Node) && onClose();
    window.addEventListener('pointerdown', away, true);
    return () => window.removeEventListener('pointerdown', away, true);
  }, [onClose]);

  const f = filter.trim().toLowerCase();
  const current = token.text.toLowerCase();
  const groups = token.groups
    .map((g) => ({ ...g, choices: [...new Set(g.choices)].filter((c) => !f || c.toLowerCase().includes(f)) }))
    .filter((g) => g.choices.length);
  const first = groups[0]?.choices[0];

  return (
    <div
      className="choice-menu"
      ref={menu}
      style={{ left, top }}
      role="listbox"
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          // Closes only this menu, not the script window.
          e.stopPropagation();
          onClose();
        }
      }}
    >
      <div className="choice-head">
        <span className="muted">{KIND_TITLES[token.kind]}:</span> <b>{token.text}</b>
      </div>
      <input
        ref={input}
        value={filter}
        placeholder="Type to search…"
        onChange={(e) => setFilter(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && first) {
            e.preventDefault();
            onChoose(first);
          }
        }}
      />
      <div className="choice-list">
        {groups.map((g) => (
          <div key={g.title} className="choice-group">
            {token.groups.length > 1 && <div className="choice-title">{g.title}</div>}
            {g.choices.map((c) => (
              <button key={c} className={c.toLowerCase() === current ? 'current' : undefined} onClick={() => onChoose(c)}>
                {c}
              </button>
            ))}
          </div>
        ))}
        {!groups.length && <div className="muted choice-empty">Nothing matches.</div>}
      </div>
      {token.removable && (
        <button className="choice-remove" onClick={() => onChoose('')}>
          ✕ Take this direction out
        </button>
      )}
    </div>
  );
}
