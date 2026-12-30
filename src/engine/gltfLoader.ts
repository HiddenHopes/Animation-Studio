import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

/**
 * Many downloaded models are compressed (Draco or meshopt). The decoders ship with the app (Draco's
 * in public/draco, copied from three), so files are read on this PC without fetching anything.
 */
let draco: DRACOLoader | null = null;

/** A glTF/GLB loader that also reads Draco- and meshopt-compressed files. */
export function gltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  if (!draco) {
    draco = new DRACOLoader();
    draco.setDecoderPath(`${import.meta.env.BASE_URL ?? '/'}draco/`);
  }
  loader.setDRACOLoader(draco);
  loader.setMeshoptDecoder(MeshoptDecoder);
  return loader;
}
