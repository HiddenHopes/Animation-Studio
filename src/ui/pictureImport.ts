import { putAsset, putAssetAs } from '../assets';
import { clearBackground } from '../engine/cutout';
import { drawnBounds, keepImage, picturePixels, pictureOf, type Drawing } from '../engine/images2d';
import { guessRig } from '../engine/rig2d';

/** Picture files that can be imported as 2D characters, objects and backgrounds. */
export const PICTURE_TYPES = '.png,.webp,.jpg,.jpeg,.svg,.gif';
export const isPicture = (file: File) => /\.(png|webp|jpe?g|svg|gif)$/i.test(file.name) || file.type.startsWith('image/');

/** A name from a picture's file: "red_kite-2.png" → "Red kite 2". */
export function nameFromPicture(fileName: string): string {
  const bare = fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || 'Drawing';
  return bare.charAt(0).toUpperCase() + bare.slice(1);
}

type Sized = HTMLImageElement & { width: number; height: number };

async function sized(file: Blob): Promise<Sized> {
  const image = await pictureOf(file);
  if (!image.naturalWidth || !image.naturalHeight) {
    image.width = image.width || 1024;
    image.height = image.height || 1024;
  }
  const width = image.naturalWidth || image.width;
  const height = image.naturalHeight || image.height;
  if (!width || !height) throw new Error('The picture has no size.');
  return Object.assign(image, { width, height });
}

/**
 * The picture with its plain background (white paper, a flat colour) made see-through, as a PNG;
 * null if it has none to clear (already see-through, or a photo).
 */
export async function cutOut(image: Sized): Promise<Blob | null> {
  const pixels = picturePixels(image);
  if (!clearBackground(pixels.data, pixels.width, pixels.height)) return null;
  const canvas = document.createElement('canvas');
  canvas.width = pixels.width;
  canvas.height = pixels.height;
  canvas.getContext('2d')!.putImageData(pixels, 0, 0);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('The picture could not be cut out.'))), 'image/png'));
}

export interface ImportedPicture {
  assetId: string;
  image: HTMLImageElement;
  width: number;
  height: number;
  bounds: Drawing['bounds'];
}

/**
 * Stores a picture file and measures it: its size and the drawn (not see-through) part. With `cut`
 * (characters and objects), a plain background is made see-through first. An SVG with no size of its
 * own is drawn 1024 px tall.
 */
export async function importPicture(file: File, cut = false): Promise<ImportedPicture> {
  let image = await sized(file);
  let stored: Blob = file;
  if (cut) {
    const clean = await cutOut(image);
    if (clean) {
      stored = clean;
      image = await sized(clean);
    }
  }
  const bounds = drawnBounds(image);
  const assetId = await putAsset(stored);
  keepImage(assetId, image);
  return { assetId, image, width: image.width, height: image.height, bounds };
}

/** Makes the plain background of a picture already imported see-through; false if it has none. */
export async function cutOutStored(assetId: string, file: Blob): Promise<{ bounds: Drawing['bounds']; image: HTMLImageElement } | null> {
  const clean = await cutOut(await sized(file));
  if (!clean) return null;
  const image = await sized(clean);
  await putAssetAs(assetId, clean);
  keepImage(assetId, image);
  return { bounds: drawnBounds(image), image };
}

/** A drawing as imported: facing right (mirrored to walk left), standing `size` metres tall. */
export function newDrawing(picture: { width: number; height: number; bounds: Drawing['bounds'] }, size: number): Drawing {
  return { width: picture.width, height: picture.height, bounds: picture.bounds, facing: 'right', size };
}

/** A drawn character as imported: with a skeleton guessed from its shape, so its limbs bend. */
export function newCharacterDrawing(picture: ImportedPicture, size: number): Drawing {
  return { ...newDrawing(picture, size), rig: rigFor(picture.image) };
}

/** A skeleton guessed from a picture's shape (a plain background, if it still has one, is not part of it). */
export function rigFor(image: HTMLImageElement) {
  const { data, width, height } = picturePixels(Object.assign(image, { width: image.naturalWidth || image.width, height: image.naturalHeight || image.height }), 160);
  clearBackground(data, width, height);
  const mask = new Uint8Array(width * height);
  for (let i = 0; i < mask.length; i++) mask[i] = data[i * 4 + 3] > 16 ? 1 : 0;
  return guessRig(mask, width, height);
}
