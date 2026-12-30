import { useSyncExternalStore } from 'react';
import { PLACE_PREFIX, setImportedPlaces, type ImportedPlace } from './engine/worlds';

/**
 * "My places": scenes the user imported as 3D models, with what the app learnt about each (its
 * spots and obstacles), kept on this PC so any project can use them. The model files live in the
 * browser's asset store; this list is in localStorage. Saved project files carry the places they use.
 */
const KEY = 'animation-studio-places';
const listeners = new Set<() => void>();
let cache: ImportedPlace[] | null = null;

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const valid = (p: unknown): p is ImportedPlace => {
  const o = p as ImportedPlace;
  const picture = o?.picture;
  return (
    !!o &&
    typeof o.assetId === 'string' &&
    o.id === `${PLACE_PREFIX}${o.assetId}` &&
    typeof o.name === 'string' &&
    typeof o.fileName === 'string' &&
    Array.isArray(o.keywords) &&
    finite(o.scale) && o.scale > 0 &&
    Array.isArray(o.offset) && o.offset.length === 3 && o.offset.every(finite) &&
    Array.isArray(o.spots) &&
    o.spots.every((s) => s && typeof s.id === 'string' && Array.isArray(s.position) && s.position.every(finite)) &&
    Array.isArray(o.blocks) &&
    o.blocks.every((b) => Array.isArray(b) && b.length === 3 && b.every(finite)) &&
    (picture === undefined || [picture.width, picture.height, picture.horizon, picture.person].every(finite))
  );
};

function read(): ImportedPlace[] {
  if (cache) return cache;
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    cache = Array.isArray(parsed) ? parsed.filter(valid) : [];
  } catch {
    cache = [];
  }
  setImportedPlaces(cache);
  return cache;
}

function write(places: ImportedPlace[]) {
  cache = places;
  setImportedPlaces(places);
  try {
    localStorage.setItem(KEY, JSON.stringify(places));
  } catch {
    // Storage full or blocked: the list still works until the page is closed.
  }
  for (const listener of listeners) listener();
}

export const libraryPlaces = (): ImportedPlace[] => read();

export const placeById = (id: string): ImportedPlace | undefined => read().find((p) => p.id === id);

/** Adds a place, or replaces the one with the same id. */
export function rememberPlace(place: ImportedPlace) {
  const places = read();
  write(places.some((p) => p.id === place.id) ? places.map((p) => (p.id === place.id ? place : p)) : [...places, place]);
}

/** Adds places that came in a project file, keeping any already here (they may have been edited since). */
export function rememberPlacesFrom(places: unknown) {
  if (!Array.isArray(places)) return;
  const known = new Set(read().map((p) => p.id));
  const fresh = places.filter(valid).filter((p) => !known.has(p.id));
  if (fresh.length) write([...read(), ...fresh]);
}

export function updatePlace(id: string, change: (place: ImportedPlace) => ImportedPlace) {
  write(read().map((p) => (p.id === id ? change(p) : p)));
}

/** Takes a place off the list; projects that use it show the plain studio until it is imported again. */
export function forgetPlace(id: string) {
  write(read().filter((p) => p.id !== id));
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Calls `listener` whenever the places change. */
export const onPlacesChange = subscribe;

export function usePlaces(): ImportedPlace[] {
  return useSyncExternalStore(subscribe, read);
}

// The places are worlds from the moment the page opens, before any project is shown.
read();
