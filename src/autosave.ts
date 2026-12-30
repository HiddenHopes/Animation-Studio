import { useSyncExternalStore } from 'react';
import type { PersistStorage, StorageValue } from 'zustand/middleware';

/**
 * How the project is kept in this browser between visits. The editor changes its state many times a
 * second (the playhead while playing, drags), but the project itself changes far less often: it is
 * written only when what is kept has changed, a moment after the last change, and at once when the
 * tab is hidden or closed. When the browser refuses (its storage is full), the user is told, as the
 * work would otherwise be lost on the next visit.
 */
export type SaveStatus = { state: 'saved' } | { state: 'pending' } | { state: 'failed'; message: string };

let status: SaveStatus = { state: 'saved' };
const listeners = new Set<() => void>();

function setStatus(next: SaveStatus) {
  if (next.state === status.state && (next.state !== 'failed' || (status.state === 'failed' && status.message === next.message))) return;
  status = next;
  for (const listener of listeners) listener();
}

export const saveStatus = (): SaveStatus => status;

export function useSaveStatus(): SaveStatus {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => status,
  );
}

/** Every autosaving storage's "write now", for leaving the page. */
const flushers = new Set<() => void>();

/** Writes any change still waiting, at once. */
export function flushAutosave() {
  for (const flush of flushers) flush();
}

if (typeof window !== 'undefined') {
  // Leaving the page (or switching away from it, which on phones may be the last chance) saves at once.
  window.addEventListener('pagehide', flushAutosave);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flushAutosave());
}

const storage = (): Storage | undefined => (typeof localStorage === 'undefined' ? undefined : localStorage);

/** Why the browser would not keep the project, in words. */
function reason(error: unknown): string {
  const name = error instanceof DOMException ? error.name : '';
  if (name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED') return 'the browser’s storage for this site is full';
  return error instanceof Error ? error.message : String(error);
}

/**
 * A zustand persist storage that writes only when a kept value changed (compared one by one, so an
 * unchanged project is never written again), `delay` ms after the last change.
 */
export function autosaveStorage<S extends object>(delay = 400): PersistStorage<S> {
  let last: Record<string, unknown> | null = null;
  let queued: { name: string; value: StorageValue<S> } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const write = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!queued) return;
    const { name, value } = queued;
    queued = null;
    try {
      storage()?.setItem(name, JSON.stringify(value));
      setStatus({ state: 'saved' });
    } catch (error) {
      setStatus({ state: 'failed', message: reason(error) });
    }
  };

  flushers.add(write);

  return {
    getItem(name) {
      try {
        const raw = storage()?.getItem(name);
        return raw ? (JSON.parse(raw) as StorageValue<S>) : null;
      } catch {
        return null;
      }
    },
    setItem(name, value) {
      const kept = value.state as Record<string, unknown>;
      if (last && Object.keys(kept).length === Object.keys(last).length && Object.keys(kept).every((k) => kept[k] === last![k])) return;
      last = kept;
      queued = { name, value };
      setStatus({ state: 'pending' });
      clearTimeout(timer);
      timer = setTimeout(write, delay);
    },
    removeItem(name) {
      try {
        storage()?.removeItem(name);
      } catch {
        // Nothing kept, nothing to remove.
      }
    },
  };
}
