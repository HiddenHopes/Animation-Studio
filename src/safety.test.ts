import { afterEach, describe, expect, it, vi } from 'vitest';
import { UNUSED_FOR, sortUnused } from './assetCleanup';
import { autosaveStorage, flushAutosave, saveStatus } from './autosave';
import { createDefaultProject, parseProject, projectProblem } from './engine/project';
import { libraryPlaces } from './placeLibrary';
import { readProjectFile } from './projectFile';
import { changeKey, clearHistory, holdUndoStep, releaseUndoStep, useEditor } from './store';

/** A localStorage stand-in that counts writes and can be made full. */
function fakeStorage() {
  const data = new Map<string, string>();
  const fake = {
    writes: 0,
    full: false,
    getItem: (k: string) => data.get(k) ?? null,
    setItem(k: string, v: string) {
      if (fake.full) throw new DOMException('full', 'QuotaExceededError');
      fake.writes++;
      data.set(k, v);
    },
    removeItem: (k: string) => void data.delete(k),
  };
  return fake;
}

describe('autosave', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('writes only when what is kept changed, a moment after the last change', () => {
    vi.useFakeTimers();
    const fake = fakeStorage();
    vi.stubGlobal('localStorage', fake);
    const storage = autosaveStorage<{ project: object; quality: string }>(400);
    const project = { a: 1 };
    // The playhead moving makes a new state object, but the project in it is the same one.
    for (let i = 0; i < 60; i++) storage.setItem('k', { state: { project, quality: 'high' }, version: 1 });
    vi.advanceTimersByTime(500);
    expect(fake.writes).toBe(1);
    for (let i = 0; i < 60; i++) storage.setItem('k', { state: { project, quality: 'high' }, version: 1 });
    vi.advanceTimersByTime(500);
    expect(fake.writes).toBe(1);
    // A real change is written once things settle; leaving the page writes at once.
    storage.setItem('k', { state: { project: { a: 2 }, quality: 'high' }, version: 1 });
    expect(saveStatus().state).toBe('pending');
    flushAutosave();
    expect(fake.writes).toBe(2);
    expect(saveStatus().state).toBe('saved');
    expect(storage.getItem('k')).toEqual({ state: { project: { a: 2 }, quality: 'high' }, version: 1 });
  });

  it('says so when the browser will not keep the project, and recovers once it can', () => {
    vi.useFakeTimers();
    const fake = fakeStorage();
    vi.stubGlobal('localStorage', fake);
    const storage = autosaveStorage<{ project: object }>(400);
    fake.full = true;
    storage.setItem('k', { state: { project: { a: 1 } }, version: 1 });
    expect(() => flushAutosave()).not.toThrow();
    const failed = saveStatus();
    expect(failed.state).toBe('failed');
    expect(failed.state === 'failed' && failed.message).toContain('full');
    fake.full = false;
    storage.setItem('k', { state: { project: { a: 2 } }, version: 1 });
    flushAutosave();
    expect(saveStatus().state).toBe('saved');
  });
});

describe('undo while writing a script', () => {
  it('treats script changes as one kind of change, apart from scene edits', () => {
    const project = createDefaultProject();
    expect(changeKey(project, { ...project, script: { text: 'Mia: Hi', voices: {}, autoCamera: true, gap: 'normal' } })).toBe('script');
    expect(changeKey(project, { ...project, name: 'Other' })).toBe('');
  });

  it('undoes everything the AI wrote in one step, however slowly it came', () => {
    vi.useFakeTimers();
    useEditor.getState().loadProject(createDefaultProject());
    clearHistory();
    useEditor.getState().setScript({ text: 'Mine' });
    vi.advanceTimersByTime(2000);
    holdUndoStep('script');
    for (const text of ['Title:', 'Title: A', 'Title: A day', 'Title: A day\nMia: Hi!']) {
      vi.advanceTimersByTime(1500);
      useEditor.getState().setScript({ text });
    }
    releaseUndoStep();
    useEditor.getState().undo();
    expect(useEditor.getState().project.script?.text).toBe('Mine');
    vi.useRealTimers();
  });
});

describe('tidying stored files', () => {
  const day = 24 * 60 * 60 * 1000;
  it('removes a file only when it has been unused for a week', () => {
    const now = 100 * day;
    const { remove, unused } = sortUnused(['used', 'new', 'old', 'back'], new Set(['used', 'back']), { old: now - UNUSED_FOR - 1, back: now - 30 * day }, now);
    expect(remove).toEqual(['old']);
    // Newly unused files are remembered; one in use again is forgotten.
    expect(unused).toEqual({ new: now });
  });
});

describe('opening project files', () => {
  it('accepts a sound project and turns away a damaged one with a reason', () => {
    const project = createDefaultProject();
    expect(projectProblem(project)).toBeNull();
    const broken = structuredClone(project);
    (broken.scene.entities[0] as { transform?: unknown }).transform = undefined;
    expect(projectProblem(broken)).toMatch(/damaged: .* has no position/);
    expect(projectProblem({ version: 1, scene: { entities: [], duration: 0, fps: 30 } })).toMatch(/length/);
    expect(() => parseProject('not json')).toThrow('not an Animation Studio project');
    const twice = structuredClone(project);
    twice.scene.entities.push(twice.scene.entities[0]);
    expect(projectProblem(twice)).toMatch(/same id/);
  });

  it('changes nothing here when the file is not a usable project', async () => {
    const before = libraryPlaces().length;
    const place = { id: 'place:x', assetId: 'x', fileName: 'x.png', name: 'X', keywords: [], indoor: false, scale: 1, offset: [0, 0, 0], spots: [], blocks: [] };
    const file = JSON.stringify({ version: 1, scene: { entities: [{ id: 1 }], duration: 5, fps: 30 }, places: [place] });
    await expect(readProjectFile(file)).rejects.toThrow('damaged');
    expect(libraryPlaces().length).toBe(before);
  });
});
