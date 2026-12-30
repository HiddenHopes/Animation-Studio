import * as THREE from 'three';
import { gltfLoader } from './gltfLoader';

/**
 * The 3D models of imported scenes, loaded once per file and shared: each world built from one
 * shows a copy (sharing its geometry and materials, which are never disposed while the page is open).
 */
const loading = new Map<string, Promise<THREE.Object3D | undefined>>();
const loaded = new Map<string, THREE.Object3D>();

/** A scene's model if it has finished loading. */
export function loadedPlaceModel(assetId: string): THREE.Object3D | undefined {
  return loaded.get(assetId);
}

/** Reads a .glb or .gltf file into a model, with shadows on. */
export async function readPlaceModel(file: Blob): Promise<THREE.Object3D> {
  const gltf = await gltfLoader().parseAsync(await file.arrayBuffer(), '');
  const root = gltf.scene;
  root.traverse((o) => {
    if ((o as THREE.Mesh).isMesh) {
      o.castShadow = true;
      o.receiveShadow = true;
    }
  });
  root.updateMatrixWorld(true);
  return root;
}

/** Loads a scene's model from the asset store, once; undefined if the file is missing or unreadable. */
export function loadPlaceModel(assetId: string, load: (id: string) => Promise<Blob | undefined>): Promise<THREE.Object3D | undefined> {
  let pending = loading.get(assetId);
  if (!pending) {
    pending = load(assetId)
      .then((file) => (file ? readPlaceModel(file) : undefined))
      .then(
        (model) => {
          if (model) loaded.set(assetId, model);
          // Missing or unreadable: asked again next time (the file may have been stored since).
          else loading.delete(assetId);
          return model;
        },
        () => {
          loading.delete(assetId);
          return undefined;
        },
      );
    loading.set(assetId, pending);
  }
  return pending;
}

/** Keeps a model just read (e.g. while importing), so it is not read again. */
export function keepPlaceModel(assetId: string, model: THREE.Object3D) {
  loaded.set(assetId, model);
  loading.set(assetId, Promise.resolve(model));
}
