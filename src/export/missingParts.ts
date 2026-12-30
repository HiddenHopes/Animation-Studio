import { isDraftVoice } from '../audio/voiceSource';
import { imageMissing } from '../engine/images2d';
import { modelStatus } from '../engine/modelStatus';
import { loadedPlaceModel } from '../engine/placeModel';
import { allVoiceClips } from '../engine/project';
import { imageAssetOf } from '../engine/sprite2d';
import type { Scene } from '../engine/types';
import { PLACE_PREFIX, getWorld } from '../engine/worlds';

/** What the scene uses and whether it loaded, asked once everything has had its chance to load. */
export interface LoadProbes {
  modelFailed(assetId: string): boolean;
  imageMissing(assetId: string): boolean;
  placeLoaded(assetId: string): boolean;
  voiceLoaded(assetId: string): boolean;
}

/**
 * The parts of a scene whose files could not be loaded, in words for the user ("Mia’s model
 * (mia.vrm)"): a video made now would leave them out or show them plain.
 */
export function missingParts(scene: Scene, probes: LoadProbes): string[] {
  const missing: string[] = [];
  for (const e of scene.entities) {
    if (e.kind === 'character' && e.source.type === 'vrm' && probes.modelFailed(e.source.assetId)) {
      missing.push(`${e.name}’s model (${e.source.fileName})`);
    }
    const drawing = e.kind === 'character' && e.source.type === 'look' ? imageAssetOf(e.source.look) : e.kind === 'primitive' ? imageAssetOf(e.prop) : undefined;
    if (drawing && probes.imageMissing(drawing)) missing.push(`the drawing of ${e.name}`);
  }
  // The scene's own world ids: a removed place has already been swapped for the studio in its settings.
  const worlds = new Set([scene.world, ...(scene.changes ?? []).filter((c) => c.start < scene.duration).map((c) => c.world)]);
  for (const id of worlds) {
    const world = getWorld(id);
    if (id?.startsWith(PLACE_PREFIX) && world.id !== id) {
      missing.push('a place that was removed from this browser');
      continue;
    }
    const place = world.place;
    if (!place) continue;
    const loaded = place.picture ? !probes.imageMissing(place.assetId) : probes.placeLoaded(place.assetId);
    if (!loaded) missing.push(`the place “${place.name}” (${place.fileName})`);
  }
  // A draft line has no sound on purpose (it is voiced later), so it is not missing.
  const silent = allVoiceClips(scene).filter((c) => c.start < scene.duration && !isDraftVoice(c.assetId) && !probes.voiceLoaded(c.assetId));
  if (silent.length === 1) missing.push(`the voice line “${silent[0].label}”`);
  else if (silent.length > 1) missing.push(`${silent.length} voice lines`);
  return [...new Set(missing)];
}

/** The probes for this page: the editor's loaders, after the stage has loaded the scene. */
export function pageProbes(voices: Map<string, boolean>): LoadProbes {
  return {
    // Still loading after the wait counts as missing too.
    modelFailed: (id) => {
      const state = modelStatus(id)?.state;
      return state === 'failed' || state === 'loading';
    },
    imageMissing,
    placeLoaded: (id) => !!loadedPlaceModel(id),
    voiceLoaded: (id) => voices.get(id) ?? false,
  };
}
