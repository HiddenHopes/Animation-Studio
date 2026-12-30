import { describe, expect, it } from 'vitest';
import { besideTarget, clearSpot } from './movement';
import { musicLoop } from '../audio/synth';
import { MUSICS, describeSetting, readMusic, readSetting, settingAt } from './setting';
import type { Scene, Vec3 } from './types';
import { WeatherEffect, lightningFlash, sceneLook } from './weather';
import { WORLDS, WorldKit, buildWorld, getWorld } from './worlds';

describe('settings', () => {
  it('reads place, time of day, weather and wind from a description', () => {
    const s = readSetting('A dark forest at midnight, stormy with no wind');
    expect([s.world?.id, s.light, s.weather, s.wind]).toEqual(['forest', 'night', 'storm', 'calm']);
    expect(readSetting('windy beach at sunset')).toMatchObject({ light: 'evening', wind: 'strong' });
    expect(readSetting('a window seat').wind).toBeUndefined();
  });

  it('follows the changes over time', () => {
    const scene: Pick<Scene, 'world' | 'changes'> = {
      world: 'park',
      changes: [
        { id: 'b', start: 8, world: 'home', light: 'night', weather: 'clear', wind: 'calm' },
        { id: 'a', start: 4, world: 'park', light: 'day', weather: 'rain', wind: 'breeze' },
      ],
    };
    expect(settingAt(scene, 0)).toEqual({ world: 'park', light: 'day', weather: 'clear', wind: 'calm', music: 'none' });
    expect(settingAt(scene, 5).weather).toBe('rain');
    expect(settingAt(scene, 9).world).toBe('home');
    expect(describeSetting(settingAt(scene, 5))).toBe('Park, day, rain, breeze');
    expect(describeSetting(settingAt(scene, 9))).toBe('Living room, night');
  });

  it('darkens the sky at night and greys it in the rain, but keeps rooms dry', () => {
    const park = getWorld('park');
    const brightness = (c: string) => parseInt(c.slice(1, 3), 16) + parseInt(c.slice(3, 5), 16) + parseInt(c.slice(5, 7), 16);
    const day = sceneLook(park, 'day', 'clear');
    const night = sceneLook(park, 'night', 'clear');
    expect(brightness(night.sky)).toBeLessThan(brightness(day.sky) / 3);
    expect(night.sun).toBeLessThan(day.sun / 2);
    expect(night.stars).toBe(true);
    expect(night.lamps).toBeGreaterThan(0);
    expect(sceneLook(park, 'day', 'rain').fog![1]).toBeLessThan(park.fog![1]);
    expect(brightness(sceneLook(park, 'day', 'snow').ground)).toBeGreaterThan(brightness(day.ground));
    const room = getWorld('home');
    expect(sceneLook(room, 'day', 'storm')).toEqual(sceneLook(room, 'day', 'clear'));
    expect(sceneLook(room, 'night', 'clear').lamps).toBe(1);
  });

  it('drops rain and snow the same way for the same time', () => {
    const a = new WeatherEffect();
    const b = new WeatherEffect();
    a.update('rain', 1, 3.2);
    b.update('rain', 1, 3.2);
    const positions = (w: WeatherEffect) => Array.from((w.root.children[0] as unknown as { geometry: { attributes: { position: { array: Float32Array } } } }).geometry.attributes.position.array.slice(0, 60));
    expect(positions(a)).toEqual(positions(b));
    b.update('rain', 1, 3.3);
    expect(positions(a)).not.toEqual(positions(b));
    a.update('snow', 0, 1);
    expect(a.root.children.map((c) => c.visible)).toEqual([false, true]);
    a.dispose();
    b.dispose();
    const flashes = Array.from({ length: 600 }, (_, i) => lightningFlash(i / 30)).filter((f) => f > 0);
    expect(flashes.length).toBeGreaterThan(0);
    expect(flashes.length).toBeLessThan(60);
  });

  it('gives worlds trees that sway and lamps that light up', () => {
    const built = (id: string) => {
      const kit = new WorldKit();
      getWorld(id).build(kit);
      return kit;
    };
    expect(built('park').swaying.length).toBeGreaterThan(5);
    expect(built('beach').swaying.length).toBe(3);
    expect(built('street').glows.length).toBe(2);
    expect(built('forest').glows.length).toBe(1);
    expect(WORLDS.filter((w) => w.indoor).map((w) => w.id)).toEqual(['studio', 'home', 'classroom', 'kitchen', 'bedroom', 'shop', 'moon', 'library', 'hospital', 'cafe']);
  });
});

describe('keeping characters apart', () => {
  const far = (p: Vec3, others: Vec3[], d: number) => others.every((o) => Math.hypot(p[0] - o[0], p[2] - o[2]) >= d - 1e-3);

  it('keeps a wanted place if free, else moves sideways along the seat', () => {
    expect(clearSpot([1, 0, 1], [[3, 0, 3]])).toEqual([1, 0, 1]);
    const next = clearSpot([0, 0, 0], [[0, 0, 0]], 0.65, 0);
    expect(next[2]).toBe(0);
    expect(Math.abs(next[0])).toBeCloseTo(0.65);
    const crowded: Vec3[] = [[0, 0, 0], [0.8, 0, 0], [-0.8, 0, 0]];
    expect(far(clearSpot([0, 0, 0], crowded), crowded, 0.8)).toBe(true);
  });

  it('walks up beside someone from another side when the near side is taken', () => {
    const target: Vec3 = [0, 0, 0];
    const taken: Vec3[] = [[-1.1, 0, 0]];
    const spot = besideTarget([-4, 0, 0], target, taken, 1.1);
    expect(Math.hypot(spot[0], spot[2])).toBeCloseTo(1.1, 2);
    expect(far(spot, taken, 0.8)).toBe(true);
  });
});

describe('moving scenery', () => {
  const positions = (kit: WorldKit) => {
    const out: number[] = [];
    kit.root.traverse((o) => out.push(o.position.x, o.position.y, o.position.z, o.rotation.x, o.rotation.y, o.rotation.z));
    return out;
  };

  it('poses birds, traffic and flames from the scene time alone, so preview and export agree', () => {
    for (const id of ['park', 'road', 'forest', 'beach', 'home']) {
      const kit = new WorldKit();
      getWorld(id).build(kit);
      expect(kit.movers.length, id).toBeGreaterThan(0);
      const at = (t: number) => {
        for (const move of kit.movers) move(t, 0.3);
        return positions(kit);
      };
      const later = at(3.5);
      at(0.7);
      expect(at(3.5), id).toEqual(later);
      expect(at(0.7), id).not.toEqual(later);
      kit.dispose();
    }
  });
});

describe('more places and music', () => {
  it('finds the new places from a script’s words', () => {
    expect(readSetting('a snowy village at night').world?.id).toBe('snow');
    expect(readSetting('the farm, early morning').world?.id).toBe('farm');
    expect(readSetting('on the moon').world?.id).toBe('moon');
    expect(readSetting('a cosy café').world?.id).toBe('cafe');
    expect(readSetting('the castle courtyard').world?.id).toBe('castle');
    expect(readSetting('the town library').world?.id).toBe('library');
    expect(readSetting('a hospital ward').world?.id).toBe('hospital');
    expect(readSetting('the desert at sunset').world?.id).toBe('desert');
  });

  it('builds every world without errors, and shows stars in space', () => {
    for (const world of WORLDS) {
      const kit = new WorldKit();
      buildWorld(world, kit);
      expect(kit.root.children.length, world.id).toBeGreaterThan(world.id === 'studio' ? -1 : 5);
      kit.dispose();
    }
    expect(sceneLook(getWorld('moon'), 'day', 'clear').stars).toBe(true);
    expect(sceneLook(getWorld('park'), 'day', 'clear').stars).toBe(false);
  });

  it('plays every music mood as a loud enough, finite loop', () => {
    expect(readMusic('spooky')).toBe('spooky');
    expect(readMusic('a sleepy lullaby')).toBe('lullaby');
    expect(readMusic('jazz')).toBe('jazzy');
    for (const { id } of MUSICS) {
      if (id === 'none') continue;
      const samples = musicLoop(id);
      let peak = 0;
      for (const v of samples) peak = Math.max(peak, Math.abs(v));
      expect(samples.length, id).toBeGreaterThan(44100);
      expect(Number.isFinite(peak) && peak > 0.3 && peak <= 1, id).toBe(true);
    }
  }, 30_000);
});
