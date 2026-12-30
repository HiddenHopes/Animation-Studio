import { describe, expect, it } from 'vitest';
import { animalForName, characterLook, isAnimal } from './engine/characters';
import { setModelStatus } from './engine/modelStatus';
import { createCharacter } from './engine/project';
import type { CharacterEntity } from './engine/types';
import { syncModelFacts } from './modelSync';
import { parseScript } from './script/parse';
import { silenceAnimals } from './script/plan';

const imported = (assetId: string, fileName: string, name = 'Shiba') => createCharacter({ type: 'vrm', assetId, fileName }, name);

describe('imported four-legged models in scripts, sounds and stories', () => {
  it('names the animal from the file, a dog if the name says nothing', () => {
    expect(animalForName('shiba.glb')).toBe('dog');
    expect(animalForName('ginger_cat_lowpoly.glb')).toBe('cat');
    expect(animalForName('Horse-Rigged.gltf')).toBe('horse');
    expect(animalForName('model.glb')).toBe('dog');
  });

  it('records what a loaded model is, keeping the animal the user picked', () => {
    setModelStatus('a1', { state: 'ready', fileName: 'shiba.glb', kind: 'autoRigged', body: 'quadruped', face: [1.1, 0.4] });
    setModelStatus('a2', { state: 'ready', fileName: 'kid.glb', kind: 'autoRigged', body: 'person', face: [1.2, 0] });
    const picked = imported('a1', 'shiba.glb', 'Kitty');
    if (picked.source.type === 'vrm') picked.source.like = 'cat';
    const next = syncModelFacts([imported('a1', 'shiba.glb'), imported('a2', 'kid.glb', 'Kid'), picked, imported('a3', 'pending.glb')])!;
    const [dog, kid, cat, pending] = next as CharacterEntity[];
    expect(dog.source).toMatchObject({ like: 'dog', face: [1.1, 0.4] });
    expect(kid.source).toMatchObject({ face: [1.2, 0] });
    expect(kid.source).not.toHaveProperty('like');
    expect(cat.source).toMatchObject({ like: 'cat' });
    expect(pending.source).not.toHaveProperty('face');
    // Nothing more to write the second time round.
    expect(syncModelFacts(next)).toBeNull();
  });

  it('treats an imported dog as a dog, measured to its own size', () => {
    const shiba = imported('a1', 'shiba.glb');
    if (shiba.source.type === 'vrm') Object.assign(shiba.source, { like: 'dog', face: [1.1, 0.4] });
    const look = characterLook(shiba);
    expect(look.body).toBe('quadruped');
    expect(isAnimal(look)).toBe(true);
    expect(look.sound).toBe('bark');
    expect(look.faceHeight).toBe(1.1);
    expect(look.faceForward).toBe(0.4);
    // An imported person is still a person-shaped stand-in.
    expect(characterLook(imported('a2', 'kid.glb')).body).toBeUndefined();
  });

  it("barks instead of talking when the script's animals don't talk", () => {
    const shiba = imported('a1', 'shiba.glb');
    if (shiba.source.type === 'vrm') shiba.source.like = 'dog';
    const { lines } = parseScript('Shiba: Hello there!');
    const [line] = silenceAnimals(lines, {}, [shiba], false);
    expect(line.kind).toBe('action');
    expect(line.kind === 'action' && line.sound).toBe('bark');
    expect(silenceAnimals(lines, {}, [shiba], true)[0].kind).toBe('speech');
  });
});
