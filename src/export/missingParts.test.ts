import { afterEach, describe, expect, it } from 'vitest';
import { createCharacter, createDefaultProject, createProp } from '../engine/project';
import { IMAGE_LOOK } from '../engine/sprite2d';
import type { Scene, VoiceClip } from '../engine/types';
import { PLACE_PREFIX, setImportedPlaces, type ImportedPlace } from '../engine/worlds';
import { DRAFT_PREFIX } from '../audio/voiceSource';
import { missingParts, type LoadProbes } from './missingParts';

const allLoaded: LoadProbes = { modelFailed: () => false, imageMissing: () => false, placeLoaded: () => true, voiceLoaded: () => true };

const voice = (assetId: string, label: string, start = 0): VoiceClip => ({
  id: assetId,
  assetId,
  label,
  start,
  duration: 1,
  volume: 1,
  lipSyncEnabled: false,
  lipSync: [] as unknown as VoiceClip['lipSync'],
});

function place(assetId: string, picture: boolean): ImportedPlace {
  return {
    id: PLACE_PREFIX + assetId,
    assetId,
    fileName: `${assetId}.${picture ? 'png' : 'glb'}`,
    name: assetId,
    keywords: [],
    indoor: false,
    scale: 1,
    offset: [0, 0, 0],
    spots: [],
    blocks: [],
    ...(picture ? { picture: {} as ImportedPlace['picture'] } : {}),
  };
}

function scene(): Scene {
  const s = createDefaultProject().scene;
  const mia = createCharacter({ type: 'vrm', assetId: 'm1', fileName: 'mia.vrm' }, 'Mia');
  const ben = createCharacter({ type: 'look', look: IMAGE_LOOK + 'd1' }, 'Ben');
  ben.voices = [voice('v1', 'Hello there.'), voice('v2', 'Too late.', s.duration + 5), voice(`${DRAFT_PREFIX}x`, 'Not voiced yet.')];
  const kite = { ...createProp({ id: 'kite', name: 'Kite', color: '#f00' }), prop: IMAGE_LOOK + 'd2' };
  return { ...s, entities: [...s.entities, mia, ben, kite] };
}

describe('missingParts', () => {
  afterEach(() => setImportedPlaces([]));

  it('lists nothing when everything loaded', () => {
    expect(missingParts(scene(), allLoaded)).toEqual([]);
  });

  it('names models, drawings and voices that could not be loaded', () => {
    const missing = missingParts(scene(), {
      modelFailed: (id) => id === 'm1',
      imageMissing: (id) => id === 'd1' || id === 'd2',
      placeLoaded: () => true,
      voiceLoaded: () => false,
    });
    // The voice past the end of the scene is not heard anyway, and a draft line has no sound on purpose.
    expect(missing).toEqual(['Mia’s model (mia.vrm)', 'the drawing of Ben', 'the drawing of Kite', 'the voice line “Hello there.”']);
  });

  it('checks a 3D place by its model and a picture place by its picture', () => {
    setImportedPlaces([place('room', false), place('beach', true)]);
    const s = scene();
    const inRoom = { ...s, world: PLACE_PREFIX + 'room' };
    const onBeach = { ...s, world: PLACE_PREFIX + 'beach' };
    expect(missingParts(inRoom, { ...allLoaded, placeLoaded: () => false })).toEqual(['the place “room” (room.glb)']);
    expect(missingParts(onBeach, { ...allLoaded, placeLoaded: () => false })).toEqual([]);
    expect(missingParts(onBeach, { ...allLoaded, imageMissing: (id) => id === 'beach' })).toEqual(['the place “beach” (beach.png)']);
  });

  it('notices a place that is no longer in this browser', () => {
    expect(missingParts({ ...scene(), world: PLACE_PREFIX + 'gone' }, allLoaded)).toEqual(['a place that was removed from this browser']);
  });
});
