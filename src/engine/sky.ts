import * as THREE from 'three';
import type { SceneLook } from './weather';

/**
 * The sky: a gradient from the horizon up, a soft halo and disc for the sun (or a pale moon at
 * night) and drifting clouds whose cover follows the weather. Clouds are drawn from noise in the
 * shader, so they cost nothing to build and move smoothly with the wind.
 */

const VERTEX = /* glsl */ `
  varying vec3 vDirection;
  void main() {
    vDirection = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const FRAGMENT = /* glsl */ `
  uniform vec3 sky;
  uniform vec3 horizon;
  uniform vec3 sunColor;
  uniform vec3 sunDirection;
  uniform float sunDisc;
  uniform float moon;
  uniform float clouds;
  uniform vec3 cloudLight;
  uniform vec3 cloudShade;
  uniform vec2 drift;
  varying vec3 vDirection;

  float hash(vec2 p) {
    p = fract(p * vec2(123.34, 456.21));
    p += dot(p, p + 45.32);
    return fract(p.x * p.y);
  }
  float noise(vec2 p) {
    vec2 i = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), u.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x), u.y);
  }
  float fbm(vec2 p) {
    float total = 0.0;
    float amount = 0.5;
    for (int i = 0; i < 5; i++) {
      total += amount * noise(p);
      p = p * 2.03 + vec2(1.7, 9.2);
      amount *= 0.5;
    }
    return total / 0.96875;
  }

  void main() {
    vec3 d = normalize(vDirection);
    float up = max(d.y, 0.0);
    vec3 colour = mix(horizon, sky, pow(up, 0.6));

    // The sun's (or moon's) halo and disc.
    float toSun = dot(d, sunDirection);
    float halo = 0.22 * pow(max(toSun, 0.0), 8.0) + 0.4 * pow(max(toSun, 0.0), 90.0);
    colour += sunColor * halo * sunDisc * (1.0 - 0.75 * moon);
    float radius = mix(0.028, 0.02, moon);
    float disc = smoothstep(cos(radius * 1.25), cos(radius), toSun) * step(0.0, sunDirection.y + 0.02);
    colour = mix(colour, sunColor * mix(4.0, 1.15, moon), disc * sunDisc);

    // Clouds on a flat layer overhead, thinning out towards the horizon.
    if (d.y > 0.0 && clouds > 0.0) {
      vec2 uv = d.xz / (d.y + 0.15) * 0.9 + drift;
      float n = fbm(uv);
      float start = mix(0.74, 0.3, clouds);
      float density = smoothstep(start, start + 0.2, n);
      // Lit on top, shaded underneath where the cloud is thick.
      float thick = smoothstep(start + 0.05, start + 0.35, fbm(uv * 1.3 + 3.1) * 0.5 + n * 0.5);
      vec3 cloud = mix(cloudLight, cloudShade, thick * 0.85);
      // Edges facing the sun catch its light.
      cloud += sunColor * 0.25 * pow(max(toSun, 0.0), 6.0) * (1.0 - thick) * (1.0 - moon);
      colour = mix(colour, cloud, density * smoothstep(0.0, 0.18, d.y) * 0.95);
    }

    gl_FragColor = vec4(colour, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

export class Sky {
  readonly mesh: THREE.Mesh<THREE.SphereGeometry, THREE.ShaderMaterial>;

  constructor(look: SceneLook) {
    const material = new THREE.ShaderMaterial({
      vertexShader: VERTEX,
      fragmentShader: FRAGMENT,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: {
        sky: { value: new THREE.Color(look.sky) },
        horizon: { value: new THREE.Color(look.horizon) },
        sunColor: { value: new THREE.Color(look.sunColor) },
        sunDirection: { value: new THREE.Vector3(...look.sunPosition).normalize() },
        sunDisc: { value: look.sunDisc },
        moon: { value: look.moon ? 1 : 0 },
        clouds: { value: look.clouds },
        cloudLight: { value: new THREE.Color(look.cloudLight) },
        cloudShade: { value: new THREE.Color(look.cloudShade) },
        drift: { value: new THREE.Vector2() },
      },
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(150, 48, 24), material);
    this.mesh.renderOrder = -1;
  }

  /** Moves the clouds along with the wind; a pure function of time, so exports match the preview. */
  update(time: number, wind: number) {
    const speed = 0.006 + wind * 0.03;
    this.mesh.material.uniforms.drift.value.set(time * speed, time * speed * 0.35);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.mesh.material.dispose();
  }
}
