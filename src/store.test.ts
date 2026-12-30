import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDefaultProject } from './engine/project';
import { clearHistory, useEditor } from './store';

describe('playback view', () => {
  const withShots = () => {
    const project = createDefaultProject();
    const camera = { id: 'cam', kind: 'camera' as const, name: 'Cam', color: '#fff', fov: 45, transform: { position: [0, 1.6, 5] as [number, number, number], rotation: [0, 0, 0] as [number, number, number], scale: [1, 1, 1] as [number, number, number] }, tracks: {} };
    return { ...project, scene: { ...project.scene, entities: [...project.scene.entities, camera], shots: [{ id: 's', start: 0, cameraId: 'cam' }] } };
  };

  it('opens a project with camera shots in Shot view, so Play films it through its cameras', () => {
    useEditor.setState({ viewMode: 'editor' });
    useEditor.getState().loadProject(withShots());
    expect(useEditor.getState().viewMode).toBe('shot');
    const bare = createDefaultProject();
    useEditor.getState().loadProject({ ...bare, scene: { ...bare.scene, shots: [] } });
    expect(useEditor.getState().viewMode).toBe('editor');
  });

  it('replays from the start through the cameras, wherever the playhead and view were', () => {
    useEditor.getState().loadProject(withShots());
    useEditor.setState({ viewMode: 'editor', time: 3.2, playing: false });
    useEditor.getState().replay();
    const s = useEditor.getState();
    expect(s.time).toBe(0);
    expect(s.playing).toBe(true);
    expect(s.viewMode).toBe('shot');
    useEditor.getState().setPlaying(false);
  });
});

describe('undo and redo', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    useEditor.getState().loadProject(createDefaultProject());
    clearHistory();
  });
  afterEach(() => vi.useRealTimers());
  const names = () => useEditor.getState().project.scene.entities.map((e) => e.name);

  it('undoes and redoes a deletion, and a new change clears what could be redone', () => {
    const before = names();
    const crate = useEditor.getState().project.scene.entities.find((e) => e.name === 'Crate')!;
    useEditor.getState().removeEntity(crate.id);
    expect(names()).not.toContain('Crate');
    expect(useEditor.getState().canUndo).toBe(true);
    useEditor.getState().undo();
    expect(names()).toEqual(before);
    expect(useEditor.getState().canRedo).toBe(true);
    useEditor.getState().redo();
    expect(names()).not.toContain('Crate');
    useEditor.getState().undo();
    vi.advanceTimersByTime(1000);
    useEditor.getState().addPrimitive('cone');
    expect(useEditor.getState().canRedo).toBe(false);
  });

  it('adds a ready-made object from the prop library, selected and standing on the ground', () => {
    useEditor.getState().addProp('guitar');
    const { selectedId, project } = useEditor.getState();
    const added = project.scene.entities.find((e) => e.id === selectedId)!;
    expect(added).toMatchObject({ kind: 'primitive', prop: 'guitar', name: 'Guitar' });
    expect(added.transform.position[1]).toBe(0);
    const count = project.scene.entities.length;
    useEditor.getState().addProp('no-such-thing');
    expect(useEditor.getState().project.scene.entities.length).toBe(count);
  });

  it('makes quick edits to one object one step, and separate edits separate steps', () => {
    const ball = useEditor.getState().project.scene.entities.find((e) => e.name === 'Ball')!;
    for (const name of ['B', 'Bo', 'Bou', 'Boun']) {
      useEditor.getState().patchEntity(ball.id, { name });
      vi.advanceTimersByTime(100);
    }
    vi.advanceTimersByTime(1000);
    useEditor.getState().patchEntity(ball.id, { name: 'Bouncy' });
    useEditor.getState().undo();
    expect(names()).toContain('Boun');
    useEditor.getState().undo();
    expect(names()).toContain('Ball');
    expect(useEditor.getState().canUndo).toBe(false);
  });

  it('undoes a whole script build or import in one step', () => {
    const bare = createDefaultProject();
    useEditor.getState().loadProject({ ...bare, name: 'Imported', scene: { ...bare.scene, entities: [] } });
    expect(names()).toEqual([]);
    useEditor.getState().undo();
    expect(names()).toContain('Crate');
  });
});

describe('selecting several objects', () => {
  beforeEach(() => {
    useEditor.getState().loadProject(createDefaultProject());
    clearHistory();
  });
  const ids = () => useEditor.getState().project.scene.entities.map((e) => e.id);

  it('toggles with Ctrl-click, selects ranges with Shift-click, and selects all', () => {
    const [a, b, c, d] = ids();
    const s = () => useEditor.getState();
    s().select(a);
    s().select(c, 'toggle');
    expect(s().selectedIds).toEqual([a, c]);
    expect(s().selectedId).toBe(c);
    s().select(c, 'toggle');
    expect(s().selectedIds).toEqual([a]);
    expect(s().selectedId).toBe(a);
    s().select(d, 'range');
    expect(new Set(s().selectedIds)).toEqual(new Set([a, b, c, d]));
    s().selectAll();
    expect(s().selectedIds).toHaveLength(ids().length);
    s().select(null);
    expect(s().selectedIds).toEqual([]);
  });

  it('deletes everything selected in one undoable step, and moves several at once', () => {
    const [a, b] = ids();
    const s = () => useEditor.getState();
    s().selectMany([a, b]);
    s().setTransforms([
      { id: a, prop: 'position', value: [1, 0, 0] },
      { id: b, prop: 'position', value: [2, 0, 0] },
    ]);
    s().removeSelected();
    expect(ids()).not.toContain(a);
    expect(ids()).not.toContain(b);
    expect(s().selectedIds).toEqual([]);
    s().undo();
    expect(ids()).toContain(a);
    expect(ids()).toContain(b);
    s().undo();
    const entity = s().project.scene.entities.find((e) => e.id === b)!;
    expect(entity.tracks.position?.some((k) => k.value[0] === 2) ?? false).toBe(false);
  });
});

describe('drawing style', () => {
  it('switches a project between 3D and 2D, keeping everything else, as one step to undo', () => {
    useEditor.getState().loadProject(createDefaultProject());
    clearHistory();
    const before = useEditor.getState().project.scene;
    useEditor.getState().setStyle('2d');
    const after = useEditor.getState().project.scene;
    expect(after.style).toBe('2d');
    expect(after.entities).toBe(before.entities);
    useEditor.getState().setStyle('3d');
    expect('style' in useEditor.getState().project.scene).toBe(false);
    useEditor.getState().undo();
    expect(useEditor.getState().project.scene.style).toBe('2d');
  });
});
