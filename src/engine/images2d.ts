import * as THREE from 'three';
import { isRig, type Rig2D } from './rig2d';

/**
 * Pictures the user imported for 2D animation (characters, objects, backgrounds), as textures shared
 * by everything that shows them, with what is known about each drawing. The files live in the
 * browser's asset store; the app tells this module how to read them (setImageSource).
 */

/** What is known about a drawing, measured when it is imported and adjusted by the user. */
export interface Drawing {
  /** Picture size in pixels. */
  width: number;
  height: number;
  /** The drawn (not see-through) part, in pixels: left, top, right, bottom. */
  bounds: [number, number, number, number];
  /** Which way the drawing faces; it is mirrored to face the other way. A front view is never mirrored. */
  facing: 'right' | 'left' | 'front';
  /** How tall the drawn part stands, in metres. */
  size: number;
  /** Where its mouth is, as fractions of the picture across and down, for a talking mouth; none if unset. */
  mouth?: [number, number];
  /** A drawn character's skeleton, so its arms, legs and head bend; without one it moves as one piece. */
  rig?: Rig2D;
}

const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Whether some data (e.g. from a project file) is a usable drawing description. */
export function isDrawing(d: unknown): d is Drawing {
  const o = d as Drawing;
  return (
    !!o &&
    finite(o.width) && o.width > 0 &&
    finite(o.height) && o.height > 0 &&
    finite(o.size) && o.size > 0 &&
    Array.isArray(o.bounds) && o.bounds.length === 4 && o.bounds.every(finite) &&
    (o.facing === 'right' || o.facing === 'left' || o.facing === 'front') &&
    (o.mouth === undefined || (Array.isArray(o.mouth) && o.mouth.length === 2 && o.mouth.every(finite))) &&
    (o.rig === undefined || isRig(o.rig))
  );
}

type Reader = (assetId: string) => Promise<Blob | undefined>;
let read: Reader = async () => undefined;
const textures = new Map<string, { texture: THREE.Texture; loaded: Promise<void> }>();
/** Pictures that could not be read (not stored on this PC, or not a picture). */
const missing = new Set<string>();

/** Whether a picture asked for could not be read, so it shows as nothing. */
export const imageMissing = (assetId: string) => missing.has(assetId);
/** Drawings by kind (characters, objects, backgrounds), each list set by its own library. */
const drawings = new Map<string, Map<string, Drawing>>();
/** The colour of the light falling on drawings: white by day, warm in the evening, dark blue at night. */
export const drawingTint = new THREE.Color('#ffffff');

/** Where pictures are read from (the asset store). */
export function setImageSource(reader: Reader) {
  read = reader;
}

/** What is known about one kind of the user's drawings, by file id. */
export function setDrawings(kind: string, list: { assetId: string; drawing: Drawing }[]) {
  drawings.set(kind, new Map(list.map(({ assetId, drawing }) => [assetId, drawing])));
}

export function drawingOf(assetId: string): Drawing | undefined {
  for (const kind of drawings.values()) {
    const found = kind.get(assetId);
    if (found) return found;
  }
  return undefined;
}

/** A picture as a texture, shared; it fills in once the file has been read. */
export function imageTexture(assetId: string): THREE.Texture {
  let entry = textures.get(assetId);
  if (!entry) {
    const texture = new THREE.Texture();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    entry = { texture, loaded: fill(assetId, texture) };
    textures.set(assetId, entry);
  }
  return entry.texture;
}

/** Reads a picture into its texture, noting it as missing if it cannot be read. */
function fill(assetId: string, texture: THREE.Texture): Promise<void> {
  return read(assetId)
    .then(async (file) => {
      if (typeof document === 'undefined') return;
      if (!file) {
        missing.add(assetId);
        return;
      }
      texture.image = await pictureOf(file);
      texture.needsUpdate = true;
      missing.delete(assetId);
    })
    .catch((error) => {
      missing.add(assetId);
      console.warn('Could not read a picture', error);
    });
}

/** Reads again the pictures that were missing, into the textures already in use (after files were stored). */
export function retryMissingImages() {
  for (const assetId of [...missing]) {
    const entry = textures.get(assetId);
    if (entry) entry.loaded = fill(assetId, entry.texture);
  }
}

/** Resolves once every picture asked for so far has been read (before exporting a video). */
export async function whenImagesReady(): Promise<void> {
  await Promise.all([...textures.values()].map((t) => t.loaded));
}

/** Gives a picture just imported to the texture, so it is not read again. */
export function keepImage(assetId: string, image: HTMLImageElement) {
  missing.delete(assetId);
  const texture = imageTexture(assetId);
  texture.image = image;
  texture.needsUpdate = true;
}

/** Reads a picture file (PNG, JPEG, WebP, SVG) into an image element. */
export function pictureOf(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    const url = URL.createObjectURL(file);
    image.onload = () => {
      // The picture is decoded now; the temporary address is no longer needed.
      URL.revokeObjectURL(url);
      resolve(image);
    };
    image.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('The file could not be read as a picture.'));
    };
    image.src = url;
  });
}

/** A picture's pixels, read through a canvas, at most `maxSide` pixels across (scaled down to fit). */
export function picturePixels(image: CanvasImageSource & { width: number; height: number }, maxSide = Infinity): ImageData {
  const scale = Math.min(1, maxSide / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * scale));
  const height = Math.max(1, Math.round(image.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0, width, height);
  return ctx.getImageData(0, 0, width, height);
}

/** The drawn part of a picture: the box round every pixel that is not (nearly) see-through. */
export function drawnBounds(image: CanvasImageSource & { width: number; height: number }): [number, number, number, number] {
  const { width, height } = image;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  const { data } = ctx.getImageData(0, 0, width, height);
  return boundsOfAlpha(data, width, height);
}

/** The box round the pixels of an RGBA buffer whose alpha is above a few percent; all of it if none. */
export function boundsOfAlpha(data: Uint8ClampedArray, width: number, height: number): [number, number, number, number] {
  let x0 = width;
  let y0 = height;
  let x1 = -1;
  let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        if (y > y1) y1 = y;
      }
    }
  }
  return x1 < 0 ? [0, 0, width, height] : [x0, y0, x1 + 1, y1 + 1];
}
