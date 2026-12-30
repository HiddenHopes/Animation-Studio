import type { Light, Music, Scene, Setting, Weather, Wind } from './types';
import { findWorld, getWorld, type WorldDef } from './worlds';

export interface Choice<T extends string> {
  id: T;
  name: string;
  /** Words in a script that pick this choice. */
  words: string[];
}

export const LIGHTS: Choice<Light>[] = [
  { id: 'morning', name: 'Morning', words: ['morning', 'dawn', 'sunrise', 'early morning', 'breakfast'] },
  { id: 'day', name: 'Day', words: ['day', 'daytime', 'noon', 'midday', 'afternoon', 'daylight'] },
  { id: 'evening', name: 'Evening', words: ['evening', 'sunset', 'dusk', 'twilight', 'golden hour'] },
  { id: 'night', name: 'Night', words: ['night', 'midnight', 'nighttime', 'night time', 'dark', 'moonlight', 'moonlit', 'tonight'] },
];

export const WEATHERS: Choice<Weather>[] = [
  { id: 'clear', name: 'Clear', words: ['clear', 'sunny', 'fine', 'sunshine', 'nice weather', 'bright'] },
  { id: 'cloudy', name: 'Cloudy', words: ['cloudy', 'overcast', 'clouds', 'grey sky', 'gray sky', 'gloomy'] },
  { id: 'rain', name: 'Rain', words: ['rain', 'rainy', 'raining', 'drizzle', 'showers', 'wet', 'rainfall'] },
  { id: 'storm', name: 'Storm', words: ['storm', 'stormy', 'thunder', 'thunderstorm', 'lightning'] },
  { id: 'snow', name: 'Snow', words: ['snow', 'snowy', 'snowing', 'snowfall', 'blizzard', 'winter'] },
  { id: 'fog', name: 'Fog', words: ['fog', 'foggy', 'mist', 'misty', 'haze', 'hazy'] },
];

export const WINDS: Choice<Wind>[] = [
  { id: 'calm', name: 'Calm', words: ['calm', 'still', 'no wind', 'windless'] },
  { id: 'breeze', name: 'Breeze', words: ['breeze', 'breezy', 'light wind', 'gentle wind', 'wind', 'some wind'] },
  { id: 'strong', name: 'Strong wind', words: ['windy', 'strong wind', 'heavy wind', 'gale', 'gusty', 'gusts', 'high wind', 'blowing'] },
];

export const MUSICS: Choice<Music>[] = [
  { id: 'none', name: 'No music', words: ['none', 'no music', 'silence', 'stop', 'off', 'quiet'] },
  { id: 'happy', name: 'Happy', words: ['happy', 'cheerful', 'bright', 'joyful', 'upbeat', 'light'] },
  { id: 'calm', name: 'Calm', words: ['calm', 'peaceful', 'gentle', 'soft', 'relaxed', 'dreamy', 'warm'] },
  { id: 'sad', name: 'Sad', words: ['sad', 'sorrowful', 'melancholy', 'lonely', 'emotional', 'touching'] },
  { id: 'tense', name: 'Tense', words: ['tense', 'scary', 'suspense', 'danger', 'dramatic', 'dark'] },
  { id: 'mysterious', name: 'Mysterious', words: ['mysterious', 'mystery', 'magic', 'magical', 'wonder', 'curious'] },
  { id: 'adventure', name: 'Adventure', words: ['adventure', 'heroic', 'epic', 'exciting', 'action', 'chase', 'brave'] },
  { id: 'funny', name: 'Funny', words: ['funny', 'silly', 'playful', 'comic', 'comedy', 'bouncy'] },
  { id: 'romantic', name: 'Romantic', words: ['romantic', 'love', 'loving', 'tender', 'sweet'] },
  { id: 'spooky', name: 'Spooky', words: ['spooky', 'creepy', 'haunted', 'halloween', 'ghost', 'ghostly', 'eerie'] },
  { id: 'lullaby', name: 'Lullaby', words: ['lullaby', 'sleepy', 'bedtime', 'goodnight', 'good night', 'music box', 'soothing'] },
  { id: 'triumphant', name: 'Triumphant', words: ['triumphant', 'victory', 'winning', 'celebration', 'celebrate', 'proud', 'hooray', 'fanfare'] },
  { id: 'festive', name: 'Festive', words: ['festive', 'christmas', 'holiday', 'jingle', 'jingle bells', 'party'] },
  { id: 'jazzy', name: 'Jazzy', words: ['jazzy', 'jazz', 'swing', 'groovy', 'lounge'] },
];

/** The music a description like "soft and peaceful" asks for. */
export function readMusic(description: string): Music | undefined {
  return pick(MUSICS, padded(description));
}

export const DEFAULT_SETTING: Setting = { world: 'studio', light: 'day', weather: 'clear', wind: 'calm' };

/** Wind that suits the weather when a script does not say: storms blow hard, rain brings a breeze. */
export function windFor(weather: Weather): Wind {
  return weather === 'storm' ? 'strong' : weather === 'rain' || weather === 'snow' ? 'breeze' : 'calm';
}

const padded = (text: string) => ` ${text.toLowerCase().replace(/[^a-z]+/g, ' ').trim()} `;

/** The choice whose longest word appears in the text, so "no wind" beats "wind". */
function pick<T extends string>(choices: Choice<T>[], text: string): T | undefined {
  let best: { id: T; length: number } | undefined;
  for (const choice of choices) {
    for (const word of choice.words) {
      if (text.includes(` ${word} `) && (!best || word.length > best.length)) best = { id: choice.id, length: word.length };
    }
  }
  return best?.id;
}

export interface SettingWords {
  world?: WorldDef;
  light?: Light;
  weather?: Weather;
  wind?: Wind;
}

/** Reads a description like "the beach at sunset, rainy and windy". */
export function readSetting(description: string): SettingWords {
  const text = padded(description);
  return {
    world: findWorld(description),
    light: pick(LIGHTS, text),
    weather: pick(WEATHERS, text),
    wind: pick(WINDS, text),
  };
}

type SettingFields = Pick<Scene, 'world' | 'light' | 'weather' | 'wind' | 'music'>;

export function openingSetting(scene: SettingFields): Setting {
  return {
    world: getWorld(scene.world).id,
    light: scene.light ?? 'day',
    weather: scene.weather ?? 'clear',
    wind: scene.wind ?? 'calm',
    music: scene.music ?? 'none',
  };
}

/** The setting the video shows at `time`. */
export function settingAt(scene: SettingFields & Pick<Scene, 'changes'>, time: number): Setting {
  let setting = openingSetting(scene);
  for (const change of [...(scene.changes ?? [])].sort((a, b) => a.start - b.start)) {
    if (change.start > time + 1e-6) break;
    setting = { world: getWorld(change.world).id, light: change.light, weather: change.weather, wind: change.wind, music: change.music ?? 'none' };
  }
  return setting;
}

/** Each stretch of the video with one setting, from its start to the next change (or the end). */
export function settingSpans(scene: SettingFields & Pick<Scene, 'changes' | 'duration'>): { start: number; end: number; setting: Setting }[] {
  const starts = [0, ...[...(scene.changes ?? [])].map((c) => c.start).filter((t) => t > 0).sort((a, b) => a - b)];
  return starts
    .map((start, i) => ({ start, end: i + 1 < starts.length ? starts[i + 1] : scene.duration, setting: settingAt(scene, start) }))
    .filter((s) => s.end > s.start);
}

/** Index of the part of the video playing at `time`: 0 before the first change, 1 after it, and so on. */
export function settingIndexAt(scene: Pick<Scene, 'changes'>, time: number): number {
  return (scene.changes ?? []).filter((c) => c.start <= time + 1e-6).length;
}

/** Whether weather (rain, snow, wind) can be seen: not indoors. */
export function isOutdoors(world: string): boolean {
  return !getWorld(world).indoor;
}

export function describeSetting(s: Setting): string {
  const parts = [getWorld(s.world).name, LIGHTS.find((l) => l.id === s.light)!.name.toLowerCase()];
  if (isOutdoors(s.world)) {
    if (s.weather !== 'clear') parts.push(WEATHERS.find((w) => w.id === s.weather)!.name.toLowerCase());
    if (s.wind !== 'calm') parts.push(WINDS.find((w) => w.id === s.wind)!.name.toLowerCase());
  }
  if (s.music && s.music !== 'none') parts.push(`${MUSICS.find((m) => m.id === s.music)!.name.toLowerCase()} music`);
  return parts.join(', ');
}
