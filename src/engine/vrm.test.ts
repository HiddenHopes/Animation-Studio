import * as THREE from 'three';
import type { VRMHumanBoneName } from '@pixiv/three-vrm';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { beforeAll, describe, expect, it } from 'vitest';
import { autoRig, fixOf, type RigLayout } from './autorig';
import type { RigFix } from './rigFix';
import type { CharacterPose } from './pose';
import type { HumanBone } from './types';
import { applyModelPose, humanoidFromScene, loadCharacterModel, matchHumanBones, ModelProblem, type CharacterModel } from './vrm';

const DEG = Math.PI / 180;

const named = (names: string[]) => {
  const found = matchHumanBones(names);
  return Object.fromEntries(Object.entries(found).map(([bone, i]) => [bone, names[i!]])) as Partial<Record<VRMHumanBoneName, string>>;
};

describe('matchHumanBones', () => {
  it('reads Mixamo rigs', () => {
    const m = named([
      'mixamorig:Hips', 'mixamorig:Spine', 'mixamorig:Spine1', 'mixamorig:Spine2', 'mixamorig:Neck', 'mixamorig:Head', 'mixamorig:HeadTop_End',
      'mixamorig:LeftShoulder', 'mixamorig:LeftArm', 'mixamorig:LeftForeArm', 'mixamorig:LeftHand', 'mixamorig:LeftHandIndex1',
      'mixamorig:RightShoulder', 'mixamorig:RightArm', 'mixamorig:RightForeArm', 'mixamorig:RightHand',
      'mixamorig:LeftUpLeg', 'mixamorig:LeftLeg', 'mixamorig:LeftFoot', 'mixamorig:LeftToeBase', 'mixamorig:LeftToe_End',
      'mixamorig:RightUpLeg', 'mixamorig:RightLeg', 'mixamorig:RightFoot', 'mixamorig:RightToeBase',
    ]);
    expect(m).toMatchObject({
      hips: 'mixamorig:Hips', spine: 'mixamorig:Spine', chest: 'mixamorig:Spine1', upperChest: 'mixamorig:Spine2',
      neck: 'mixamorig:Neck', head: 'mixamorig:Head',
      leftShoulder: 'mixamorig:LeftShoulder', leftUpperArm: 'mixamorig:LeftArm', leftLowerArm: 'mixamorig:LeftForeArm', leftHand: 'mixamorig:LeftHand',
      rightUpperArm: 'mixamorig:RightArm', rightHand: 'mixamorig:RightHand',
      leftUpperLeg: 'mixamorig:LeftUpLeg', leftLowerLeg: 'mixamorig:LeftLeg', leftFoot: 'mixamorig:LeftFoot', leftToes: 'mixamorig:LeftToeBase',
      rightUpperLeg: 'mixamorig:RightUpLeg', rightLowerLeg: 'mixamorig:RightLeg', rightFoot: 'mixamorig:RightFoot',
    });
  });

  it('reads Blender-style .L/.R names and glued L/R suffixes', () => {
    expect(named(['pelvis', 'spine', 'chest', 'neck', 'head', 'upper_arm.L', 'forearm.L', 'hand.L', 'thigh.R', 'shin.R', 'foot.R'])).toMatchObject({
      hips: 'pelvis', spine: 'spine', chest: 'chest', leftUpperArm: 'upper_arm.L', leftLowerArm: 'forearm.L', leftHand: 'hand.L',
      rightUpperLeg: 'thigh.R', rightLowerLeg: 'shin.R', rightFoot: 'foot.R',
    });
    expect(named(['Hips', 'Abdomen', 'Torso', 'Head', 'UpperArmL', 'LowerArmL', 'HandL', 'UpperLegR', 'LowerLegR', 'FootR'])).toMatchObject({
      hips: 'Hips', spine: 'Abdomen', chest: 'Torso', leftUpperArm: 'UpperArmL', leftLowerArm: 'LowerArmL', leftHand: 'HandL',
      rightUpperLeg: 'UpperLegR', rightLowerLeg: 'LowerLegR', rightFoot: 'FootR',
    });
  });

  it('reads Quaternius-style names', () => {
    expect(named(['Root', 'Hips', 'Spine', 'Chest', 'UpperChest', 'Neck', 'Head', 'UpperArm.L', 'LowerArm.L', 'Wrist.L', 'Thumb1.L', 'UpperLeg.L', 'LowerLeg.L', 'Foot.L', 'Toes.L'])).toMatchObject({
      hips: 'Hips', spine: 'Spine', chest: 'Chest', upperChest: 'UpperChest', leftUpperArm: 'UpperArm.L', leftLowerArm: 'LowerArm.L',
      leftHand: 'Wrist.L', leftUpperLeg: 'UpperLeg.L', leftLowerLeg: 'LowerLeg.L', leftFoot: 'Foot.L', leftToes: 'Toes.L',
    });
  });

  it('reads 3ds Max Biped rigs', () => {
    for (const root of ['Bip01', 'Bip001']) {
      const m = named([
        root, `${root} Pelvis`, `${root} Spine`, `${root} Spine1`, `${root} Spine2`, `${root} Neck`, `${root} Head`, `${root} HeadNub`,
        `${root} L Clavicle`, `${root} L UpperArm`, `${root} L Forearm`, `${root} L ForeTwist`, `${root} L Hand`, `${root} L Finger0`,
        `${root} R Clavicle`, `${root} R UpperArm`, `${root} R Forearm`, `${root} R Hand`,
        `${root} L Thigh`, `${root} L Calf`, `${root} L Foot`, `${root} L Toe0`, `${root} R Thigh`, `${root} R Calf`, `${root} R Foot`,
      ]);
      expect(m).toEqual({
        hips: `${root} Pelvis`, spine: `${root} Spine`, chest: `${root} Spine1`, upperChest: `${root} Spine2`, neck: `${root} Neck`, head: `${root} Head`,
        leftShoulder: `${root} L Clavicle`, leftUpperArm: `${root} L UpperArm`, leftLowerArm: `${root} L Forearm`, leftHand: `${root} L Hand`,
        rightShoulder: `${root} R Clavicle`, rightUpperArm: `${root} R UpperArm`, rightLowerArm: `${root} R Forearm`, rightHand: `${root} R Hand`,
        leftUpperLeg: `${root} L Thigh`, leftLowerLeg: `${root} L Calf`, leftFoot: `${root} L Foot`, leftToes: `${root} L Toe0`,
        rightUpperLeg: `${root} R Thigh`, rightLowerLeg: `${root} R Calf`, rightFoot: `${root} R Foot`,
      });
    }
  });

  it('reads Blender Rigify deform bones, ignoring its control bones', () => {
    const m = named([
      'root', 'ORG-spine', 'MCH-torso.parent', 'DEF-spine', 'DEF-spine.001', 'DEF-spine.002', 'DEF-spine.003', 'DEF-spine.004', 'DEF-spine.005', 'DEF-spine.006',
      'DEF-shoulder.L', 'DEF-upper_arm.L', 'DEF-upper_arm.L.001', 'DEF-forearm.L', 'DEF-forearm.L.001', 'DEF-hand.L', 'DEF-f_index.01.L',
      'DEF-shoulder.R', 'DEF-upper_arm.R', 'DEF-forearm.R', 'DEF-hand.R', 'DEF-pelvis.L', 'DEF-breast.L',
      'DEF-thigh.L', 'DEF-thigh.L.001', 'DEF-shin.L', 'DEF-shin.L.001', 'DEF-foot.L', 'DEF-toe.L', 'DEF-thigh.R', 'DEF-shin.R', 'DEF-foot.R',
      'ORG-upper_arm.L', 'MCH-upper_arm_ik.L',
    ]);
    expect(m).toEqual({
      hips: 'DEF-spine', spine: 'DEF-spine.001', chest: 'DEF-spine.002', upperChest: 'DEF-spine.003', neck: 'DEF-spine.004', head: 'DEF-spine.006',
      leftShoulder: 'DEF-shoulder.L', leftUpperArm: 'DEF-upper_arm.L', leftLowerArm: 'DEF-forearm.L', leftHand: 'DEF-hand.L',
      rightShoulder: 'DEF-shoulder.R', rightUpperArm: 'DEF-upper_arm.R', rightLowerArm: 'DEF-forearm.R', rightHand: 'DEF-hand.R',
      leftUpperLeg: 'DEF-thigh.L', leftLowerLeg: 'DEF-shin.L', leftFoot: 'DEF-foot.L', leftToes: 'DEF-toe.L',
      rightUpperLeg: 'DEF-thigh.R', rightLowerLeg: 'DEF-shin.R', rightFoot: 'DEF-foot.R',
    });
  });

  it('reads the Unreal mannequin', () => {
    const m = named([
      'root', 'pelvis', 'spine_01', 'spine_02', 'spine_03', 'neck_01', 'head',
      'clavicle_l', 'upperarm_l', 'upperarm_twist_01_l', 'lowerarm_l', 'lowerarm_twist_01_l', 'hand_l', 'index_01_l',
      'clavicle_r', 'upperarm_r', 'lowerarm_r', 'hand_r',
      'thigh_l', 'thigh_twist_01_l', 'calf_l', 'calf_twist_01_l', 'foot_l', 'ball_l', 'thigh_r', 'calf_r', 'foot_r', 'ball_r',
      'ik_foot_root', 'ik_hand_l',
    ]);
    expect(m).toEqual({
      hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', upperChest: 'spine_03', neck: 'neck_01', head: 'head',
      leftShoulder: 'clavicle_l', leftUpperArm: 'upperarm_l', leftLowerArm: 'lowerarm_l', leftHand: 'hand_l',
      rightShoulder: 'clavicle_r', rightUpperArm: 'upperarm_r', rightLowerArm: 'lowerarm_r', rightHand: 'hand_r',
      leftUpperLeg: 'thigh_l', leftLowerLeg: 'calf_l', leftFoot: 'foot_l', leftToes: 'ball_l',
      rightUpperLeg: 'thigh_r', rightLowerLeg: 'calf_r', rightFoot: 'foot_r', rightToes: 'ball_r',
    });
    // Unreal 5's five spine bones: the first, the middle and the last.
    expect(named(['pelvis', 'spine_01', 'spine_02', 'spine_03', 'spine_04', 'spine_05', 'neck_01'])).toMatchObject({ spine: 'spine_01', chest: 'spine_03', upperChest: 'spine_05' });
  });

  it('reads Character Creator / iClone rigs', () => {
    const m = named([
      'CC_Base_BoneRoot', 'CC_Base_Hip', 'CC_Base_Pelvis', 'CC_Base_L_Thigh', 'CC_Base_L_Calf', 'CC_Base_L_Foot', 'CC_Base_L_ToeBase', 'CC_Base_L_ThighTwist01',
      'CC_Base_R_Thigh', 'CC_Base_R_Calf', 'CC_Base_R_Foot', 'CC_Base_Waist', 'CC_Base_Spine01', 'CC_Base_Spine02',
      'CC_Base_NeckTwist01', 'CC_Base_NeckTwist02', 'CC_Base_Head', 'CC_Base_L_Eye', 'CC_Base_JawRoot',
      'CC_Base_L_Clavicle', 'CC_Base_L_Upperarm', 'CC_Base_L_UpperarmTwist01', 'CC_Base_L_Forearm', 'CC_Base_L_Hand', 'CC_Base_L_Index1',
      'CC_Base_R_Clavicle', 'CC_Base_R_Upperarm', 'CC_Base_R_Forearm', 'CC_Base_R_Hand',
    ]);
    expect(m).toEqual({
      hips: 'CC_Base_Hip', spine: 'CC_Base_Waist', chest: 'CC_Base_Spine01', upperChest: 'CC_Base_Spine02', neck: 'CC_Base_NeckTwist01', head: 'CC_Base_Head',
      leftShoulder: 'CC_Base_L_Clavicle', leftUpperArm: 'CC_Base_L_Upperarm', leftLowerArm: 'CC_Base_L_Forearm', leftHand: 'CC_Base_L_Hand',
      rightShoulder: 'CC_Base_R_Clavicle', rightUpperArm: 'CC_Base_R_Upperarm', rightLowerArm: 'CC_Base_R_Forearm', rightHand: 'CC_Base_R_Hand',
      leftUpperLeg: 'CC_Base_L_Thigh', leftLowerLeg: 'CC_Base_L_Calf', leftFoot: 'CC_Base_L_Foot', leftToes: 'CC_Base_L_ToeBase',
      rightUpperLeg: 'CC_Base_R_Thigh', rightLowerLeg: 'CC_Base_R_Calf', rightFoot: 'CC_Base_R_Foot',
    });
  });

  it('reads VRoid bone names exported as plain glTF', () => {
    expect(
      named(['Root', 'J_Bip_C_Hips', 'J_Bip_C_Spine', 'J_Bip_C_Chest', 'J_Bip_C_UpperChest', 'J_Bip_C_Neck', 'J_Bip_C_Head', 'J_Bip_L_Shoulder', 'J_Bip_L_UpperArm', 'J_Bip_L_LowerArm', 'J_Bip_L_Hand', 'J_Bip_R_UpperLeg', 'J_Bip_R_LowerLeg', 'J_Bip_R_Foot', 'J_Bip_R_ToeBase', 'J_Sec_L_Bust1']),
    ).toEqual({
      hips: 'J_Bip_C_Hips', spine: 'J_Bip_C_Spine', chest: 'J_Bip_C_Chest', upperChest: 'J_Bip_C_UpperChest', neck: 'J_Bip_C_Neck', head: 'J_Bip_C_Head',
      leftShoulder: 'J_Bip_L_Shoulder', leftUpperArm: 'J_Bip_L_UpperArm', leftLowerArm: 'J_Bip_L_LowerArm', leftHand: 'J_Bip_L_Hand',
      rightUpperLeg: 'J_Bip_R_UpperLeg', rightLowerLeg: 'J_Bip_R_LowerLeg', rightFoot: 'J_Bip_R_Foot', rightToes: 'J_Bip_R_ToeBase',
    });
  });

  it('leaves out fingers, eyes and end markers', () => {
    const m = named(['Hips', 'Spine', 'Head', 'LeftEye', 'Head_end', 'LeftHandThumb1', 'LeftHand', 'Jaw']);
    expect(m.leftHand).toBe('LeftHand');
    expect(Object.values(m)).not.toContain('LeftEye');
    expect(Object.values(m)).not.toContain('LeftHandThumb1');
    expect(m.head).toBe('Head');
  });
});

/** A bare skeleton in centimetres, facing -Z, with its arms hanging 45° down (an A-pose). */
function aPosedRig() {
  const root = new THREE.Group();
  const bone = (name: string, parent: THREE.Object3D, x: number, y: number, z = 0) => {
    const b = new THREE.Bone();
    b.name = name;
    b.position.set(x, y, z);
    parent.add(b);
    return b;
  };
  const hips = bone('Hips', root, 0, 95);
  const spine = bone('Spine', hips, 0, 10);
  const chest = bone('Chest', spine, 0, 15);
  const neck = bone('Neck', chest, 0, 20);
  bone('Head', neck, 0, 10);
  const d = 25 / Math.SQRT2;
  // Facing -Z, the character's left is at -X.
  for (const [side, s] of [['Left', -1], ['Right', 1]] as const) {
    const upper = bone(`${side}Arm`, chest, s * 18, 15);
    const lower = bone(`${side}ForeArm`, upper, s * d, -d);
    bone(`${side}Hand`, lower, s * d, -d);
    const thigh = bone(`${side}UpLeg`, hips, s * 10, -5);
    const shin = bone(`${side}Leg`, thigh, 0, -45);
    bone(`${side}Foot`, shin, 0, -40);
  }
  return root;
}

describe('humanoidFromScene', () => {
  it('turns, scales and straightens a rig so poses apply as on the built-in characters', () => {
    const model = humanoidFromScene(aPosedRig());
    model.scene.updateMatrixWorld(true);
    const at = (name: HumanBone) => model.humanoid.getRawBoneNode(name)!.getWorldPosition(new THREE.Vector3());
    // Now facing +Z: the left hand is on +X, and the model is human-sized, standing on the ground.
    expect(at('leftHand').x).toBeGreaterThan(at('rightHand').x);
    expect(at('head').y).toBeGreaterThan(1.3);
    expect(at('head').y).toBeLessThan(1.8);
    // Arms straight out to the side (T-pose).
    expect(at('leftHand').y).toBeCloseTo(at('leftUpperArm').y, 3);
    expect(at('leftHand').x - at('leftUpperArm').x).toBeGreaterThan(0.4);

    // Lowering the left arm with the library's convention (z -75°) brings the hand down by the hip.
    const pose = { rotations: new Map([['leftUpperArm', new THREE.Quaternion().setFromEuler(new THREE.Euler(0, 0, -75 * DEG))]]), hips: new THREE.Vector3() } as CharacterPose;
    applyModelPose(model, pose, model.humanoid.getNormalizedBoneNode('hips')!.position.clone());
    model.update(0);
    model.scene.updateMatrixWorld(true);
    expect(at('leftHand').y).toBeLessThan(at('leftUpperArm').y - 0.3);
    model.dispose();
  });
});

/* ---------------------------------------------------------------------------------------------- */

/**
 * A blocky person 1.8 m tall made of boxes, as an AI generator might hand over: one static mesh, no
 * skeleton. Facing +Z (toes forward), arms straight out (T-pose) or 45° down (A-pose).
 */
function blockPerson(pose: 'T' | 'A' = 'T') {
  const boxes: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z = 0, rotZ = 0) => {
    const g = new THREE.BoxGeometry(w, h, d, Math.max(1, Math.round(w / 0.03)), Math.max(1, Math.round(h / 0.03)), Math.max(1, Math.round(d / 0.05)));
    if (rotZ) g.rotateZ(rotZ);
    g.translate(x, y, z);
    boxes.push(g);
  };
  for (const s of [1, -1]) {
    box(0.13, 0.86, 0.14, s * 0.1, 0.43); // leg
    box(0.13, 0.08, 0.26, s * 0.1, 0.04, 0.06); // foot, toes forward
    if (pose === 'T') box(0.68, 0.1, 0.1, s * (0.18 + 0.34), 1.38);
    else {
      const len = 0.68;
      const a = (s * -45 * Math.PI) / 180;
      box(len, 0.1, 0.1, s * (0.17 + (len / 2) * Math.cos(Math.PI / 4)), 1.4 - (len / 2) * Math.sin(Math.PI / 4), 0, a);
    }
  }
  box(0.36, 0.66, 0.2, 0, 0.8 + 0.33); // torso
  box(0.1, 0.11, 0.1, 0, 1.515); // neck
  box(0.22, 0.25, 0.22, 0, 1.69); // head
  const mesh = new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshStandardMaterial({ color: '#c88' }));
  mesh.name = 'Body';
  const scene = new THREE.Group();
  scene.add(mesh);
  return scene;
}

const worldOf = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());

function skinnedMeshOf(model: CharacterModel) {
  let found: THREE.SkinnedMesh | undefined;
  model.scene.traverse((o) => {
    if ((o as THREE.SkinnedMesh).isSkinnedMesh) found = o as THREE.SkinnedMesh;
  });
  return found!;
}

/** Where vertices are drawn, in the world. */
function drawn(mesh: THREE.SkinnedMesh, indices: number[]) {
  return indices.map((i) => mesh.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
}

/** Indices of the rest-pose vertices that pass a test. */
function verticesWhere(mesh: THREE.SkinnedMesh, test: (p: THREE.Vector3) => boolean) {
  const position = mesh.geometry.getAttribute('position');
  const found: number[] = [];
  const p = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) if (test(p.fromBufferAttribute(position, i))) found.push(i);
  return found;
}

const rotations = (entries: [HumanBone, THREE.Euler][]) =>
  ({ rotations: new Map(entries.map(([bone, e]) => [bone, new THREE.Quaternion().setFromEuler(e)])), hips: new THREE.Vector3() }) as CharacterPose;

function pose(model: CharacterModel, p: CharacterPose) {
  applyModelPose(model, p, model.humanoid.getNormalizedBoneNode('hips')!.position.clone());
  model.update(0);
  model.scene.updateMatrixWorld(true);
}

describe('autoRig', () => {
  it('fits a skeleton to a mesh without one', () => {
    const model = humanoidFromScene(autoRig(blockPerson()), 'autoRigged');
    model.scene.updateMatrixWorld(true);
    const at = (name: VRMHumanBoneName) => worldOf(model.humanoid.getRawBoneNode(name)!);
    expect(at('leftHand').x).toBeGreaterThan(0.55);
    expect(at('leftHand').x).toBeLessThan(0.8);
    expect(at('rightHand').x).toBeLessThan(-0.55);
    expect(Math.abs(at('leftHand').y - 1.38)).toBeLessThan(0.06);
    expect(Math.abs(at('leftUpperArm').x - 0.18)).toBeLessThan(0.05);
    expect(at('leftLowerArm').x).toBeGreaterThan(at('leftUpperArm').x + 0.15);
    expect(at('hips').y).toBeGreaterThan(0.8);
    expect(at('hips').y).toBeLessThan(1.0);
    expect(at('neck').y).toBeGreaterThan(1.38);
    expect(at('neck').y).toBeLessThan(1.56);
    expect(at('head').y).toBeGreaterThan(1.5);
    expect(at('head').y).toBeLessThan(1.65);
    expect(Math.abs(at('leftUpperLeg').x - 0.1)).toBeLessThan(0.03);
    expect(Math.abs(at('leftFoot').x - 0.1)).toBeLessThan(0.03);
    expect(at('leftFoot').y).toBeLessThan(0.12);
    expect(at('leftLowerLeg').y).toBeGreaterThan(0.3);
    expect(at('leftLowerLeg').y).toBeLessThan(0.6);
    // The toes point forward.
    expect(at('leftToes').z).toBeGreaterThan(at('leftFoot').z + 0.03);
    model.dispose();
  });

  it('makes the hands follow the hand bones, and keeps each limb to itself', () => {
    const model = humanoidFromScene(autoRig(blockPerson()), 'autoRigged');
    model.scene.updateMatrixWorld(true);
    const mesh = skinnedMeshOf(model);
    const leftHand = verticesWhere(mesh, (p) => p.x > 0.78);
    const rightHand = verticesWhere(mesh, (p) => p.x < -0.78);
    const leftFoot = verticesWhere(mesh, (p) => p.x > 0.04 && p.y < 0.08);
    const rightFoot = verticesWhere(mesh, (p) => p.x < -0.04 && p.y < 0.08);
    const belly = verticesWhere(mesh, (p) => Math.abs(p.y - 1.05) < 0.03 && Math.abs(p.x) < 0.17);
    expect(leftHand.length).toBeGreaterThan(10);
    const handBone = model.humanoid.getRawBoneNode('leftHand')!;
    const inHand = (points: THREE.Vector3[]) => points.map((p) => handBone.worldToLocal(p.clone()));
    const before = { leftHand: drawn(mesh, leftHand), rightHand: drawn(mesh, rightHand), leftFoot: drawn(mesh, leftFoot), rightFoot: drawn(mesh, rightFoot), belly: drawn(mesh, belly) };
    const localBefore = inHand(before.leftHand);

    // Lower the left arm, bend the elbow, and lift the left leg (as when sitting).
    pose(model, rotations([
      ['leftUpperArm', new THREE.Euler(0, 0, -75 * DEG)],
      ['leftLowerArm', new THREE.Euler(0, -60 * DEG, 0)],
      ['leftUpperLeg', new THREE.Euler(-80 * DEG, 0, 0)],
    ]));
    const after = { leftHand: drawn(mesh, leftHand), rightHand: drawn(mesh, rightHand), leftFoot: drawn(mesh, leftFoot), rightFoot: drawn(mesh, rightFoot), belly: drawn(mesh, belly) };
    const moved = (a: THREE.Vector3[], b: THREE.Vector3[]) => Math.max(...a.map((p, i) => p.distanceTo(b[i])));
    const least = (a: THREE.Vector3[], b: THREE.Vector3[]) => Math.min(...a.map((p, i) => p.distanceTo(b[i])));
    // The hand went down with the arm, keeping its shape around the hand bone.
    expect(least(before.leftHand, after.leftHand)).toBeGreaterThan(0.3);
    expect(moved(localBefore, inHand(after.leftHand))).toBeLessThan(0.01);
    expect(least(before.leftFoot, after.leftFoot)).toBeGreaterThan(0.3);
    // The other hand, the other foot and the belly stayed put.
    expect(moved(before.rightHand, after.rightHand)).toBeLessThan(1e-4);
    expect(moved(before.rightFoot, after.rightFoot)).toBeLessThan(1e-4);
    expect(moved(before.belly, after.belly)).toBeLessThan(0.02);
    model.dispose();
  });

  it('turns a model that faces away or sideways to face forward', () => {
    for (const angle of [Math.PI, Math.PI / 2, -Math.PI / 2]) {
      const scene = blockPerson();
      scene.rotation.y = angle;
      const model = humanoidFromScene(autoRig(scene), 'autoRigged');
      model.scene.updateMatrixWorld(true);
      const at = (name: VRMHumanBoneName) => worldOf(model.humanoid.getRawBoneNode(name)!);
      expect(at('leftHand').x).toBeGreaterThan(0.5);
      expect(at('leftToes').z).toBeGreaterThan(at('leftFoot').z + 0.03);
      model.dispose();
    }
  });

  it('rigs an A-pose and straightens it to a T-pose', () => {
    const model = humanoidFromScene(autoRig(blockPerson('A')), 'autoRigged');
    model.scene.updateMatrixWorld(true);
    const at = (name: VRMHumanBoneName) => worldOf(model.humanoid.getRawBoneNode(name)!);
    expect(at('leftHand').y).toBeCloseTo(at('leftUpperArm').y, 3);
    expect(at('leftHand').x - at('leftUpperArm').x).toBeGreaterThan(0.35);
    // The arm's far end came up with the hand bone.
    const mesh = skinnedMeshOf(model);
    const tip = verticesWhere(mesh, (p) => p.x > 0.6);
    expect(tip.length).toBeGreaterThan(5);
    for (const p of drawn(mesh, tip)) expect(Math.abs(p.y - at('leftHand').y)).toBeLessThan(0.12);
    model.dispose();
  });

  it("refuses shapes that aren't a person standing up", () => {
    const car = new THREE.Group();
    car.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.6, 1), new THREE.MeshStandardMaterial()));
    expect(() => autoRig(car)).toThrow(ModelProblem);
    expect(() => autoRig(car)).toThrow(/standing up/);
    const ball = new THREE.Group();
    ball.add(new THREE.Mesh(new THREE.SphereGeometry(0.8, 24, 16), new THREE.MeshStandardMaterial()));
    expect(() => autoRig(ball)).toThrow(/arms/);
    expect(() => autoRig(new THREE.Group())).toThrow(/no 3D shape/);
  });
});

/** GLTFExporter writes binary files with FileReader, which Node doesn't have. */
beforeAll(() => {
  if (typeof globalThis.FileReader !== 'undefined') return;
  class NodeFileReader {
    result: ArrayBuffer | string | null = null;
    onloadend: (() => void) | null = null;
    readAsArrayBuffer(blob: Blob) {
      void blob.arrayBuffer().then((b) => {
        this.result = b;
        this.onloadend?.();
      });
    }
    readAsDataURL(blob: Blob) {
      void blob.arrayBuffer().then((b) => {
        this.result = `data:${blob.type || 'application/octet-stream'};base64,${Buffer.from(b).toString('base64')}`;
        this.onloadend?.();
      });
    }
  }
  (globalThis as unknown as { FileReader: unknown }).FileReader = NodeFileReader;
});

const toGlb = async (scene: THREE.Object3D) => new Blob([(await new GLTFExporter().parseAsync(scene, { binary: true })) as ArrayBuffer]);

describe('loading model files', () => {
  it('auto-rigs a GLB without a skeleton, and it moves', async () => {
    const model = await loadCharacterModel(await toGlb(blockPerson('A')));
    expect(model.kind).toBe('autoRigged');
    model.scene.updateMatrixWorld(true);
    const at = (name: VRMHumanBoneName) => worldOf(model.humanoid.getRawBoneNode(name)!);
    // Straightened into a T-pose, facing +Z.
    expect(at('leftHand').x).toBeGreaterThan(0.5);
    expect(at('leftHand').y).toBeCloseTo(at('leftUpperArm').y, 1);
    expect(at('head').y).toBeGreaterThan(1.4);
    // Lowering the arm brings the hand and the mesh around it down.
    const mesh = skinnedMeshOf(model);
    // The mesh is drawn straightened: the arm's far end is out by the hand.
    const all = verticesWhere(mesh, () => true);
    const shown = drawn(mesh, all);
    const tip = all.filter((_, k) => shown[k].x > 0.75);
    expect(tip.length).toBeGreaterThan(5);
    const handY = at('leftHand').y;
    pose(model, rotations([['leftUpperArm', new THREE.Euler(0, 0, -75 * DEG)]]));
    expect(at('leftHand').y).toBeLessThan(handY - 0.3);
    for (const p of drawn(mesh, tip)) expect(p.y).toBeLessThan(handY - 0.25);
    model.dispose();
  });

  it('loads a rigged GLB with its own skeleton', async () => {
    const model = await loadCharacterModel(await toGlb(aPosedRig()));
    expect(model.kind).toBe('rigged');
    model.scene.updateMatrixWorld(true);
    expect(worldOf(model.humanoid.getRawBoneNode('leftHand')!).x).toBeGreaterThan(worldOf(model.humanoid.getRawBoneNode('rightHand')!).x);
  });

  it('explains what is wrong with a model it cannot use', async () => {
    const car = new THREE.Group();
    car.add(new THREE.Mesh(new THREE.BoxGeometry(2, 0.6, 1), new THREE.MeshStandardMaterial()));
    await expect(loadCharacterModel(await toGlb(car))).rejects.toThrow(/doesn't look like a person standing up/);
    await expect(loadCharacterModel(new Blob(['not a model']))).rejects.toThrow(ModelProblem);
  });
});

/** The JSON chunk of a GLB file. */

/** A dog made of boxes, with no skeleton: body, four legs, neck, head with a snout, and a tail. Faces +Z. */
function blockDog() {
  const boxes: THREE.BufferGeometry[] = [];
  const box = (w: number, h: number, d: number, x: number, y: number, z: number) => {
    const g = new THREE.BoxGeometry(w, h, d, Math.max(1, Math.round(w / 0.03)), Math.max(1, Math.round(h / 0.03)), Math.max(1, Math.round(d / 0.03)));
    g.translate(x, y, z);
    boxes.push(g);
  };
  box(0.3, 0.28, 0.9, 0, 0.55, 0); // body
  for (const x of [-0.1, 0.1]) for (const z of [-0.36, 0.36]) box(0.08, 0.42, 0.08, x, 0.21, z); // legs
  box(0.14, 0.2, 0.14, 0, 0.74, 0.46); // neck
  box(0.26, 0.24, 0.26, 0, 0.88, 0.58); // head
  box(0.12, 0.1, 0.14, 0, 0.84, 0.76); // snout
  box(0.05, 0.05, 0.3, 0, 0.66, -0.58); // tail
  const mesh = new THREE.Mesh(mergeGeometries(boxes), new THREE.MeshStandardMaterial({ color: '#c96' }));
  mesh.name = 'Dog';
  const scene = new THREE.Group();
  scene.add(mesh);
  return scene;
}

describe('auto-rigging four-legged animals', () => {
  const rigged = (scene: THREE.Object3D) => {
    const model = humanoidFromScene(autoRig(scene), 'autoRigged');
    model.scene.updateMatrixWorld(true);
    return { model, at: (name: VRMHumanBoneName) => worldOf(model.humanoid.getRawBoneNode(name)!) };
  };

  it('gives an animal standing on four legs an animal skeleton, laid out like the built-in ones', () => {
    const { model, at } = rigged(blockDog());
    expect(model.body).toBe('quadruped');
    // Spine from the hips at the back to the chest at the front; the head ahead and above.
    expect(at('hips').z).toBeLessThan(-0.2);
    expect(at('chest').z).toBeGreaterThan(0.2);
    expect(at('head').z).toBeGreaterThan(at('chest').z);
    expect(at('head').y).toBeGreaterThan(at('chest').y);
    // Front legs on the arm bones, hind legs on the leg bones, left on +X, all hanging straight down.
    expect(at('leftHand').z).toBeGreaterThan(0.2);
    expect(at('leftFoot').z).toBeLessThan(-0.2);
    expect(at('leftHand').x).toBeGreaterThan(0.05);
    expect(at('rightHand').x).toBeLessThan(-0.05);
    expect(at('leftUpperArm').x).toBeCloseTo(at('leftHand').x, 2);
    expect(at('leftUpperArm').y).toBeGreaterThan(at('leftHand').y + 0.15);
    expect(at('leftFoot').y).toBeLessThan(0.12);
  });

  it('turns one that faces sideways to face forward, head first, centred over its feet', () => {
    const dog = blockDog();
    dog.rotation.y = -Math.PI / 2; // faces -X
    dog.position.set(3, 0, 1);
    const { at } = rigged(dog);
    expect(at('head').z).toBeGreaterThan(at('hips').z + 0.5);
    expect(Math.abs((at('leftHand').z + at('leftFoot').z) / 2)).toBeLessThan(0.05);
    expect(Math.abs(at('hips').x)).toBeLessThan(0.05);
  });

  it('moves the whole head with the head bone, and keeps the legs still', () => {
    const { model } = rigged(blockDog());
    const mesh = skinnedMeshOf(model);
    const snout = verticesWhere(mesh, (p) => p.z > 0.8);
    const skullBack = verticesWhere(mesh, (p) => p.z < 0.5 && p.z > 0.46 && p.y > 0.95);
    const paws = verticesWhere(mesh, (p) => p.y < 0.05);
    expect(snout.length).toBeGreaterThan(5);
    expect(skullBack.length).toBeGreaterThan(5);
    const before = drawn(mesh, [...snout, ...skullBack, ...paws]);
    // Positive X on the head dips the nose.
    pose(model, rotations([['head', new THREE.Euler(30 * DEG, 0, 0)]]));
    const after = drawn(mesh, [...snout, ...skullBack, ...paws]);
    for (let i = 0; i < snout.length; i++) expect(after[i].y).toBeLessThan(before[i].y - 0.05);
    for (let i = snout.length; i < snout.length + skullBack.length; i++) expect(after[i].distanceTo(before[i])).toBeGreaterThan(0.02);
    for (let i = snout.length + skullBack.length; i < before.length; i++) expect(after[i].distanceTo(before[i])).toBeLessThan(1e-3);
  });

  it('swings a front leg without dragging the body or the head', () => {
    const { model } = rigged(blockDog());
    const mesh = skinnedMeshOf(model);
    const paw = verticesWhere(mesh, (p) => p.y < 0.05 && p.x > 0 && p.z > 0);
    const head = verticesWhere(mesh, (p) => p.z > 0.8);
    const before = drawn(mesh, [...paw, ...head]);
    pose(model, rotations([['leftUpperArm', new THREE.Euler(-40 * DEG, 0, 0)]]));
    const after = drawn(mesh, [...paw, ...head]);
    // Negative X swings the leg forward.
    for (let i = 0; i < paw.length; i++) expect(after[i].z).toBeGreaterThan(before[i].z + 0.1);
    for (let i = paw.length; i < before.length; i++) expect(after[i].distanceTo(before[i])).toBeLessThan(1e-3);
  });

  it('still takes a person in a T-pose for a person', () => {
    expect(humanoidFromScene(autoRig(blockPerson()), 'autoRigged').body).toBe('person');
  });

  it('loads a four-legged GLB as an animal', async () => {
    const model = await loadCharacterModel(await toGlb(blockDog()));
    expect(model.kind).toBe('autoRigged');
    expect(model.body).toBe('quadruped');
  });
});

describe('fixing a skeleton the app fitted', () => {
  const layoutOf = (rig: THREE.Group) => rig.userData.layout as RigLayout;
  const boneAt = (layout: RigLayout, name: string) => layout.bones.find((b) => b.name === name)!.at;
  /** The bone that moves a rest-pose vertex most, and by how much. */
  const strongest = (model: CharacterModel, test: (p: THREE.Vector3) => boolean) => {
    const mesh = skinnedMeshOf(model);
    const [v] = verticesWhere(mesh, test);
    const index = mesh.geometry.getAttribute('skinIndex');
    const weight = mesh.geometry.getAttribute('skinWeight');
    let best = 0;
    for (let k = 1; k < 4; k++) if (weight.getComponent(v, k) > weight.getComponent(v, best)) best = k;
    return { bone: mesh.skeleton.bones[index.getComponent(v, best)].name, weight: weight.getComponent(v, best) };
  };
  /** A point on the left arm, just outside the elbow the app places. */
  const nearElbow = (elbowX: number) => (p: THREE.Vector3) => Math.abs(p.x - (elbowX + 0.04)) < 0.02 && Math.abs(p.y - 1.38) < 0.06 && Math.abs(p.z) < 0.06;

  it('keeps where it placed the joints, for the editor', () => {
    const layout = layoutOf(autoRig(blockPerson()));
    expect(layout.body).toBe('person');
    expect(layout.bones.map((b) => b.name)).toEqual(layout.guessed.map((b) => b.name));
    expect(boneAt(layout, 'LeftHand').distanceTo(layout.guessed.find((b) => b.name === 'LeftHand')!.at)).toBe(0);
    expect(layout.height).toBeCloseTo(1.815, 2);
  });

  it('moves a joint the user moved, and the skin follows the new joint', () => {
    const plain = autoRig(blockPerson());
    const layout = layoutOf(plain);
    const elbow = boneAt(layout, 'LeftLowerArm');
    const moved = elbow.clone().add(new THREE.Vector3(0.1, 0, 0));
    const fix: RigFix = { joints: { LeftLowerArm: fixOf(layout.min, layout.height, moved) } };
    const fixed = autoRig(blockPerson(), fix);
    expect(boneAt(layoutOf(fixed), 'LeftLowerArm').distanceTo(moved)).toBeLessThan(1e-3);
    // The app's own placing is still known, and the other side is untouched.
    expect(layoutOf(fixed).guessed.find((b) => b.name === 'LeftLowerArm')!.at.distanceTo(elbow)).toBeLessThan(1e-6);
    expect(boneAt(layoutOf(fixed), 'RightLowerArm').distanceTo(boneAt(layout, 'RightLowerArm'))).toBeLessThan(1e-6);

    const before = humanoidFromScene(plain, 'autoRigged');
    const after = humanoidFromScene(fixed, 'autoRigged');
    before.scene.updateMatrixWorld(true);
    after.scene.updateMatrixWorld(true);
    expect(worldOf(after.humanoid.getRawBoneNode('leftLowerArm')!).x - worldOf(before.humanoid.getRawBoneNode('leftLowerArm')!).x).toBeCloseTo(0.1, 2);
    // Just past the old elbow is forearm before, and upper arm once the elbow has moved out past it.
    expect(strongest(before, nearElbow(elbow.x)).bone).toBe('LeftLowerArm');
    expect(strongest(after, nearElbow(elbow.x)).bone).toBe('LeftUpperArm');
  });

  it('bends sharper or softer', () => {
    const elbowX = boneAt(layoutOf(autoRig(blockPerson())), 'LeftLowerArm').x;
    const sharp = strongest(humanoidFromScene(autoRig(blockPerson(), { softness: 0 }), 'autoRigged'), nearElbow(elbowX));
    const soft = strongest(humanoidFromScene(autoRig(blockPerson(), { softness: 1 }), 'autoRigged'), nearElbow(elbowX));
    expect(sharp.weight).toBeGreaterThan(soft.weight + 0.1);
  });

  it('moves an animal’s joints too', () => {
    const layout = layoutOf(autoRig(blockDog()));
    expect(layout.body).toBe('quadruped');
    const head = boneAt(layout, 'Head').clone().add(new THREE.Vector3(0, 0.05, 0.02));
    const fixed = autoRig(blockDog(), { joints: { Head: fixOf(layout.min, layout.height, head) } });
    expect(boneAt(layoutOf(fixed), 'Head').distanceTo(head)).toBeLessThan(1e-3);
    expect(boneAt(layoutOf(fixed), 'Chest').distanceTo(boneAt(layout, 'Chest'))).toBeLessThan(1e-6);
    const model = humanoidFromScene(fixed, 'autoRigged');
    expect(model.body).toBe('quadruped');
  });

  it('applies the fix when a model file is loaded', async () => {
    const layout = layoutOf(autoRig(blockPerson()));
    const elbow = boneAt(layout, 'LeftLowerArm');
    const fix: RigFix = { joints: { LeftLowerArm: fixOf(layout.min, layout.height, elbow.clone().add(new THREE.Vector3(0.08, 0, 0))) } };
    const glb = await toGlb(blockPerson());
    const plain = await loadCharacterModel(glb);
    const fixed = await loadCharacterModel(glb, fix);
    plain.scene.updateMatrixWorld(true);
    fixed.scene.updateMatrixWorld(true);
    const x = (m: CharacterModel) => worldOf(m.humanoid.getRawBoneNode('leftLowerArm')!).x;
    expect(x(fixed) - x(plain)).toBeCloseTo(0.08, 2);
  });
});
