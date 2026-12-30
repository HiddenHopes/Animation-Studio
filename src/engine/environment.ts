import * as THREE from 'three';

/**
 * The light that comes from all around: the sky above, the horizon and the ground below. Turned into
 * an environment map it lights every surface softly from every side (as real skies do) and gives
 * shiny things something to reflect. The sun itself stays a separate light, so it is not counted twice.
 */
export interface EnvironmentLight {
  /** Changes whenever the colours do, so the map is only rebuilt when needed. */
  key: string;
  sky: string;
  horizon: string;
  ground: string;
  sunColor: string;
  sunPosition: [number, number, number];
}

const VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = normalize(position);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 sky;
  uniform vec3 horizon;
  uniform vec3 ground;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  varying vec3 vDirection;
  void main() {
    vec3 d = normalize(vDirection);
    float up = clamp(d.y, -1.0, 1.0);
    vec3 colour = up > 0.0
      ? mix(horizon, sky, pow(up, 0.6))
      : mix(horizon * 0.7 + ground * 0.3, ground, pow(-up, 0.45));
    // A broad, soft brightening around the sun (the sun's disc itself is the directional light).
    colour += sunColor * 0.35 * pow(max(dot(d, sunDirection), 0.0), 6.0);
    gl_FragColor = vec4(colour, 1.0);
  }
`;

/** A tiny scene of just the sky and ground colours, for PMREMGenerator.fromScene. */
export function environmentScene(light: EnvironmentLight): { scene: THREE.Scene; dispose: () => void } {
  const scene = new THREE.Scene();
  const geometry = new THREE.SphereGeometry(10, 32, 16);
  const material = new THREE.ShaderMaterial({
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      sky: { value: new THREE.Color(light.sky) },
      horizon: { value: new THREE.Color(light.horizon) },
      ground: { value: new THREE.Color(light.ground) },
      sunColor: { value: new THREE.Color(light.sunColor) },
      sunDirection: { value: new THREE.Vector3(...light.sunPosition).normalize() },
    },
  });
  scene.add(new THREE.Mesh(geometry, material));
  return {
    scene,
    dispose: () => {
      geometry.dispose();
      material.dispose();
    },
  };
}

/** Where a Stage leaves its environment description for the renderer to pick up. */
export const ENVIRONMENT_KEY = 'environmentLight';
