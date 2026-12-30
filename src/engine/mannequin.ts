import * as THREE from 'three';
import type { CharacterPose } from './pose';
import type { Expression, HumanBone, Vec3 } from './types';

/** Bone layout in T-pose: parent and offset from the parent, in metres. Faces +Z, left is +X. */
const SKELETON: [HumanBone, HumanBone | null, Vec3][] = [
  ['hips', null, [0, 0.95, 0]],
  ['spine', 'hips', [0, 0.1, 0]],
  ['chest', 'spine', [0, 0.15, 0]],
  ['neck', 'chest', [0, 0.2, 0]],
  ['head', 'neck', [0, 0.08, 0]],
  ['leftUpperArm', 'chest', [0.19, 0.17, 0]],
  ['leftLowerArm', 'leftUpperArm', [0.27, 0, 0]],
  ['leftHand', 'leftLowerArm', [0.25, 0, 0]],
  ['rightUpperArm', 'chest', [-0.19, 0.17, 0]],
  ['rightLowerArm', 'rightUpperArm', [-0.27, 0, 0]],
  ['rightHand', 'rightLowerArm', [-0.25, 0, 0]],
  ['leftUpperLeg', 'hips', [0.1, -0.06, 0]],
  ['leftLowerLeg', 'leftUpperLeg', [0, -0.42, 0]],
  ['leftFoot', 'leftLowerLeg', [0, -0.41, 0]],
  ['rightUpperLeg', 'hips', [-0.1, -0.06, 0]],
  ['rightLowerLeg', 'rightUpperLeg', [0, -0.42, 0]],
  ['rightFoot', 'rightLowerLeg', [0, -0.41, 0]],
];

type Axis = 'x' | '-x' | 'y' | '-y';

/**
 * Default character: a jointed wooden-style figure. Its bones use VRM humanoid names and a
 * zero-rotation T-pose, so the motion library plays on it exactly as on an imported VRM.
 */
export class Mannequin {
  readonly root = new THREE.Group();
  readonly bones = new Map<HumanBone, THREE.Object3D>();
  private readonly hipsRest = new THREE.Vector3(0, 0.95, 0);
  private readonly body = new THREE.MeshStandardMaterial({ roughness: 0.55 });
  private readonly faceMaterial = new THREE.MeshStandardMaterial({ color: '#1e1e24', roughness: 0.4 });
  // Owned explicitly: props attached to the hands are children of these bones and must not be disposed with them.
  private readonly geometries: THREE.BufferGeometry[] = [];
  private readonly eyes: THREE.Mesh[] = [];
  private readonly brows: THREE.Mesh[] = [];
  private readonly smile: THREE.Mesh;
  private readonly mouthOpen: THREE.Mesh;

  constructor(color: string) {
    this.body.color.set(color);
    for (const [name, parent, offset] of SKELETON) {
      const bone = new THREE.Object3D();
      bone.name = name;
      bone.position.set(...offset);
      (parent ? this.bones.get(parent)! : this.root).add(bone);
      this.bones.set(name, bone);
    }

    const b = (name: HumanBone) => this.bones.get(name)!;
    this.segment(b('hips'), 'x', 0.3, 0.11, [-0.15, -0.03, 0]);
    this.segment(b('spine'), 'y', 0.18, 0.11);
    this.segment(b('chest'), 'y', 0.26, 0.14, [0, -0.02, 0], [1, 1, 0.72]);
    this.segment(b('neck'), 'y', 0.1, 0.04);
    for (const side of ['left', 'right'] as const) {
      const out: Axis = side === 'left' ? 'x' : '-x';
      this.segment(b(`${side}UpperArm`), out, 0.27, 0.048);
      this.segment(b(`${side}LowerArm`), out, 0.25, 0.04);
      this.segment(b(`${side}Hand`), out, 0.11, 0.042, undefined, [1, 1, 0.6]);
      this.segment(b(`${side}UpperLeg`), '-y', 0.42, 0.068);
      this.segment(b(`${side}LowerLeg`), '-y', 0.41, 0.052);
      this.add(b(`${side}Foot`), new THREE.BoxGeometry(0.09, 0.06, 0.22), this.body, [0, -0.03, 0.05]);
    }

    const head = b('head');
    this.add(head, new THREE.SphereGeometry(0.11, 32, 20), this.body, [0, 0.1, 0], [0.92, 1, 0.95]);
    for (const x of [0.04, -0.04]) {
      this.eyes.push(this.add(head, new THREE.SphereGeometry(0.016, 12, 8), this.faceMaterial, [x, 0.12, 0.098]));
      this.brows.push(this.add(head, new THREE.BoxGeometry(0.036, 0.008, 0.01), this.faceMaterial, [x, 0.152, 0.098]));
    }
    // A half-torus: bending its scale.y between positive and negative turns a smile into a frown.
    this.smile = this.add(head, new THREE.TorusGeometry(0.025, 0.005, 6, 16, Math.PI), this.faceMaterial, [0, 0.07, 0.1]);
    this.smile.rotation.z = Math.PI;
    this.mouthOpen = this.add(head, new THREE.SphereGeometry(0.022, 16, 10), this.faceMaterial, [0, 0.062, 0.095]);

    this.root.traverse((o) => {
      o.castShadow = true;
    });
    this.setExpressions({});
  }

  setColor(color: string) {
    this.body.color.set(color);
  }

  applyPose(pose: CharacterPose) {
    for (const [name, q] of pose.rotations) this.bones.get(name)?.quaternion.copy(q);
    this.bones.get('hips')!.position.copy(this.hipsRest).add(pose.hips);
  }

  setExpressions(w: Partial<Record<Expression, number>>) {
    const v = (e: Expression) => w[e] ?? 0;

    const curve = v('happy') + 0.4 * v('relaxed') - 0.8 * v('sad') - 0.5 * v('angry');
    this.smile.scale.set(1 + 0.3 * v('happy') + 0.3 * v('ee'), Math.sign(curve || 1) * Math.max(Math.abs(curve), 0.15), 1);

    const open = Math.min(1, v('aa') + 0.8 * v('oh') + 0.5 * v('ou') + 0.3 * v('ee') + 0.35 * v('ih') + 0.7 * v('surprised'));
    const narrow = 1 - 0.4 * Math.min(1, v('ou') + v('oh'));
    this.mouthOpen.visible = open > 0.05;
    this.mouthOpen.scale.set(narrow * (1 + 0.4 * v('ee')), open * 0.9, 0.4);

    const eyeScale = Math.max(0.08, 1 - 0.92 * v('blink') - 0.45 * v('happy')) * (1 + 0.25 * v('surprised'));
    for (const eye of this.eyes) eye.scale.set(1 + 0.25 * v('surprised'), eyeScale, 1);

    // Left brow sits at +X: positive Z rotation drops its inner end (angry); negative raises it (sad). Mirrored on the right.
    const tilt = 0.45 * v('angry') - 0.4 * v('sad');
    const lift = 0.015 * v('surprised') - 0.006 * v('angry');
    this.brows.forEach((brow, i) => {
      brow.rotation.z = i === 0 ? tilt : -tilt;
      brow.position.y = 0.152 + lift;
    });
  }

  dispose() {
    for (const g of this.geometries) g.dispose();
    this.body.dispose();
    this.faceMaterial.dispose();
  }

  /** A capsule running from the bone's origin along `axis`. */
  private segment(bone: THREE.Object3D, axis: Axis, length: number, radius: number, start?: Vec3, scale?: Vec3) {
    const geometry = new THREE.CapsuleGeometry(radius, Math.max(length - 2 * radius, 0.001), 6, 16);
    const half = length / 2;
    const [sx, sy, sz] = start ?? [0, 0, 0];
    const position: Vec3 =
      axis === 'x' ? [sx + half, sy, sz] : axis === '-x' ? [sx - half, sy, sz] : axis === 'y' ? [sx, sy + half, sz] : [sx, sy - half, sz];
    const mesh = this.add(bone, geometry, this.body, position, scale);
    if (axis === 'x' || axis === '-x') {
      mesh.rotation.z = Math.PI / 2;
      // The capsule is rotated onto X, so a flattening meant for Z still applies to Z, but X/Y swap.
      if (scale) mesh.scale.set(scale[1], scale[0], scale[2]);
    }
  }

  private add(parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material, position: Vec3, scale?: Vec3) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(...position);
    if (scale) mesh.scale.set(...scale);
    parent.add(mesh);
    this.geometries.push(geometry);
    return mesh;
  }
}
