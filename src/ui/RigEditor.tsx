import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { getAsset } from '../assets';
import { autoRig, fixOf, ModelProblem, type RigLayout } from '../engine/autorig';
import { gltfLoader } from '../engine/gltfLoader';
import { evaluatePose } from '../engine/pose';
import { jointLabel, mirrorBone, tidyRigFix, type RigFix } from '../engine/rigFix';
import { STAND_STILL, testCharacter, testMotions } from '../engine/rigTest';
import type { CharacterEntity, CharacterSource } from '../engine/types';
import { applyModelPose, humanoidFromScene, type CharacterModel } from '../engine/vrm';
import { setLibraryRig } from '../library';
import { useEditor } from '../store';
import { useDialogFocus } from './dialogFocus';
import { messageOf } from './notices';

type ModelSource = Extract<CharacterSource, { type: 'vrm' }>;
type Point3 = [number, number, number];

/** Where a view looks from: the front (x across, y up) or the side (z across, y up, the face to the right). */
type ViewSide = 'front' | 'side';
const across = (side: ViewSide, p: Point3) => (side === 'front' ? p[0] : p[2]);

/** One rigging of the model: the meshes at rest for the views, the joints, and the model posed in the preview. */
interface Rigged {
  layout: RigLayout;
  /** The skinned meshes' shapes at rest, with their skin weights, in the rigger's space. */
  shapes: { geometry: THREE.BufferGeometry; material: THREE.Material | THREE.Material[] }[];
  model: CharacterModel;
}

/** Parses the model file once; each rigging works on its own copies of the meshes. */
async function readScene(assetId: string): Promise<THREE.Object3D> {
  const file = await getAsset(assetId);
  if (!file) throw new ModelProblem('The model file is not stored in this browser. Import it again.');
  const gltf = await gltfLoader().parseAsync(await file.arrayBuffer(), '');
  return gltf.scene;
}

function rig(scene: THREE.Object3D, fix: RigFix): Rigged {
  const group = autoRig(scene, fix);
  const layout = group.userData.layout as RigLayout;
  const shapes: Rigged['shapes'] = [];
  group.traverse((o) => {
    const mesh = o as THREE.SkinnedMesh;
    if (mesh.isSkinnedMesh) shapes.push({ geometry: mesh.geometry, material: mesh.material });
  });
  const model = humanoidFromScene(group, 'autoRigged');
  model.scene.traverse((o) => {
    o.frustumCulled = false;
  });
  return { layout, shapes, model };
}

/** Frees a rigging's meshes (the materials belong to the file and are shared by every rigging). */
function release(rigged: Rigged | null) {
  rigged?.model.scene.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
}

const HEAT_LOW = new THREE.Color('#1d3557');
const HEAT_HIGH = new THREE.Color('#ff4d3d');

/** How much one bone moves each vertex, as colours from blue (not at all) to red (fully). */
function heatColors(geometry: THREE.BufferGeometry, bone: number): THREE.BufferAttribute {
  const index = geometry.getAttribute('skinIndex');
  const weight = geometry.getAttribute('skinWeight');
  const colors = new Float32Array(index.count * 3);
  const c = new THREE.Color();
  for (let v = 0; v < index.count; v++) {
    let w = 0;
    for (let k = 0; k < 4; k++) if (index.getComponent(v, k) === bone) w += weight.getComponent(v, k);
    c.copy(HEAT_LOW).lerp(HEAT_HIGH, Math.min(1, w));
    colors.set([c.r, c.g, c.b], v * 3);
  }
  return new THREE.BufferAttribute(colors, 3);
}

/** Draws the front and side views of the model at rest into canvases, sharing one renderer. */
class ViewPainter {
  readonly renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera();
  private readonly heat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide });
  private readonly plain = new THREE.MeshLambertMaterial({ color: '#c9ced6', side: THREE.DoubleSide });

  constructor() {
    this.scene.add(new THREE.HemisphereLight('#ffffff', '#56606e', 2.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.4);
    sun.position.set(-2, 4, 5);
    this.scene.add(sun);
    const back = new THREE.DirectionalLight('#ffffff', 0.6);
    back.position.set(3, 2, -4);
    this.scene.add(back);
  }

  /** `bone`: colour the meshes by how much that bone moves them; null: the model's own look. */
  paint(target: HTMLCanvasElement, side: ViewSide, rigged: Rigged, frame: Frame, bone: number | null) {
    const { width, height } = target;
    if (!width || !height) return;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height, false);
    const meshes = rigged.shapes.map(({ geometry, material }) => {
      if (bone !== null) geometry.setAttribute('color', heatColors(geometry, bone));
      return new THREE.Mesh(geometry, bone !== null ? this.heat : hasTexture(material) ? material : this.plain);
    });
    this.scene.add(...meshes);
    const halfW = width / 2 / frame.scale;
    const halfH = height / 2 / frame.scale;
    Object.assign(this.camera, { left: -halfW, right: halfW, top: halfH, bottom: -halfH, near: 0.01, far: 1000 });
    this.camera.updateProjectionMatrix();
    const far = frame.depth * 4 + 1;
    if (side === 'front') this.camera.position.set(frame.centre.x, frame.centre.y, frame.centre.z + far);
    else this.camera.position.set(frame.centre.x - far, frame.centre.y, frame.centre.z);
    this.camera.up.set(0, 1, 0);
    this.camera.lookAt(frame.centre);
    this.camera.far = far * 2;
    this.camera.updateProjectionMatrix();
    this.renderer.setClearColor('#1b1e24', 1);
    this.renderer.render(this.scene, this.camera);
    this.scene.remove(...meshes);
    for (const { geometry } of rigged.shapes) geometry.deleteAttribute('color');
    target.getContext('2d')!.drawImage(this.renderer.domElement, 0, 0);
  }

  dispose() {
    this.heat.dispose();
    this.plain.dispose();
    this.renderer.dispose();
  }
}

const hasTexture = (m: THREE.Material | THREE.Material[]) => (Array.isArray(m) ? m : [m]).some((x) => !!(x as THREE.MeshStandardMaterial).map);

/** How the model sits in a view: its middle, how many pixels a metre is, and how deep it is. */
interface Frame {
  centre: THREE.Vector3;
  scale: number;
  depth: number;
}

function frameFor(rigged: Rigged, width: number, height: number, side: ViewSide): Frame {
  const box = new THREE.Box3();
  for (const { geometry } of rigged.shapes) {
    geometry.computeBoundingBox();
    box.union(geometry.boundingBox!);
  }
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const wide = side === 'front' ? size.x : size.z;
  const scale = 0.86 * Math.min(width / Math.max(wide, 1e-6), height / Math.max(size.y, 1e-6));
  return { centre, scale, depth: Math.max(size.x, size.y, size.z) };
}

/** A point of the rigger's space, in pixels of a view. */
function toPixels(side: ViewSide, frame: Frame, width: number, height: number, p: Point3): [number, number] {
  const c: Point3 = [frame.centre.x, frame.centre.y, frame.centre.z];
  return [width / 2 + (across(side, p) - across(side, c)) * frame.scale, height / 2 - (p[1] - c[1]) * frame.scale];
}

const point = (v: THREE.Vector3): Point3 => [v.x, v.y, v.z];

/** One view: the model drawn at rest, its bones as lines and its joints as dots to drag. */
function JointView({
  side,
  rigged,
  joints,
  selected,
  heat,
  painter,
  onSelect,
  onMove,
  onCommit,
}: {
  side: ViewSide;
  rigged: Rigged;
  joints: Record<string, Point3>;
  selected: string | null;
  heat: boolean;
  painter: ViewPainter;
  onSelect(name: string): void;
  onMove(name: string, p: Point3): void;
  onCommit(): void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  const drag = useRef<string | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current!;
    const observer = new ResizeObserver(() => setSize([canvas.clientWidth, canvas.clientHeight]));
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);

  const [width, height] = size;
  const frame = useMemo(() => (width && height ? frameFor(rigged, width, height, side) : null), [rigged, width, height, side]);
  const bones = rigged.layout.bones;
  const selectedIndex = selected ? bones.findIndex((b) => b.name === selected) : -1;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !frame) return;
    canvas.width = width;
    canvas.height = height;
    painter.paint(canvas, side, rigged, frame, heat && selectedIndex >= 0 ? selectedIndex : null);
  }, [painter, rigged, frame, width, height, side, heat, selectedIndex]);

  const px = (p: Point3) => (frame ? toPixels(side, frame, width, height, p) : [0, 0]);

  const moveTo = (name: string, clientX: number, clientY: number, target: HTMLElement) => {
    if (!frame) return;
    const rect = target.closest('.joint-view')!.getBoundingClientRect();
    const u = (clientX - rect.left - width / 2) / frame.scale + (side === 'front' ? frame.centre.x : frame.centre.z);
    const v = -(clientY - rect.top - height / 2) / frame.scale + frame.centre.y;
    const p = [...joints[name]] as Point3;
    if (side === 'front') p[0] = u;
    else p[2] = u;
    p[1] = v;
    onMove(name, p);
  };

  const nudge = (name: string, dx: number, dy: number) => {
    const step = rigged.layout.height * 0.005;
    const p = [...joints[name]] as Point3;
    if (side === 'front') p[0] += dx * step;
    else p[2] += dx * step;
    p[1] += dy * step;
    onMove(name, p);
    onCommit();
  };

  return (
    <div className="joint-view">
      <span className="joint-view-label">{side === 'front' ? 'Front' : 'Side (facing right)'}</span>
      <canvas ref={canvasRef} />
      {frame && (
        <svg className="bone-lines" width={width} height={height} aria-hidden="true">
          {bones.map((b) => {
            if (b.parent === null) return null;
            const [x1, y1] = px(joints[bones[b.parent].name]);
            const [x2, y2] = px(joints[b.name]);
            return <line key={b.name} x1={x1} y1={y1} x2={x2} y2={y2} className={sideClass(b.name)} />;
          })}
        </svg>
      )}
      {frame &&
        bones.map((b) => {
          const [x, y] = px(joints[b.name]);
          return (
            <span
              key={b.name}
              role="slider"
              tabIndex={0}
              aria-label={`${jointLabel(b.name, rigged.layout.body)} (${side} view)`}
              aria-valuetext={`${Math.round(x)}, ${Math.round(y)}`}
              title={jointLabel(b.name, rigged.layout.body)}
              className={`joint ${sideClass(b.name)}${selected === b.name ? ' selected' : ''}`}
              style={{ left: x, top: y }}
              onPointerDown={(e: ReactPointerEvent<HTMLSpanElement>) => {
                e.preventDefault();
                e.currentTarget.setPointerCapture(e.pointerId);
                drag.current = b.name;
                onSelect(b.name);
              }}
              onPointerMove={(e) => drag.current === b.name && moveTo(b.name, e.clientX, e.clientY, e.currentTarget)}
              onPointerUp={() => {
                if (drag.current !== b.name) return;
                drag.current = null;
                onCommit();
              }}
              onFocus={() => onSelect(b.name)}
              onKeyDown={(e) => {
                const big = e.shiftKey ? 5 : 1;
                const keys: Record<string, [number, number]> = { ArrowLeft: [-big, 0], ArrowRight: [big, 0], ArrowUp: [0, big], ArrowDown: [0, -big] };
                const k = keys[e.key];
                if (!k) return;
                e.preventDefault();
                e.stopPropagation();
                nudge(b.name, k[0], k[1]);
              }}
            />
          );
        })}
    </div>
  );
}

/** Blue for the character's left side, orange for its right, white along the middle. */
const sideClass = (name: string) => (name.startsWith('Left') ? 'side-left' : name.startsWith('Right') ? 'side-right' : 'middle');

/** The model moving in a 3D view with the skeleton being edited, to check it before keeping it. */
function Preview({ rigged, entity, motion, bones }: { rigged: Rigged; entity: CharacterEntity; motion: string; bones: boolean }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const live = useRef({ rigged, motion, bones });
  live.current = { rigged, motion, bones };

  useEffect(() => {
    const host = hostRef.current!;
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    // Pale models (a white dog, an untextured statue) keep their shading instead of turning flat white.
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#22262e');
    scene.add(new THREE.HemisphereLight('#ffffff', '#4a5260', 1.2));
    const sun = new THREE.DirectionalLight('#ffffff', 1.5);
    sun.position.set(2, 4, 3);
    scene.add(sun);
    const grid = new THREE.GridHelper(4, 16, '#4a5466', '#323844');
    scene.add(grid);
    const camera = new THREE.PerspectiveCamera(35, 1, 0.05, 100);
    camera.position.set(2.2, 1.5, 3.4);
    const orbit = new OrbitControls(camera, renderer.domElement);
    orbit.target.set(0, 0.85, 0);
    orbit.enableDamping = true;
    orbit.update();

    let shown: Rigged | null = null;
    let helper: THREE.SkeletonHelper | null = null;
    const hipsRest = new THREE.Vector3();
    const since = performance.now();
    let last = since;
    const resize = () => {
      const w = host.clientWidth;
      const h = host.clientHeight;
      renderer.setSize(w, h, false);
      camera.aspect = w / Math.max(h, 1);
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();

    renderer.setAnimationLoop((now) => {
      const { rigged: current, motion: move, bones: showBones } = live.current;
      if (current !== shown) {
        if (shown) scene.remove(shown.model.scene);
        if (helper) {
          scene.remove(helper);
          helper.dispose();
          helper = null;
        }
        shown = current;
        scene.add(current.model.scene);
        hipsRest.copy(current.model.humanoid.getNormalizedBoneNode('hips')!.position);
        // Frame the model: animals are lower and longer than people.
        const box = new THREE.Box3().setFromObject(current.model.scene);
        const size = box.getSize(new THREE.Vector3());
        const reach = Math.max(size.y, size.z, size.x * 0.8);
        orbit.target.set(0, size.y * 0.5, 0);
        camera.position.set(reach * 1.25, size.y * 0.5 + reach * 0.45, reach * 1.9);
        grid.scale.setScalar(Math.max(0.5, reach / 2));
      }
      if (showBones && !helper) {
        helper = new THREE.SkeletonHelper(current.model.scene);
        const material = helper.material as THREE.LineBasicMaterial;
        material.depthTest = false;
        material.transparent = true;
        helper.renderOrder = 10;
        scene.add(helper);
      } else if (!showBones && helper) {
        scene.remove(helper);
        helper.dispose();
        helper = null;
      }
      const body = current.model.body;
      const tried = testCharacter(entity, move, (now - since) / 1000, body);
      applyModelPose(current.model, evaluatePose(tried.entity, tried.time, body), hipsRest);
      current.model.update(Math.min((now - last) / 1000, 0.1));
      last = now;
      orbit.update();
      renderer.render(scene, camera);
    });

    return () => {
      renderer.setAnimationLoop(null);
      observer.disconnect();
      orbit.dispose();
      helper?.dispose();
      if (shown) scene.remove(shown.model.scene);
      grid.dispose();
      renderer.dispose();
      renderer.domElement.remove();
    };
    // The loop reads the latest props through `live`; only the character's id restarts it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity.id]);

  return <div className="rig-preview" ref={hostRef} />;
}

/**
 * Fixing a skeleton the app fitted to a model: drag the joints in a front and a side view, see which
 * parts each joint moves, make bends softer or sharper, and watch the model try moves with the result
 * before keeping it. Kept with every character made from the model file, and in My characters.
 */
export function RigEditor({ entity, source, onClose }: { entity: CharacterEntity; source: ModelSource; onClose(): void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>();
  const setModelRig = useEditor((s) => s.setModelRig);
  const [scene, setScene] = useState<THREE.Object3D | null>(null);
  const [rigged, setRigged] = useState<Rigged | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [fix, setFix] = useState<RigFix>(() => source.rig ?? {});
  /** Joints as shown, in the rigger's space: moved ones follow the pointer before the model is rigged again. */
  const [joints, setJointsState] = useState<Record<string, Point3>>({});
  const jointsRef = useRef(joints);
  const setJoints = useCallback((next: Record<string, Point3>) => {
    jointsRef.current = next;
    setJointsState(next);
  }, []);
  const [selected, setSelected] = useState<string | null>(null);
  const [mirror, setMirror] = useState(true);
  const [heat, setHeat] = useState(true);
  const [motion, setMotion] = useState('walk');
  const [bones, setBones] = useState(true);
  const [busy, setBusy] = useState(false);
  const painter = useMemo(() => new ViewPainter(), []);
  useEffect(() => () => painter.dispose(), [painter]);

  useEffect(() => {
    let live = true;
    readScene(source.assetId).then(
      (s) => live && setScene(s),
      (error) => live && setProblem(messageOf(error)),
    );
    return () => {
      live = false;
    };
  }, [source.assetId]);

  // Rig again whenever the fix changes (a joint let go, the softness set), a moment later so a run of
  // changes is done once.
  useEffect(() => {
    if (!scene) return;
    setBusy(true);
    const timer = setTimeout(() => {
      try {
        const next = rig(scene, fix);
        setRigged((old) => {
          release(old);
          return next;
        });
        setJoints(Object.fromEntries(next.layout.bones.map((b) => [b.name, point(b.at)])));
        setProblem(null);
      } catch (error) {
        setProblem(messageOf(error));
      } finally {
        setBusy(false);
      }
    }, 120);
    return () => clearTimeout(timer);
  }, [scene, fix]);
  useEffect(() => () => release(rigged), []); // eslint-disable-line react-hooks/exhaustive-deps

  const layout = rigged?.layout;
  const centreX = layout ? layout.bones[0].at.x : 0;

  const move = useCallback(
    (name: string, p: Point3) => {
      const next = { ...jointsRef.current, [name]: p };
      const twin = mirror ? mirrorBone(name) : null;
      if (twin && next[twin]) next[twin] = [2 * centreX - p[0], p[1], p[2]];
      setJoints(next);
    },
    [mirror, centreX, setJoints],
  );

  /** Writes the shown joints that differ from the app's own placing into the fix, which rigs again. */
  const commit = useCallback(() => {
    if (!layout) return;
    const moved: Record<string, Point3> = {};
    for (const b of layout.guessed) {
      const p = jointsRef.current[b.name];
      if (!p) continue;
      const f = fixOf(layout.min, layout.height, new THREE.Vector3(...p));
      const g = fixOf(layout.min, layout.height, b.at);
      if (f.some((n, i) => Math.abs(n - g[i]) > 2e-4)) moved[b.name] = f;
    }
    setFix((old) => ({ ...old, joints: moved }));
  }, [layout]);

  const putBack = (name: string) => {
    if (!layout) return;
    const names = [name, ...(mirror && mirrorBone(name) ? [mirrorBone(name)!] : [])];
    setFix((old) => {
      const joints = { ...old.joints };
      for (const n of names) delete joints[n];
      return { ...old, joints };
    });
  };

  const save = () => {
    const tidy = tidyRigFix(fix);
    setModelRig(source.assetId, tidy);
    setLibraryRig(source.assetId, tidy);
    onClose();
  };

  const movedCount = Object.keys(fix.joints ?? {}).length;
  const body = layout?.body ?? 'person';
  const softness = fix.softness ?? 0.5;
  // The app's own placing of the selected joint, to show how far it has moved.
  const guessedAt = layout && selected ? layout.guessed.find((b) => b.name === selected) : undefined;
  const isMoved = !!(selected && fix.joints?.[selected]);

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div
        ref={dialogRef}
        className="modal rig-editor"
        role="dialog"
        aria-modal="true"
        aria-label="Fix the skeleton"
        onKeyDown={(e) => {
          // Keys stay in the window: Esc closes it, and nothing reaches the editor's shortcuts behind it.
          e.stopPropagation();
          if (e.key === 'Escape') onClose();
        }}
      >
        <header>
          <h3>Fix the skeleton</h3>
          <span className="muted">{source.fileName}</span>
          <button className="icon close" onClick={onClose} title="Close without saving (Esc)" aria-label="Close">
            ×
          </button>
        </header>
        <div className="rig-body">
          <div className="rig-views">
            {problem && <p className="error">{problem}</p>}
            {!rigged && !problem && <p className="hint">Reading the model…</p>}
            {rigged && (
              <>
                <JointView side="front" rigged={rigged} joints={joints} selected={selected} heat={heat} painter={painter} onSelect={setSelected} onMove={move} onCommit={commit} />
                <JointView side="side" rigged={rigged} joints={joints} selected={selected} heat={heat} painter={painter} onSelect={setSelected} onMove={move} onCommit={commit} />
              </>
            )}
          </div>
          <div className="rig-side">
            {rigged && <Preview rigged={rigged} entity={entity} motion={motion} bones={bones} />}
            <div className="field">
              <label htmlFor="rig-motion">Try</label>
              <select id="rig-motion" value={motion} onChange={(e) => setMotion(e.target.value)}>
                {testMotions(body).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="check">
              <input type="checkbox" checked={bones} onChange={(e) => setBones(e.target.checked)} /> Show bones in the preview
            </label>
            <p className="hint">Drag to turn the preview. {busy ? 'Updating the skeleton…' : motion === STAND_STILL ? '' : 'It shows your changes as soon as you let go of a joint.'}</p>

            <h4>Joints</h4>
            <p className="hint">
              Drag a dot to where the joint should bend: the middle of the elbow, the knee, the neck. Blue is the character’s left, orange its right.
              Click a dot, then use the arrow keys to nudge it (Shift for bigger steps). Where dots overlap, the selected one is on top: pick a
              joint in one view and drag it in the other.
            </p>
            <label className="check">
              <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} /> Move both sides together
            </label>
            <label className="check">
              <input type="checkbox" checked={heat} onChange={(e) => setHeat(e.target.checked)} /> Colour what the selected joint moves
            </label>
            {selected && (
              <div className="rig-selected">
                <strong>{jointLabel(selected, body)}</strong>
                {heat && <span className="muted"> · red moves with it, blue stays still</span>}
                {guessedAt && isMoved && (
                  <button onClick={() => putBack(selected)} title="Put this joint back where the app placed it">
                    Put back
                  </button>
                )}
              </div>
            )}

            <h4>Bending</h4>
            <div className="field">
              <label htmlFor="rig-soft" title="Sharp keeps each part to its own bone; soft blends the skin across joints">
                Bends
              </label>
              <input
                id="rig-soft"
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={softness}
                onChange={(e) => setFix((old) => ({ ...old, softness: Number(e.target.value) }))}
              />
            </div>
            <p className="hint">
              Sharper if a part drags its neighbour along (an arm pulling the chest); softer if the skin creases or breaks at the elbows and knees.
            </p>

            <div className="rig-actions">
              <button
                disabled={!movedCount && softness === 0.5}
                onClick={() => {
                  setFix({});
                  setSelected(null);
                }}
                title="Forget all changes made here and start from the app's skeleton"
              >
                Start over
              </button>
              <span className="muted">{movedCount ? `${movedCount} joint${movedCount > 1 ? 's' : ''} moved` : 'No joints moved'}</span>
            </div>
            <div className="rig-actions">
              <button onClick={onClose}>Cancel</button>
              <button className="primary" disabled={!rigged || busy} onClick={save}>
                Save skeleton
              </button>
            </div>
            <p className="hint">Saving updates every character made from this model, and the model in My characters.</p>
          </div>
        </div>
      </div>
    </div>
  );
}

