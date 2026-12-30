import * as THREE from 'three';
import { OUTPUT_ASPECT } from './shots';

/**
 * A background picture as a place. The picture is painted with its own perspective, so the camera is
 * matched to it rather than moved: it stands where the painter "stood", at the height that puts the
 * horizon where it is in the picture and makes a person at the bottom edge as big as the user says.
 * Characters then walk on a real ground that lines up with the painted floor, smaller further back.
 * Camera shots are pans and zooms inside the picture (a window of the matched view), so nothing ever
 * slides against the painting.
 */
export interface PlacePicture {
  /** Picture size in pixels. */
  width: number;
  height: number;
  /** Where the horizon (eye level) is, as a fraction of the picture's height from the top. */
  horizon: number;
  /** How tall a grown-up standing at the bottom edge looks, as a fraction of the picture's height. */
  person: number;
}

/** The vertical angle the matched camera sees; the picture's own perspective is set by horizon and person. */
const FOV = 30;
const T = 2 * Math.tan((FOV * Math.PI) / 360);
/** The front of the stage, where the ground meets the bottom of the picture. */
export const PICTURE_FRONT_Z = 2;
const PERSON = 1.6;
/** How far behind the camera's view the painting hangs (beyond everything on stage). */
const BACKDROP = 150;

/** What the matched view of a picture is: in "tangent units", i.e. at a distance of 1 m from the camera. */
export interface PictureView {
  /** The 16:9 part of the picture that films: left, right, top, bottom (horizon at 0). */
  frame: { left: number; right: number; top: number; bottom: number };
  /** The camera: on the centre line, above the ground, behind the front of the stage. */
  camera: THREE.Vector3;
  /** Where the painting is and how big, as a plane facing the camera. */
  backdrop: { centre: THREE.Vector3; width: number; height: number };
}

/** Works out the matched view: the picture fills a 16:9 frame (cropped to fit), with its horizon and person size. */
export function pictureView(p: PlacePicture, aspect = OUTPUT_ASPECT): PictureView {
  const pictureAspect = p.width / p.height;
  // The part of the picture in the frame, in pixels.
  const fw = pictureAspect > aspect ? p.height * aspect : p.width;
  const fh = pictureAspect > aspect ? p.height : p.width / aspect;
  const fx0 = (p.width - fw) / 2;
  const fy0 = (p.height - fh) / 2;
  const horizon = Math.min(0.95, Math.max(0.02, (p.horizon * p.height - fy0) / fh));
  const person = Math.max(0.02, (p.person * p.height) / fh);
  const frame = { left: (-aspect * T) / 2, right: (aspect * T) / 2, top: horizon * T, bottom: -(1 - horizon) * T };
  const height = (PERSON * (1 - horizon)) / person;
  const front = height / ((1 - horizon) * T);
  const camera = new THREE.Vector3(0, height, PICTURE_FRONT_Z + front);
  // One pixel in tangent units; the picture's top-left corner; then the whole picture at the backdrop distance.
  const k = (aspect * T) / fw;
  const x = frame.left - fx0 * k;
  const y = frame.top + fy0 * k;
  const cx = x + (p.width * k) / 2;
  const cy = y - (p.height * k) / 2;
  return {
    frame,
    camera,
    backdrop: { centre: new THREE.Vector3(cx * BACKDROP, height + cy * BACKDROP, camera.z - BACKDROP), width: p.width * k * BACKDROP, height: p.height * k * BACKDROP },
  };
}

/** A camera that shows a given window of its view (in tangent units), for pans and zooms in a picture. */
export class WindowCamera extends THREE.PerspectiveCamera {
  window: { left: number; right: number; top: number; bottom: number } | undefined;

  constructor() {
    super(FOV, OUTPUT_ASPECT, 0.1, BACKDROP + 50);
  }

  /** Shows `window` of the view from `position`, looking straight ahead (towards -Z). */
  look(position: THREE.Vector3, window: { left: number; right: number; top: number; bottom: number }) {
    this.window = window;
    this.position.copy(position);
    this.rotation.set(0, 0, 0);
    this.fov = (2 * Math.atan((window.top - window.bottom) / 2) * 180) / Math.PI;
    this.aspect = (window.right - window.left) / (window.top - window.bottom);
    this.updateProjectionMatrix();
    this.updateMatrixWorld(true);
    return this;
  }

  override updateProjectionMatrix() {
    const w = this.window;
    if (!w) return super.updateProjectionMatrix();
    const n = this.near;
    this.projectionMatrix.makePerspective(w.left * n, w.right * n, w.top * n, w.bottom * n, n, this.far);
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}

/** The editor's view of a picture: all of its height, as wide as the panel. */
export function pictureEditorWindow(view: PictureView, aspect: number) {
  const f = view.frame;
  const half = ((f.top - f.bottom) * aspect) / 2;
  return { left: -half, right: half, top: f.top, bottom: f.bottom };
}

/** Someone on stage, for framing a picture's shots: where they stand and how far up they reach. */
export interface PictureBody {
  x: number;
  z: number;
  /** Their feet and the top of their head, in metres above the ground. */
  bottom: number;
  top: number;
}

/** The closest a shot zooms into a painting, as a part of its height, so the picture stays sharp. */
export const PICTURE_MIN_ZOOM = 0.45;

/**
 * The window of a picture's view for a shot of `bodies`: all of them, head to toe (the upper part
 * for a close-up), with a little room round them, never closer than PICTURE_MIN_ZOOM of the
 * picture and always inside it. The whole picture when nobody is there.
 */
export function pictureShotWindow(view: PictureView, bodies: PictureBody[], close: boolean, aspect = OUTPUT_ASPECT) {
  const f = view.frame;
  const fullTall = f.top - f.bottom;
  const boxes = bodies
    .map((b) => {
      const d = view.camera.z - b.z;
      if (d < 0.3) return null;
      const top = (b.top - view.camera.y) / d;
      const bottom = (b.bottom - view.camera.y) / d;
      // A close-up shows from the chest up.
      const from = close ? bottom + (top - bottom) * 0.5 : bottom;
      const halfWidth = ((b.top - b.bottom) * 0.25) / d;
      return { left: b.x / d - halfWidth, right: b.x / d + halfWidth, top, bottom: from };
    })
    .filter((b): b is NonNullable<typeof b> => !!b);
  if (!boxes.length) return f;
  const left = Math.min(...boxes.map((b) => b.left));
  const right = Math.max(...boxes.map((b) => b.right));
  const top = Math.max(...boxes.map((b) => b.top));
  const bottom = Math.min(...boxes.map((b) => b.bottom));
  let tall = Math.max((top - bottom) * 1.3, ((right - left) * 1.2) / aspect, fullTall * PICTURE_MIN_ZOOM);
  tall = Math.min(tall, fullTall, (f.right - f.left) / aspect);
  const wide = tall * aspect;
  const clamp = (x: number, lo: number, hi: number) => Math.min(Math.max(x, lo), Math.max(lo, hi));
  const cx = clamp((left + right) / 2, f.left + wide / 2, f.right - wide / 2);
  // A little more room above heads than below feet.
  const cy = clamp((top + bottom) / 2 + (tall - (top - bottom)) * 0.05, f.bottom + tall / 2, f.top - tall / 2);
  return { left: cx - wide / 2, right: cx + wide / 2, top: cy + tall / 2, bottom: cy - tall / 2 };
}
