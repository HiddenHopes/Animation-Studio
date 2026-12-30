import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { autosaveStorage } from './autosave';
import { DEFAULT_LEVELS } from './audio/soundtrack';
import { evaluateTransform } from './engine/evaluate';
import { keyAt, moveKey, removeKey, upsertKey } from './engine/keyframes';
import { defaultClipLength, getMotion } from './engine/motions';
import {
  DEFAULT_SCRIPT,
  changeLook,
  createCamera,
  createCharacter,
  createDefaultProject,
  createPrimitive,
  createProp,
  normalizeProject,
} from './engine/project';
import { planWalk, type WalkTarget } from './engine/movement';
import { getProp } from './engine/props';
import { settingAt } from './engine/setting';
import { snapToFrame } from './engine/time';
import type {
  SoundLevels,
  Attachment,
  DrawStyle,
  CharacterEntity,
  CharacterSource,
  ClipKind,
  Entity,
  Expression,
  Graphic,
  LipSync,
  Outfit,
  SpokenWith,
  PrimitiveShape,
  Project,
  ScriptSettings,
  Setting,
  SettingChange,
  Shot,
  TransformProp,
  Vec3,
} from './engine/types';
import type { RenderQuality } from './engine/renderPipeline';
import { rigFixKey, tidyRigFix, type RigFix } from './engine/rigFix';
import type { RigTest } from './engine/rigTest';
import { followOffset, keyedPose, normalizeGraphic } from './engine/motionGraphics';
import { getGraphicPreset, graphicFromPreset } from './engine/graphicPresets';
import type { GizmoMode, ViewMode } from './engine/viewport3d';

export type { GizmoMode, ViewMode };

export interface ClipRef {
  entityId: string;
  kind: ClipKind;
  clipId: string;
}

export type ClipPatch = Partial<{
  start: number;
  duration: number;
  speed: number;
  weight: number;
  volume: number;
  lipSyncEnabled: boolean;
  /** Another motion for a motion clip. */
  motion: string;
  /** Another face for an expression clip. */
  expression: Expression;
}>;

export interface NewVoice {
  assetId: string;
  label: string;
  duration: number;
  lipSync: LipSync;
  /** How the voice model spoke it; absent for recordings and uploads. */
  tts?: SpokenWith;
}

/** Optional animation added along with a line of dialogue, spanning its length. */
export interface VoiceExtras {
  motion?: string;
  expression?: Expression;
}

export interface EditorState {
  project: Project;
  /** The object the Inspector and the move/rotate/scale handles work on (the last one picked). */
  selectedId: string | null;
  /** Everything selected, including `selectedId`; deleting and dragging act on all of them. */
  selectedIds: string[];
  /** Whether there is a change to undo or redo. */
  canUndo: boolean;
  canRedo: boolean;
  selectedClip: ClipRef | null;
  selectedShotId: string | null;
  time: number;
  playing: boolean;
  autoKey: boolean;
  gizmoMode: GizmoMode;
  viewMode: ViewMode;
  /** How nicely the editor draws; the exported video is always High. */
  renderQuality: RenderQuality;
  /**
   * A move being tried out on one character in the view, looping, without changing the timeline
   * (to check how a skeleton bends); null when none. Not part of the project or its undo history.
   */
  rigTest: RigTest | null;
  /** The motion graphic being edited, if any (selecting one deselects objects, and the other way round). */
  selectedGraphicId: string | null;

  newProject(): void;
  loadProject(project: Project): void;
  addPrimitive(shape: PrimitiveShape): void;
  /** Adds a ready-made object from the prop library (by its id). */
  addProp(id: string): void;
  addCharacter(source: CharacterSource, name?: string): void;
  addCamera(view: { position: Vec3; rotation: Vec3 }): void;
  removeEntity(id: string): void;
  patchEntity(id: string, patch: EntityPatch): void;
  /** Gives a character another built-in look, keeping its animation. */
  setLook(id: string, look: string): void;
  /**
   * Adds a motion graphic from a preset at the playhead (one that follows a character follows the
   * selected one), selects it and shows the shot view, where graphics are seen.
   */
  addGraphic(presetId: string): void;
  updateGraphic(id: string, patch: Partial<Graphic>): void;
  /**
   * Moves, turns or sizes a graphic by hand at the playhead: a key there if it is animated, otherwise
   * its place (for one that follows a character, its place beside them).
   */
  placeGraphic(id: string, placement: GraphicPlacement): void;
  /** Adds (or updates) a key at the playhead from how the graphic is now, which animates it from then on. */
  keyGraphic(id: string): void;
  removeGraphicKey(id: string, time: number): void;
  removeGraphic(id: string): void;
  duplicateGraphic(id: string): void;
  /** Brings a graphic in front of the next one (+1) or sends it behind (-1). */
  moveGraphicLayer(id: string, step: 1 | -1): void;
  selectGraphic(id: string | null): void;
  /** Starts trying a move on a character in the view (or stops, with null). */
  setRigTest(test: RigTest | null): void;
  /**
   * Keeps the user's corrections to the skeleton the app fitted to a model, on every character made
   * from that model file (undefined goes back to the app's own skeleton).
   */
  setModelRig(assetId: string, rig: RigFix | undefined): void;
  /** Changes a person's clothes, hair and accessories; keys set to undefined go back to the look's own. */
  setOutfit(id: string, patch: Partial<Outfit>): void;
  /** Changes the world, light, weather or wind of the scene playing at the playhead. */
  setSetting(patch: Partial<Setting>): void;
  /** How loud the background sounds, music and sound effects are, 0 to 1. */
  setSoundLevels(patch: Partial<SoundLevels>): void;
  /** Starts a new scene (a cut to another setting) at the playhead, with the same setting for now. */
  addSceneChange(): void;
  removeSceneChange(id: string): void;
  /** Walks (or runs) a character from the current time to another entity or a spot of the world. */
  walkTo(id: string, target: WalkTarget, run: boolean): void;
  addShot(cameraId: string): void;
  updateShot(id: string, patch: Partial<Omit<Shot, 'id'>>): void;
  removeShot(id: string): void;
  selectShot(id: string | null): void;
  setViewMode(mode: ViewMode): void;
  setScript(patch: Partial<ScriptSettings>): void;
  attach(id: string, attachTo: Attachment | undefined): void;
  /**
   * Selects an object: `only` replaces the selection, `toggle` adds or removes it (Ctrl/⌘-click),
   * `range` adds everything listed between the current object and it (Shift-click in the list).
   */
  select(id: string | null, mode?: 'only' | 'toggle' | 'range'): void;
  /** Selects several objects (a box drawn in the viewport); `add` keeps what was already selected. */
  selectMany(ids: string[], add?: boolean): void;
  selectAll(): void;
  /** Deletes every selected object in one step. */
  removeSelected(): void;
  /** Moves, turns or scales several objects at once, as one step to undo. */
  setTransforms(changes: { id: string; prop: TransformProp; value: Vec3 }[]): void;
  undo(): void;
  redo(): void;
  setTransform(id: string, prop: TransformProp, value: Vec3): void;
  toggleKey(id: string, prop: TransformProp): void;
  deleteKeys(id: string, props: TransformProp[], time: number): void;
  moveKeys(id: string, props: TransformProp[], from: number, to: number): void;
  addMotion(id: string, motionId: string): void;
  addExpression(id: string, expression: Expression): void;
  addVoice(id: string, voice: NewVoice, extras?: VoiceExtras): void;
  updateClip(ref: ClipRef, patch: ClipPatch): void;
  /** Puts new audio in a voice clip (a new take, a recording, a file), keeping where it starts and its volume. */
  replaceVoice(ref: ClipRef, voice: NewVoice): void;
  removeClip(ref: ClipRef): void;
  selectClip(ref: ClipRef | null): void;
  setTime(time: number): void;
  setPlaying(playing: boolean): void;
  /** Plays the finished video from the start, through its cameras, as it was built. */
  replay(): void;
  setDuration(seconds: number): void;
  setAutoKey(on: boolean): void;
  setGizmoMode(mode: GizmoMode): void;
  setRenderQuality(quality: RenderQuality): void;
  /** Draws the video in 3D or 2D; everything else stays the same. */
  setStyle(style: DrawStyle): void;
}

/** Fields that can be edited directly; each applies only to the entity kinds that have it. */
export type EntityPatch = Partial<{ name: string; color: string; ttsVoice: string; fov: number }>;

type Set = (fn: (s: EditorState) => Partial<EditorState>) => void;

function withEntities(s: EditorState, fn: (entities: Entity[]) => Entity[]): Partial<EditorState> {
  const { scene } = s.project;
  return { project: { ...s.project, scene: { ...scene, entities: fn(scene.entities) } } };
}

function withShots(s: EditorState, fn: (shots: Shot[]) => Shot[]): Partial<EditorState> {
  const { scene } = s.project;
  return { project: { ...s.project, scene: { ...scene, shots: fn(scene.shots) } } };
}

/** Selects just this one object (or nothing), and no graphic. */
const only = (id: string | null) => ({ selectedId: id, selectedIds: id ? [id] : [], selectedGraphicId: null });

function withGraphics(s: EditorState, fn: (graphics: Graphic[]) => Graphic[]): Partial<EditorState> {
  const { scene } = s.project;
  return { project: { ...s.project, scene: { ...scene, graphics: fn(scene.graphics ?? []) } } };
}

/** Where a graphic is moved, turned or sized to by hand. */
export interface GraphicPlacement {
  x?: number;
  y?: number;
  scale?: number;
  rotation?: number;
  opacity?: number;
}

/** Focuses an object, keeping a multiple selection that already includes it; nothing changes without one. */
function pick(s: EditorState, id: string | undefined): Partial<EditorState> {
  if (!id) return {};
  return s.selectedIds.includes(id) ? { selectedId: id } : only(id);
}

/** The selection, less anything no longer in the scene. */
function keepSelected(s: Pick<EditorState, 'selectedId' | 'selectedIds'>, entities: Entity[]): Pick<EditorState, 'selectedId' | 'selectedIds'> {
  const ids = s.selectedIds.filter((id) => entities.some((e) => e.id === id));
  return { selectedIds: ids, selectedId: s.selectedId && ids.includes(s.selectedId) ? s.selectedId : (ids[ids.length - 1] ?? null) };
}

/** Sets a transform at the playhead: as a key when auto-key is on or the property is animated. */
function transformed(e: Entity, s: EditorState, prop: TransformProp, value: Vec3): Entity {
  const keys = e.tracks[prop];
  if (s.autoKey || (keys && keys.length > 0)) return { ...e, tracks: { ...e.tracks, [prop]: upsertKey(keys, s.time, value) } };
  return { ...e, transform: { ...e.transform, [prop]: value } };
}

// ─── Undo and redo ─────────────────────────────────────────────────────────────────────────

/** How many steps back can be undone. */
const HISTORY_LIMIT = 200;
/** Quick edits to the same object (typing a name, nudging a value) within this time are one step. */
const MERGE_MS = 700;

/**
 * Earlier and later versions of the project. Every change makes a new project object and shares
 * what did not change, so keeping old versions is cheap.
 */
const history = { past: [] as Project[], future: [] as Project[], last: 0, lastKey: '', applying: false, held: '' };

/**
 * Makes every change of one kind ('script') one undo step until released, however slowly they come:
 * the AI writing a story into the script box pauses between pieces, and it is undone as a whole.
 */
export function holdUndoStep(key: string) {
  history.held = key;
  history.lastKey = '';
}

export function releaseUndoStep() {
  history.held = '';
}

/** The one entity a change touched, if it touched exactly one and nothing else: a key for merging. */
function touchedEntity(before: Project, after: Project): string {
  const a = before.scene;
  const b = after.scene;
  if (a.entities.length !== b.entities.length) return '';
  for (const key of Object.keys({ ...a, ...b }) as (keyof typeof a)[]) if (key !== 'entities' && a[key] !== b[key]) return '';
  if (before.name !== after.name) return '';
  const changed = b.entities.filter((e, i) => e !== a.entities[i]);
  return changed.length === 1 && changed[0].id === a.entities[b.entities.indexOf(changed[0])]?.id ? changed[0].id : '';
}

/**
 * What a change touched, for merging quick changes into one step: one entity, or the script (typing
 * in the script box, or the AI writing a story into it, piece by piece). Empty for anything else.
 */
export function changeKey(before: Project, after: Project): string {
  if (before.scene === after.scene && before.name === after.name && before.script !== after.script) return 'script';
  return touchedGraphic(before, after) || touchedEntity(before, after);
}

/** The one graphic a change touched (dragging it, typing its text), if nothing else changed: a key for merging. */
function touchedGraphic(before: Project, after: Project): string {
  const a = before.scene;
  const b = after.scene;
  if (a.graphics === b.graphics || before.name !== after.name) return '';
  for (const key of Object.keys({ ...a, ...b }) as (keyof typeof a)[]) if (key !== 'graphics' && a[key] !== b[key]) return '';
  const was = a.graphics ?? [];
  const now = b.graphics ?? [];
  if (was.length !== now.length) return '';
  const changed = now.filter((g, i) => g !== was[i]);
  return changed.length === 1 && was[now.indexOf(changed[0])]?.id === changed[0].id ? `graphic:${changed[0].id}` : '';
}

/** Records the project as it was before each change, so it can be undone. */
function recordHistory(state: EditorState, prev: EditorState) {
  if (history.applying || state.project === prev.project) return;
  const now = Date.now();
  const key = changeKey(prev.project, state.project);
  const merge = key !== '' && key === history.lastKey && (now - history.last < MERGE_MS || key === history.held);
  if (!merge) {
    history.past.push(prev.project);
    if (history.past.length > HISTORY_LIMIT) history.past.shift();
  }
  history.future = [];
  history.last = now;
  history.lastKey = key;
  syncHistoryFlags();
}

function syncHistoryFlags() {
  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const s = useEditor.getState();
  if (s.canUndo !== canUndo || s.canRedo !== canRedo) useEditor.setState({ canUndo, canRedo });
}

/** Undo (from past to future) or redo (the other way): swaps in the saved project. */
function stepHistory(set: Set, get: () => EditorState, from: Project[], to: Project[]) {
  const project = from.pop();
  if (!project) return;
  to.push(get().project);
  history.applying = true;
  try {
    set((s) => ({
      project,
      ...keepSelected(s, project.scene.entities),
      selectedClip: s.selectedClip && project.scene.entities.some((e) => e.id === s.selectedClip!.entityId) ? s.selectedClip : null,
      selectedShotId: project.scene.shots.some((x) => x.id === s.selectedShotId) ? s.selectedShotId : null,
      selectedGraphicId: project.scene.graphics?.some((g) => g.id === s.selectedGraphicId) ? s.selectedGraphicId : null,
      time: Math.min(s.time, project.scene.duration),
    }));
  } finally {
    history.applying = false;
  }
  // The next edit starts a new step rather than merging into the one just undone.
  history.lastKey = '';
  syncHistoryFlags();
}

/** Forgets all history, e.g. when the saved project is first loaded. */
export function clearHistory() {
  history.past = [];
  history.future = [];
  history.lastKey = '';
  syncHistoryFlags();
}

/** Changes one entity. Once edited, a piece of the starter example is the user's own and stays. */
function updateEntity(set: Set, id: string, fn: (e: Entity, s: EditorState) => Entity) {
  set((s) =>
    withEntities(s, (list) =>
      list.map((e) => {
        if (e.id !== id) return e;
        const changed = fn(e, s);
        if (changed === e || !changed.example) return changed;
        const { example: _example, ...own } = changed;
        return own as Entity;
      }),
    ),
  );
}

function updateCharacter(set: Set, id: string, fn: (c: CharacterEntity, s: EditorState) => CharacterEntity) {
  updateEntity(set, id, (e, s) => (e.kind === 'character' ? fn(e, s) : e));
}

/** When the last key of a property goes, keep the object where it is instead of snapping to its base value. */
function withoutKey(e: Entity, prop: TransformProp, time: number): Entity {
  const remaining = removeKey(e.tracks[prop], time);
  if (remaining.length > 0) return { ...e, tracks: { ...e.tracks, [prop]: remaining } };
  const tracks = { ...e.tracks };
  delete tracks[prop];
  const held = evaluateTransform(e, time)[prop];
  return { ...e, tracks, transform: { ...e.transform, [prop]: held } };
}

function patchClip(c: CharacterEntity, ref: ClipRef, patch: ClipPatch): CharacterEntity {
  const apply = <T extends { id: string }>(list: T[]) => list.map((x) => (x.id === ref.clipId ? { ...x, ...patch } : x));
  switch (ref.kind) {
    case 'motion':
      return { ...c, motions: apply(c.motions) };
    case 'expression':
      return { ...c, expressions: apply(c.expressions) };
    case 'voice': {
      // A voice clip is exactly as long as its audio.
      const { duration: _ignored, ...rest } = patch;
      return { ...c, voices: c.voices.map((v) => (v.id === ref.clipId ? { ...v, ...rest } : v)) };
    }
  }
}

function withoutClip(c: CharacterEntity, ref: ClipRef): CharacterEntity {
  const keep = <T extends { id: string }>(list: T[]) => list.filter((x) => x.id !== ref.clipId);
  switch (ref.kind) {
    case 'motion':
      return { ...c, motions: keep(c.motions) };
    case 'expression':
      return { ...c, expressions: keep(c.expressions) };
    case 'voice':
      return { ...c, voices: keep(c.voices) };
  }
}

export const useEditor = create<EditorState>()(
  persist(
    (set, get) => ({
      project: createDefaultProject(),
      selectedId: null,
      selectedIds: [],
      canUndo: false,
      canRedo: false,
      selectedClip: null,
      selectedShotId: null,
      time: 0,
      playing: false,
      autoKey: true,
      gizmoMode: 'translate',
      viewMode: 'editor',
      renderQuality: 'high',
      rigTest: null,
      selectedGraphicId: null,

      newProject: () => get().loadProject(createDefaultProject()),

      loadProject: (project) =>
        // A project with camera shots opens in Shot view, so Play shows it the way it was filmed.
        set(() => ({ project, ...only(null), selectedClip: null, selectedShotId: null, time: 0, playing: false, viewMode: project.scene.shots.length ? 'shot' : 'editor' })),

      addCamera: ({ position, rotation }) => {
        const count = get().project.scene.entities.filter((e) => e.kind === 'camera').length;
        const entity = createCamera(`Camera ${count + 1}`, position, rotation);
        set((s) => ({ ...withEntities(s, (list) => [...list, entity]), ...only(entity.id), selectedClip: null }));
      },

      /** Cuts to a camera at the playhead; a cut already at that moment switches to this camera instead. */
      addShot: (cameraId) => {
        const { time } = get();
        const existing = get().project.scene.shots.find((s) => Math.abs(s.start - time) < 1e-4);
        const id = existing?.id ?? crypto.randomUUID();
        set((s) => ({
          ...withShots(s, (shots) =>
            existing ? shots.map((x) => (x.id === id ? { ...x, cameraId } : x)) : [...shots, { id, cameraId, start: time }],
          ),
          selectedShotId: id,
        }));
      },

      updateShot: (id, patch) => set((s) => withShots(s, (shots) => shots.map((x) => (x.id === id ? { ...x, ...patch } : x)))),

      removeShot: (id) =>
        set((s) => ({
          ...withShots(s, (shots) => shots.filter((x) => x.id !== id)),
          selectedShotId: s.selectedShotId === id ? null : s.selectedShotId,
        })),

      selectShot: (id) =>
        set((s) => ({
          selectedShotId: id,
          selectedClip: null,
          ...pick(s, s.project.scene.shots.find((x) => x.id === id)?.cameraId),
        })),

      setViewMode: (viewMode) => set(() => ({ viewMode })),

      setScript: (patch) =>
        set((s) => ({ project: { ...s.project, script: { ...DEFAULT_SCRIPT, ...s.project.script, ...patch } } })),

      addPrimitive: (shape) => {
        const entity = createPrimitive(shape);
        set((s) => ({ ...withEntities(s, (list) => [...list, entity]), ...only(entity.id), selectedClip: null }));
      },

      addProp: (id) => {
        const def = getProp(id);
        if (!def) return;
        const entity = createProp(def);
        set((s) => ({ ...withEntities(s, (list) => [...list, entity]), ...only(entity.id), selectedClip: null }));
      },

      addCharacter: (source, name) => {
        const entity = createCharacter(source, name);
        set((s) => ({ ...withEntities(s, (list) => [...list, entity]), ...only(entity.id), selectedClip: null }));
      },

      removeEntity: (id) =>
        set((s) => {
          const entities = s.project.scene.entities
            .filter((e) => e.id !== id)
            .map((e) => (e.kind === 'primitive' && e.attachTo?.entityId === id ? { ...e, attachTo: undefined } : e));
          const shots = s.project.scene.shots.filter((x) => x.cameraId !== id);
          return {
            project: { ...s.project, scene: { ...s.project.scene, entities, shots } },
            ...keepSelected(s, entities),
            selectedClip: s.selectedClip?.entityId === id ? null : s.selectedClip,
            selectedShotId: shots.some((x) => x.id === s.selectedShotId) ? s.selectedShotId : null,
          };
        }),

      patchEntity: (id, patch) =>
        updateEntity(set, id, (e) => {
          const { name, color, ttsVoice, fov } = patch;
          const common = { ...e, ...(name !== undefined && { name }), ...(color !== undefined && { color }) };
          if (common.kind === 'character' && ttsVoice !== undefined) return { ...common, ttsVoice };
          if (common.kind === 'camera' && fov !== undefined) return { ...common, fov };
          return common;
        }),

      setLook: (id, look) => updateEntity(set, id, (e) => (e.kind === 'character' ? changeLook(e, look) : e)),

      setRigTest: (rigTest) => set({ rigTest }),

      addGraphic: (presetId) => {
        const preset = getGraphicPreset(presetId);
        if (!preset) return;
        const s = get();
        const selected = s.project.scene.entities.find((e) => e.id === s.selectedId);
        const follow = selected?.kind === 'character' ? selected.id : undefined;
        const graphic = graphicFromPreset(preset, crypto.randomUUID(), s.time, follow);
        // A background lasts from the playhead to the end of the video.
        if (graphic.kind === 'backdrop') graphic.duration = s.project.scene.duration - graphic.start;
        // It fits in the video: shortened at the end rather than running past it.
        graphic.duration = Math.max(0.2, Math.min(graphic.duration, s.project.scene.duration - graphic.start));
        set((st) => ({
          ...withGraphics(st, (list) => [...list, graphic]),
          ...only(null),
          selectedGraphicId: graphic.id,
          selectedClip: null,
          selectedShotId: null,
          viewMode: 'shot',
        }));
      },

      updateGraphic: (id, patch) =>
        set((s) => withGraphics(s, (list) => list.map((g) => (g.id === id ? normalizeGraphic({ ...g, ...patch }) : g)))),

      placeGraphic: (id, placement) =>
        set((s) =>
          withGraphics(s, (list) =>
            list.map((g) => {
              if (g.id !== id) return g;
              const local = Math.min(Math.max(s.time - g.start, 0), g.duration);
              const pose = keyedPose(g, local);
              const next = { ...pose, ...placement };
              if (g.keys?.length) {
                const keys = g.keys.filter((k) => Math.abs(k.time - local) > 1e-3);
                return { ...g, keys: [...keys, { ...next, time: local }].sort((a, b) => a.time - b.time) };
              }
              const moved = { ...g, scale: next.scale, rotation: next.rotation, opacity: next.opacity };
              if (g.follow && g.kind !== 'callout' && (placement.x !== undefined || placement.y !== undefined)) {
                // Beside a character: the move changes how far from their head it sits.
                const [ox, oy] = followOffset(g);
                return { ...moved, offset: [ox + (next.x - g.x), oy + (next.y - g.y)] as [number, number] };
              }
              return { ...moved, x: next.x, y: next.y };
            }),
          ),
        ),

      keyGraphic: (id) =>
        set((s) =>
          withGraphics(s, (list) =>
            list.map((g) => {
              if (g.id !== id) return g;
              const local = Math.min(Math.max(s.time - g.start, 0), g.duration);
              const keys = (g.keys ?? []).filter((k) => Math.abs(k.time - local) > 1e-3);
              return { ...g, keys: [...keys, { time: local, ...keyedPose(g, local) }].sort((a, b) => a.time - b.time) };
            }),
          ),
        ),

      removeGraphicKey: (id, time) =>
        set((s) =>
          withGraphics(s, (list) =>
            list.map((g) => {
              if (g.id !== id || !g.keys) return g;
              const keys = g.keys.filter((k) => Math.abs(k.time - time) > 1e-3);
              // The last key gone: the graphic keeps the place it had there.
              if (keys.length) return { ...g, keys };
              const { keys: _k, ...rest } = g;
              return { ...rest, ...keyedPose(g, time) };
            }),
          ),
        ),

      removeGraphic: (id) =>
        set((s) => ({ ...withGraphics(s, (list) => list.filter((g) => g.id !== id)), selectedGraphicId: s.selectedGraphicId === id ? null : s.selectedGraphicId })),

      duplicateGraphic: (id) =>
        set((s) => {
          const list = s.project.scene.graphics ?? [];
          const at = list.findIndex((g) => g.id === id);
          if (at < 0) return {};
          const copy: Graphic = { ...list[at], id: crypto.randomUUID(), name: `${list[at].name} copy`, x: Math.min(0.95, list[at].x + 0.03), y: Math.min(0.95, list[at].y + 0.03) };
          return { ...withGraphics(s, (l) => [...l.slice(0, at + 1), copy, ...l.slice(at + 1)]), selectedGraphicId: copy.id };
        }),

      moveGraphicLayer: (id, step) =>
        set((s) =>
          withGraphics(s, (list) => {
            const at = list.findIndex((g) => g.id === id);
            const to = at + step;
            if (at < 0 || to < 0 || to >= list.length) return list;
            const next = [...list];
            [next[at], next[to]] = [next[to], next[at]];
            return next;
          }),
        ),

      // Graphics are seen in the shot view, so picking one shows it.
      selectGraphic: (id) => set(() => ({ ...only(null), selectedGraphicId: id, selectedClip: null, selectedShotId: null, ...(id && { viewMode: 'shot' as const }) })),

      setModelRig: (assetId, fix) => {
        const rig = tidyRigFix(fix);
        set((s) =>
          withEntities(s, (list) =>
            list.map((e) => {
              if (e.kind !== 'character' || e.source.type !== 'vrm' || e.source.assetId !== assetId) return e;
              if (rigFixKey(e.source.rig) === rigFixKey(rig)) return e;
              const { rig: _old, ...source } = e.source;
              return { ...e, source: rig ? { ...source, rig } : source };
            }),
          ),
        );
      },

      setOutfit: (id, patch) =>
        updateEntity(set, id, (e) => {
          if (e.kind !== 'character') return e;
          const outfit: Outfit = { ...e.outfit, ...patch };
          for (const key of Object.keys(outfit) as (keyof Outfit)[]) if (outfit[key] === undefined) delete outfit[key];
          const { outfit: _old, ...rest } = e;
          return Object.keys(outfit).length ? { ...rest, outfit } : rest;
        }),

      setSetting: (patch) =>
        set((s) => {
          const { scene } = s.project;
          const changes = [...(scene.changes ?? [])].sort((a, b) => a.start - b.start);
          const current = changes.filter((c) => c.start <= s.time + 1e-6).pop();
          const next = current
            ? { ...scene, changes: changes.map((c) => (c === current ? { ...c, ...patch } : c)) }
            : { ...scene, ...patch };
          return { project: { ...s.project, scene: next } };
        }),

      setSoundLevels: (patch) =>
        set((s) => {
          const { scene } = s.project;
          const levels = { ...DEFAULT_LEVELS, ...scene.levels, ...patch };
          return { project: { ...s.project, scene: { ...scene, levels } } };
        }),

      addSceneChange: () =>
        set((s) => {
          const { scene } = s.project;
          const start = snapToFrame(s.time, scene.fps);
          if (start <= 0 || (scene.changes ?? []).some((c) => Math.abs(c.start - start) < 1e-6)) return {};
          const change: SettingChange = { id: crypto.randomUUID(), start, ...settingAt(scene, start) };
          const changes = [...(scene.changes ?? []), change].sort((a, b) => a.start - b.start);
          return { project: { ...s.project, scene: { ...scene, changes } } };
        }),

      removeSceneChange: (id) =>
        set((s) => {
          const { scene } = s.project;
          return { project: { ...s.project, scene: { ...scene, changes: (scene.changes ?? []).filter((c) => c.id !== id) } } };
        }),

      walkTo: (id, target, run) =>
        set((s) => {
          const { scene } = s.project;
          const mover = scene.entities.find((e): e is CharacterEntity => e.id === id && e.kind === 'character');
          if (!mover) return {};
          const result = planWalk(mover, scene, target, s.time, run);
          if (!result) return {};
          const entities = scene.entities.map((e) => (e.id === id ? result.character : e));
          const duration = Math.max(scene.duration, Math.ceil(result.end + 0.5));
          return { project: { ...s.project, scene: { ...scene, entities, duration } }, time: result.end };
        }),

      /**
       * Attaching changes the space the transform lives in (scene vs. bone), so position and rotation
       * restart at the attachment point. Full-size objects are shrunk to hand size.
       */
      attach: (id, attachTo) =>
        updateEntity(set, id, (e) => {
          if (e.kind !== 'primitive') return e;
          const { position: _p, rotation: _r, ...tracks } = e.tracks;
          const isDefaultScale = !tracks.scale && e.transform.scale.every((v) => v === 1);
          const scale: Vec3 = attachTo && isDefaultScale ? [0.15, 0.15, 0.15] : e.transform.scale;
          const position: Vec3 = attachTo ? [0, 0, 0] : [0, 0.5, 0];
          return { ...e, attachTo, tracks, transform: { position, rotation: [0, 0, 0], scale } };
        }),

      select: (id, mode = 'only') =>
        set((s) => {
          const base = { selectedClip: null, selectedShotId: null };
          if (!id || mode === 'only') return { ...base, ...only(id) };
          if (mode === 'toggle') {
            const has = s.selectedIds.includes(id);
            const ids = has ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id];
            return { ...base, selectedIds: ids, selectedId: has ? (s.selectedId === id ? (ids[ids.length - 1] ?? null) : s.selectedId) : id };
          }
          const order = s.project.scene.entities.map((e) => e.id);
          const from = order.indexOf(s.selectedId ?? id);
          const to = order.indexOf(id);
          const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
          return { ...base, selectedIds: [...new Set([...s.selectedIds, ...span])], selectedId: id };
        }),

      selectMany: (ids, add = false) =>
        set((s) => {
          const all = add ? [...new Set([...s.selectedIds, ...ids])] : ids;
          return { selectedIds: all, selectedId: all.includes(s.selectedId ?? '') ? s.selectedId : (all[all.length - 1] ?? null), selectedClip: null, selectedShotId: null };
        }),

      selectAll: () =>
        set((s) => {
          const ids = s.project.scene.entities.map((e) => e.id);
          return { selectedIds: ids, selectedId: ids.includes(s.selectedId ?? '') ? s.selectedId : (ids[0] ?? null), selectedClip: null, selectedShotId: null };
        }),

      removeSelected: () =>
        set((s) => {
          const gone = new Set(s.selectedIds);
          if (!gone.size) return {};
          const entities = s.project.scene.entities
            .filter((e) => !gone.has(e.id))
            .map((e) => (e.kind === 'primitive' && e.attachTo && gone.has(e.attachTo.entityId) ? { ...e, attachTo: undefined } : e));
          const shots = s.project.scene.shots.filter((x) => !gone.has(x.cameraId));
          return {
            project: { ...s.project, scene: { ...s.project.scene, entities, shots } },
            ...only(null),
            selectedClip: null,
            selectedShotId: shots.some((x) => x.id === s.selectedShotId) ? s.selectedShotId : null,
          };
        }),

      setTransforms: (changes) =>
        set((s) => {
          const byId = new Map<string, typeof changes>();
          for (const c of changes) byId.set(c.id, [...(byId.get(c.id) ?? []), c]);
          return withEntities(s, (list) =>
            list.map((e) => {
              const mine = byId.get(e.id);
              if (!mine) return e;
              const { example: _example, ...own } = mine.reduce((acc, c) => transformed(acc, s, c.prop, c.value), e);
              return own as Entity;
            }),
          );
        }),

      undo: () => stepHistory(set, get, history.past, history.future),
      redo: () => stepHistory(set, get, history.future, history.past),

      setTransform: (id, prop, value) => updateEntity(set, id, (e, s) => transformed(e, s, prop, value)),

      toggleKey: (id, prop) =>
        updateEntity(set, id, (e, s) => {
          if (keyAt(e.tracks[prop], s.time)) return withoutKey(e, prop, s.time);
          const value = evaluateTransform(e, s.time)[prop];
          return { ...e, tracks: { ...e.tracks, [prop]: upsertKey(e.tracks[prop], s.time, value) } };
        }),

      deleteKeys: (id, props, time) =>
        updateEntity(set, id, (e) => props.reduce((acc, prop) => withoutKey(acc, prop, time), e)),

      moveKeys: (id, props, from, to) =>
        updateEntity(set, id, (e) => {
          const tracks = { ...e.tracks };
          for (const prop of props) if (tracks[prop]) tracks[prop] = moveKey(tracks[prop], from, to);
          return { ...e, tracks };
        }),

      addMotion: (id, motionId) => {
        const def = getMotion(motionId);
        if (!def) return;
        const clipId = crypto.randomUUID();
        updateCharacter(set, id, (c, s) => ({
          ...c,
          motions: [...c.motions, { id: clipId, motion: motionId, start: s.time, duration: defaultClipLength(def), speed: 1 }],
        }));
        set(() => ({ ...only(id), selectedClip: { entityId: id, kind: 'motion', clipId } }));
      },

      addExpression: (id, expression) => {
        const clipId = crypto.randomUUID();
        updateCharacter(set, id, (c, s) => ({
          ...c,
          expressions: [...c.expressions, { id: clipId, expression, start: s.time, duration: 1.5, weight: 1 }],
        }));
        set(() => ({ ...only(id), selectedClip: { entityId: id, kind: 'expression', clipId } }));
      },

      addVoice: (id, voice, extras = {}) => {
        const clipId = crypto.randomUUID();
        updateCharacter(set, id, (c, s) => {
          const start = s.time;
          const { duration } = voice;
          const motionDef = extras.motion ? getMotion(extras.motion) : undefined;
          return {
            ...c,
            voices: [...c.voices, { id: clipId, ...voice, start, volume: 1, lipSyncEnabled: true }],
            motions: motionDef
              ? [...c.motions, { id: crypto.randomUUID(), motion: motionDef.id, start, duration: Math.max(duration, motionDef.duration), speed: 1 }]
              : c.motions,
            expressions: extras.expression
              ? [...c.expressions, { id: crypto.randomUUID(), expression: extras.expression, start, duration: duration + 0.3, weight: 0.8 }]
              : c.expressions,
          };
        });
        set(() => ({ ...only(id), selectedClip: { entityId: id, kind: 'voice', clipId } }));
      },

      updateClip: (ref, patch) => updateCharacter(set, ref.entityId, (c) => patchClip(c, ref, patch)),

      replaceVoice: (ref, voice) =>
        updateCharacter(set, ref.entityId, (c) => ({
          ...c,
          voices: c.voices.map((v) => {
            if (v.id !== ref.clipId) return v;
            const { tts: _old, ...rest } = v;
            return { ...rest, assetId: voice.assetId, label: voice.label, duration: voice.duration, lipSync: voice.lipSync, ...(voice.tts && { tts: voice.tts }) };
          }),
        })),

      removeClip: (ref) => {
        updateCharacter(set, ref.entityId, (c) => withoutClip(c, ref));
        set((s) => ({ selectedClip: s.selectedClip?.clipId === ref.clipId ? null : s.selectedClip }));
      },

      selectClip: (ref) =>
        set((s) => ({ selectedClip: ref, selectedShotId: null, ...pick(s, ref?.entityId) })),

      setTime: (time) =>
        set((s) => {
          const { duration, fps } = s.project.scene;
          return { time: snapToFrame(Math.min(Math.max(time, 0), duration), fps) };
        }),

      replay: () =>
        set((s) => ({ time: 0, playing: true, rigTest: null, viewMode: s.project.scene.shots.length ? 'shot' : s.viewMode })),

      setPlaying: (playing) =>
        // Playing the film ends any move being tried, so the character does what the timeline says.
        set((s) => ({ playing, ...(playing && { rigTest: null }), time: playing ? s.time : snapToFrame(s.time, s.project.scene.fps) })),

      setDuration: (seconds) =>
        set((s) => {
          const duration = Math.min(Math.max(seconds, 1), 600);
          const { scene } = s.project;
          return { project: { ...s.project, scene: { ...scene, duration } }, time: Math.min(s.time, duration) };
        }),

      setAutoKey: (autoKey) => set(() => ({ autoKey })),

      setGizmoMode: (gizmoMode) => set(() => ({ gizmoMode })),

      setRenderQuality: (renderQuality) => set(() => ({ renderQuality })),
      setStyle: (style) =>
        set((s) => {
          const { style: _old, ...rest } = s.project.scene;
          return { project: { ...s.project, scene: style === '2d' ? { ...rest, style } : rest } };
        }),
    }),
    {
      name: 'animation-studio',
      version: 6,
      // Written only when the project (or a kept setting) changed, not on every playhead move.
      storage: autosaveStorage<Pick<EditorState, 'project' | 'renderQuality' | 'viewMode'>>(),
      partialize: (s) => ({ project: s.project, renderQuality: s.renderQuality, viewMode: s.viewMode }),
      migrate: (persisted) => {
        const state = persisted as { project: Project; renderQuality?: RenderQuality; viewMode?: ViewMode };
        const project = normalizeProject(state.project);
        return { project, renderQuality: state.renderQuality ?? 'high', viewMode: state.viewMode ?? (project.scene.shots.length ? 'shot' : 'editor') } as EditorState;
      },
    },
  ),
);

useEditor.subscribe(recordHistory);
// Opening the page restores the saved project; that is where history starts.
useEditor.persist?.onFinishHydration(() => clearHistory());

// In development, tests and tools can drive the editor from the browser console.
if (import.meta.env.DEV && typeof window !== 'undefined') (window as unknown as { editor: typeof useEditor }).editor = useEditor;
