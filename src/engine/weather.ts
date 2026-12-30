import * as THREE from 'three';
import type { Light, Weather, Wind } from './types';
import type { WorldDef } from './worlds';

/** How hard each wind blows, 0–1. */
export const WIND_STRENGTH: Record<Wind, number> = { calm: 0, breeze: 0.4, strong: 1 };

/** The area around the middle of the stage that rain and snow fall in. */
const AREA = { width: 34, depth: 30, back: -18, top: 12 };
const RAIN_DROPS = 4000;
const SNOW_FLAKES = 2600;
const DROP_LENGTH = 0.38;

/** Repeatable "random" number in [0, 1) for particle `i`, so every frame and every export match. */
function hash(i: number, k: number): number {
  const x = Math.sin(i * 12.9898 + k * 78.233) * 43758.5453;
  return x - Math.floor(x);
}

/** Keeps `v` inside [-size/2, size/2) by wrapping round. */
function wrap(v: number, size: number): number {
  return ((((v + size / 2) % size) + size) % size) - size / 2;
}

/**
 * Brightness of lightning at `time` during a storm: 0 most of the time, a double flash every few
 * seconds. It depends only on the time, so the export shows the same flashes as the editor.
 */
export function lightningFlash(time: number): number {
  const window = Math.floor(time / 5);
  if (hash(window, 7) > 0.65) return 0;
  const at = window * 5 + 0.5 + hash(window, 9) * 3.5;
  const dt = time - at;
  if (dt >= 0 && dt < 0.09) return 1;
  if (dt >= 0.18 && dt < 0.26) return 0.6;
  return 0;
}

/** Times of the lightning flashes between `start` and `end`, for the thunder that follows them. */
export function lightningTimes(start: number, end: number): number[] {
  const times: number[] = [];
  for (let window = Math.max(0, Math.floor(start / 5)); window * 5 < end; window++) {
    if (hash(window, 7) > 0.65) continue;
    const at = window * 5 + 0.5 + hash(window, 9) * 3.5;
    if (at >= start && at < end) times.push(at);
  }
  return times;
}

/** Falling rain or snow, positioned purely from the time so scrubbing and exporting agree. */
export class WeatherEffect {
  readonly root = new THREE.Group();
  private readonly rain: THREE.LineSegments<THREE.BufferGeometry, THREE.LineBasicMaterial>;
  private readonly snow: THREE.Points<THREE.BufferGeometry, THREE.PointsMaterial>;

  constructor() {
    const rainGeometry = new THREE.BufferGeometry();
    rainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(RAIN_DROPS * 6), 3).setUsage(THREE.DynamicDrawUsage));
    this.rain = new THREE.LineSegments(rainGeometry, new THREE.LineBasicMaterial({ color: '#c3d1df', transparent: true, opacity: 0.55 }));

    const snowGeometry = new THREE.BufferGeometry();
    snowGeometry.setAttribute('position', new THREE.Float32BufferAttribute(new Float32Array(SNOW_FLAKES * 3), 3).setUsage(THREE.DynamicDrawUsage));
    this.snow = new THREE.Points(snowGeometry, new THREE.PointsMaterial({ color: '#ffffff', size: 0.07, transparent: true, opacity: 0.95 }));

    for (const o of [this.rain, this.snow]) {
      o.frustumCulled = false;
      o.visible = false;
      this.root.add(o);
    }
  }

  /** Shows the weather as it is at `time`; `wind` (0–1) slants the rain and drifts the snow. */
  update(weather: Weather, wind: number, time: number) {
    const raining = weather === 'rain' || weather === 'storm';
    this.rain.visible = raining;
    this.snow.visible = weather === 'snow';
    if (raining) this.updateRain(weather === 'storm', wind, time);
    if (weather === 'snow') this.updateSnow(wind, time);
  }

  private updateRain(storm: boolean, wind: number, time: number) {
    const count = storm ? RAIN_DROPS : Math.round(RAIN_DROPS * 0.55);
    const fall = storm ? 13 : 10;
    const drift = wind * 4;
    const attr = this.rain.geometry.attributes.position as THREE.BufferAttribute;
    const a = attr.array as Float32Array;
    const slant = (drift / fall) * DROP_LENGTH;
    for (let i = 0; i < count; i++) {
      const fallen = hash(i, 3) * AREA.top + fall * time;
      const y = AREA.top - (fallen % AREA.top);
      const x = wrap(hash(i, 1) * AREA.width + drift * (fallen / fall), AREA.width);
      const z = AREA.back + hash(i, 2) * AREA.depth;
      const j = i * 6;
      a[j] = x;
      a[j + 1] = y;
      a[j + 2] = z;
      a[j + 3] = x + slant;
      a[j + 4] = y - DROP_LENGTH;
      a[j + 5] = z;
    }
    this.rain.geometry.setDrawRange(0, count * 2);
    attr.needsUpdate = true;
  }

  private updateSnow(wind: number, time: number) {
    const attr = this.snow.geometry.attributes.position as THREE.BufferAttribute;
    const a = attr.array as Float32Array;
    for (let i = 0; i < SNOW_FLAKES; i++) {
      const speed = 0.6 + hash(i, 4) * 0.5;
      const fallen = hash(i, 3) * AREA.top + speed * time;
      const y = AREA.top - (fallen % AREA.top);
      const flutter = Math.sin(time * 0.9 + hash(i, 5) * 20) * 0.35;
      const x = wrap(hash(i, 1) * AREA.width + flutter + wind * 2.2 * time, AREA.width);
      const z = AREA.back + hash(i, 2) * AREA.depth + Math.cos(time * 0.7 + hash(i, 6) * 20) * 0.25;
      a[i * 3] = x;
      a[i * 3 + 1] = y;
      a[i * 3 + 2] = z;
    }
    attr.needsUpdate = true;
  }

  dispose() {
    for (const o of [this.rain, this.snow]) {
      o.geometry.dispose();
      o.material.dispose();
    }
  }
}

/** Colours and light levels of a world at a time of day and in some weather. */
export interface SceneLook {
  sky: string;
  horizon: string;
  ground: string;
  fog: [number, number] | null;
  sunColor: string;
  sun: number;
  /** Where the sun (or moon) shines from. */
  sunPosition: [number, number, number];
  ambientSky: string;
  ambient: number;
  /** How brightly lamps and fires light their surroundings. */
  lamps: number;
  stars: boolean;
  /** How much of the sky clouds cover (0 to 1), and their lit and shaded colours. */
  clouds: number;
  cloudLight: string;
  cloudShade: string;
  /** How clearly the sun (or the moon, at night) shows as a disc in the sky (0 to 1). */
  sunDisc: number;
  /** At night the disc is a pale moon. */
  moon: boolean;
}

/** Cloud cover by weather: a clear sky still has a few fair-weather clouds. */
const CLOUD_COVER: Record<Weather, number> = { clear: 0.28, cloudy: 0.68, rain: 0.85, storm: 0.92, snow: 0.78, fog: 0.5 };
const SUN_DISC: Record<Weather, number> = { clear: 1, cloudy: 0.35, rain: 0, storm: 0, snow: 0.15, fog: 0.1 };

const mix = (a: string, b: string, t: number) => '#' + new THREE.Color(a).lerp(new THREE.Color(b), t).getHexString();
const darken = (c: string, f: number) => '#' + new THREE.Color(c).multiplyScalar(f).getHexString();

const TIME_OF_DAY: Record<Light, { sky: string; horizon: string; amount: number; sunColor: string; sun: number; ambient: number; ground: number; sunPosition: [number, number, number]; lamps: number }> = {
  day: { sky: '', horizon: '', amount: 0, sunColor: '#ffffff', sun: 1, ambient: 1, ground: 1, sunPosition: [5, 10, 4], lamps: 0 },
  morning: { sky: '#8ec0ee', horizon: '#ffd6ad', amount: 0.45, sunColor: '#ffe0b5', sun: 0.85, ambient: 0.9, ground: 0.95, sunPosition: [9, 5, 5], lamps: 0 },
  evening: { sky: '#5469a8', horizon: '#ff9a5c', amount: 0.7, sunColor: '#ff9e5e', sun: 0.65, ambient: 0.7, ground: 0.8, sunPosition: [-9, 3.5, 4], lamps: 0.6 },
  night: { sky: '#081129', horizon: '#1b2848', amount: 0.92, sunColor: '#9db2ff', sun: 0.22, ambient: 0.32, ground: 0.45, sunPosition: [-4, 9, 3], lamps: 1 },
};

const WEATHER_LOOK: Record<Weather, { sky: string; amount: number; sun: number; ambient: number; fog: [number, number] | null; ground: number }> = {
  clear: { sky: '', amount: 0, sun: 1, ambient: 1, fog: null, ground: 1 },
  cloudy: { sky: '#9aa3ad', amount: 0.65, sun: 0.5, ambient: 1.1, fog: [30, 90], ground: 0.95 },
  rain: { sky: '#76808b', amount: 0.8, sun: 0.35, ambient: 1, fog: [14, 60], ground: 0.78 },
  storm: { sky: '#454b55', amount: 0.9, sun: 0.2, ambient: 0.85, fog: [10, 45], ground: 0.7 },
  snow: { sky: '#c8d0da', amount: 0.75, sun: 0.55, ambient: 1.15, fog: [14, 60], ground: 1 },
  fog: { sky: '#c4c9cf', amount: 0.8, sun: 0.45, ambient: 1.1, fog: [3, 24], ground: 1 },
};

/** How a world looks at a time of day and in some weather. Rooms only feel the time of day. */
export function sceneLook(world: WorldDef, light: Light, weather: Weather): SceneLook {
  const time = TIME_OF_DAY[light];
  const w = world.indoor ? WEATHER_LOOK.clear : WEATHER_LOOK[weather];
  const studio = world.grid;

  let sky = world.sky;
  let horizon = world.horizon;
  let ground = world.ground;
  if (!world.indoor) {
    sky = time.amount ? mix(sky, time.sky, time.amount) : sky;
    horizon = time.amount ? mix(horizon, time.horizon, time.amount) : horizon;
    if (w.amount) {
      // Cloud cover greys the sky, but night stays dark.
      const cover = w.amount * (light === 'night' ? 0.35 : 1);
      sky = mix(sky, darken(w.sky, light === 'night' ? 0.3 : 1), cover);
      horizon = mix(horizon, darken(w.sky, light === 'night' ? 0.35 : 1.1), cover);
    }
    ground = weather === 'snow' ? mix(ground, '#eef2f6', 0.75) : ground;
  } else if (!studio && light !== 'day') {
    // A room at night is lit by its lamps: a little warmer and dimmer.
    sky = mix(sky, light === 'night' ? '#6b5a48' : '#e0b890', light === 'night' ? 0.5 : 0.25);
    horizon = sky;
  }
  ground = darken(ground, (world.indoor ? 1 : time.ground) * (world.indoor ? 1 : w.ground));

  const indoorTime = world.indoor ? (light === 'night' ? 0.55 : light === 'evening' ? 0.8 : 1) : 1;
  const fog: [number, number] | null = world.indoor ? (world.fog ?? null) : (w.fog ?? world.fog ?? null);
  return {
    sky,
    horizon,
    ground,
    fog: fog && world.fog ? [Math.min(fog[0], world.fog[0]), Math.min(fog[1], world.fog[1])] : fog,
    sunColor: world.indoor ? (light === 'night' ? '#ffd9a8' : light === 'day' ? '#ffffff' : time.sunColor) : time.sunColor,
    sun: world.sun * (world.indoor ? indoorTime : time.sun * w.sun),
    sunPosition: world.indoor ? [5, 10, 4] : time.sunPosition,
    ambientSky: studio ? '#ffffff' : '#' + new THREE.Color(world.indoor ? sky : mix(sky, '#ffffff', 0.6)).getHexString(),
    ambient: world.ambient * (world.indoor ? indoorTime : time.ambient * w.ambient),
    lamps: studio ? 0 : world.indoor ? (light === 'day' ? 0 : light === 'night' ? 1 : 0.5) : Math.max(time.lamps, weather === 'storm' ? 0.4 : 0),
    stars: !!world.stars || (!world.indoor && light === 'night' && (weather === 'clear' || weather === 'cloudy')),
    ...cloudsFor(world, light, weather, sky, time.sunColor),
  };
}

function cloudsFor(world: WorldDef, light: Light, weather: Weather, sky: string, sunColor: string) {
  const moon = light === 'night';
  if (world.indoor || world.grid) return { clouds: 0, cloudLight: '#ffffff', cloudShade: '#ffffff', sunDisc: 0, moon };
  // Clouds catch the sun's colour; heavy weather and night make them darker.
  const bright = (light === 'night' ? 0.22 : light === 'evening' ? 0.9 : 1) * (weather === 'storm' ? 0.55 : weather === 'rain' ? 0.75 : 1);
  const lit = darken(mix('#ffffff', sunColor, light === 'day' ? 0 : 0.55), bright);
  return {
    clouds: CLOUD_COVER[weather],
    cloudLight: lit,
    cloudShade: darken(mix(lit, sky, 0.45), 0.72),
    sunDisc: SUN_DISC[weather],
    moon,
  };
}
