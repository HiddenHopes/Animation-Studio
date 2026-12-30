import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls } from 'three/addons/controls/TransformControls.js';
import type { AssetLoader } from './actors';
import { FLAT_FOV, flatDirection, frameFlat } from './flat';
import { drawOverlay } from './overlay';
import { RenderPipeline, type RenderQuality } from './renderPipeline';
import { OUTPUT_ASPECT } from './shots';
import { Stage } from './stage';
import type { Scene, TransformProp, Vec3 } from './types';
import type { RigTest } from './rigTest';

const DEG = Math.PI / 180;
const CLICK_TOLERANCE_PX = 4;
/** How long the picture keeps being drawn after a change (spring bones settling), in ms. */
const SETTLE_MS = 1500;
/** How often a still picture is drawn anyway, in ms. */
const IDLE_MS = 500;
/** The sharpest the editor draws, in device pixels per CSS pixel. */
const MAX_PIXEL_RATIO = 1.5;

export type GizmoMode = 'translate' | 'rotate' | 'scale';
/** Editor: free orbiting camera with handles. Shot: exactly what the finished video shows. */
export type ViewMode = 'editor' | 'shot';

const MODE_PROP: Record<GizmoMode, TransformProp> = {
  translate: 'position',
  rotate: 'rotation',
  scale: 'scale',
};

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface ViewportCallbacks {
  /** A click: `toggle` with Ctrl/⌘ or Shift held. */
  onSelect(id: string | null, mode: 'only' | 'toggle'): void;
  /** A box drawn with Shift-drag; `add` when Ctrl/⌘ is also held. */
  onSelectMany(ids: string[], add: boolean): void;
  /** The handles let go: the new transforms of everything that moved, as one change. */
  onTransformsCommit(changes: { id: string; prop: TransformProp; value: Vec3 }[]): void;
  loadAsset: AssetLoader;
}

export interface ViewState {
  scene: Scene;
  time: number;
  selectedId: string | null;
  selectedIds: string[];
  gizmoMode: GizmoMode;
  viewMode: ViewMode;
  quality: RenderQuality;
  /** While the video plays, the shot view shows only the film (no selection outline). */
  playing?: boolean;
  /** A move being tried on one character, which keeps the view drawing while it lasts. */
  test?: RigTest | null;
}

/** Whether an object is drawn: it and everything it hangs from are visible (hidden markers can't be clicked). */
function shown(object: THREE.Object3D): boolean {
  for (let o: THREE.Object3D | null = object; o; o = o.parent) if (!o.visible) return false;
  return true;
}

/** Editor view of a scene: renders it at a given time and lets the user pick and drag things. */
export class Viewport3D {
  private readonly renderer = new THREE.WebGLRenderer({ antialias: true });
  private gizmoViewport?: THREE.Vector4;
  /** Titles, captions, subtitles and fades, drawn over the shot view. */
  private readonly overlay = document.createElement('canvas');
  private readonly camera = new THREE.PerspectiveCamera(50, 1, 0.1, 500);
  private readonly stage: Stage;
  private readonly pipeline: RenderPipeline;
  private readonly orbit: OrbitControls;
  private readonly gizmo: TransformControls;
  private readonly raycaster = new THREE.Raycaster();
  private readonly resizeObserver: ResizeObserver;
  private pointerDownAt: { x: number; y: number } | null = null;
  /** The box being drawn to select (Shift-drag), in client pixels. */
  private marquee: { x: number; y: number; add: boolean; box: HTMLDivElement } | null = null;
  /** Outlines round every selected object when more than one is selected. */
  private readonly outlines = new Map<string, { root: THREE.Object3D; box: THREE.Box3; helper: THREE.Box3Helper }>();
  /** While dragging the handles: where everything selected started, to move the others along. */
  private dragStart: { primary: THREE.Object3D; pivot: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3; others: { id: string; object: THREE.Object3D; position: THREE.Vector3; quaternion: THREE.Quaternion; scale: THREE.Vector3 }[] } | null = null;
  private lastState: ViewState | null = null;
  private lastFrame = performance.now();
  /** The editor camera is the 2D style's: from the front, panning and zooming but not orbiting. */
  private flat = false;
  /** In a background picture the editor sees through the camera matched to it, which does not move. */
  private pictureMode = false;
  /**
   * The picture is drawn again only when something changed (the project, the time, the view, the
   * handles), and for a moment after so hair and cloth settle; otherwise twice a second, which catches
   * anything that finished loading. A still editor then costs the graphics card almost nothing.
   */
  private drawUntil = 0;
  private lastDrawn = 0;
  private readonly invalidate = () => {
    this.drawUntil = performance.now() + SETTLE_MS;
  };

  constructor(
    private readonly container: HTMLElement,
    private readonly callbacks: ViewportCallbacks,
  ) {
    const dom = this.renderer.domElement;
    // Past 1.5× the picture hardly looks sharper, but a 4K screen or a phone would draw up to 4× the pixels.
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, MAX_PIXEL_RATIO));
    this.pipeline = new RenderPipeline(this.renderer);
    container.appendChild(dom);
    Object.assign(this.overlay.style, { position: 'absolute', inset: '0', pointerEvents: 'none', width: '100%', height: '100%' });
    container.appendChild(this.overlay);

    this.stage = new Stage(callbacks.loadAsset, this.refresh);

    this.camera.position.set(6, 5, 9);
    this.orbit = new OrbitControls(this.camera, dom);
    this.orbit.target.set(0, 1, 0);
    this.orbit.update();
    this.orbit.addEventListener('change', this.invalidate);

    this.gizmo = new TransformControls(this.camera, dom);
    this.gizmo.addEventListener('dragging-changed', (event) => {
      this.orbit.enabled = !event.value && !this.pictureMode;
      if (event.value) this.beginGroupDrag();
      else this.commitGizmo();
    });
    this.gizmo.addEventListener('objectChange', () => this.followGroupDrag());
    // Hovering a handle lights it up; dragging moves things.
    this.gizmo.addEventListener('change', this.invalidate);
    this.stage.scene.add(this.gizmo.getHelper());

    // Capture, so a Shift-drag can start a selection box before the orbit controls take it as a pan.
    dom.addEventListener('pointerdown', this.onPointerDown, { capture: true });
    dom.addEventListener('pointermove', this.onPointerMove);
    dom.addEventListener('pointerup', this.onPointerUp);

    // three.js keeps drawing after the graphics card is reset and uploads meshes and pictures again,
    // but what was drawn into the pipeline's own targets (the sky's light, the effect buffers) is gone:
    // they are made again on the next frame.
    dom.addEventListener('webglcontextrestored', this.onContextRestored);

    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.renderer.setAnimationLoop(this.frame);
  }

  update(state: ViewState) {
    this.lastState = state;
    this.invalidate();
    this.pipeline.setQuality(state.quality);
    const flat = state.scene.style === '2d';
    this.pipeline.setInk(flat);
    if (flat !== this.flat) this.setFlat(flat);
    const dragged = this.draggedObjects();
    this.stage.show(state.scene, state.time);
    this.stage.update(state.scene.entities, state.time, dragged, state.test);

    const editing = state.viewMode === 'editor';
    this.stage.setEditorMarkings(editing);
    // The handles work in the shot view too (seen through the shot's camera), but not while the film plays.
    const selected = state.selectedId ? this.stage.root(state.selectedId) : undefined;
    const handles = (editing || !state.playing) && !!selected;
    this.gizmo.getHelper().visible = handles;
    this.gizmo.enabled = handles;

    if (selected !== this.gizmo.object) {
      if (selected) this.gizmo.attach(selected);
      else this.gizmo.detach();
    }
    this.gizmo.setMode(state.gizmoMode);
    // In the shot view there are no handles, so even one selected object gets an outline.
    this.syncOutlines(editing ? (state.selectedIds.length > 1 ? state.selectedIds : []) : state.playing ? [] : state.selectedIds);
  }

  /** Finds characters' heads in the shot view's picture, for motion graphics that follow them. */
  graphicLocator(): ((id: string) => [number, number] | null) | undefined {
    const state = this.lastState;
    if (!state) return undefined;
    return this.stage.locator(this.stage.shotCamera(state.scene, state.time));
  }

  /** What the user is dragging, which the timeline must not put back while they do. */
  private draggedObjects(): Set<THREE.Object3D> {
    const dragged = new Set<THREE.Object3D>();
    if (this.gizmo.dragging && this.gizmo.object) dragged.add(this.gizmo.object);
    for (const o of this.dragStart?.others ?? []) dragged.add(o.object);
    return dragged;
  }

  /** Keeps a box outline round each selected object (only shown when several are selected). */
  private syncOutlines(ids: string[]) {
    for (const [id, o] of this.outlines) {
      if (ids.includes(id) && this.stage.root(id) === o.root) continue;
      this.stage.scene.remove(o.helper);
      o.helper.dispose();
      this.outlines.delete(id);
    }
    for (const id of ids) {
      const root = this.stage.root(id);
      if (!root || this.outlines.has(id)) continue;
      const box = new THREE.Box3();
      const helper = new THREE.Box3Helper(box);
      const material = helper.material as THREE.LineBasicMaterial;
      // Drawn over everything, so an outline is never hidden inside its own object.
      material.depthTest = false;
      material.transparent = true;
      helper.renderOrder = 10;
      this.stage.scene.add(helper);
      this.outlines.set(id, { root, box, helper });
    }
    for (const [id, o] of this.outlines) (o.helper.material as THREE.LineBasicMaterial).color.set(id === this.lastState?.selectedId ? '#ffd166' : '#7fb2ff');
    this.updateOutlines();
  }

  /** Fits each outline round its object, a little larger so it shows clear of the edges. */
  private updateOutlines() {
    for (const { root, box, helper } of this.outlines.values()) {
      box.setFromObject(root).expandByScalar(0.04);
      helper.visible = root.visible && !box.isEmpty();
    }
  }

  /** Notes where every other selected object starts, so they move, turn and scale with the one dragged. */
  private beginGroupDrag() {
    const primary = this.gizmo.object;
    const state = this.lastState;
    if (!primary || !state) return;
    const others = state.selectedIds
      .filter((id) => id !== state.selectedId)
      .map((id) => ({ id, object: this.stage.root(id) }))
      .filter((o): o is { id: string; object: THREE.Object3D } => !!o.object && o.object.parent === primary.parent)
      .map(({ id, object }) => ({ id, object, position: object.position.clone(), quaternion: object.quaternion.clone(), scale: object.scale.clone() }));
    this.dragStart = { primary, pivot: primary.position.clone(), quaternion: primary.quaternion.clone(), scale: primary.scale.clone(), others };
  }

  private followGroupDrag() {
    const d = this.dragStart;
    if (!d || !this.gizmo.dragging) return;
    const { primary } = d;
    const move = primary.position.clone().sub(d.pivot);
    const turn = primary.quaternion.clone().multiply(d.quaternion.clone().invert());
    const grow = primary.scale.clone().divide(d.scale);
    for (const o of d.others) {
      // Turning swings the others round the dragged object, as if they were one group.
      o.object.position.copy(o.position).sub(d.pivot).applyQuaternion(turn).add(d.pivot).add(move);
      o.object.quaternion.copy(turn).multiply(o.quaternion);
      o.object.scale.copy(o.scale).multiply(grow);
    }
    this.updateOutlines();
  }

  /** The camera the editor view sees through: the one matched to a background picture, else the free one. */
  private editorCamera(aspect: number): THREE.PerspectiveCamera {
    const picture = this.stage.pictureCamera(aspect);
    if (!!picture !== this.pictureMode) {
      this.pictureMode = !!picture;
      this.orbit.enabled = !picture;
    }
    return picture ?? this.camera;
  }

  /** Switches the editor camera between orbiting (3D) and the flat front view of 2D, keeping what it looks at. */
  private setFlat(flat: boolean) {
    this.flat = flat;
    const target = this.orbit.target.clone();
    if (flat) {
      target.y = Math.max(target.y, 1);
      frameFlat(this.camera, target, 9, this.camera.aspect);
      this.orbit.enableRotate = false;
      this.orbit.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    } else {
      this.camera.fov = 50;
      this.camera.near = 0.1;
      this.camera.far = 500;
      this.camera.position.copy(target).add(new THREE.Vector3(6, 4, 8));
      this.camera.updateProjectionMatrix();
      this.orbit.enableRotate = true;
      this.orbit.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    }
    this.orbit.target.copy(target);
    this.orbit.update();
  }

  /** Where the editor camera is, so a new film camera can start from the same view. */
  editorView(): { position: Vec3; rotation: Vec3 } {
    if (this.pictureMode) {
      // In a picture, a new film camera starts where the matched camera stands, looking ahead.
      const p = this.editorCamera(1).position;
      return { position: [p.x, p.y, p.z].map(round) as Vec3, rotation: [0, 0, 0] };
    }
    if (this.flat) {
      // A film camera with an ordinary lens that frames what the long-lens 2D view shows.
      const distance = this.camera.position.distanceTo(this.orbit.target);
      const height = 2 * distance * Math.tan((FLAT_FOV * DEG) / 2);
      const back = height / 2 / Math.tan((45 * DEG) / 2);
      const p = this.orbit.target.clone().addScaledVector(flatDirection(), -back);
      const r = this.camera.rotation;
      return { position: [p.x, p.y, p.z].map(round) as Vec3, rotation: [r.x / DEG, r.y / DEG, r.z / DEG].map(round) as Vec3 };
    }
    const { position: p, rotation: r } = this.camera;
    return { position: [p.x, p.y, p.z].map(round) as Vec3, rotation: [r.x / DEG, r.y / DEG, r.z / DEG].map(round) as Vec3 };
  }

  private readonly onContextRestored = () => {
    this.pipeline.dispose();
    this.refresh();
  };

  dispose() {
    this.renderer.domElement.removeEventListener('webglcontextrestored', this.onContextRestored);
    this.renderer.setAnimationLoop(null);
    this.resizeObserver.disconnect();
    this.gizmo.detach();
    this.gizmo.dispose();
    this.orbit.dispose();
    this.stage.dispose();
    this.pipeline.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }

  /** Re-applies the last state, e.g. after a model finishes loading. */
  private readonly refresh = () => {
    if (this.lastState) this.update(this.lastState);
  };

  private readonly frame = (now: number) => {
    // A move being tried plays on its own clock, so the picture keeps changing while it lasts.
    const test = this.lastState?.test;
    if (test) this.drawUntil = now + SETTLE_MS;
    if (now > this.drawUntil && now - this.lastDrawn < IDLE_MS) return;
    if (test && this.lastState) this.stage.update(this.lastState.scene.entities, this.lastState.time, this.draggedObjects(), test);
    this.lastDrawn = now;
    const dt = Math.min((now - this.lastFrame) / 1000, 0.1);
    this.lastFrame = now;
    this.stage.tick(dt);
    this.updateOutlines();

    const state = this.lastState;
    const { clientWidth: width, clientHeight: height } = this.container;
    const overlay = this.overlay.getContext('2d')!;
    overlay.clearRect(0, 0, this.overlay.width, this.overlay.height);
    if (!state || state.viewMode === 'editor') {
      this.renderer.setScissorTest(false);
      this.renderer.setViewport(0, 0, width, height);
      this.pipeline.setSize(width, height);
      const camera = this.editorCamera(width / height);
      this.gizmo.camera = camera;
      this.gizmo.viewport = null;
      this.stage.cullFlat(this.flat ? this.orbit.target.z : null);
      this.pipeline.render(this.stage.scene, camera);
      return;
    }

    // Letterbox the 16:9 shot inside the panel, with black bars around it.
    const frameWidth = Math.min(width, height * OUTPUT_ASPECT);
    const frameHeight = frameWidth / OUTPUT_ASPECT;
    const x = (width - frameWidth) / 2;
    const y = (height - frameHeight) / 2;
    this.renderer.setScissorTest(true);
    this.renderer.setScissor(0, 0, width, height);
    this.renderer.setViewport(0, 0, width, height);
    this.renderer.setClearColor('#000000');
    this.renderer.clear();
    this.renderer.setScissor(x, y, frameWidth, frameHeight);
    this.renderer.setViewport(x, y, frameWidth, frameHeight);
    this.pipeline.setSize(frameWidth, frameHeight);
    // The handles are aimed through the shot's camera, inside the letterboxed frame.
    const shotCamera = this.stage.shotCamera(state.scene, state.time);
    this.gizmo.camera = shotCamera;
    this.gizmo.viewport = (this.gizmoViewport ??= new THREE.Vector4()).set(x, y, frameWidth, frameHeight);
    this.pipeline.render(this.stage.scene, shotCamera);

    // The overlay canvas has the top-left origin of CSS; WebGL's viewport y counts from the bottom.
    const ratio = this.overlay.width / Math.max(1, width);
    overlay.save();
    overlay.translate(x * ratio, (height - y - frameHeight) * ratio);
    overlay.beginPath();
    overlay.rect(0, 0, frameWidth * ratio, frameHeight * ratio);
    overlay.clip();
    drawOverlay(overlay, state.scene, state.time, frameWidth * ratio, frameHeight * ratio, this.stage.locator(shotCamera));
    overlay.restore();
  };

  private commitGizmo() {
    const object = this.gizmo.object;
    const others = this.dragStart?.others ?? [];
    this.dragStart = null;
    if (!object) return;
    const prop = MODE_PROP[this.gizmo.mode];
    const valueOf = (o: THREE.Object3D, p: TransformProp): Vec3 =>
      (p === 'position' ? [o.position.x, o.position.y, o.position.z] : p === 'rotation' ? [o.rotation.x / DEG, o.rotation.y / DEG, o.rotation.z / DEG] : [o.scale.x, o.scale.y, o.scale.z]).map(round) as Vec3;
    const changes = [{ id: object.userData.entityId as string, prop, value: valueOf(object, prop) }];
    // Turning a group also moves the others round it.
    for (const o of others) {
      changes.push({ id: o.id, prop, value: valueOf(o.object, prop) });
      if (prop === 'rotation') changes.push({ id: o.id, prop: 'position', value: valueOf(o.object, 'position') });
    }
    this.callbacks.onTransformsCommit(changes);
  }

  private resize() {
    const { clientWidth: width, clientHeight: height } = this.container;
    if (width === 0 || height === 0) return;
    this.invalidate();
    this.renderer.setSize(width, height);
    this.overlay.width = Math.round(width * window.devicePixelRatio);
    this.overlay.height = Math.round(height * window.devicePixelRatio);
    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
  }

  private readonly onPointerDown = (event: PointerEvent) => {
    this.pointerDownAt = { x: event.clientX, y: event.clientY };
    // Shift-drag on the scene (not on the handles) draws a box that selects what is inside it.
    if (event.shiftKey && event.button === 0 && this.lastState?.viewMode === 'editor' && this.gizmo.axis === null) {
      const box = document.createElement('div');
      box.className = 'marquee';
      this.container.appendChild(box);
      this.marquee = { x: event.clientX, y: event.clientY, add: event.ctrlKey || event.metaKey, box };
      this.orbit.enabled = false;
      this.renderer.domElement.setPointerCapture(event.pointerId);
      this.onPointerMove(event);
    }
  };

  private readonly onPointerMove = (event: PointerEvent) => {
    const m = this.marquee;
    if (!m) return;
    const rect = this.container.getBoundingClientRect();
    Object.assign(m.box.style, {
      left: `${Math.min(m.x, event.clientX) - rect.left}px`,
      top: `${Math.min(m.y, event.clientY) - rect.top}px`,
      width: `${Math.abs(event.clientX - m.x)}px`,
      height: `${Math.abs(event.clientY - m.y)}px`,
    });
  };

  /** Ends a selection box: everything whose middle is inside it is selected. */
  private finishMarquee(event: PointerEvent): boolean {
    const m = this.marquee;
    if (!m) return false;
    this.marquee = null;
    m.box.remove();
    this.orbit.enabled = !this.pictureMode;
    if (Math.hypot(event.clientX - m.x, event.clientY - m.y) <= CLICK_TOLERANCE_PX) return false;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const [x0, x1] = [Math.min(m.x, event.clientX), Math.max(m.x, event.clientX)];
    const [y0, y1] = [Math.min(m.y, event.clientY), Math.max(m.y, event.clientY)];
    const ids: string[] = [];
    const centre = new THREE.Vector3();
    for (const root of this.stage.roots()) {
      if (!root.visible) continue;
      new THREE.Box3().setFromObject(root).getCenter(centre);
      centre.project(this.editorCamera(rect.width / rect.height));
      if (centre.z > 1) continue;
      const px = rect.left + ((centre.x + 1) / 2) * rect.width;
      const py = rect.top + ((1 - centre.y) / 2) * rect.height;
      if (px >= x0 && px <= x1 && py >= y0 && py <= y1) ids.push(root.userData.entityId);
    }
    this.callbacks.onSelectMany(ids, m.add);
    return true;
  }

  /** A click (not an orbit drag) selects the object under the cursor, or clears the selection. */
  private readonly onPointerUp = (event: PointerEvent) => {
    const start = this.pointerDownAt;
    this.pointerDownAt = null;
    if (this.finishMarquee(event)) return;
    const state = this.lastState;
    if (!state) return;
    if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > CLICK_TOLERANCE_PX) return;
    if (state.viewMode === 'editor' && (this.gizmo.dragging || this.gizmo.axis !== null)) return;

    // The editor view fills the panel; the shot view is a letterboxed 16:9 frame seen by the shot's camera.
    const rect = this.renderer.domElement.getBoundingClientRect();
    let frame = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
    let camera: THREE.Camera = this.editorCamera(rect.width / rect.height);
    if (state.viewMode !== 'editor') {
      const width = Math.min(rect.width, rect.height * OUTPUT_ASPECT);
      const height = width / OUTPUT_ASPECT;
      frame = { left: rect.left + (rect.width - width) / 2, top: rect.top + (rect.height - height) / 2, width, height };
      camera = this.stage.shotCamera(state.scene, state.time);
    }
    const ndc = new THREE.Vector2(((event.clientX - frame.left) / frame.width) * 2 - 1, -((event.clientY - frame.top) / frame.height) * 2 + 1);
    if (Math.abs(ndc.x) > 1 || Math.abs(ndc.y) > 1) return;
    this.raycaster.setFromCamera(ndc, camera);
    const hit = this.raycaster.intersectObjects(this.stage.roots(), true).find((h) => shown(h.object));

    // The nearest ancestor that is an actor root: a prop in a hand selects the prop, not the character.
    let node: THREE.Object3D | null = hit?.object ?? null;
    while (node && node.userData.entityId === undefined) node = node.parent;
    const toggle = event.ctrlKey || event.metaKey || event.shiftKey;
    // With a modifier, clicking empty space keeps the selection rather than clearing it.
    if (!node && toggle) return;
    this.callbacks.onSelect(node ? node.userData.entityId : null, toggle ? 'toggle' : 'only');
  };
}
