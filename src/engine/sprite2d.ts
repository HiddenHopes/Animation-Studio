import * as THREE from 'three';
import { getLook, type CharacterLook } from './characters';
import type { ProceduralBody } from './figure';
import { drawingOf, drawingTint, imageTexture, type Drawing } from './images2d';
import { standPose, type CharacterPose } from './pose';
import type { PropDef, PropModel } from './props';
import { BONES, JOINTS, JOINT_INDEX, aimLimbs, boneMotion, buildSkin, jointsInMetres, movedWith, poseSkin, type Rig2D, type Skin } from './rig2d';
import type { Expression, HumanBone } from './types';

/**
 * The user's own 2D drawings brought to life. A drawn character is a cut-out that always faces the
 * camera: it turns (is mirrored) to face the way it walks, bobs as it walks, rises when it jumps,
 * crouches to sit, leans and rocks with its gestures and, if its mouth has been marked, talks with a
 * moving mouth. It plays the same motion library as the 3D characters, read from the body's pose.
 */

/** Look ids of drawn characters: "image:" and the picture's file id. */
export const IMAGE_LOOK = 'image:';
export const imageAssetOf = (lookId: string | undefined) => (lookId?.startsWith(IMAGE_LOOK) ? lookId.slice(IMAGE_LOOK.length) : undefined);

const FALLBACK: Drawing = { width: 1, height: 1, bounds: [0, 0, 1, 1], facing: 'front', size: 1.6 };
const VOICES = ['af_heart', 'am_michael', 'bf_emma', 'bm_george', 'af_bella', 'am_adam', 'bf_isabella', 'bm_lewis'];

/** The drawn part of a picture as a texture of its own (sharing the picture), cropped to it. */
function cropped(assetId: string, d: Drawing): THREE.Texture {
  const texture = imageTexture(assetId).clone();
  const [x0, y0, x1, y1] = d.bounds;
  texture.repeat.set((x1 - x0) / d.width, (y1 - y0) / d.height);
  texture.offset.set(x0 / d.width, 1 - y1 / d.height);
  texture.needsUpdate = true;
  return texture;
}

function drawnSprite(texture: THREE.Texture): THREE.Sprite {
  const material = new THREE.SpriteMaterial({ map: texture, alphaTest: 0.08, toneMapped: false, fog: false });
  const sprite = new THREE.Sprite(material);
  // Stands on its bottom edge.
  sprite.center.set(0.5, 0);
  return sprite;
}

let mouthTexture: THREE.Texture | null = null;
/** A cartoon mouth: dark with a red tongue, drawn once. */
function mouthPicture(): THREE.Texture | null {
  if (mouthTexture || typeof document === 'undefined') return mouthTexture;
  const canvas = document.createElement('canvas');
  canvas.width = 64;
  canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#3a1410';
  ctx.beginPath();
  ctx.ellipse(32, 32, 30, 30, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#d0505a';
  ctx.beginPath();
  ctx.ellipse(32, 46, 18, 12, 0, 0, Math.PI * 2);
  ctx.fill();
  mouthTexture = new THREE.CanvasTexture(canvas);
  mouthTexture.colorSpace = THREE.SRGBColorSpace;
  return mouthTexture;
}

const REST = standPose('person');
// Reused every frame.
const turn = new THREE.Quaternion();
const ahead = new THREE.Vector3();
const euler = new THREE.Euler();
const NO_TURN = new THREE.Quaternion();
const bendOf = (q: THREE.Quaternion | undefined) => euler.setFromQuaternion(q ?? NO_TURN).x;
const cameraTurn = new THREE.Quaternion();
const flatTurn = new THREE.Quaternion();
const handAt = new THREE.Vector3();

/** A drawing's bending mesh, built for one skeleton and size. */
interface Rigged {
  rig: Rig2D;
  size: number;
  bounds: Drawing['bounds'];
  skin: Skin;
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>;
  positions: Float32Array;
  posed: Float32Array;
  /** The lower foot's height as drawn, to keep the feet on the ground as the legs bend. */
  restFoot: number;
}
const angleOf = (pose: CharacterPose, bone: HumanBone) => {
  const q = pose.rotations.get(bone);
  const rest = REST.rotations.get(bone);
  return q && rest ? q.angleTo(rest) : 0;
};

/** A drawn character, posed from the same motions as the 3D ones. */
export class DrawnBody implements ProceduralBody {
  readonly root = new THREE.Group();
  readonly bones = new Map<HumanBone, THREE.Object3D>();
  /** Lined up with the world (not turned with the character), so the drawing faces the camera. */
  private readonly flat = new THREE.Group();
  private readonly sprite: THREE.Sprite;
  private readonly mouth: THREE.Sprite | null;
  private readonly shadow: THREE.Mesh<THREE.CircleGeometry, THREE.MeshBasicMaterial>;
  private readonly texture: THREE.Texture;
  /** The drawing and its mouth, turned to face the camera as each frame is drawn. */
  private readonly card = new THREE.Group();
  private rigged: Rigged | null = null;
  private readonly angles = new Float32Array(BONES.length);
  private readonly lengths = new Float32Array(BONES.length);
  private readonly targets = new Float32Array(BONES.length);
  /** The camera's right and up, from the last frame drawn: the bones bend as that camera sees them. */
  private readonly viewRight = new THREE.Vector3(1, 0, 0);
  private readonly viewUp = new THREE.Vector3(0, 1, 0);
  private facingRight = true;
  private time = 0;
  private open = 0;
  private gesture = 0;

  constructor(private readonly assetId: string) {
    const d = this.drawing();
    this.texture = cropped(assetId, d);
    this.sprite = drawnSprite(this.texture);
    const mouth = mouthPicture();
    this.mouth = mouth ? new THREE.Sprite(new THREE.SpriteMaterial({ map: mouth, toneMapped: false, fog: false, depthTest: false })) : null;
    this.shadow = new THREE.Mesh(new THREE.CircleGeometry(1, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.22, depthWrite: false }));
    this.shadow.position.y = 0.004;
    this.flat.add(this.shadow, this.sprite, this.card);
    if (this.mouth) {
      this.mouth.renderOrder = 2;
      this.card.add(this.mouth);
    }
    this.root.add(this.flat);
    // Where carried things go and where the face is, for framing and carrying.
    const place = (bone: HumanBone, x: number, y: number, z: number) => {
      const node = new THREE.Object3D();
      node.position.set(x, y, z);
      this.root.add(node);
      this.bones.set(bone, node);
    };
    const s = d.size;
    place('hips', 0, s * 0.5, 0);
    place('spine', 0, s * 0.6, 0);
    place('chest', 0, s * 0.7, 0);
    place('neck', 0, s * 0.8, 0);
    place('head', 0, s * 0.88, 0);
    place('rightHand', -0.12 * s, s * 0.48, 0.12 * s);
    place('leftHand', 0.12 * s, s * 0.48, 0.12 * s);
  }

  private drawing(): Drawing {
    return drawingOf(this.assetId) ?? FALLBACK;
  }

  /** The bending mesh for the drawing's skeleton, built again when the skeleton or size changes; null without one. */
  private rigFor(d: Drawing): Rigged | null {
    const rig = d.rig && !d.rig.off ? d.rig : undefined;
    const now = this.rigged;
    if (now && now.rig === rig && now.size === d.size && now.bounds === d.bounds) return now;
    if (now) {
      this.card.remove(now.mesh);
      now.mesh.geometry.dispose();
      now.mesh.material.dispose();
      this.rigged = null;
    }
    if (!rig) return null;
    const skin = buildSkin(rig, d);
    const positions = new Float32Array((skin.rest.length / 2) * 3);
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3).setUsage(THREE.DynamicDrawUsage));
    geometry.setAttribute('uv', new THREE.BufferAttribute(skin.uv, 2));
    geometry.setIndex(new THREE.BufferAttribute(skin.index, 1));
    // The whole picture, shared with everything else showing it; only the mesh's own parts are freed.
    const material = new THREE.MeshBasicMaterial({ map: imageTexture(this.assetId), alphaTest: 0.08, side: THREE.DoubleSide, toneMapped: false, fog: false });
    const mesh = new THREE.Mesh(geometry, material);
    // It bends outside any box worked out once.
    mesh.frustumCulled = false;
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      // Like a sprite, the drawing faces the camera; the mouth turns with it.
      camera.getWorldQuaternion(cameraTurn);
      this.flat.getWorldQuaternion(flatTurn);
      this.card.quaternion.copy(flatTurn.invert().multiply(cameraTurn));
      this.card.updateMatrixWorld(true);
      this.viewRight.set(1, 0, 0).applyQuaternion(cameraTurn);
      this.viewUp.set(0, 1, 0).applyQuaternion(cameraTurn);
    };
    this.card.add(mesh);
    const foot = (j: 'footA' | 'footB') => skin.joints[JOINT_INDEX[j] * 2 + 1];
    this.rigged = { rig, size: d.size, bounds: d.bounds, skin, mesh, positions, posed: new Float32Array(JOINTS.length * 2), restFoot: Math.min(foot('footA'), foot('footB')) };
    return this.rigged;
  }

  /** Bends the drawing to the pose; returns how far it is lifted to keep its lower foot on the ground. */
  private bend(r: Rigged, pose: CharacterPose, mirrored: boolean, rise: number): number {
    boneMotion(pose, REST, turn, this.viewRight, this.viewUp, this.angles, this.lengths, this.targets);
    // The mesh is mirrored after bending, so turns on screen are turned the other way first.
    if (mirrored) for (let i = 0; i < this.angles.length; i++) this.angles[i] = -this.angles[i];
    aimLimbs(r.skin, this.angles, this.targets, mirrored);
    poseSkin(r.skin, this.angles, this.lengths, r.positions, r.posed);
    r.mesh.geometry.attributes.position.needsUpdate = true;
    const foot = (j: 'footA' | 'footB') => r.posed[JOINT_INDEX[j] * 2 + 1];
    const lift = rise + r.restFoot - Math.min(foot('footA'), foot('footB'));
    r.mesh.position.set(0, lift, 0);
    r.mesh.scale.set(mirrored ? -1 : 1, 1, 1);
    r.mesh.material.color.copy(drawingTint);
    // Carried things go in the drawn hands, and cameras frame the drawn head.
    const mirror = mirrored ? -1 : 1;
    const place = (bone: HumanBone, joint: 'handA' | 'handB' | 'head', depth: number) => {
      const node = this.bones.get(bone);
      if (!node) return;
      const i = JOINT_INDEX[joint] * 2;
      handAt.set(r.posed[i] * mirror, r.posed[i + 1] + lift, depth).applyQuaternion(this.flat.quaternion);
      node.position.copy(handAt);
    };
    place('rightHand', 'handA', 0.05);
    place('leftHand', 'handB', 0.05);
    place('head', 'head', 0);
    return lift;
  }

  applyPose(pose: CharacterPose) {
    const d = this.drawing();
    const [x0, y0, x1, y1] = d.bounds;
    const height = d.size;
    const width = (height * (x1 - x0)) / Math.max(1, y1 - y0);

    // Face the way the character faces on screen (right is +X for the cameras of 2D).
    this.root.updateWorldMatrix(true, false);
    this.root.getWorldQuaternion(turn);
    ahead.set(0, 0, 1).applyQuaternion(turn);
    if (ahead.x > 0.2) this.facingRight = true;
    else if (ahead.x < -0.2) this.facingRight = false;
    const mirrored = d.facing === 'front' ? false : this.facingRight !== (d.facing === 'right');
    const toward = this.facingRight ? 1 : -1;
    this.flat.quaternion.copy(turn).invert();

    // Up when jumping, down into a crouch when sitting; a bob in step with walking; a lean with the back.
    // Motions are made for a person; a small drawing jumps and bobs in proportion.
    const body = height / 1.6;
    const rise = Math.max(0, pose.hips.y) * body;
    const crouch = pose.hips.y < -0.12 ? Math.max(0.72, 1 + pose.hips.y * 0.45) : 1;
    const stride = angleOf(pose, 'leftUpperLeg') + angleOf(pose, 'rightUpperLeg');
    const bob = Math.min(0.06, stride * 0.035) * body;
    const bend = bendOf(pose.rotations.get('spine')) + bendOf(pose.rotations.get('chest'));
    this.gesture = Math.max(angleOf(pose, 'leftUpperArm'), angleOf(pose, 'rightUpperArm'));
    const rock = Math.min(1, Math.max(0, this.gesture - 0.5)) * 0.06 * Math.sin(this.time * 9);
    const lean = -toward * Math.max(-0.35, Math.min(0.35, bend * 0.6)) + rock;
    const rigged = this.rigFor(d);
    this.sprite.visible = !rigged;
    this.card.quaternion.identity();
    if (rigged) {
      const lift = this.bend(rigged, pose, mirrored, rise);
      this.shadow.scale.set(width * 0.42, 1, width * 0.16);
      this.shadow.material.opacity = 0.22 / (1 + rise * 2);
      if (this.mouth) {
        const m = d.mouth;
        this.mouth.visible = !!m && this.open > 0.04;
        if (m) {
          // The mouth is a point of the picture: it moves with the head.
          const [mx, my] = jointsInMetres({ joints: { ...rigged.rig.joints, head: m } }, d).slice(JOINT_INDEX.head * 2, JOINT_INDEX.head * 2 + 2);
          const [x, y] = movedWith('head', mx, my);
          this.mouth.position.set(x * (mirrored ? -1 : 1), lift + y, 0.02);
          const size = width * 0.12;
          this.mouth.scale.set(size, size * (0.25 + this.open * 0.9), 1);
          this.mouth.material.rotation = 0;
          this.mouth.material.color.copy(drawingTint);
        }
      }
      return;
    }
    const lift = rise + bob;

    this.sprite.position.set(0, lift, 0);
    this.sprite.scale.set(width * (mirrored ? -1 : 1), height * crouch, 1);
    this.sprite.material.rotation = lean;
    this.sprite.material.color.copy(drawingTint);
    this.shadow.scale.set(width * 0.42, 1, width * 0.16);
    this.shadow.material.opacity = 0.22 / (1 + rise * 2);

    if (this.mouth) {
      const m = d.mouth;
      this.mouth.visible = !!m && this.open > 0.04;
      if (m) {
        // From the drawing's middle-bottom, in metres, mirrored and leaning with it.
        const across = ((m[0] * d.width - x0) / Math.max(1, x1 - x0) - 0.5) * width * (mirrored ? -1 : 1);
        const up = (1 - (m[1] * d.height - y0) / Math.max(1, y1 - y0)) * height * crouch;
        const c = Math.cos(lean);
        const s = Math.sin(lean);
        this.mouth.position.set(across * c - up * s, lift + across * s + up * c, 0.02);
        const size = width * 0.12;
        this.mouth.scale.set(size, size * (0.25 + this.open * 0.9), 1);
        this.mouth.material.rotation = lean;
        this.mouth.material.color.copy(drawingTint);
      }
    }
  }

  setExpressions(weights: Partial<Record<Expression, number>>) {
    this.open = Math.min(1, Math.max(weights.aa ?? 0, weights.oh ?? 0, (weights.ou ?? 0) * 0.8, (weights.ih ?? 0) * 0.6, (weights.ee ?? 0) * 0.5));
  }

  animate(time: number) {
    this.time = time;
  }

  setColor() {}

  dispose() {
    if (this.rigged) {
      this.rigged.mesh.geometry.dispose();
      this.rigged.mesh.material.dispose();
    }
    this.texture.dispose();
    this.sprite.material.dispose();
    this.mouth?.material.dispose();
    this.shadow.geometry.dispose();
    this.shadow.material.dispose();
  }
}

/** A drawn character as a look, so scripts, planning, sounds and stories treat it like a built-in one. */
export function drawnLook(entry: { assetId: string; name: string; fileName: string; like?: string; drawing: Drawing }): CharacterLook {
  const like = entry.like ? getLook(entry.like) : undefined;
  const voice = VOICES[[...entry.assetId].reduce((n, ch) => n + ch.charCodeAt(0), 0) % VOICES.length];
  const size = entry.drawing.size;
  return {
    id: `${IMAGE_LOOK}${entry.assetId}`,
    name: entry.name,
    group: like?.group === 'Animals' ? 'Animals' : 'People',
    description: like ? `a ${like.keywords[0]} the user drew (${entry.fileName})` : `a 2D character the user drew (${entry.fileName})`,
    color: '#ffffff',
    voice: like?.voice ?? voice,
    keywords: [entry.name.toLowerCase()],
    faceHeight: size * 0.88,
    ...(like?.sound && { sound: like.sound }),
    ...(like?.pitch && { pitch: like.pitch }),
    build: () => new DrawnBody(entry.assetId),
  };
}

/** A drawn object as a prop: it stands on its bottom edge, faces the camera, and is carried by its middle. */
export function drawnProp(entry: { assetId: string; name: string; drawing: Drawing }): PropDef {
  const size = entry.drawing.size;
  return {
    id: `${IMAGE_LOOK}${entry.assetId}`,
    name: entry.name,
    words: [entry.name.toLowerCase().replace(/[^a-z]+/g, ' ').trim() || 'drawing'],
    color: '#ffffff',
    twoHands: size > 0.5,
    grip: [0, size / 2, 0],
    build: (): PropModel => {
      const d = drawingOf(entry.assetId) ?? entry.drawing;
      const texture = cropped(entry.assetId, d);
      const sprite = drawnSprite(texture);
      const [x0, y0, x1, y1] = d.bounds;
      sprite.scale.set((d.size * (x1 - x0)) / Math.max(1, y1 - y0), d.size, 1);
      const root = new THREE.Group().add(sprite);
      return {
        root,
        // Called as the prop is posed each frame: it takes the light of the time of day, and the size it was last given.
        setColor: () => {
          const now = drawingOf(entry.assetId) ?? d;
          sprite.scale.set((now.size * (x1 - x0)) / Math.max(1, y1 - y0), now.size, 1);
          sprite.material.color.copy(drawingTint);
        },
        dispose: () => {
          texture.dispose();
          sprite.material.dispose();
        },
      };
    },
  };
}
