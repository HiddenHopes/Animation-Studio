import * as THREE from 'three';
import { act, tailMood, type ActingCue } from './acting';
import { characterFileFor } from './characterFiles';
import { getLook, lookIdOf } from './characters';
import type { ProceduralBody } from './figure';
import { blinkAt, gazeAt, seedOf } from './life';
import { evaluateExpressions, evaluatePose } from './pose';
import { getProp, type PropModel } from './props';
import { OUTPUT_ASPECT } from './shots';
import type { CharacterEntity, Entity, HumanBone, PrimitiveEntity, PrimitiveShape } from './types';
import { applyModelPose, loadCharacterModel, ModelProblem, type CharacterModel } from './vrm';
import { setModelStatus } from './modelStatus';
import { rigFixKey, type RigFix } from './rigFix';
import type { BodyPlan } from './motions';

/** The 3D object that shows one entity in the viewport. */
export interface Actor {
  readonly root: THREE.Object3D;
  /** Resolves once any files the actor needs have loaded (or failed to). */
  readonly ready: Promise<void>;
  /** `cue`: what is going on around a character (whether someone else is talking). */
  update(entity: Entity, time: number, cue?: ActingCue): void;
  boneNode(bone: HumanBone): THREE.Object3D | undefined;
  tick(dt: number): void;
  dispose(): void;
}

export type AssetLoader = (assetId: string) => Promise<Blob | undefined>;

/** Changes when an entity needs a new actor rather than an update to its current one. */
export function actorSignature(entity: Entity): string {
  switch (entity.kind) {
    case 'primitive':
      return entity.prop ? `prop:${entity.prop}` : `primitive:${entity.shape}`;
    case 'camera':
      return 'camera';
    case 'character':
      return entity.source.type === 'vrm'
        ? `vrm:${entity.source.assetId}${entity.source.rig ? `:${rigFixKey(entity.source.rig)}` : ''}`
        : `look:${lookOf(entity)}${entity.outfit ? `:${JSON.stringify(entity.outfit)}` : ''}`;
  }
}

const lookOf = lookIdOf;

function createGeometry(shape: PrimitiveShape): THREE.BufferGeometry {
  switch (shape) {
    case 'box':
      return new THREE.BoxGeometry(1, 1, 1);
    case 'sphere':
      return new THREE.SphereGeometry(0.5, 48, 24);
    case 'cylinder':
      return new THREE.CylinderGeometry(0.5, 0.5, 1, 48);
    case 'cone':
      return new THREE.ConeGeometry(0.5, 1, 48);
  }
}

/** A plain shape, or a ready-made prop from the prop library. */
export class PrimitiveActor implements Actor {
  readonly root: THREE.Object3D;
  readonly ready = Promise.resolve();
  private readonly mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshStandardMaterial> | null = null;
  private readonly model: PropModel | null = null;

  constructor(entity: PrimitiveEntity) {
    const prop = getProp(entity.prop);
    if (prop) {
      this.model = prop.build(entity.color);
      this.root = new THREE.Group().add(this.model.root);
      return;
    }
    this.mesh = new THREE.Mesh(createGeometry(entity.shape), new THREE.MeshStandardMaterial({ roughness: 0.6 }));
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.root = this.mesh;
  }

  update(entity: Entity) {
    this.mesh?.material.color.set(entity.color);
    this.model?.setColor(entity.color);
  }

  boneNode() {
    return undefined;
  }

  tick() {}

  dispose() {
    this.mesh?.geometry.dispose();
    this.mesh?.material.dispose();
    this.model?.dispose();
  }
}

/**
 * Shows a character: its built-in figure, or a model file (an imported VRM/GLB, or a file from the
 * character folder that replaces the look) once that has loaded. The built-in figure stands in
 * while a file loads, and stays if loading fails.
 */
export class CharacterActor implements Actor {
  readonly root = new THREE.Group();
  readonly ready: Promise<void>;
  private figure: ProceduralBody | null;
  private model: CharacterModel | null = null;
  private readonly hipsRest = new THREE.Vector3();
  private disposed = false;

  constructor(entity: CharacterEntity, loadAsset: AssetLoader, onLoaded: () => void) {
    const look = lookOf(entity);
    this.figure = getLook(look).build(entity.color, entity.outfit);
    this.root.add(this.figure.root);
    const source = entity.source;
    this.ready =
      source.type === 'vrm'
        ? this.loadModel(source.fileName, async () => {
            const file = await loadAsset(source.assetId);
            if (!file) throw new ModelProblem('The file is not stored in this browser (it may have been imported on another PC or browser). Import it again.');
            return file;
          }, onLoaded, source.assetId, source.rig)
        : characterFileFor(look).then((url) => (url ? this.loadModel(url, async () => url, onLoaded) : undefined));
  }

  /** Two legs or four: a model file walks on two unless the app rigged it as an animal; a built-in look says which. */
  bodyPlan(entity: CharacterEntity): BodyPlan {
    return this.model ? this.model.body : (getLook(lookOf(entity)).body ?? 'person');
  }

  update(entity: Entity, time: number, cue?: ActingCue) {
    if (entity.kind !== 'character') return;
    const body = this.bodyPlan(entity);
    const pose = evaluatePose(entity, time, body);
    // Breathing, weight shifts, speech rhythm, feelings in the body and listening, over the clips.
    const acting = act(pose, entity, time, cue, body);
    const expressions = evaluateExpressions(entity, time);
    // Natural blinks and eye darts on top of whatever the timeline asks for.
    const seed = seedOf(entity.id);
    expressions.blink = Math.max(expressions.blink ?? 0, blinkAt(seed, time));
    const [yaw, pitch] = gazeAt(seed, time);
    if (this.model) {
      applyModelPose(this.model, pose, this.hipsRest);
      this.model.setExpressions(expressions);
      this.model.setGaze(yaw, pitch);
    } else if (this.figure) {
      this.figure.setColor(entity.color);
      this.figure.applyPose(pose);
      this.figure.animate?.(time, tailMood(entity, time));
      this.figure.setExpressions(expressions);
      this.figure.setAccent?.(acting.brows);
      this.figure.setGaze?.(yaw, pitch);
    }
  }

  boneNode(bone: HumanBone) {
    if (this.model) return this.model.humanoid.getRawBoneNode(bone) ?? undefined;
    return this.figure?.bones.get(bone);
  }

  /** Copies the normalized pose onto the model's real bones and advances spring bones (hair, cloth). */
  tick(dt: number) {
    this.model?.update(dt);
  }

  dispose() {
    this.disposed = true;
    this.figure?.dispose();
    this.model?.dispose();
  }

  /** `assetId` is given for an imported model, whose progress is reported to the user. */
  private async loadModel(name: string, open: () => Promise<Blob | string>, onLoaded: () => void, assetId?: string, rig?: RigFix) {
    if (assetId) setModelStatus(assetId, { state: 'loading', fileName: name });
    try {
      const model = await loadCharacterModel(await open(), rig);
      if (assetId) setModelStatus(assetId, { state: 'ready', fileName: name, kind: model.kind, body: model.body, face: model.face });
      if (this.disposed) {
        model.dispose();
        return;
      }
      this.root.remove(this.figure!.root);
      this.figure!.dispose();
      this.figure = null;
      this.model = model;
      this.hipsRest.copy(model.humanoid.getNormalizedBoneNode('hips')!.position);
      this.root.add(model.scene);
      onLoaded();
    } catch (error) {
      console.warn(`Could not load ${name}; showing the built-in character instead.`, error);
      if (assetId) {
        const message = error instanceof ModelProblem ? error.message : `Something went wrong while loading it (${error instanceof Error ? error.message : error}).`;
        setModelStatus(assetId, { state: 'failed', fileName: name, message, at: Date.now() });
      }
    }
  }
}

const FRUSTUM_DEPTH = 0.8;

/** A film camera, drawn in the editor as a small body with lines showing what it sees. */
export class CameraActor implements Actor {
  readonly root = new THREE.Group();
  readonly ready = Promise.resolve();
  readonly camera = new THREE.PerspectiveCamera(45, OUTPUT_ASPECT, 0.05, 500);
  /** Editor-only markings; hidden when filming. */
  readonly helper = new THREE.Group();
  private readonly bodyMaterial = new THREE.MeshStandardMaterial({ color: '#30343c', roughness: 0.5 });
  private readonly lineMaterial = new THREE.LineBasicMaterial({ color: '#f3d46b' });
  private readonly body: THREE.Mesh;
  private readonly lens: THREE.Mesh;
  private frustum: THREE.LineSegments | null = null;
  private fov = 0;

  constructor() {
    this.root.add(this.camera, this.helper);
    this.body = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.16, 0.3), this.bodyMaterial);
    this.body.position.z = 0.15;
    this.lens = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.1, 20), this.bodyMaterial);
    this.lens.rotation.x = Math.PI / 2;
    this.lens.position.z = -0.04;
    this.helper.add(this.body, this.lens);
  }

  update(entity: Entity) {
    if (entity.kind !== 'camera' || entity.fov === this.fov) return;
    this.fov = entity.fov;
    this.camera.fov = entity.fov;
    this.camera.updateProjectionMatrix();
    this.rebuildFrustum();
  }

  boneNode() {
    return undefined;
  }

  tick() {}

  dispose() {
    this.body.geometry.dispose();
    this.lens.geometry.dispose();
    this.frustum?.geometry.dispose();
    this.bodyMaterial.dispose();
    this.lineMaterial.dispose();
  }

  private rebuildFrustum() {
    if (this.frustum) {
      this.helper.remove(this.frustum);
      this.frustum.geometry.dispose();
    }
    const h = Math.tan(THREE.MathUtils.degToRad(this.fov / 2)) * FRUSTUM_DEPTH;
    const w = h * OUTPUT_ASPECT;
    const z = -FRUSTUM_DEPTH;
    const corners = [
      [-w, -h, z],
      [w, -h, z],
      [w, h, z],
      [-w, h, z],
    ];
    const points: number[] = [];
    corners.forEach((c, i) => {
      points.push(0, 0, 0, ...c, ...c, ...corners[(i + 1) % 4]);
    });
    // A small triangle on top marks which way is up.
    points.push(-w * 0.3, h * 1.05, z, 0, h * 1.35, z, 0, h * 1.35, z, w * 0.3, h * 1.05, z);
    const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3));
    this.frustum = new THREE.LineSegments(geometry, this.lineMaterial);
    this.helper.add(this.frustum);
  }
}
