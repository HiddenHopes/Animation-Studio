import { beforeEach, describe, expect, it } from 'vitest';
import { GRAPHIC_PRESETS, graphicFromPreset, getGraphicPreset } from './graphicPresets';
import {
  counterValue,
  drawGraphic,
  drawGraphics,
  graphicBox,
  graphicMotion,
  isGraphicLike,
  keyedPose,
  normalizeGraphic,
  restingPlace,
} from './motionGraphics';
import { hasOverlay } from './overlay';
import { createDefaultProject, parseProject, projectProblem } from './project';
import type { Graphic } from './types';
import { changeKey, useEditor } from '../store';

/** A canvas context that records what is drawn; text is 0.5 px wide per pixel of font size per letter. */
function recorder() {
  const calls: { name: string; args: unknown[]; alpha: number }[] = [];
  const state: Record<string, unknown> = { globalAlpha: 1, font: '10px sans' };
  const stack: Record<string, unknown>[] = [];
  const ctx = new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return (text: string) => ({ width: [...text].length * parseFloat(String(target.font).replace(/^\D*(\d+(\.\d+)?)px.*$/, '$1')) * 0.5 });
      if (prop === 'createLinearGradient' || prop === 'createRadialGradient') return () => ({ addColorStop() {} });
      if (prop === 'save') return () => stack.push({ ...target });
      if (prop === 'restore') return () => Object.assign(target, stack.pop());
      return (...args: unknown[]) => calls.push({ name: prop, args, alpha: target.globalAlpha as number });
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
  return { ctx, calls, drawn: (name: string) => calls.filter((c) => c.name === name) };
}

const make = (patch: Partial<Graphic> = {}): Graphic => normalizeGraphic({ id: 'g1', kind: 'text', text: 'Hello', start: 1, duration: 4, ...patch });

describe('motion graphics: timing and movement', () => {
  it('comes in, stays, and goes out', () => {
    const g = make({ enter: 'fade', exit: 'fade', enterTime: 0.5, exitTime: 0.5 });
    expect(graphicMotion(g, 0).alpha).toBe(0);
    expect(graphicMotion(g, 0.25).alpha).toBeCloseTo(0.5, 5);
    expect(graphicMotion(g, 2).alpha).toBe(1);
    expect(graphicMotion(g, 4).alpha).toBe(0);
  });

  it('slides in from a side and pops with an overshoot', () => {
    const slide = make({ enter: 'slide-left', enterTime: 1 });
    expect(graphicMotion(slide, 0).dx).toBeLessThan(-0.5);
    expect(graphicMotion(slide, 1).dx).toBe(0);
    const pop = make({ enter: 'pop', enterTime: 1 });
    const peak = Math.max(...[0.5, 0.6, 0.7, 0.8].map((t) => graphicMotion(pop, t).scale));
    expect(peak).toBeGreaterThan(1.02);
    expect(graphicMotion(pop, 1).scale).toBeCloseTo(1, 5);
  });

  it('reveals text bit by bit, and only text', () => {
    const typed = make({ enter: 'typewriter', enterTime: 2 });
    expect(graphicMotion(typed, 1)).toMatchObject({ reveal: 0.5, revealBy: 'typewriter', alpha: 1 });
    const star = make({ kind: 'sticker', enter: 'typewriter', enterTime: 2 });
    expect(graphicMotion(star, 1)).toMatchObject({ reveal: 1, revealBy: 'all' });
    expect(graphicMotion(star, 1).alpha).toBeLessThan(1);
  });

  it('shares a short graphic between coming in and going out', () => {
    const g = make({ duration: 1, enter: 'fade', exit: 'fade', enterTime: 2, exitTime: 2 });
    expect(graphicMotion(g, 0.5).alpha).toBeCloseTo(1, 5);
  });

  it('eases between keys and holds before and after them', () => {
    const g = make({
      keys: [
        { time: 1, x: 0.2, y: 0.5, scale: 1, rotation: 0, opacity: 1 },
        { time: 3, x: 0.8, y: 0.5, scale: 2, rotation: 90, opacity: 0.5 },
      ],
    });
    expect(keyedPose(g, 0).x).toBe(0.2);
    expect(keyedPose(g, 2)).toMatchObject({ x: 0.5, scale: 1.5, rotation: 45, opacity: 0.75 });
    expect(keyedPose(g, 3.9).x).toBe(0.8);
  });

  it('counts up while fully on screen', () => {
    const g = make({ kind: 'counter', from: 0, to: 100, enterTime: 0.5, exitTime: 0.5, duration: 4 });
    expect(counterValue(g, 0.5)).toBe(0);
    expect(counterValue(g, 3.5)).toBe(100);
    expect(counterValue(g, 2)).toBeGreaterThan(50);
  });

  it('stays beside a followed character, and hides when they cannot be seen', () => {
    const g = make({ kind: 'bubble', follow: 'mia', offset: [0.1, -0.2] });
    const place = restingPlace(g, 1, (id) => (id === 'mia' ? [0.4, 0.3] : null));
    expect(place?.x).toBeCloseTo(0.5, 5);
    expect(place?.y).toBeCloseTo(0.1, 5);
    expect(place?.anchor).toEqual([0.4, 0.3]);
    expect(restingPlace(g, 1, () => null)).toBeNull();
    // A callout stays where it is and points at them.
    const callout = make({ kind: 'callout', follow: 'mia', x: 0.8, y: 0.2 });
    expect(restingPlace(callout, 1, () => [0.4, 0.3])).toEqual({ x: 0.8, y: 0.2, anchor: [0.4, 0.3] });
  });
});

describe('motion graphics: drawing', () => {
  it('draws every preset through its whole life without trouble', () => {
    for (const preset of GRAPHIC_PRESETS) {
      const g = graphicFromPreset(preset, `p-${preset.id}`, 0, preset.followsCharacter ? 'mia' : undefined);
      const { ctx, calls } = recorder();
      for (let t = 0; t <= g.duration; t += 0.1) drawGraphic(ctx, g, t, 1280, 720, () => [0.5, 0.4]);
      expect(calls.length, preset.id).toBeGreaterThan(0);
    }
  });

  it('types text out a letter at a time', () => {
    const g = make({ text: 'abcd', enter: 'typewriter', enterTime: 1, start: 0, background: undefined });
    const at = (t: number) => {
      const { ctx, drawn } = recorder();
      drawGraphic(ctx, g, t, 1280, 720);
      return drawn('fillText').map((c) => c.args[0]).join('');
    };
    expect(at(0.5)).toBe('ab');
    expect(at(2)).toBe('abcd');
  });

  it('draws nothing before it starts or after it ends', () => {
    const { ctx, calls } = recorder();
    drawGraphic(ctx, make(), 0.5, 1280, 720);
    drawGraphic(ctx, make(), 5.5, 1280, 720);
    expect(calls).toHaveLength(0);
  });

  it('draws transitions apart from the rest, to go over everything', () => {
    const wipe = graphicFromPreset(getGraphicPreset('wipe')!, 'w', 1);
    const text = make({ start: 0, duration: 3 });
    const main = recorder();
    drawGraphics(main.ctx, [wipe, text], 1, 1280, 720, undefined, false);
    expect(main.drawn('fillText').length).toBeGreaterThan(0);
    expect(main.drawn('fillRect')).toHaveLength(0);
    const over = recorder();
    drawGraphics(over.ctx, [wipe, text], 1, 1280, 720, undefined, true);
    expect(over.drawn('fillText')).toHaveLength(0);
    // At its middle a wipe covers the whole frame.
    const mid = over.drawn('fillRect')[0].args as number[];
    expect(mid[2]).toBeCloseTo(1280, 0);
  });

  it('finds a graphic’s box at rest, to pick and drag it', () => {
    const { ctx } = recorder();
    const g = make({ x: 0.25, y: 0.5, scale: 2, rotation: 90, enter: 'zoom' });
    const box = graphicBox(ctx, g, 1.05, 1000, 500)!;
    expect(box.cx).toBe(250);
    expect(box.cy).toBe(250);
    expect(box.rotation).toBeCloseTo(Math.PI / 2, 5);
    expect(box.w).toBeGreaterThan(box.h);
    expect(graphicBox(ctx, g, 9, 1000, 500)).toBeNull();
  });
});

describe('motion graphics in projects', () => {
  beforeEach(() => useEditor.getState().newProject());

  it('reads graphics from a file, filling in what is missing, and turns away damaged ones', () => {
    const project = createDefaultProject();
    const data = JSON.parse(JSON.stringify(project));
    data.scene.graphics = [{ id: 'a', kind: 'sticker', start: 1, duration: 2, text: '⭐', enter: 'whoosh', size: 99 }];
    const read = parseProject(JSON.stringify(data));
    expect(read.scene.graphics![0]).toMatchObject({ kind: 'sticker', enter: 'fade', size: 1, x: 0.5, opacity: 1 });
    data.scene.graphics = [{ id: 'b', kind: 'hologram', start: 0, duration: 1 }];
    expect(projectProblem(data)).toMatch(/motion graphics/);
    expect(isGraphicLike({ id: 'x', kind: 'text', start: 0, duration: 0 })).toBe(false);
    expect(hasOverlay({ ...project.scene, graphics: [make()] })).toBe(true);
  });

  it('adds a preset at the playhead, beside the selected character, and shows the shot view', () => {
    const s = useEditor.getState();
    const alex = s.project.scene.entities.find((e) => e.kind === 'character')!;
    s.select(alex.id);
    s.setTime(2);
    s.addGraphic('speech');
    const after = useEditor.getState();
    const g = after.project.scene.graphics!.at(-1)!;
    expect(g).toMatchObject({ kind: 'bubble', start: 2, follow: alex.id });
    expect(after.selectedGraphicId).toBe(g.id);
    expect(after.selectedId).toBeNull();
    expect(after.viewMode).toBe('shot');
    // A transition is centred on the playhead.
    s.addGraphic('iris');
    const iris = useEditor.getState().project.scene.graphics!.at(-1)!;
    expect(iris.start + iris.duration / 2).toBeCloseTo(2, 5);
  });

  it('moves a graphic by hand, or sets a key once it is animated', () => {
    const s = useEditor.getState();
    s.setTime(1);
    s.addGraphic('headline');
    const id = useEditor.getState().selectedGraphicId!;
    s.placeGraphic(id, { x: 0.3, y: 0.6 });
    const moved = () => useEditor.getState().project.scene.graphics!.find((g) => g.id === id)!;
    expect(moved()).toMatchObject({ x: 0.3, y: 0.6 });
    expect(moved().keys).toBeUndefined();

    s.keyGraphic(id);
    s.setTime(2);
    s.placeGraphic(id, { x: 0.7 });
    expect(moved().keys).toEqual([
      { time: 0, x: 0.3, y: 0.6, scale: 1, rotation: 0, opacity: 1 },
      { time: 1, x: 0.7, y: 0.6, scale: 1, rotation: 0, opacity: 1 },
    ]);
    s.removeGraphicKey(id, 1);
    s.removeGraphicKey(id, 0);
    expect(moved().keys).toBeUndefined();
    expect(moved().x).toBe(0.3);
  });

  it('moves a following graphic beside its character', () => {
    const s = useEditor.getState();
    const alex = s.project.scene.entities.find((e) => e.kind === 'character')!;
    s.select(alex.id);
    s.addGraphic('surprise');
    const id = useEditor.getState().selectedGraphicId!;
    const before = useEditor.getState().project.scene.graphics!.find((g) => g.id === id)!;
    s.placeGraphic(id, { x: before.x + 0.05, y: before.y });
    const after = useEditor.getState().project.scene.graphics!.find((g) => g.id === id)!;
    expect(after.offset![0]).toBeCloseTo(0.05, 5);
    expect(after.offset![1]).toBeCloseTo(-0.1, 5);
    expect(after.x).toBe(before.x);
  });

  it('duplicates, reorders and deletes graphics', () => {
    const s = useEditor.getState();
    s.addGraphic('heart');
    const first = useEditor.getState().selectedGraphicId!;
    s.duplicateGraphic(first);
    const copy = useEditor.getState().selectedGraphicId!;
    const ids = () => useEditor.getState().project.scene.graphics!.map((g) => g.id);
    expect(ids()).toEqual([first, copy]);
    s.moveGraphicLayer(copy, -1);
    expect(ids()).toEqual([copy, first]);
    s.removeGraphic(copy);
    expect(ids()).toEqual([first]);
    expect(useEditor.getState().selectedGraphicId).toBeNull();
  });

  it('treats quick edits to one graphic as one undo step', () => {
    const s = useEditor.getState();
    s.addGraphic('headline');
    const before = useEditor.getState().project;
    const id = useEditor.getState().selectedGraphicId!;
    s.updateGraphic(id, { text: 'Hi' });
    expect(changeKey(before, useEditor.getState().project)).toBe(`graphic:${id}`);
  });
});
