import { describe, expect, it } from 'vitest';
import { createDefaultProject } from './engine/project';
import { assetIds, datedFileName, videoTitle } from './projectFile';
import { withVoiceClips } from './script/build';
import type { CharacterEntity, VoiceClip } from './engine/types';

const clip = (id: string, assetId: string): VoiceClip => ({
  id,
  assetId,
  label: 'Hello',
  start: 1,
  duration: 1,
  volume: 1,
  lipSyncEnabled: true,
  lipSync: { rate: 30, open: [], shape: [] },
});

describe('project files', () => {
  it('are named after the video title and the date', () => {
    const project = createDefaultProject();
    const day = new Date(2026, 11, 5);
    project.scene.captions = [{ id: 'c', kind: 'title', text: 'The Rainy: Picnic?', start: 0, duration: 2 }];
    expect(videoTitle(project)).toBe('The Rainy: Picnic?');
    expect(datedFileName(project, 'anim.json', day)).toBe('The Rainy Picnic - 2026-12-05.anim.json');
    project.scene.captions = [];
    project.name = '';
    expect(datedFileName(project, 'mp4', day)).toBe('Animation - 2026-12-05.mp4');
  });

  it('list the voices and models they carry, and take re-recorded voices', () => {
    const project = createDefaultProject();
    const alex = project.scene.entities.find((e): e is CharacterEntity => e.kind === 'character')!;
    alex.voices = [clip('v1', 'a1')];
    project.scene.narration = [clip('n1', 'a2')];
    expect(assetIds(project).sort()).toEqual(['a1', 'a2']);

    const fresh = { ...clip('v1', 'b1'), duration: 2.5 };
    const next = withVoiceClips(project, new Map([['v1', fresh]]));
    const after = next.scene.entities.find((e): e is CharacterEntity => e.id === alex.id)!;
    expect(after.voices[0]).toMatchObject({ assetId: 'b1', duration: 2.5 });
    expect(next.scene.narration[0].assetId).toBe('a2');
  });
});

describe('imported places in project files', () => {
  it('lists the places a project shows and their model files', async () => {
    const { setImportedPlaces, PLACE_PREFIX } = await import('./engine/worlds');
    const { placesUsed, assetIds } = await import('./projectFile');
    const place = { id: `${PLACE_PREFIX}den`, assetId: 'den', fileName: 'den.glb', name: 'Den', keywords: [], indoor: true, scale: 1, offset: [0, 0, 0] as [number, number, number], spots: [], blocks: [] };
    setImportedPlaces([place]);
    try {
      const project: import('./engine/types').Project = {
        version: 1,
        name: 'T',
        scene: { duration: 10, fps: 30, entities: [], shots: [], narration: [], world: 'park', changes: [{ id: 'c', start: 4, world: place.id, light: 'day' as const, weather: 'clear' as const, wind: 'calm' as const }] },
      };
      expect(placesUsed(project)).toEqual([place]);
      expect(assetIds(project)).toEqual(['den']);
    } finally {
      setImportedPlaces([]);
    }
  });
});
