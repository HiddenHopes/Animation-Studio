import { useEffect, useState } from 'react';
import { subscribeTts, ttsStatusText, type TtsStatus } from '../audio/tts';
import { isDraftVoice, loadVoiceSettings, missingOnlineSetting, type VoiceSettings } from '../audio/voiceSource';
import { allVoiceClips } from '../engine/project';
import { ASSETS_STORED, missingVoiceIds } from '../projectFile';
import { buildFromScript, recordMissingVoices, withVoiceClips } from '../script/build';
import { useEditor } from '../store';

type Phase = { state: 'idle' } | { state: 'recording'; done: number; total: number } | { state: 'error'; message: string };

/**
 * Warns when voice clips have no audio in this browser, which makes them silent: a project file saved
 * before voices were stored inside it and opened elsewhere, or browser data that was cleared. Offers to
 * record them again with the same voices.
 */
export function VoiceNotice() {
  // Changes only when the set of voice recordings changes, not on every edit.
  const voiceKey = useEditor((s) => allVoiceClips(s.project.scene).map((c) => c.assetId).join(','));
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const [phase, setPhase] = useState<Phase>({ state: 'idle' });
  const [tts, setTts] = useState<TtsStatus>({ state: 'idle' });
  const [hidden, setHidden] = useState(false);
  const [checks, setChecks] = useState(0);

  useEffect(() => subscribeTts(setTts), []);
  useEffect(() => {
    const again = () => setChecks((n) => n + 1);
    window.addEventListener(ASSETS_STORED, again);
    return () => window.removeEventListener(ASSETS_STORED, again);
  }, []);
  useEffect(() => {
    let alive = true;
    void missingVoiceIds(useEditor.getState().project).then((ids) => {
      if (!alive) return;
      setMissing(ids);
      setHidden(false);
    });
    return () => {
      alive = false;
    };
  }, [voiceKey, checks]);

  if (missing.size === 0 || hidden) return null;

  const drafts = [...missing].filter(isDraftVoice).length;
  const project = useEditor.getState().project;
  // A draft built from a script is built again with real voices, so the timing follows them.
  const rebuild = drafts === missing.size && !!project.script;

  const record = async () => {
    const saved = loadVoiceSettings();
    // The draft choice means "no voices yet": record them on this PC then.
    const settings: VoiceSettings = saved.source === 'draft' ? { ...saved, source: 'local' } : saved;
    const problem = settings.source === 'online' ? missingOnlineSetting(settings.online) : null;
    if (problem) {
      setPhase({ state: 'error', message: `${problem} (Script… → Voices)` });
      return;
    }
    setPhase({ state: 'recording', done: 0, total: missing.size });
    const onProgress = (done: number, total: number) => setPhase({ state: 'recording', done, total });
    try {
      if (rebuild) {
        const built = await buildFromScript(project, project.script!, onProgress, settings);
        useEditor.getState().loadProject(built.project);
      } else {
        const redone = await recordMissingVoices(useEditor.getState().project, missing, onProgress, settings);
        // Applied to the project as it is now, in case it was edited while the voices were recorded.
        useEditor.setState((s) => ({ project: withVoiceClips(s.project, redone) }));
      }
      setPhase({ state: 'idle' });
    } catch (error) {
      setPhase({ state: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  const n = missing.size;
  return (
    <div className="voice-notice" role="status">
      {phase.state === 'recording' ? (
        <span>
          {((tts.state === 'downloading' || tts.state === 'loading') && ttsStatusText(tts)) ||
            `Recording voices… ${Math.min(phase.done + 1, phase.total)} of ${phase.total}`}
        </span>
      ) : (
        <>
          <span>
            {drafts === n ? (
              <>
                ✎ This is a draft: {n} line{n > 1 ? 's have' : ' has'} no voice yet.
                {rebuild && ' Recording builds the scene again from the script, timed to the real voices.'}
              </>
            ) : (
              <>
                🔇 {n} voice line{n > 1 ? 's have' : ' has'} no sound in this browser, so {n > 1 ? 'they play' : 'it plays'} silently.
                This happens when a project is opened on another PC or browser, or after browser data is cleared.
              </>
            )}
            {phase.state === 'error' && <span className="error"> Recording failed: {phase.message}</span>}
          </span>
          <button className="primary" onClick={() => void record()}>
            {drafts === n ? 'Record voices' : 'Record them again'}
          </button>
          <button className="icon" title="Hide" aria-label="Hide message" onClick={() => setHidden(true)}>
            ×
          </button>
        </>
      )}
    </div>
  );
}
