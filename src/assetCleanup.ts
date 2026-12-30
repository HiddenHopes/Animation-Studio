import { assetIdsStored, deleteAsset, keepAssets } from './assets';
import type { Project } from './engine/types';
import { libraryModels } from './library';
import { libraryObjects } from './objectLibrary';
import { libraryPlaces } from './placeLibrary';
import { assetIds } from './projectFile';

/**
 * Stored files (voice recordings, imported models, drawings, scenes) that nothing uses any more are
 * removed, so the browser's storage does not fill up over time. Carefully: a file counts as unused
 * only when neither the project kept in this browser nor any of the user's libraries refers to it,
 * and it is removed only if it was already unused when the app was opened at least a week earlier.
 * That leaves time for Undo, for another tab still using it, and for a project replaced by mistake.
 */
export const UNUSED_FOR = 7 * 24 * 60 * 60 * 1000;
const KEY = 'animation-studio-unused-files';

/** Which unused files to remove now, and when each unused file still kept was first found unused. */
export function sortUnused(
  stored: readonly string[],
  inUse: ReadonlySet<string>,
  firstUnused: Readonly<Record<string, number>>,
  now: number,
): { remove: string[]; unused: Record<string, number> } {
  const remove: string[] = [];
  const unused: Record<string, number> = {};
  for (const id of stored) {
    if (inUse.has(id)) continue;
    const since = firstUnused[id] ?? now;
    if (now - since >= UNUSED_FOR) remove.push(id);
    else unused[id] = since;
  }
  return { remove, unused };
}

/** Every file the project and the user's libraries refer to. */
export function filesInUse(project: Project): Set<string> {
  return new Set([
    ...assetIds(project),
    ...libraryModels().map((m) => m.assetId),
    ...libraryObjects().map((o) => o.assetId),
    ...libraryPlaces().map((p) => p.assetId),
  ]);
}

function readFirstUnused(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEY) ?? '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

/** Looks for unused files once the app has opened, and removes those unused for a week. */
export async function cleanUpFiles(project: Project, now = Date.now()): Promise<number> {
  const stored = await assetIdsStored();
  if (stored.length) keepAssets();
  const { remove, unused } = sortUnused(stored, filesInUse(project), readFirstUnused(), now);
  for (const id of remove) await deleteAsset(id);
  try {
    localStorage.setItem(KEY, JSON.stringify(unused));
  } catch {
    // Storage full: the next visit looks again.
  }
  return remove.length;
}
