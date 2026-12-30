import { useEffect, useRef, useState } from 'react';
import { getAsset } from '../assets';
import { audioEngine } from '../audio/engine';
import { DEFAULT_VOICE, SPEEDS, TTS_VOICES } from '../audio/tts';
import { prepareVoice } from '../audio/voice';
import { draftVoice, isDraftVoice, loadVoiceSettings, speak } from '../audio/voiceSource';
import { MOTIONS, MOTION_CATEGORIES, getMotion } from '../engine/motions';
import { EXPRESSIONS, type CharacterEntity, type Expression, type VoiceClip } from '../engine/types';
import { useEditor, type ClipRef } from '../store';
import { NumberInput } from './fields';
import { EXPRESSION_LABELS } from './labels';

/**
 * Edits whatever clip is selected on the timeline (or in a clip table): a motion, an expression or a
 * line of dialogue. A line can be spoken again with other words or another voice, or replaced with a
 * recording from the microphone or an audio file from this computer.
 */
export function ClipEditor({ entity }: { entity: CharacterEntity }) {
  const selected = useEditor((s) => s.selectedClip);
  if (!selected || selected.entityId !== entity.id) return null;
  const ref = selected;
  if (ref.kind === 'voice') {
    const clip = entity.voices.find((v) => v.id === ref.clipId);
    return clip ? <VoiceClipEditor key={clip.id} entity={entity} clip={clip} clipRef={ref} /> : null;
  }
  const { updateClip, removeClip, setTime } = useEditor.getState();
  if (ref.kind === 'motion') {
    const clip = entity.motions.find((m) => m.id === ref.clipId);
    if (!clip) return null;
    return (
      <section className="clip-editor">
        <h2>Selected motion</h2>
        <div className="field">
          <label>Motion</label>
          <select value={clip.motion} onChange={(e) => updateClip(ref, { motion: e.target.value })}>
            {MOTION_CATEGORIES.map((category) => (
              <optgroup key={category} label={category}>
                {MOTIONS.filter((m) => m.category === category).map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.name}
                  </option>
                ))}
              </optgroup>
            ))}
            {!getMotion(clip.motion) && <option value={clip.motion}>{clip.motion}</option>}
          </select>
        </div>
        <ClipTiming clipRef={ref} start={clip.start} duration={clip.duration} amount={{ label: 'Speed', value: clip.speed, key: 'speed' }} />
        <div className="button-row">
          <button onClick={() => setTime(clip.start)}>Go to start</button>
          <button onClick={() => removeClip(ref)}>Delete clip</button>
        </div>
      </section>
    );
  }
  const clip = entity.expressions.find((x) => x.id === ref.clipId);
  if (!clip) return null;
  return (
    <section className="clip-editor">
      <h2>Selected expression</h2>
      <div className="field">
        <label>Face</label>
        <select value={clip.expression} onChange={(e) => updateClip(ref, { expression: e.target.value as Expression })}>
          {EXPRESSIONS.map((x) => (
            <option key={x} value={x}>
              {EXPRESSION_LABELS[x]}
            </option>
          ))}
        </select>
      </div>
      <ClipTiming clipRef={ref} start={clip.start} duration={clip.duration} amount={{ label: 'Strength', value: clip.weight, key: 'weight' }} />
      <div className="button-row">
        <button onClick={() => setTime(clip.start)}>Go to start</button>
        <button onClick={() => removeClip(ref)}>Delete clip</button>
      </div>
    </section>
  );
}

function ClipTiming({ clipRef, start, duration, amount }: { clipRef: ClipRef; start: number; duration: number; amount: { label: string; value: number; key: 'speed' | 'weight' } }) {
  const { updateClip } = useEditor.getState();
  return (
    <div className="clip-fields">
      <label>
        Start (s)
        <NumberInput value={start} min={0} onCommit={(n) => updateClip(clipRef, { start: n })} />
      </label>
      <label>
        Length (s)
        <NumberInput value={duration} min={0.1} onCommit={(n) => updateClip(clipRef, { duration: n })} />
      </label>
      <label>
        {amount.label}
        <NumberInput value={amount.value} min={0} onCommit={(n) => updateClip(clipRef, { [amount.key]: n })} />
      </label>
    </div>
  );
}

function VoiceClipEditor({ entity, clip, clipRef }: { entity: CharacterEntity; clip: VoiceClip; clipRef: ClipRef }) {
  const { updateClip, removeClip, replaceVoice, setTime } = useEditor.getState();
  const spoken = clip.tts ?? { voice: entity.ttsVoice ?? DEFAULT_VOICE, speed: 1, pitch: entity.voicePitch ?? 1 };
  const [text, setText] = useState(clip.label);
  const [voice, setVoice] = useState(spoken.voice);
  const [speed, setSpeed] = useState(spoken.speed);
  const [pitch, setPitch] = useState(spoken.pitch);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const recorded = !clip.tts && !isDraftVoice(clip.assetId);

  // Stop the microphone if the editor closes mid-recording.
  useEffect(() => () => recorder?.stream.getTracks().forEach((t) => t.stop()), [recorder]);

  const run = async (what: string, action: () => Promise<void>) => {
    setBusy(what);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const respeak = () =>
    run('Speaking the line…', async () => {
      const words = text.trim();
      if (!words) throw new Error('Type what the character says first.');
      const how = { voice, speed, pitch };
      const settings = loadVoiceSettings();
      const fresh = settings.source === 'draft' ? draftVoice(words, how) : { ...(await prepareVoice(await speak(words, how, settings), words)), tts: how };
      replaceVoice(clipRef, fresh);
    });

  const useFile = (file: Blob, label: string) =>
    run('Working out lip-sync…', async () => {
      replaceVoice(clipRef, await prepareVoice(file, label));
    });

  const toggleRecording = async () => {
    if (recorder) {
      recorder.stop();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch {
      setError('Microphone access was blocked, or no microphone was found.');
      return;
    }
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecorder(null);
      void useFile(new Blob(chunks, { type: rec.mimeType }), text.trim() || `Recording ${new Date().toLocaleTimeString()}`);
    };
    rec.start();
    setRecorder(rec);
  };

  const listen = () =>
    run('Playing…', async () => {
      if (isDraftVoice(clip.assetId)) throw new Error('This draft line has no audio yet: press “Speak again” to record it with a voice.');
      const file = await getAsset(clip.assetId);
      if (!file) throw new Error('The audio for this line is not on this computer. Press “Speak again” to make it again.');
      await audioEngine.preview(file);
    });

  return (
    <section className="clip-editor">
      <h2>Selected line</h2>
      <label className="stacked">
        What {entity.name} says
        <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <div className="clip-fields">
        <label>
          Voice
          <select value={voice} onChange={(e) => setVoice(e.target.value)}>
            {TTS_VOICES.map((v) => (
              <option key={v.id} value={v.id}>
                {v.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Speed
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
            {SPEEDS.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Pitch
          <input type="range" min={0.7} max={1.5} step={0.05} value={pitch} onChange={(e) => setPitch(Number(e.target.value))} />
        </label>
      </div>
      <div className="button-row">
        <button className="primary" onClick={() => void respeak()} disabled={!!busy || !!recorder} title="Makes the line again with these words, voice, speed and pitch">
          Speak again
        </button>
        <button onClick={() => void listen()} disabled={!!busy}>
          ▶ Listen
        </button>
      </div>
      <div className="button-row">
        <button className={recorder ? 'recording' : ''} onClick={() => void toggleRecording()} disabled={!!busy && !recorder} title="Record your own voice for this line from the microphone">
          {recorder ? '■ Stop recording' : '● Record my voice'}
        </button>
        <button onClick={() => fileInput.current?.click()} disabled={!!busy || !!recorder} title="Use an audio file from this computer (WAV, MP3, OGG, M4A)">
          Replace with file…
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void useFile(file, file.name);
            e.target.value = '';
          }}
        />
      </div>
      {recorder && <p className="hint">Recording… speak the line, then press Stop. The mouth will follow your voice.</p>}
      {busy && <p className="hint">{busy}</p>}
      {error && <p className="hint error">{error}</p>}
      <div className="clip-fields">
        <label>
          Start (s)
          <NumberInput value={clip.start} min={0} onCommit={(start) => updateClip(clipRef, { start })} />
        </label>
        <label>
          Volume
          <NumberInput value={clip.volume} min={0} onCommit={(volume) => updateClip(clipRef, { volume })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={clip.lipSyncEnabled} onChange={(e) => updateClip(clipRef, { lipSyncEnabled: e.target.checked })} />
          Lips move
        </label>
      </div>
      <p className="hint">
        {clip.duration.toFixed(1)} s long{recorded ? ' · your own recording' : isDraftVoice(clip.assetId) ? ' · draft (no audio yet)' : ''}.
      </p>
      <div className="button-row">
        <button onClick={() => setTime(clip.start)}>Go to start</button>
        <button onClick={() => removeClip(clipRef)}>Delete line</button>
      </div>
    </section>
  );
}
