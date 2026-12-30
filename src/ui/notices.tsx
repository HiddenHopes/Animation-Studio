import { useSyncExternalStore, type ReactNode } from 'react';

/**
 * Short messages shown in one stack under the toolbar, in place of the browser's alert boxes:
 * a failed import or save, or something still working ("Saving…").
 */
export interface Notice {
  id: string;
  text: string;
  /** 'error' stays until hidden; 'info' hides itself; 'busy' stays until replaced or dismissed. */
  kind: 'error' | 'info' | 'busy';
}

let notices: Notice[] = [];
const listeners = new Set<() => void>();
const timers = new Map<string, ReturnType<typeof setTimeout>>();
let next = 0;

function changed() {
  for (const listener of listeners) listener();
}

/** Shows a message; one with the same `id` is replaced. Returns its id. */
export function notify(text: string, kind: Notice['kind'] = 'error', id = `n${next++}`): string {
  clearTimeout(timers.get(id));
  timers.delete(id);
  notices = [...notices.filter((n) => n.id !== id), { id, text, kind }];
  if (kind === 'info') timers.set(id, setTimeout(() => dismiss(id), 5000));
  changed();
  return id;
}

export function dismiss(id: string) {
  clearTimeout(timers.get(id));
  timers.delete(id);
  if (!notices.some((n) => n.id === id)) return;
  notices = notices.filter((n) => n.id !== id);
  changed();
}

/** The message of a thrown value, for a notice. */
export const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function currentNotices(): Notice[] {
  return notices;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The stack itself, with any other notices (voices, models) given as children so they never overlap. */
export function NoticeStack({ children }: { children?: ReactNode }) {
  const list = useSyncExternalStore(subscribe, currentNotices);
  return (
    <div className="notice-stack" aria-live="polite">
      {children}
      {list.map((n) => (
        <div key={n.id} className={`voice-notice ${n.kind}`} role={n.kind === 'error' ? 'alert' : 'status'}>
          <span>{n.text}</span>
          {n.kind !== 'busy' && (
            <button className="icon" title="Hide" aria-label="Hide message" onClick={() => dismiss(n.id)}>
              ×
            </button>
          )}
        </div>
      ))}
    </div>
  );
}
