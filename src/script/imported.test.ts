import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { characterLook } from '../engine/characters';
import { evaluateTransform } from '../engine/evaluate';
import { analysePlace } from '../engine/placeAnalysis';
import { settingAt } from '../engine/setting';
import type { CharacterEntity, Project } from '../engine/types';
import { PLACE_PREFIX, type ImportedPlace } from '../engine/worlds';
import { forgetModel, rememberModel, renameModel } from '../library';
import { forgetPlace, rememberPlace } from '../placeLibrary';
import { projectForStory, storyMessages } from '../story/prompt';
import { parseScript, type SpeechLine } from './parse';
import { planScene } from './plan';

const voice = (duration: number): PreparedVoice => ({ assetId: 'a', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });

function box(name: string, size: [number, number, number], x: number, z: number) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(...size), new THREE.MeshStandardMaterial());
  mesh.name = name;
  mesh.position.set(x, size[1] / 2, z);
  return mesh;
}

const room = new THREE.Group();
room.add(box('Floor', [10, 0.02, 8], 0, 0), box('Sofa', [2, 0.85, 0.9], 0, -3), box('Table', [1.2, 0.75, 0.8], 2.5, 0));
const place: ImportedPlace = { id: `${PLACE_PREFIX}test-room`, assetId: 'test-room', fileName: 'cosy_den.glb', ...analysePlace(room, 'Cosy den') };
rememberPlace(place);
rememberModel({ assetId: 'test-shiba', fileName: 'shiba.glb', body: 'quadruped', like: 'dog' });
renameModel('test-shiba', 'Shiba');
afterAll(() => {
  forgetPlace(place.id);
  forgetModel('test-shiba');
});

const empty = (): Project => ({ version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } });

function plan(text: string) {
  const { lines } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  return planScene(empty(), lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal' }).scene;
}

describe('imported places and characters in scripts', () => {
  it('casts an imported model named on the Cast line, and plays the scene in an imported place', () => {
    const scene = plan(['Scene: cosy den, evening', 'Cast: Mia (girl), Buddy (Shiba)', 'Mia: Come here, Buddy! (sits on the sofa)', 'Buddy: Woof! (walk to Mia)'].join('\n'));
    expect(settingAt(scene, 0).world).toBe(place.id);
    const buddy = scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name === 'Buddy')!;
    expect(buddy.source).toMatchObject({ type: 'vrm', assetId: 'test-shiba', fileName: 'shiba.glb', like: 'dog' });
    expect(characterLook(buddy).body).toBe('quadruped');
    // Animals do not talk by default: the imported dog barks like the built-in one.
    expect(buddy.voices.length).toBe(0);
    const mia = scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name === 'Mia')!;
    const sofa = place.spots.find((s) => s.id === 'sofa')!;
    const at = evaluateTransform(mia, 3).position;
    expect(Math.hypot(at[0] - sofa.position[0], at[2] - sofa.position[2])).toBeLessThan(0.8);
    expect(mia.motions.some((m) => m.motion === 'sit')).toBe(true);
  });

  it('casts a speaker who has the name of an imported model', () => {
    const scene = plan('Shiba: Woof!');
    const shiba = scene.entities.find((e): e is CharacterEntity => e.kind === 'character')!;
    expect(shiba.source).toMatchObject({ type: 'vrm', assetId: 'test-shiba' });
  });

  it('tells the AI about imported characters not in the scene and about imported places', () => {
    const project = projectForStory(empty().scene);
    expect(project.imported).toEqual([{ name: 'Shiba', description: "a dog that walks on four legs (the user's own 3D model)" }]);
    const [system, user] = storyMessages({ idea: 'a cosy evening', length: 'short', narrator: false, characters: [], imported: project.imported });
    expect(user.content).toContain('- Shiba: a dog');
    expect(user.content).toContain("The user's own imported places");
    expect(user.content).toContain('cosy den');
    expect(system.content).toMatch(/cosy den \(outdoors, the user's own imported scene\): .*sofa \(seat\)/);
  });
});
