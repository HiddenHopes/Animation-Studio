import { useEffect } from 'react';
import { toggleShortcuts } from './ShortcutsHelp';
import { audioEngine } from '../audio/engine';
import { useEditor } from '../store';

/**
 * Advances the playhead while playing, looping at the end. Time is read from the audio clock, so
 * voices and lip-sync stay in step even if frames are dropped.
 */
export function usePlayback() {
  const playing = useEditor((s) => s.playing);

  useEffect(() => {
    if (!playing) return;
    let alive = true;
    let ready = false;
    let origin = 0;
    let frame = 0;
    let run = 0;
    // True while the playhead is being moved by the clock itself, not by the user.
    let ticking = false;

    const startAudio = async (from: number) => {
      const mine = ++run;
      ready = false;
      let start: number | null;
      try {
        start = await audioEngine.play(useEditor.getState().project, from);
      } catch (error) {
        console.warn('Audio playback failed; continuing without sound.', error);
        start = audioEngine.now() - from;
      }
      // A newer start (the user moved the playhead again) or stopping replaced this one.
      if (!alive || mine !== run || start === null) return;
      origin = start;
      ready = true;
    };

    const setClockTime = (time: number) => {
      ticking = true;
      useEditor.setState({ time });
      ticking = false;
    };

    const tick = () => {
      if (!alive) return;
      if (ready) {
        const { duration } = useEditor.getState().project.scene;
        const t = audioEngine.now() - origin;
        if (t >= duration) {
          setClockTime(0);
          void startAudio(0);
        } else {
          setClockTime(Math.max(0, t));
        }
      }
      frame = requestAnimationFrame(tick);
    };

    // Seeking while playing (clicking the timeline, Home, Replay) starts the sound again from there.
    const unsubscribe = useEditor.subscribe((s, prev) => {
      if (!ticking && s.playing && s.time !== prev.time) void startAudio(s.time);
    });

    void startAudio(useEditor.getState().time);
    frame = requestAnimationFrame(tick);
    return () => {
      alive = false;
      unsubscribe();
      cancelAnimationFrame(frame);
      audioEngine.stop();
    };
  }, [playing]);
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName));

export function useShortcuts() {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      // In a text box, the browser's own undo, select-all and delete apply to the text.
      if (isTyping(e.target)) return;
      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const s = useEditor.getState();
        const key = e.key.toLowerCase();
        if (key === 'z' && e.shiftKey) s.redo();
        else if (key === 'z') s.undo();
        else if (key === 'y') s.redo();
        else if (key === 'a') s.selectAll();
        else return;
        e.preventDefault();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      // A control reached with Tab keeps Space and Enter for itself, so the app works from the keyboard.
      if (e.target instanceof HTMLElement && (e.target instanceof HTMLButtonElement || e.target.role === 'option') && e.target.matches(':focus-visible') && (e.key === ' ' || e.key === 'Enter')) return;
      // Without this, Space would also "click" whichever toolbar button was last clicked.
      if (e.target instanceof HTMLButtonElement) e.target.blur();

      const s = useEditor.getState();
      const frame = 1 / s.project.scene.fps;
      switch (e.key) {
        case ' ':
          s.setPlaying(!s.playing);
          break;
        case 'w':
          s.setGizmoMode('translate');
          break;
        case 'e':
          s.setGizmoMode('rotate');
          break;
        case 'r':
          s.setGizmoMode('scale');
          break;
        case 'Delete':
        case 'Backspace':
          if (s.selectedGraphicId) s.removeGraphic(s.selectedGraphicId);
          else if (s.selectedClip) s.removeClip(s.selectedClip);
          else if (s.selectedShotId) s.removeShot(s.selectedShotId);
          else if (s.selectedIds.length) s.removeSelected();
          break;
        case 'Escape':
          s.select(null);
          break;
        case 'c':
          s.setViewMode(s.viewMode === 'editor' ? 'shot' : 'editor');
          break;
        case 'R':
          s.replay();
          break;
        case 'ArrowLeft':
          s.setTime(s.time - frame);
          break;
        case 'ArrowRight':
          s.setTime(s.time + frame);
          break;
        case 'Home':
          s.setTime(0);
          break;
        case '?':
          toggleShortcuts();
          break;
        default:
          return;
      }
      e.preventDefault();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
