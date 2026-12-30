import { DEFAULT_VOICE } from '../audio/tts';
import { prepareVoice, type PreparedVoice } from '../audio/voice';
import { DEFAULT_VOICE_SETTINGS, draftVoice, speak, type VoiceSettings } from '../audio/voiceSource';
import type { Project, ScriptSettings, SpokenWith, VoiceClip } from '../engine/types';
import { NARRATOR, isActing, parseScript, scriptCast, scriptLooks, speakersOf, type ScriptProblem, type SpeechLine } from './parse';
import { performed, voiceStyle } from './directions';
import { animalsTalk, castLooks, castPitches, castVoices, planScene, silenceAnimals } from './plan';

// Rebuilding after a small edit only re-records the lines that changed.
const recorded = new Map<string, PreparedVoice>();

export async function buildFromScript(
  project: Project,
  settings: ScriptSettings,
  onProgress: (done: number, total: number) => void,
  voiceSettings: VoiceSettings = DEFAULT_VOICE_SETTINGS,
  /** Stops between lines; lines already recorded are kept, so building again carries on from there. */
  signal?: AbortSignal,
): Promise<{ project: Project; problems: ScriptProblem[] }> {
  const parsed = parseScript(settings.text, project.scene.world);
  const { problems } = parsed;
  if (!parsed.lines.some(isActing)) throw new Error('Write at least one line, like “Alex: Hello!”');

  // The same looks (and so voices) the plan will give new characters.
  const speakers = speakersOf(parsed.lines);
  const { entities } = project.scene;
  const looks = castLooks(speakers, settings.looks ?? {}, entities, scriptLooks(parsed.lines));
  // Animals that cannot talk make their calls instead, so there is nothing to record for them.
  const lines = silenceAnimals(parsed.lines, looks, entities, animalsTalk(settings));
  const speech = lines.filter((l): l is SpeechLine => l.kind === 'speech');
  const voices = castVoices(speakers, settings.voices, entities, looks);
  const pitches = castPitches(speakers, entities, looks, scriptCast(lines).pitches);
  const prepared = new Map<SpeechLine, PreparedVoice>();
  /** Lines that could not be voiced: they play silently (timed and lip-synced) until built again. */
  let failed = 0;
  let firstError: unknown;
  for (const [i, line] of speech.entries()) {
    if (signal?.aborted) throw new DOMException('Building was cancelled.', 'AbortError');
    onProgress(i, speech.length);
    const voice = voices[line.speaker.toLowerCase()];
    // Feelings and tone ("whispers", "shouts") change how fast and how high the line is said.
    const style = voiceStyle(performed(line), pitches[line.speaker.toLowerCase()] ?? 1);
    const speed = Math.round(style.speed * 100) / 100;
    const pitch = Math.round(style.pitch * 100) / 100;
    const spoken = { voice, speed, pitch };
    if (voiceSettings.source === 'draft') {
      prepared.set(line, draftVoice(line.text, spoken));
      continue;
    }
    const source = voiceSettings.source === 'online' ? `online:${voiceSettings.online.baseUrl}|${voiceSettings.online.model}` : 'local';
    const key = `${source}|${voice}|${speed}|${pitch}|${line.text}`;
    let result = recorded.get(key);
    if (!result) {
      try {
        result = { ...(await prepareVoice(await speak(line.text, spoken, voiceSettings), line.text)), tts: spoken };
        recorded.set(key, result);
      } catch (error) {
        failed++;
        firstError ??= error;
        const reason = error instanceof Error ? error.message : String(error);
        problems.push({ lineNo: line.lineNo, message: `This line could not be voiced (${reason}). It plays silently for now: build again to try once more.` });
        result = draftVoice(line.text, spoken);
      }
    }
    prepared.set(line, result);
  }
  if (signal?.aborted) throw new DOMException('Building was cancelled.', 'AbortError');
  onProgress(speech.length, speech.length);
  // Nothing could be voiced: the cause is shared (no connection, a wrong key), so say it plainly.
  if (failed && failed === speech.length) throw firstError instanceof Error ? firstError : new Error(String(firstError));
  problems.sort((a, b) => a.lineNo - b.lineNo);

  const planned = planScene(project, lines, prepared, settings, problems);
  problems.sort((a, b) => a.lineNo - b.lineNo);
  return { project: planned, problems };
}

/**
 * Records again every voice clip whose audio is not stored in this browser (a project opened on another
 * PC, or after the browser's data was cleared). Each clip is spoken with the voice, speed and pitch it was
 * made with; older clips that do not say use their character's voice. Returns the new clips by clip id;
 * put them in with withVoiceClips.
 */
export async function recordMissingVoices(
  project: Project,
  missing: ReadonlySet<string>,
  onProgress: (done: number, total: number) => void,
  voiceSettings: VoiceSettings = DEFAULT_VOICE_SETTINGS,
): Promise<Map<string, VoiceClip>> {
  const narratorVoice = castVoices([], project.script?.voices ?? {}, [])[NARRATOR];
  const jobs: { clip: VoiceClip; spoken: SpokenWith }[] = [];
  for (const e of project.scene.entities) {
    if (e.kind !== 'character') continue;
    const fallback = { voice: e.ttsVoice ?? project.script?.voices[e.name.toLowerCase()] ?? DEFAULT_VOICE, speed: 1, pitch: e.voicePitch ?? 1 };
    for (const clip of e.voices) if (missing.has(clip.assetId)) jobs.push({ clip, spoken: clip.tts ?? fallback });
  }
  for (const clip of project.scene.narration) {
    if (missing.has(clip.assetId)) jobs.push({ clip, spoken: clip.tts ?? { voice: narratorVoice, speed: 1, pitch: 1 } });
  }

  const redone = new Map<string, VoiceClip>();
  let firstError: unknown;
  for (const [i, { clip, spoken }] of jobs.entries()) {
    onProgress(i, jobs.length);
    try {
      const fresh = await prepareVoice(await speak(clip.label, spoken, voiceSettings), clip.label);
      redone.set(clip.id, { ...clip, assetId: fresh.assetId, duration: fresh.duration, lipSync: fresh.lipSync, tts: spoken });
    } catch (error) {
      // One line that fails stays missing (and silent); the others are still recorded.
      firstError ??= error;
    }
  }
  onProgress(jobs.length, jobs.length);
  if (jobs.length && !redone.size) throw firstError instanceof Error ? firstError : new Error(String(firstError));
  return redone;
}

/** The project with some voice clips replaced (matched by clip id); length and lip-sync follow the new audio. */
export function withVoiceClips(project: Project, redone: ReadonlyMap<string, VoiceClip>): Project {
  const swap = (clips: VoiceClip[]) => clips.map((c) => redone.get(c.id) ?? c);
  const { scene } = project;
  return {
    ...project,
    scene: {
      ...scene,
      entities: scene.entities.map((e) => (e.kind === 'character' ? { ...e, voices: swap(e.voices) } : e)),
      narration: swap(scene.narration),
    },
  };
}
