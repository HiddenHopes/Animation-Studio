import * as THREE from 'three';

/**
 * Secondary motion for hair and loose clothes: chains of bones that hang under gravity, lag behind
 * quick moves, swing back, and are pushed aside by the body (a skirt by the legs, long hair by the
 * shoulders). Each chain end is a particle simulated in world space; the bones are then turned to
 * follow the particles.
 *
 * Playing forward one frame at a time (playback, export) simulates; any jump in time (scrubbing,
 * the first frame) starts again from the hanging shape that suits the current pose, so a still frame
 * always looks the same.
 */

export interface ChainOptions {
  /** How strongly it keeps its sculpted shape (0–1 per 60th of a second): a skirt's flare, a ponytail's lift. */
  stiffness?: number;
  /** Speed lost per 60th of a second (0–1): higher settles sooner. */
  damping?: number;
  /** How much gravity pulls it (1 = fully). */
  gravity?: number;
  /** Thickness kept clear of the body, in metres. */
  radius?: number;
  /** Turns the first bone before the shape is worked out, e.g. a skirt panel lifting with the thigh under it. */
  lead?: (root: THREE.Object3D) => void;
}

interface Chain {
  bones: THREE.Object3D[];
  /** Each bone's segment in its own space: to the next bone, or to the tip for the last. */
  offsets: THREE.Vector3[];
  stiffness: number;
  damping: number;
  gravity: number;
  radius: number;
  lead?: (root: THREE.Object3D) => void;
  /** Particles at the end of each segment, where they were last step, and where the shape wants them. */
  x: THREE.Vector3[];
  prev: THREE.Vector3[];
  goal: THREE.Vector3[];
  length: number[];
  anchor: THREE.Vector3;
}

interface Collider {
  a: THREE.Object3D;
  pa: THREE.Vector3;
  b: THREE.Object3D;
  pb: THREE.Vector3;
  r: number;
  wa: THREE.Vector3;
  wb: THREE.Vector3;
}

const STEP = 1 / 60;
const SETTLE_STEPS = 50;
const v1 = new THREE.Vector3();
const v2 = new THREE.Vector3();
const q1 = new THREE.Quaternion();
const q2 = new THREE.Quaternion();
const scale = new THREE.Vector3();

export class Dynamics {
  private readonly chains: Chain[] = [];
  private readonly rings: { a: number; b: number }[] = [];
  private readonly colliders: Collider[] = [];
  private last: number | null = null;
  private worldScale = 1;
  private floor = 0;

  get empty() {
    return this.chains.length === 0;
  }

  addChain(bones: THREE.Object3D[], tip: THREE.Vector3, o: ChainOptions = {}): number {
    const offsets = bones.map((_, i) => (i < bones.length - 1 ? bones[i + 1].position.clone() : tip.clone()));
    const make = () => bones.map(() => new THREE.Vector3());
    this.chains.push({
      bones,
      offsets,
      stiffness: o.stiffness ?? 0.05,
      damping: o.damping ?? 0.08,
      gravity: o.gravity ?? 1,
      radius: o.radius ?? 0.01,
      lead: o.lead,
      x: make(),
      prev: make(),
      goal: make(),
      length: bones.map(() => 0),
      anchor: new THREE.Vector3(),
    });
    return this.chains.length - 1;
  }

  /** Keeps neighbouring chains (a skirt's panels) at their spacing, so they move as one cloth. */
  link(a: number, b: number) {
    this.rings.push({ a, b });
  }

  /** A capsule of the body that the chains cannot pass through, between points on two bones. */
  addCollider(a: THREE.Object3D, pa: THREE.Vector3, b: THREE.Object3D, pb: THREE.Vector3, r: number) {
    this.colliders.push({ a, pa, b, pb, r, wa: new THREE.Vector3(), wb: new THREE.Vector3() });
  }

  update(root: THREE.Object3D, time: number) {
    if (!this.chains.length) return;
    const dt = this.last === null ? NaN : time - this.last;
    this.last = time;

    // The shape each chain wants, from its sculpted rest pose on the body as it is posed now.
    for (const c of this.chains) {
      for (const bone of c.bones) bone.quaternion.identity();
      c.lead?.(c.bones[0]);
    }
    root.updateWorldMatrix(true, true);
    this.worldScale = root.getWorldScale(scale).x;
    // Nothing hangs through the ground the character stands on.
    this.floor = v1.setFromMatrixPosition(root.matrixWorld).y;
    for (const c of this.chains) {
      c.bones[0].getWorldPosition(c.anchor);
      c.bones.forEach((bone, i) => {
        if (i < c.bones.length - 1) c.bones[i + 1].getWorldPosition(c.goal[i]);
        else c.goal[i].copy(c.offsets[i]).applyMatrix4(bone.matrixWorld);
        c.length[i] = c.goal[i].distanceTo(i ? c.goal[i - 1] : c.anchor);
      });
    }
    for (const k of this.colliders) {
      k.wa.copy(k.pa).applyMatrix4(k.a.matrixWorld);
      k.wb.copy(k.pb).applyMatrix4(k.b.matrixWorld);
    }

    if (dt > 0 && dt <= 0.25) {
      const steps = Math.max(1, Math.round(dt / STEP));
      for (let i = 0; i < steps; i++) this.step(dt / steps);
    } else {
      // A jump in time: start from the sculpted shape and let it settle where it hangs.
      for (const c of this.chains) {
        c.goal.forEach((g, i) => {
          c.x[i].copy(g);
          c.prev[i].copy(g);
        });
      }
      for (let i = 0; i < SETTLE_STEPS; i++) this.step(STEP);
      for (const c of this.chains) c.x.forEach((x, i) => c.prev[i].copy(x));
    }
    this.pose();
  }

  private step(h: number) {
    const fall = 9.8 * h * h * this.worldScale;
    const k = h / STEP;
    for (const c of this.chains) {
      const keep = 1 - Math.pow(1 - c.stiffness, k);
      const carry = Math.pow(1 - c.damping, k);
      c.x.forEach((x, i) => {
        v1.subVectors(x, c.prev[i]).multiplyScalar(carry);
        c.prev[i].copy(x);
        x.add(v1);
        x.y -= fall * c.gravity;
        x.lerp(c.goal[i], keep);
      });
    }
    for (let pass = 0; pass < 3; pass++) {
      for (const { a, b } of this.rings) {
        const A = this.chains[a];
        const B = this.chains[b];
        const n = Math.min(A.x.length, B.x.length);
        for (let i = 0; i < n; i++) {
          const rest = A.goal[i].distanceTo(B.goal[i]);
          v1.subVectors(B.x[i], A.x[i]);
          const d = v1.length() || 1e-6;
          v1.multiplyScalar(((d - rest) / d) * 0.25);
          A.x[i].add(v1);
          B.x[i].sub(v1);
        }
      }
      for (const c of this.chains) {
        c.x.forEach((x) => {
          for (const k of this.colliders) pushOut(x, k.wa, k.wb, (k.r + c.radius) * this.worldScale);
          x.y = Math.max(x.y, this.floor + c.radius * this.worldScale);
        });
        // Each segment keeps its length, from the root outwards.
        c.x.forEach((x, i) => {
          const from = i ? c.x[i - 1] : c.anchor;
          v1.subVectors(x, from);
          const d = v1.length() || 1e-6;
          x.copy(from).addScaledVector(v1, c.length[i] / d);
        });
      }
    }
  }

  /** Turns each bone so its segment points at its particle. */
  private pose() {
    for (const c of this.chains) {
      c.bones.forEach((bone, i) => {
        bone.updateWorldMatrix(true, false);
        const start = v2.setFromMatrixPosition(bone.matrixWorld);
        const want = v1.subVectors(c.x[i], start);
        if (want.lengthSq() < 1e-12) return;
        want.normalize();
        bone.parent!.getWorldQuaternion(q1);
        const rest = start.copy(c.offsets[i]).normalize().applyQuaternion(q1);
        q2.setFromUnitVectors(rest, want);
        bone.quaternion.copy(q1).invert().multiply(q2).multiply(q1);
      });
      c.bones[0].updateMatrixWorld(true);
    }
  }
}

/** Moves `p` out of the capsule from `a` to `b` with radius `r`. */
function pushOut(p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3, r: number) {
  const ab = v2.subVectors(b, a);
  const len = ab.lengthSq();
  const t = len > 0 ? Math.max(0, Math.min(1, v1.subVectors(p, a).dot(ab) / len)) : 0;
  const closest = ab.multiplyScalar(t).add(a);
  const away = v1.subVectors(p, closest);
  const d = away.length();
  if (d >= r) return;
  if (d < 1e-6) away.set(0, 0, 1);
  else away.multiplyScalar(1 / d);
  p.copy(closest).addScaledVector(away, r);
}
