import { useSyncExternalStore } from 'react';
import { CHARACTER_LOOKS, MODEL_LOOK, setDrawnLooks, setModelLooks } from './engine/characters';
import { setDrawings, type Drawing } from './engine/images2d';
import { IMAGE_LOOK, drawnLook } from './engine/sprite2d';
import { isRigFix, type RigFix } from './engine/rigFix';

/**
 * "My characters": every model the user has imported, kept on this PC so it can be added to any
 * project from the Add list, like a built-in character. The files themselves live in the browser's
 * asset store (see assets.ts); this is the list of them, in localStorage.
 */
export interface LibraryModel {
  assetId: string;
  /** What the user calls it; the file's name at first. */
  name: string;
  fileName: string;
  /** The built-in animal a four-legged model stands in for. */
  like?: string;
  /** Walks on two legs or four, once it has loaded once. */
  body?: 'person' | 'quadruped';
  /** A 2D character: the picture as drawn. A 3D model has none. */
  drawing?: Drawing;
  /** The user's corrections to the skeleton the app fitted to a 3D model. */
  rig?: RigFix;
}

/** Tells the engine about the library: 3D models' stand-in looks, and drawn characters as looks. */
function register(models: LibraryModel[]) {
  setModelLooks(models);
  const drawn = models.filter((m): m is LibraryModel & { drawing: Drawing } => !!m.drawing);
  setDrawings('characters', drawn);
  setDrawnLooks(drawn.map(drawnLook));
}

const KEY = 'animation-studio-library';
const listeners = new Set<() => void>();
let cache: LibraryModel[] | null = null;

function read(): LibraryModel[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    cache = Array.isArray(parsed)
      ? parsed
          .filter((m) => m && typeof m.assetId === 'string' && typeof m.name === 'string')
          .map((m) => (m.rig === undefined || isRigFix(m.rig) ? m : (({ rig: _r, ...rest }) => rest)(m)))
      : [];
  } catch {
    cache = [];
  }
  register(cache);
  return cache;
}

function write(models: LibraryModel[]) {
  cache = models;
  register(models);
  try {
    localStorage.setItem(KEY, JSON.stringify(models));
  } catch {
    // Storage full or blocked: the list still works until the page is closed.
  }
  for (const listener of listeners) listener();
}

export const libraryModels = (): LibraryModel[] => read();

/** A model's name from its file: "shiba_dog-v2.glb" → "Shiba dog v2". */
export function nameFromFile(fileName: string): string {
  const bare = fileName.replace(/\.(vrm|glb|gltf)$/i, '').replace(/[_-]+/g, ' ').trim() || 'Model';
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

/** Adds a model to the list, or updates what is known about one already there (the user's name is kept). */
export function rememberModel(model: Omit<LibraryModel, 'name'> & { name?: string }) {
  const models = read();
  const found = models.find((m) => m.assetId === model.assetId);
  if (found) {
    const next = { ...found, ...Object.fromEntries(Object.entries(model).filter(([k, v]) => v !== undefined && k !== 'name')) };
    if (JSON.stringify(next) !== JSON.stringify(found)) write(models.map((m) => (m === found ? next : m)));
    return;
  }
  write([...models, { ...model, name: model.name ?? nameFromFile(model.fileName) }]);
}

export function renameModel(assetId: string, name: string) {
  const trimmed = name.trim();
  if (trimmed) write(read().map((m) => (m.assetId === assetId ? { ...m, name: trimmed } : m)));
}

/** Takes a model off the list. Its file stays stored, as projects may still use it. */
export function forgetModel(assetId: string) {
  write(read().filter((m) => m.assetId !== assetId));
}

/** The look id a script uses for a library model: "model:" for a 3D model, "image:" for a drawing. */
export const modelLookId = (assetId: string) => `${read().find((m) => m.assetId === assetId)?.drawing ? IMAGE_LOOK : MODEL_LOOK}${assetId}`;

/** Changes what is known about a drawn character (which way it faces, its size, its mouth). */
export function updateDrawing(assetId: string, patch: Partial<Drawing>) {
  write(read().map((m) => (m.assetId === assetId && m.drawing ? { ...m, drawing: { ...m.drawing, ...patch } } : m)));
}

/** Keeps a model's skeleton fix (or forgets it), so characters added from My characters later get it too. */
export function setLibraryRig(assetId: string, rig: RigFix | undefined) {
  write(read().map((m) => (m.assetId !== assetId ? m : rig ? { ...m, rig } : (({ rig: _r, ...rest }) => rest)(m))));
}

/** Sets which built-in animal a drawn character is (for its sounds), or none for a person. */
export function setLikeness(assetId: string, like: string | undefined) {
  write(read().map((m) => (m.assetId !== assetId ? m : like ? { ...m, like } : (({ like: _l, ...rest }) => rest)(m))));
}

const spaced = (text: string) => ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
/** Words that already name a built-in character, so a model called "Dog" does not take over every dog. */
const builtInWords = () => new Set(CHARACTER_LOOKS.flatMap((l) => [...l.keywords, l.name.toLowerCase()]));

/**
 * The library model a piece of a script names, e.g. the "Shiba" in "Buddy (Shiba)". A model whose
 * name is also a built-in kind ("Dog") counts only when the text is exactly its name.
 */
export function findLibraryModel(text: string): LibraryModel | undefined {
  const words = spaced(text);
  const common = builtInWords();
  let best: LibraryModel | undefined;
  for (const model of read()) {
    const name = spaced(model.name).trim();
    if (!name) continue;
    const hit = words.trim() === name || (words.includes(` ${name} `) && !common.has(name));
    if (hit && (!best || name.length > spaced(best.name).trim().length)) best = model;
  }
  return best;
}

export const libraryModel = (assetId: string): LibraryModel | undefined => read().find((m) => m.assetId === assetId);

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useLibrary(): LibraryModel[] {
  return useSyncExternalStore(subscribe, read);
}
