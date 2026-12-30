import { useEffect, useMemo, useRef, useState } from 'react';
import { useDialogFocus } from './dialogFocus';
import { audioEngine } from '../audio/engine';
import { TTS_VOICES, subscribeTts, synthesize, ttsStatusText, type TtsStatus } from '../audio/tts';
import { loadVoiceSettings, missingOnlineSetting, saveVoiceSettings, warmUpVoices, type VoiceSettings } from '../audio/voiceSource';
import { VoiceSourcePicker } from './VoiceSourcePicker';
import { DEFAULT_SCRIPT } from '../engine/project';
import type { LineGap } from '../engine/types';
import { buildFromScript } from '../script/build';
import { EXAMPLE_SCRIPT, GRAPHICS_EXAMPLE_SCRIPT } from '../script/example';
import { DIRECTION_HELP } from '../script/directions';
import { NARRATOR, STAGE_POSITIONS, isNarrator, parseScript, scriptLooks, scriptScenes, scriptWorld, speakersOf, type ScriptProblem } from '../script/parse';
import { CHARACTER_LOOKS } from '../engine/characters';
import { modelLookId, useLibrary } from '../library';
import { usePlaces } from '../placeLibrary';
import { SOUND_EFFECTS } from '../audio/synth';
import { allProps, propWord } from '../engine/props';
import { LIGHTS, MUSICS, WEATHERS, WINDS, describeSetting } from '../engine/setting';
import { getWorld, placeWorlds } from '../engine/worlds';
import { castLooks, castVoices } from '../script/plan';
import { useEditor } from '../store';
import { StoryPanel } from './StoryPanel';
import { ScriptTextBox } from './ScriptTextBox';
import { messageOf, notify } from './notices';

const EXAMPLE = EXAMPLE_SCRIPT;

const GAPS: { value: LineGap; label: string }[] = [
  { value: 'short', label: 'Quick' },
  { value: 'normal', label: 'Normal' },
  { value: 'long', label: 'Relaxed' },
];

type Phase =
  | { state: 'editing' }
  | { state: 'building'; done: number; total: number }
  | { state: 'error'; message: string }
  /** Built, but some lines could not be voiced or acted as written: shown before closing. */
  | { state: 'built'; problems: ScriptProblem[] };

function VoicePicker({ value, onChange, sample }: { value: string; onChange(v: string): void; sample: string }) {
  const [busy, setBusy] = useState(false);
  const preview = async () => {
    setBusy(true);
    try {
      await audioEngine.preview(await synthesize(sample, value, 1));
    } catch (error) {
      notify(`Could not play this voice: ${messageOf(error)}`, 'error', 'voice-preview');
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="voice-picker">
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {TTS_VOICES.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
          </option>
        ))}
      </select>
      <button className="icon" title="Hear this voice" aria-label="Hear this voice" disabled={busy} onClick={() => void preview()}>
        ▶
      </button>
    </span>
  );
}

export function ScriptDialog({ onClose }: { onClose(): void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>();
  const script = useEditor((s) => s.project.script) ?? DEFAULT_SCRIPT;
  const entities = useEditor((s) => s.project.scene.entities);
  const setScript = useEditor((s) => s.setScript);
  const [phase, setPhase] = useState<Phase>({ state: 'editing' });
  const [tts, setTts] = useState<TtsStatus>({ state: 'idle' });
  const [aiOpen, setAiOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const building = phase.state === 'building' || aiBusy;

  useEffect(() => subscribeTts(setTts), []);
  const [voiceSettings, setVoiceSettings] = useState(loadVoiceSettings);
  const changeVoiceSettings = (next: VoiceSettings) => {
    setVoiceSettings(next);
    saveVoiceSettings(next);
  };
  // Get the voices ready while the script is being written, so building does not wait for them.
  useEffect(() => warmUpVoices(voiceSettings), [voiceSettings]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !building && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, building]);

  const sceneWorld = useEditor((s) => s.project.scene.world);
  // The user's imported characters and places can be named in a script, so a change re-reads it.
  const mine = useLibrary();
  const places = usePlaces();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const { lines, problems } = useMemo(() => parseScript(script.text, sceneWorld), [script.text, sceneWorld, mine, places]);
  const world = scriptWorld(lines, sceneWorld);
  const speakers = speakersOf(lines);
  const hasNarrator = lines.some((l) => l.kind === 'speech' && isNarrator(l.speaker));
  const lineCount = lines.filter((l) => l.kind === 'speech' || l.kind === 'action').length;
  const looks = castLooks(speakers, script.looks ?? {}, entities, scriptLooks(lines));
  const scenes = scriptScenes(lines);
  const spotsOf = scenes.length ? [...new Set(scenes.map((s) => s.setting.world))].map(getWorld) : [world];
  const voices = castVoices(speakers, script.voices, entities, looks);
  const chooseLook = (key: string, look: string) => {
    // A new look brings its own voice unless one was picked by hand.
    const { [key]: _, ...voicesLeft } = script.voices;
    setScript({ looks: { ...script.looks, [key]: look }, voices: voicesLeft });
  };
  const inScene = (name: string) =>
    entities.some((e) => e.kind === 'character' && e.name.toLowerCase() === name.toLowerCase());
  const chooseVoice = (key: string, voice: string) => setScript({ voices: { ...script.voices, [key]: voice } });

  const cancelBuild = useRef<AbortController | null>(null);
  // Closing the window while building stops it.
  useEffect(() => () => cancelBuild.current?.abort(), []);
  const build = async () => {
    const missing = voiceSettings.source === 'online' ? missingOnlineSetting(voiceSettings.online) : null;
    if (missing) {
      setPhase({ state: 'error', message: missing });
      return;
    }
    setPhase({ state: 'building', done: 0, total: lineCount });
    const controller = new AbortController();
    cancelBuild.current = controller;
    try {
      const { project, problems: found } = await buildFromScript(
        useEditor.getState().project,
        script,
        (done, total) => setPhase({ state: 'building', done, total }),
        voiceSettings,
        controller.signal,
      );
      const editor = useEditor.getState();
      editor.loadProject(project);
      editor.setViewMode('shot');
      // Problems only building could find (a line that could not be voiced, a walk to someone who had
      // left) are shown before the window closes; those already listed while writing are not repeated.
      const fresh = found.filter((p) => !problems.some((q) => q.lineNo === p.lineNo && q.message === p.message));
      if (fresh.length) setPhase({ state: 'built', problems: fresh });
      else onClose();
    } catch (error) {
      if (controller.signal.aborted) setPhase({ state: 'editing' });
      else setPhase({ state: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  const progressText =
    phase.state !== 'building'
      ? null
      : voiceSettings.source === 'draft'
        ? 'Building the draft…'
        : (voiceSettings.source === 'local' && (tts.state === 'downloading' || tts.state === 'loading') ? ttsStatusText(tts) : null) ??
          `Recording voices… line ${Math.min(phase.done + 1, phase.total)} of ${phase.total}`;

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !building && onClose()}>
      <div ref={dialogRef} className="modal script" role="dialog" aria-modal="true" aria-label="Script">
        <header>
          <h3>Script</h3>
          <span className="muted">Write the story; the scene is built for you.</span>
          <button className={`ai-toggle${aiOpen ? ' active' : ''}`} disabled={building} onClick={() => setAiOpen((o) => !o)}>
            ✨ Write with AI
          </button>
          <button className="icon close" onClick={onClose} disabled={building} title="Close (Esc)" aria-label="Close">
            ×
          </button>
        </header>

        <div className="script-body">
          <div className="script-editor">
            {aiOpen && (
              <StoryPanel
                idea={script.idea ?? ''}
                onIdea={(idea) => setScript({ idea })}
                scriptText={script.text}
                onScript={(text) => setScript({ text })}
                onBusy={setAiBusy}
              />
            )}
            <div className="script-text">
              <ScriptTextBox value={script.text} disabled={building} placeholder={EXAMPLE} sceneWorld={sceneWorld} onChange={(text) => setScript({ text })} />
              {!script.text.trim() && !aiOpen && (
                <span className="example">
                  <button onClick={() => setAiOpen(true)}>✨ Let AI write it</button>
                  <button onClick={() => setScript({ text: EXAMPLE })}>Start from an example</button>
                  <button onClick={() => setScript({ text: GRAPHICS_EXAMPLE_SCRIPT })} title="A video made of animated text, numbers and icons, with a narrator and music">
                    Motion graphics example
                  </button>
                </span>
              )}
            </div>
            {problems.length > 0 && (
              <ul className="problems">
                {problems.slice(0, 6).map((p) => (
                  <li key={`${p.lineNo}-${p.message}`}>
                    Line {p.lineNo}: {p.message}
                  </li>
                ))}
                {problems.length > 6 && <li>…and {problems.length - 6} more.</li>}
              </ul>
            )}
          </div>

          <aside className="script-side">
            <h2>Cast</h2>
            {speakers.length === 0 && !hasNarrator ? (
              <p className="hint">Characters appear here as you write their lines.</p>
            ) : (
              <ul className="cast-list">
                {speakers.map((name) => (
                  <li key={name}>
                    <div className="cast-name">
                      <strong>{name}</strong>
                      {inScene(name) ? (
                        <span className="muted">in scene</span>
                      ) : (
                        <select
                          title="How this new character looks"
                          value={looks[name.toLowerCase()]}
                          onChange={(e) => chooseLook(name.toLowerCase(), e.target.value)}
                        >
                          {mine.length > 0 && (
                            <optgroup label="My characters">
                              {mine.map((m) => (
                                <option key={m.assetId} value={modelLookId(m.assetId)}>
                                  {m.name}
                                </option>
                              ))}
                            </optgroup>
                          )}
                          <optgroup label="Built in">
                            {CHARACTER_LOOKS.map((l) => (
                              <option key={l.id} value={l.id}>
                                {l.name}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      )}
                    </div>
                    <VoicePicker
                      value={voices[name.toLowerCase()]}
                      onChange={(v) => chooseVoice(name.toLowerCase(), v)}
                      sample={`Hi, I'm ${name}.`}
                    />
                  </li>
                ))}
                {hasNarrator && (
                  <li>
                    <div>
                      <strong>Narrator</strong> <span className="muted">voice only</span>
                    </div>
                    <VoicePicker
                      value={voices[NARRATOR]}
                      onChange={(v) => chooseVoice(NARRATOR, v)}
                      sample="Once upon a time, in a land far away."
                    />
                  </li>
                )}
              </ul>
            )}

            <h2>Voices</h2>
            <VoiceSourcePicker settings={voiceSettings} onChange={changeVoiceSettings} disabled={building} />

            <h2>Options</h2>
            <label className="inline">
              <input
                type="checkbox"
                checked={script.autoCamera}
                onChange={(e) => setScript({ autoCamera: e.target.checked })}
              />
              Place cameras and cut to the speaker
            </label>
            <label className="inline">
              <input type="checkbox" checked={!!script.subtitles} onChange={(e) => setScript({ subtitles: e.target.checked })} />
              Show subtitles
            </label>
            <label className="inline" title="Off: animals make their own sounds instead of speaking. A line “Animals: can talk” or “Animals: cannot talk” in the script decides instead.">
              <input type="checkbox" checked={!!script.animalsTalk} onChange={(e) => setScript({ animalsTalk: e.target.checked })} />
              Animals can talk
            </label>
            <label className="inline">
              Pace
              <select value={script.gap} onChange={(e) => setScript({ gap: e.target.value as LineGap })}>
                {GAPS.map((g) => (
                  <option key={g.value} value={g.value}>
                    {g.label}
                  </option>
                ))}
              </select>
            </label>

            {scenes.length > 0 && (
              <>
                <h2>Scenes</h2>
                <ol className="scene-list">
                  {scenes.map((s) => (
                    <li key={s.lineNo}>{describeSetting(s.setting)}</li>
                  ))}
                </ol>
              </>
            )}

            <h2>How to write it</h2>
            <p className="hint">
              Directions go in brackets at the end of a line, separated by commas. Without them, a fitting gesture and
              expression are chosen, and people face whoever they talk to.
            </p>
            <dl className="direction-help">
              <dt>Cast</dt>
              <dd>“Cast: Mia (girl), Pip (duck)” picks looks: {CHARACTER_LOOKS.filter((l) => l.group !== 'Basic').map((l) => l.keywords[0]).join(', ')}, robot</dd>
              <dt>Costume</dt>
              <dd>Mia (girl, yellow dress, long brown hair, glasses, high voice), Sam (man, blue shirt, jeans, cap, beard, deep voice)</dd>
              <dt>Title</dt>
              <dd>“Title: The Lost Key” opens on a title card; “Caption: The next day...” shows text; “The End” closes it</dd>
              <dt>Scene</dt>
              <dd>
                “Scene: beach, evening, rain, windy” starts a scene. Places: {placeWorlds().map((w) => w.name.toLowerCase()).join(', ')}.
                Time: {LIGHTS.map((l) => l.id).join(', ')}. Weather: {WEATHERS.map((w) => w.id).join(', ')}. Wind: {WINDS.map((w) => w.words[0]).join(', ')}.
              </dd>
              <dt>Change</dt>
              <dd>“Weather: snow”, “Light: night” or “Music: tense” on its own line changes it from there on</dd>
              <dt>Music</dt>
              <dd>
                “Scene: park, morning, happy music” or “Music: sad”. Moods: {MUSICS.map((m) => m.id).join(', ')}
              </dd>
              <dt>Props</dt>
              <dd>
                “Props: red ball (Leo), book (at the shelf)”. Then: picks up the ball, gives the book to Leo, puts the cup on
                the table, throws the ball to Mia, kicks the ball, reads the letter. Props: {allProps().map(propWord).join(', ')}
              </dd>
              <dt>Together</dt>
              <dd>hugs Leo, shakes hands with Sam, high-fives Mia, follows Mia, walk with Leo to the pond, leaves with Mia</dd>
              <dt>Groups</dt>
              <dd>“Mia and Leo: Hooray!” or “Everyone: (cheer)”; (meanwhile) makes a line happen with the one before</dd>
              <dt>Sounds</dt>
              <dd>(knocks), (sound: doorbell) or “Sound: thunder” on its own line: {SOUND_EFFECTS.map((e) => e.id).join(', ')}</dd>
              <dt>Cuts</dt>
              <dd>Scenes fade through black; “Transition: cut” makes the next ones cut straight</dd>
              <dt>Start</dt>
              <dd>Mia: (at the bench, facing Leo) places someone when a scene starts</dd>
              <dt>Spots</dt>
              <dd>
                {spotsOf
                  .map((w) => (w.spots.length ? `${w.name}: ${w.spots.map((s) => s.id).join(', ')}` : null))
                  .filter(Boolean)
                  .join(' · ') || 'Add a scene to get spots like a bench'}
                {`; on stage: ${STAGE_POSITIONS.join(', ')}`}
              </dd>
              <dt>Move</dt>
              <dd>walk to Sam, run to the bench, walk to the left, come closer, step back, enter, leave</dd>
              <dt>Face</dt>
              <dd>facing Sam, turn to the window, look at the camera, turn around, points at the board</dd>
              <dt>Body</dt>
              <dd>{DIRECTION_HELP.actions.join(', ')}</dd>
              <dt>Feeling</dt>
              <dd>{DIRECTION_HELP.expressions.join(', ')}</dd>
              <dt>Speech</dt>
              <dd>{[...DIRECTION_HELP.speed, ...DIRECTION_HELP.tone].join(', ')}</dd>
              <dt>Camera</dt>
              <dd>close-up, wide shot, two-shot, over the shoulder, follow shot, zoom in, zoom out, pan</dd>
              <dt>Act only</dt>
              <dd>Mia: (walk to the pond, sad) has no words</dd>
              <dt>Silence</dt>
              <dd>(pause 2) on its own line</dd>
              <dt>Narrator</dt>
              <dd>“Narrator:” lines are heard, not seen</dd>
            </dl>
          </aside>
        </div>

        <footer className="script-footer">
          <span className="hint">
            {progressText ??
              (phase.state === 'error' ? (
                <span className="error">Could not build the scene: {phase.message}</span>
              ) : phase.state === 'built' ? (
                <span className="built-problems">
                  The scene is built, but check {phase.problems.length === 1 ? 'this' : 'these'}:
                  <ul className="problems">
                    {phase.problems.slice(0, 6).map((p) => (
                      <li key={`${p.lineNo}-${p.message}`}>
                        Line {p.lineNo}: {p.message}
                      </li>
                    ))}
                    {phase.problems.length > 6 && <li>…and {phase.problems.length - 6} more.</li>}
                  </ul>
                </span>
              ) : (
                `${lineCount} line(s). Building replaces these characters’ voices, gestures and expressions, and the automatic cameras.`
              ))}
          </span>
          {phase.state === 'built' && <button onClick={onClose}>Close</button>}
          {phase.state === 'building' && (
            <button onClick={() => cancelBuild.current?.abort()} title="Stop building. Lines already recorded are kept, so building again is quicker.">
              Cancel
            </button>
          )}
          <button className="primary" disabled={building || lineCount === 0} onClick={() => void build()}>
            {building ? 'Building…' : phase.state === 'built' ? 'Build again' : 'Build scene'}
          </button>
        </footer>
      </div>
    </div>
  );
}
