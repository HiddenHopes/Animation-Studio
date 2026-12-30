import { getAsset, putAssetAs } from './assets';
import { parseProject } from './engine/project';
import { settingSpans } from './engine/setting';
import type { Project } from './engine/types';
import { getWorld, type ImportedPlace } from './engine/worlds';
import { rememberPlacesFrom } from './placeLibrary';
import { libraryModel, rememberModel, type LibraryModel } from './library';
import { libraryObjects, rememberObjectsFrom, type LibraryObject } from './objectLibrary';
import { imageAssetOf } from './engine/sprite2d';
import { isDrawing } from './engine/images2d';

/**
 * Saved project files carry their own voice recordings and imported models, so a project opened in
 * another browser or on another PC still has its sound. Inside the file they sit under "assets",
 * keyed by the same ids the project uses, as data URLs.
 */
type ProjectFile = Project & {
  assets?: Record<string, string>;
  places?: ImportedPlace[];
  /** The user's 2D drawings the project uses, with what is known about them (facing, size, mouth). */
  drawings?: { characters?: LibraryModel[]; objects?: LibraryObject[] };
};

/** The drawn characters and objects (the user's 2D pictures) the project uses. */
export function drawingsUsed(project: Project): { characters: LibraryModel[]; objects: LibraryObject[] } {
  const characters = new Map<string, LibraryModel>();
  const objects = new Map<string, LibraryObject>();
  for (const e of project.scene.entities) {
    const look = e.kind === 'character' && e.source.type === 'look' ? imageAssetOf(e.source.look) : undefined;
    const model = look ? libraryModel(look) : undefined;
    if (model?.drawing) characters.set(model.assetId, model);
    const prop = e.kind === 'primitive' ? imageAssetOf(e.prop) : undefined;
    const object = prop === undefined ? undefined : libraryObjects().find((o) => o.assetId === prop);
    if (object) objects.set(object.assetId, object);
  }
  return { characters: [...characters.values()], objects: [...objects.values()] };
}

/** The user's imported scenes the project shows, with what was learnt about them. */
export function placesUsed(project: Project): ImportedPlace[] {
  const places = settingSpans(project.scene).map((s) => getWorld(s.setting.world).place);
  return [...new Map(places.filter((p): p is ImportedPlace => !!p).map((p) => [p.id, p])).values()];
}

/** Fired on window when a project file was opened (and its files stored), so missing-sound checks look again. */
export const ASSETS_STORED = 'animation-assets-stored';

/** Every stored file the project refers to: voice clips and imported character models. */
export function assetIds(project: Project): string[] {
  const ids = new Set<string>();
  for (const e of project.scene.entities) {
    if (e.kind !== 'character') continue;
    if (e.source.type === 'vrm') ids.add(e.source.assetId);
    for (const clip of e.voices) ids.add(clip.assetId);
  }
  for (const clip of project.scene.narration) ids.add(clip.assetId);
  for (const place of placesUsed(project)) ids.add(place.assetId);
  // 2D drawings: characters' looks and objects' props are "image:" and the picture's id.
  for (const e of project.scene.entities) {
    const picture = e.kind === 'character' ? (e.source.type === 'look' ? imageAssetOf(e.source.look) : undefined) : e.kind === 'primitive' ? imageAssetOf(e.prop) : undefined;
    if (picture) ids.add(picture);
  }
  return [...ids];
}

function toDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/** The video's title: its opening title card if it has one, otherwise the project's name. */
export function videoTitle(project: Project): string {
  const card = project.scene.captions?.find((c) => c.kind === 'title')?.text.trim();
  return card || project.name.trim() || 'Animation';
}

/** "The Rainy Picnic - 2026-12-15.anim.json": the title made safe for a file name, and today's date. */
export function datedFileName(project: Project, extension: string, date = new Date()): string {
  const safe =
    videoTitle(project)
      .replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/[. ]+$/, '')
      .slice(0, 80) || 'Animation';
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return `${safe} - ${day}.${extension}`;
}

/** The project as a file, with the voices and models it uses stored inside. */
export async function projectFileBlob(project: Project): Promise<Blob> {
  const assets: Record<string, string> = {};
  for (const id of assetIds(project)) {
    const file = await getAsset(id).catch(() => undefined);
    if (file) assets[id] = await toDataUrl(file);
  }
  const places = placesUsed(project);
  const drawings = drawingsUsed(project);
  const data: ProjectFile = {
    ...project,
    ...(places.length && { places }),
    ...((drawings.characters.length || drawings.objects.length) && { drawings }),
    ...(Object.keys(assets).length && { assets }),
  };
  return new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
}

/**
 * Reads a project file and stores the voices, models and pictures that came inside it on this PC.
 * The project is checked first: a file that is not a usable project changes nothing here. Only files
 * the project (or the places and drawings that came with it) uses are stored, and a file already
 * stored here is kept as it is.
 */
export async function readProjectFile(text: string): Promise<Project> {
  let data: ProjectFile;
  try {
    data = JSON.parse(text) as ProjectFile;
  } catch {
    throw new Error('This file is not an Animation Studio project.');
  }
  if (!data || typeof data !== 'object') throw new Error('This file is not an Animation Studio project.');
  const { assets, places, drawings, ...rest } = data;
  const project = parseProject(JSON.stringify(rest));

  rememberPlacesFrom(places);
  rememberObjectsFrom(drawings?.objects);
  const characters = Array.isArray(drawings?.characters) ? drawings.characters : [];
  for (const model of characters) {
    const usable = model && typeof model.assetId === 'string' && typeof model.name === 'string' && typeof model.fileName === 'string' && isDrawing(model.drawing);
    if (usable && !libraryModel(model.assetId)) rememberModel(model);
  }

  if (assets && typeof assets === 'object') {
    const wanted = new Set([
      ...assetIds(project),
      ...(Array.isArray(places) ? places : []).map((p) => p?.assetId),
      ...(Array.isArray(drawings?.objects) ? drawings.objects : []).map((o) => o?.assetId),
      ...characters.map((m) => m?.assetId),
    ]);
    for (const [id, url] of Object.entries(assets)) {
      if (!wanted.has(id) || typeof url !== 'string' || !url.startsWith('data:')) continue;
      if (await getAsset(id).catch(() => undefined)) continue;
      const file = await (await fetch(url)).blob();
      await putAssetAs(id, file);
    }
  }
  window.dispatchEvent(new Event(ASSETS_STORED));
  return project;
}

/** Voice clips whose recordings are not stored in this browser, so they would play silently. */
export async function missingVoiceIds(project: Project): Promise<Set<string>> {
  const ids = new Set<string>();
  const clips = [...project.scene.entities.flatMap((e) => (e.kind === 'character' ? e.voices : [])), ...project.scene.narration];
  const found = await Promise.all(clips.map((c) => getAsset(c.assetId).catch(() => undefined)));
  clips.forEach((c, i) => {
    if (!found[i]) ids.add(c.assetId);
  });
  return ids;
}
