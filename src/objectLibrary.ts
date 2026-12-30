import { useSyncExternalStore } from 'react';
import { isDrawing, setDrawings, type Drawing } from './engine/images2d';
import { setDrawnProps } from './engine/props';
import { drawnProp } from './engine/sprite2d';

/**
 * "My objects": things the user drew or downloaded as pictures (a cake, a kite, a lamp), kept on this
 * PC so any project can use them. Scripts name them like built-in props ("picks up the cake"); the
 * pictures live in the browser's asset store, this list in localStorage.
 */
export interface LibraryObject {
  assetId: string;
  name: string;
  fileName: string;
  drawing: Drawing;
}

const KEY = 'animation-studio-objects';
const listeners = new Set<() => void>();
let cache: LibraryObject[] | null = null;

const validObject = (o: unknown): o is LibraryObject => {
  const x = o as LibraryObject;
  return !!x && typeof x.assetId === 'string' && typeof x.name === 'string' && typeof x.fileName === 'string' && isDrawing(x.drawing);
};

function register(objects: LibraryObject[]) {
  setDrawings('objects', objects);
  setDrawnProps(objects.map(drawnProp));
}

function read(): LibraryObject[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    cache = Array.isArray(parsed) ? parsed.filter(validObject) : [];
  } catch {
    cache = [];
  }
  register(cache);
  return cache;
}

function write(objects: LibraryObject[]) {
  cache = objects;
  register(objects);
  try {
    localStorage.setItem(KEY, JSON.stringify(objects));
  } catch {
    // Storage full or blocked: the list still works until the page is closed.
  }
  for (const listener of listeners) listener();
}

export const libraryObjects = (): LibraryObject[] => read();

/** Adds an object, or replaces the one with the same file. */
export function rememberObject(object: LibraryObject) {
  const objects = read();
  write(objects.some((o) => o.assetId === object.assetId) ? objects.map((o) => (o.assetId === object.assetId ? object : o)) : [...objects, object]);
}

/** Adds objects that came in a project file, keeping any already here. */
export function rememberObjectsFrom(objects: unknown) {
  if (!Array.isArray(objects)) return;
  const known = new Set(read().map((o) => o.assetId));
  const fresh = objects.filter(validObject).filter((o) => !known.has(o.assetId));
  if (fresh.length) write([...read(), ...fresh]);
}

export function updateObject(assetId: string, change: (object: LibraryObject) => LibraryObject) {
  write(read().map((o) => (o.assetId === assetId ? change(o) : o)));
}

export function forgetObject(assetId: string) {
  write(read().filter((o) => o.assetId !== assetId));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useObjects(): LibraryObject[] {
  return useSyncExternalStore(subscribe, read);
}

// Scripts can use the objects as soon as the page opens.
read();
