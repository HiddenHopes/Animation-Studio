import * as THREE from 'three';
import { gltfLoader } from './gltfLoader';
import { VRMHumanoid, VRMLoaderPlugin, VRMUtils, type VRM, type VRMHumanBoneName, type VRMHumanBones } from '@pixiv/three-vrm';
import type { CharacterPose } from './pose';
import type { BodyPlan } from './motions';
import { EXPRESSIONS, type Expression, type HumanBone } from './types';
import { autoRig, ModelProblem } from './autorig';
import type { RigFix } from './rigFix';

export { ModelProblem } from './autorig';

/**
 * A character made by someone else: a VRM, or any rigged humanoid glTF/GLB (Mixamo, Quaternius,
 * Blender rigs and the like). Either way it gets a normalized humanoid rig, so every motion in the
 * library plays on it just as on the built-in characters.
 */
export interface CharacterModel {
  readonly scene: THREE.Object3D;
  readonly humanoid: VRMHumanoid;
  /** VRM 0.x rigs face the other way, so poses are mirrored onto them. */
  readonly mirrored: boolean;
  /** A VRM file, a model with its own skeleton, or a plain mesh the app gave a skeleton to. */
  readonly kind: 'vrm' | 'rigged' | 'autoRigged';
  /** Stands on two legs, or on four (an animal the app rigged): which motion library it plays. */
  readonly body: BodyPlan;
  /** Where its face is at rest: height above its feet and how far ahead of them, in metres. */
  readonly face: [number, number];
  setExpressions(weights: Partial<Record<Expression, number>>): void;
  /** Eye direction in radians, where the model supports it. */
  setGaze(yaw: number, pitch: number): void;
  /** Copies the normalized pose onto the real bones and advances springy hair and clothes. */
  update(dt: number): void;
  dispose(): void;
}

/**
 * Loads a VRM or a humanoid glTF/GLB, from a file or a URL. A model whose skeleton isn't recognised,
 * or that has none (e.g. from an AI 3D generator), gets a skeleton fitted to its shape. Throws a
 * {@link ModelProblem}, with a message for the user, when the model can't be used. `rig` holds the
 * user's corrections to a skeleton the app fits (models with their own skeleton ignore it).
 */
export async function loadCharacterModel(source: Blob | string, rig?: RigFix): Promise<CharacterModel> {
  const loader = gltfLoader();
  loader.register((parser) => new VRMLoaderPlugin(parser));
  let gltf;
  try {
    gltf = typeof source === 'string' ? await loader.loadAsync(source) : await loader.parseAsync(await source.arrayBuffer(), '');
  } catch (error) {
    throw new ModelProblem(`The file could not be read as a 3D model (${error instanceof Error ? error.message : error}).`);
  }
  const vrm = gltf.userData.vrm as VRM | undefined;
  const model = vrm ? vrmModel(gltf.scene, vrm) : modelFromScene(gltf.scene, rig);
  model.scene.traverse((o) => {
    o.frustumCulled = false;
    o.castShadow = true;
  });
  return model;
}

/** Uses the model's own skeleton when it is recognisable, otherwise fits one to the mesh. */
export function modelFromScene(scene: THREE.Object3D, rig?: RigFix): CharacterModel {
  let skeletonProblem: string | null = null;
  try {
    return humanoidFromScene(scene);
  } catch (error) {
    if (!(error instanceof ModelProblem)) throw error;
    let hasBones = false;
    scene.traverse((o) => {
      if ((o as THREE.Bone).isBone) hasBones = true;
    });
    if (hasBones) skeletonProblem = error.message;
  }
  try {
    return humanoidFromScene(autoRig(scene, rig), 'autoRigged');
  } catch (error) {
    if (!(error instanceof ModelProblem) || !skeletonProblem) throw error;
    throw new ModelProblem(`${skeletonProblem} The app also tried to give it a new skeleton, but: ${error.message}`);
  }
}

function vrmModel(scene: THREE.Object3D, vrm: VRM): CharacterModel {
  VRMUtils.removeUnnecessaryVertices(scene);
  VRMUtils.combineSkeletons(scene);
  VRMUtils.rotateVRM0(vrm);
  return {
    scene: vrm.scene,
    humanoid: vrm.humanoid,
    mirrored: vrm.meta.metaVersion === '0',
    kind: 'vrm',
    body: 'person',
    face: faceOf(vrm.scene, vrm.humanoid, 'person'),
    setExpressions: (weights) => {
      for (const name of EXPRESSIONS) vrm.expressionManager?.setValue(name, weights[name] ?? 0);
    },
    setGaze: (yaw, pitch) => {
      if (!vrm.lookAt) return;
      vrm.lookAt.yaw = THREE.MathUtils.radToDeg(yaw);
      vrm.lookAt.pitch = THREE.MathUtils.radToDeg(pitch);
    },
    update: (dt) => vrm.update(dt),
    dispose: () => VRMUtils.deepDispose(vrm.scene),
  };
}

/** Where the face is: a little above the head bone (the base of the skull); on an animal, ahead of it towards the snout. */
function faceOf(scene: THREE.Object3D, humanoid: VRMHumanoid, body: BodyPlan): [number, number] {
  scene.updateMatrixWorld(true);
  const head = humanoid.getRawBoneNode('head')?.getWorldPosition(new THREE.Vector3());
  const box = new THREE.Box3().setFromObject(scene);
  if (!head || box.isEmpty()) return [1.58, 0];
  const round = (n: number) => Math.round(n * 100) / 100;
  if (body === 'quadruped') return [round(head.y + 0.25 * (box.max.y - head.y)), round(Math.max(0, (head.z + box.max.z) / 2))];
  return [round(head.y + 0.35 * (box.max.y - head.y)), 0];
}

/** Bones a glTF must have to be animated. */
const REQUIRED: HumanBone[] = [
  'hips', 'spine', 'head',
  'leftUpperArm', 'leftLowerArm', 'leftHand', 'rightUpperArm', 'rightLowerArm', 'rightHand',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot', 'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
];

/** The height a model is scaled to when its file uses other units (e.g. centimetres). */
const HUMAN_HEIGHT = 1.7;
/** The height an animal in the wrong units is scaled to: about a big dog's. */
const ANIMAL_HEIGHT = 0.7;

/** "leftUpperArm" → "left upper arm". */
const spoken = (bone: string) => bone.replace(/[A-Z]/g, (c) => ` ${c.toLowerCase()}`);

/** Rigs a plain glTF scene with a recognisable humanoid skeleton. */
export function humanoidFromScene(scene: THREE.Object3D, kind: 'rigged' | 'autoRigged' = 'rigged'): CharacterModel {
  // Skinned models list their joints as bones; otherwise any empty node may be a joint.
  const nodes: THREE.Object3D[] = [];
  scene.traverse((o) => {
    if ((o as THREE.Bone).isBone) nodes.push(o);
  });
  if (!nodes.length) scene.traverse((o) => {
    if (o.type === 'Object3D' || o.type === 'Group') nodes.push(o);
  });
  const match = matchHumanBones(nodes.map((n) => n.name));
  const missing = REQUIRED.filter((b) => match[b] === undefined);
  if (missing.length) {
    throw new ModelProblem(
      nodes.length
        ? `Its skeleton isn't one this app recognises (it couldn't find the ${missing.map(spoken).join(', ')}).`
        : 'It has no skeleton.',
    );
  }
  const bone = (name: VRMHumanBoneName) => (match[name] === undefined ? undefined : nodes[match[name]!]);
  // An animal the app rigged stands on four legs: its front legs are the arm bones, hanging down.
  const body: BodyPlan = scene.userData.body === 'quadruped' ? 'quadruped' : 'person';

  // The model sits inside a holder, which is turned to face +Z and scaled to human size.
  const holder = new THREE.Group();
  holder.add(scene);
  holder.updateMatrixWorld(true);
  const world = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  if (world(bone('leftHand')!).x < world(bone('rightHand')!).x) scene.rotation.y += Math.PI;
  holder.updateMatrixWorld(true);
  if (body === 'person') {
    const height = world(bone('head')!).y - Math.min(world(bone('leftFoot')!).y, world(bone('rightFoot')!).y);
    if (height > 0 && (height < 0.6 || height > 3)) scene.scale.multiplyScalar((HUMAN_HEIGHT * 0.88) / height);
  } else {
    // Animals come in all sizes; only a file in the wrong units (centimetres, kilometres) is fixed.
    const height = new THREE.Box3().setFromObject(scene).getSize(new THREE.Vector3()).y;
    if (height > 0 && (height < 0.1 || height > 6)) scene.scale.multiplyScalar(ANIMAL_HEIGHT / height);
  }
  holder.updateMatrixWorld(true);
  // Stand on the ground.
  const box = new THREE.Box3().setFromObject(scene);
  if (Number.isFinite(box.min.y)) scene.position.y -= box.min.y;
  holder.updateMatrixWorld(true);

  if (body === 'person') straightenToTPose(bone);

  const humanBones = Object.fromEntries(
    (Object.keys(match) as VRMHumanBoneName[]).map((name) => [name, { node: bone(name)! }]),
  ) as unknown as VRMHumanBones;
  const humanoid = new VRMHumanoid(humanBones, { autoUpdateHumanBones: true });
  holder.add(humanoid.normalizedHumanBonesRoot);

  const morphs = morphTargets(scene);
  return {
    scene: holder,
    humanoid,
    mirrored: false,
    kind,
    body,
    face: faceOf(holder, humanoid, body),
    setExpressions: (weights) => {
      for (const { mesh, index, expression } of morphs) mesh.morphTargetInfluences![index] = weights[expression] ?? 0;
    },
    setGaze: () => {},
    update: () => humanoid.update(),
    dispose: () => VRMUtils.deepDispose(holder),
  };
}

/**
 * Poses arms straight out sideways and legs straight down (many rigs rest in an A-pose), since the
 * motion library is written for a T-pose. The mesh follows, as it is skinned to these bones.
 */
function straightenToTPose(bone: (name: VRMHumanBoneName) => THREE.Object3D | undefined) {
  const chains: [VRMHumanBoneName, VRMHumanBoneName, THREE.Vector3][] = [];
  for (const [side, x] of [['left', 1], ['right', -1]] as const) {
    chains.push([`${side}UpperArm`, `${side}LowerArm`, new THREE.Vector3(x, 0, 0)]);
    chains.push([`${side}LowerArm`, `${side}Hand`, new THREE.Vector3(x, 0, 0)]);
    chains.push([`${side}UpperLeg`, `${side}LowerLeg`, new THREE.Vector3(0, -1, 0)]);
    chains.push([`${side}LowerLeg`, `${side}Foot`, new THREE.Vector3(0, -1, 0)]);
  }
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const parentWorld = new THREE.Quaternion();
  for (const [from, to, direction] of chains) {
    const node = bone(from);
    const child = bone(to);
    if (!node || !child) continue;
    node.updateWorldMatrix(true, true);
    const current = child.getWorldPosition(b).sub(node.getWorldPosition(a)).normalize();
    if (current.lengthSq() === 0) continue;
    const turn = new THREE.Quaternion().setFromUnitVectors(current, direction);
    // Apply the world-space turn in the bone's own parent space.
    node.parent!.getWorldQuaternion(parentWorld);
    const local = parentWorld.clone().invert().multiply(turn).multiply(parentWorld);
    node.quaternion.premultiply(local);
    node.updateWorldMatrix(false, true);
  }
}

/** Bone names without their side: UpperArm, Hand, Foot... */
type SidedPart<T> = T extends `left${infer P}` ? P : never;

const SIDED: [SidedPart<VRMHumanBoneName>, RegExp][] = [
  ['Toes', /^(toes?|toebase|ball)\d*$/],
  ['Foot', /^(foot|ankle)\d*$/],
  ['LowerLeg', /^(lowerleg|lowleg|leg|calf|shin|knee)\d*$/],
  ['UpperLeg', /^(upperleg|upleg|thigh)\d*$/],
  ['Shoulder', /^(shoulder|clavicle|collar)\d*$/],
  ['Hand', /^(hand|wrist)\d*$/],
  ['LowerArm', /^(lowerarm|lowarm|forearm|elbow)\d*$/],
  ['UpperArm', /^(upperarm|uparm|arm)\d*$/],
];

/** Rig prefixes in front of the part's name: Biped "Bip01", Rigify "DEF-", Character Creator "CC_Base_", VRoid "J_Bip_C_"... */
const PREFIX = /^(mixamorig\d*|valvebiped|biped|bip\d*|ccbase|jbipc|jbip|def)/;
/** Bones that are not body parts: fingers, faces, helpers and end markers. */
const IGNORED = /(thumb|index|middle|ring|pinky|little|finger|eye|jaw|tongue|end|top|twist|roll|nub|ik|pole|target|corrective|tweak|socket|pivot)/;
/** Rigify's control and helper bones; only its DEF- bones move the mesh. */
const NON_DEFORM = /^(org|mch|wgt|vis)[-_.]/i;
/** Rigify's chain DEF-spine, DEF-spine.001... runs from the hips to the head. */
const RIGIFY_SPINE: (VRMHumanBoneName | undefined)[] = ['hips', 'spine', 'chest', 'upperChest', 'neck', undefined, 'head'];

const bareName = (name: string) => name.replace(/^.*[:|]/, '');

/** Which side a bone name is on, and the name without the side or the rig's prefix. */
function side(name: string): { side: 'left' | 'right' | null; base: string } {
  const bare = bareName(name);
  // "UpperArmL" / "HandR": a capital L or R right after the part's name.
  const glued = /[a-z0-9]([LR])$/.exec(bare);
  let n = (glued ? bare.slice(0, -1) : bare).toLowerCase();
  let s: 'left' | 'right' | null = glued ? (glued[1] === 'L' ? 'left' : 'right') : null;
  const take = (pattern: RegExp, which: 'left' | 'right') => {
    if (s || !pattern.test(n)) return;
    s = which;
    n = n.replace(pattern, ' ');
  };
  take(/left/, 'left');
  take(/right/, 'right');
  take(/([._\- ]l)$|^(l[._\- ])|([._\- ]l[._\- ])/, 'left');
  take(/([._\- ]r)$|^(r[._\- ])|([._\- ]r[._\- ])/, 'right');
  let base = n.replace(/[^a-z0-9]/g, '');
  for (let m = PREFIX.exec(base); m && m[0]; m = PREFIX.exec(base)) base = base.slice(m[0].length);
  // Character Creator's neck is "NeckTwist01".
  return { side: s, base: base.replace(/^necktwist/, 'neck') };
}

/**
 * Matches bone names, in hierarchy order (parents first), to humanoid bones. Returns, for each bone
 * found, the index of its name. Fingers, eyes, jaws and end markers are left out.
 */
export function matchHumanBones(names: string[]): Partial<Record<VRMHumanBoneName, number>> {
  const found: Partial<Record<VRMHumanBoneName, number>> = {};
  const spine: number[] = [];
  const claim = (bone: VRMHumanBoneName, i: number) => {
    if (found[bone] === undefined) found[bone] = i;
  };
  const rigify = names.some((n) => /^def[-_.]spine\.\d{3}$/i.test(bareName(n)));
  names.forEach((name, i) => {
    if (NON_DEFORM.test(bareName(name))) return;
    const { side: s, base } = side(name);
    if (!base || IGNORED.test(base)) return;
    const chain = rigify && !s ? /^spine(\d{3})?$/.exec(base) : null;
    if (chain) {
      const bone = RIGIFY_SPINE[chain[1] ? Number(chain[1]) : 0];
      if (bone) claim(bone, i);
      return;
    }
    if (s) {
      const part = SIDED.find(([, pattern]) => pattern.test(base));
      if (part) claim(`${s}${part[0]}` as VRMHumanBoneName, i);
      return;
    }
    if (/^(hips?|pelvis)\d*$/.test(base)) claim('hips', i);
    else if (/^neck\d*$/.test(base)) claim('neck', i);
    else if (/^head\d*$/.test(base)) claim('head', i);
    else if (/^(spine|abdomen|chest|upperchest|torso|waist)\d*$/.test(base) && found.hips !== undefined) spine.push(i);
  });
  // The spine chain from the hips up: spine, chest, upper chest. Longer chains (Unreal's five
  // spine bones) give the first, the middle and the last.
  if (!rigify && spine.length) {
    found.spine = spine[0];
    if (spine.length === 2) found.chest = spine[1];
    if (spine.length >= 3) {
      found.chest = spine[Math.round((spine.length - 1) / 2)];
      found.upperChest = spine[spine.length - 1];
    }
  }
  return found;
}

/** Facial morph targets named like expressions (blink, smile, A/I/U/E/O mouth shapes...). */
const MORPH_NAMES: Record<Expression, RegExp> = {
  blink: /^(blink|eyesclosed?|eyeclose|eyeblink)(both|lr)?$|blink/,
  happy: /^(happy|smile|joy|fun)$/,
  angry: /^(angry|anger)$/,
  sad: /^(sad|sorrow)$/,
  surprised: /^(surprised?|shock)$/,
  relaxed: /^(relaxed|calm)$/,
  aa: /^(aa?|vrcvaa|mouthopen|jawopen)$/,
  ih: /^(ih?|vrcvih)$/,
  ou: /^(ou|u|vrcvou)$/,
  ee: /^(ee?|vrcvee)$/,
  oh: /^(oh?|vrcvoh)$/,
};

/** Morph targets that work as facial expressions, by mesh. */
export function morphTargets(scene: THREE.Object3D) {
  const found: { mesh: THREE.Mesh; index: number; expression: Expression }[] = [];
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.morphTargetDictionary || !mesh.morphTargetInfluences) return;
    for (const [key, index] of Object.entries(mesh.morphTargetDictionary)) {
      const base = key.toLowerCase().replace(/[^a-z0-9]/g, '');
      const expression = EXPRESSIONS.find((e) => MORPH_NAMES[e].test(base));
      if (expression) found.push({ mesh, index, expression });
    }
  });
  return found;
}

/** The hip height the motion library's hip movements are written for. */
const ADULT_HIPS = 0.95;

/**
 * Drives a model from a pose. Poses are authored in the VRM 1.0 normalized rig; VRM 0.x normalized
 * bones face the other way, so their X and Z components are mirrored.
 */
export function applyModelPose(model: CharacterModel, pose: CharacterPose, hipsRest: THREE.Vector3) {
  const { humanoid, mirrored } = model;
  for (const [bone, q] of pose.rotations) {
    const node = humanoid.getNormalizedBoneNode(bone);
    if (!node) continue;
    node.quaternion.copy(q);
    if (mirrored) {
      node.quaternion.x *= -1;
      node.quaternion.z *= -1;
    }
  }
  const hips = humanoid.getNormalizedBoneNode('hips');
  if (hips) {
    const offset = mirrored ? new THREE.Vector3(-pose.hips.x, pose.hips.y, -pose.hips.z) : pose.hips.clone();
    // Motions move the hips in metres for an adult; a child sits down proportionally less far.
    const scale = THREE.MathUtils.clamp(hipsRest.y / ADULT_HIPS, 0.35, 1.3);
    hips.position.copy(hipsRest).addScaledVector(offset, scale);
  }
}
