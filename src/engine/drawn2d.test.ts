import * as THREE from 'three';
import { afterAll, describe, expect, it } from 'vitest';
import type { PreparedVoice } from '../audio/voice';
import { forgetModel, libraryModel, rememberModel, updateDrawing } from '../library';
import { forgetObject, rememberObject } from '../objectLibrary';
import { forgetPlace, rememberPlace } from '../placeLibrary';
import { parseScript, type SpeechLine } from '../script/parse';
import { planScene } from '../script/plan';
import { projectForStory } from '../story/prompt';
import { assetIds, drawingsUsed, placesUsed } from '../projectFile';
import { characterLook, getLook } from './characters';
import { boundsOfAlpha, type Drawing } from './images2d';
import { PICTURE_FRONT_Z, PICTURE_MIN_ZOOM, pictureShotWindow, pictureView } from './pictureStage';
import { standPose } from './pose';
import { allProps, findProp } from './props';
import { settingAt } from './setting';
import type { CharacterEntity, PrimitiveEntity, Project } from './types';
import { PLACE_PREFIX, getWorld, type ImportedPlace } from './worlds';

const drawing = (patch: Partial<Drawing> = {}): Drawing => ({ width: 500, height: 900, bounds: [100, 40, 400, 880], facing: 'right', size: 1.6, ...patch });

rememberModel({ assetId: 't-girl', fileName: 'pencil_girl.png', name: 'Pencil girl', body: 'person', drawing: drawing() });
rememberObject({ assetId: 't-cake', name: 'Birthday cake', fileName: 'cake.png', drawing: drawing({ width: 400, height: 360, bounds: [40, 40, 360, 340], size: 0.4 }) });
const street: ImportedPlace = {
  id: `${PLACE_PREFIX}t-street`,
  assetId: 't-street',
  fileName: 'my_street.png',
  name: 'My street',
  keywords: [],
  indoor: false,
  scale: 1,
  offset: [0, 0, 0],
  spots: [],
  blocks: [],
  picture: { width: 1600, height: 900, horizon: 0.45, person: 0.4 },
};
rememberPlace(street);
afterAll(() => {
  forgetModel('t-girl');
  forgetObject('t-cake');
  forgetPlace(street.id);
});

const empty = (): Project => ({ version: 1, name: 'T', scene: { duration: 5, fps: 30, entities: [], shots: [], narration: [] } });
const voice = (duration: number): PreparedVoice => ({ assetId: 'a', label: '', duration, lipSync: { rate: 30, open: [0], shape: ['aa'] } });
function plan(text: string) {
  const { lines } = parseScript(text);
  const voices = new Map(lines.filter((l): l is SpeechLine => l.kind === 'speech').map((l) => [l, voice(2)]));
  return planScene(empty(), lines, voices, { text, voices: {}, autoCamera: true, gap: 'normal' }).scene;
}

describe('pictures', () => {
  it('finds the drawn part of a picture from its see-through pixels', () => {
    const w = 6;
    const h = 5;
    const data = new Uint8ClampedArray(w * h * 4);
    for (const [x, y] of [
      [2, 1],
      [4, 3],
    ])
      data[(y * w + x) * 4 + 3] = 255;
    expect(boundsOfAlpha(data, w, h)).toEqual([2, 1, 5, 4]);
    expect(boundsOfAlpha(new Uint8ClampedArray(w * h * 4), w, h)).toEqual([0, 0, w, h]);
  });

  it('matches the camera to a background: its horizon, and a person at the front as tall as set', () => {
    const view = pictureView({ width: 1600, height: 900, horizon: 0.45, person: 0.4 }, 16 / 9);
    const { frame, camera } = view;
    const tall = frame.top - frame.bottom;
    expect(frame.top / tall).toBeCloseTo(0.45);
    // Where a point on stage appears, from the top of the frame, as a part of its height.
    const down = (y: number, z: number) => (frame.top - (y - camera.y) / (camera.z - z)) / tall;
    expect(down(0, PICTURE_FRONT_Z)).toBeCloseTo(1);
    expect(down(0, PICTURE_FRONT_Z) - down(1.6, PICTURE_FRONT_Z)).toBeCloseTo(0.4);
    // Further back, the ground rises towards the horizon and people get smaller.
    expect(down(0, -10)).toBeLessThan(0.75);
    expect(down(0, -10) - down(1.6, -10)).toBeLessThan(0.2);
    // The painting fills the frame exactly.
    const { backdrop } = view;
    const far = camera.z - backdrop.centre.z;
    expect((backdrop.centre.y + backdrop.height / 2 - camera.y) / far).toBeCloseTo(frame.top);
    expect((backdrop.centre.x + backdrop.width / 2) / far).toBeCloseTo(frame.right);
  });

  it('crops a picture of another shape to the 16:9 frame', () => {
    // A 4:3 picture loses some of its top and bottom; its horizon moves in the frame to match.
    const view = pictureView({ width: 1200, height: 900, horizon: 0.5, person: 0.4 }, 16 / 9);
    const tall = view.frame.top - view.frame.bottom;
    expect(view.frame.top / tall).toBeCloseTo(0.5);
    expect(view.backdrop.height / (view.camera.z - view.backdrop.centre.z)).toBeGreaterThan(tall * 1.2);
  });

  it('frames shots inside the picture round the characters, never too close', () => {
    const view = pictureView({ width: 1600, height: 900, horizon: 0.45, person: 0.4 }, 16 / 9);
    const f = view.frame;
    const inside = (w: typeof f) => w.left >= f.left - 1e-9 && w.right <= f.right + 1e-9 && w.top <= f.top + 1e-9 && w.bottom >= f.bottom - 1e-9;
    const one = [{ x: 0.5, z: 0, bottom: 0, top: 1.6 }];
    const close = pictureShotWindow(view, one, true);
    expect(inside(close)).toBe(true);
    expect((close.top - close.bottom) / (f.top - f.bottom)).toBeCloseTo(PICTURE_MIN_ZOOM);
    // A wide shot of two people far apart shows both.
    const two = [
      { x: -3, z: 1, bottom: 0, top: 1.6 },
      { x: 3, z: -1, bottom: 0, top: 1.2 },
    ];
    const wide = pictureShotWindow(view, two, false);
    expect(inside(wide)).toBe(true);
    for (const b of two) {
      const d = view.camera.z - b.z;
      expect(b.x / d).toBeGreaterThan(wide.left);
      expect(b.x / d).toBeLessThan(wide.right);
    }
    expect(pictureShotWindow(view, [], false)).toEqual(f);
  });
});

describe('drawn characters and objects', () => {
  it('makes a drawn character a look and a drawn object a prop', () => {
    const look = getLook('image:t-girl');
    expect(look.name).toBe('Pencil girl');
    expect(look.faceHeight).toBeCloseTo(1.6 * 0.88);
    expect(findProp('picks up the birthday cake')?.id).toBe('image:t-cake');
    expect(allProps().some((p) => p.id === 'image:t-cake')).toBe(true);
  });

  it('turns the drawing to face the way it walks, unless it is drawn from the front', () => {
    const body = getLook('image:t-girl').build('#fff') as unknown as { root: THREE.Object3D; applyPose: (p: ReturnType<typeof standPose>) => void };
    const sprite = () => body.root.getObjectByProperty('isSprite', true) as THREE.Sprite;
    const pose = standPose('person');
    body.root.rotation.y = Math.PI / 2; // facing +X: screen right
    body.applyPose(pose);
    expect(sprite().scale.x).toBeGreaterThan(0);
    body.root.rotation.y = -Math.PI / 2; // facing -X: screen left, so a drawing facing right is mirrored
    body.applyPose(pose);
    expect(sprite().scale.x).toBeLessThan(0);
    updateDrawing('t-girl', { facing: 'front' });
    body.applyPose(pose);
    expect(sprite().scale.x).toBeGreaterThan(0);
    updateDrawing('t-girl', { facing: 'right' });
    expect(libraryModel('t-girl')?.drawing?.facing).toBe('right');
  });

  it('plays a script with a drawn character and a drawn object in a painted place', () => {
    const scene = plan(
      ['Scene: my street, morning', 'Cast: Lily (Pencil girl), Max (boy)', 'Props: birthday cake', 'Lily: Look, a cake! (walks to the birthday cake)', 'Max: Happy birthday! (waves)', 'Lily: Thank you! (picks up the birthday cake)'].join('\n'),
    );
    expect(settingAt(scene, 0).world).toBe(street.id);
    expect(getWorld(street.id).place?.picture).toBeDefined();
    const lily = scene.entities.find((e): e is CharacterEntity => e.kind === 'character' && e.name === 'Lily')!;
    expect(lily.source).toEqual({ type: 'look', look: 'image:t-girl' });
    expect(characterLook(lily).name).toBe('Pencil girl');
    expect(lily.voices.length).toBe(2);
    const cake = scene.entities.find((e): e is PrimitiveEntity => e.kind === 'primitive' && e.prop === 'image:t-cake');
    expect(cake).toBeDefined();
    expect(cake!.held?.[0]?.characterId).toBe(lily.id);
  });

  it('offers drawn characters not in the scene to the AI, and not those already in it', () => {
    expect(projectForStory(empty().scene).imported).toContainEqual({ name: 'Pencil girl', description: 'a 2D character the user drew (pencil_girl.png)' });
    const scene = plan('Pencil girl: Hello!');
    expect(projectForStory(scene).imported.some((c) => c.name === 'Pencil girl')).toBe(false);
  });

  it('keeps the drawings and the painted place a project uses in its file', () => {
    const scene = plan(['Scene: my street', 'Props: birthday cake', 'Pencil girl: Hello! (picks up the birthday cake)'].join('\n'));
    const project = { ...empty(), scene };
    expect(assetIds(project)).toEqual(expect.arrayContaining(['t-girl', 't-cake', 't-street']));
    const used = drawingsUsed(project);
    expect(used.characters.map((c) => c.assetId)).toEqual(['t-girl']);
    expect(used.objects.map((o) => o.assetId)).toEqual(['t-cake']);
    expect(placesUsed(project).map((p) => p.picture?.horizon)).toEqual([0.45]);
  });
});
