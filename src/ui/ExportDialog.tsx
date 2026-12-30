import { useEffect, useRef, useState } from 'react';
import { useDialogFocus } from './dialogFocus';
import type { RenderQuality } from '../engine/renderPipeline';
import { allVoiceClips } from '../engine/project';
import { orderedShots } from '../engine/shots';
import { formatTime } from '../engine/time';
import { MissingFilesError, canExportVideo, exportVideo, exportVideoTo, type ExportCompression, type ExportOptions } from '../export/exporter';
import { datedFileName } from '../projectFile';
import { useEditor } from '../store';

const SIZES: { label: string; width: number; height: number; compression: ExportCompression }[] = [
  { label: '1080p (1920 × 1080) — sharpest, largest file', width: 1920, height: 1080, compression: 'best' },
  { label: '720p (1280 × 720) — sharp', width: 1280, height: 720, compression: 'best' },
  { label: '480p (854 × 480) — small file', width: 854, height: 480, compression: 'small' },
  { label: '360p (640 × 360) — smallest file, for chat apps', width: 640, height: 360, compression: 'smallest' },
];
const DEFAULT_SIZE = 1;

const LOOKS: { value: RenderQuality; label: string }[] = [
  { value: 'high', label: 'Best (soft contact shadows, glow, smooth edges)' },
  { value: 'draft', label: 'Fast (about 1.5× quicker, plainer light)' },
];

/** "about 2 min left" */
function remaining(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds <= 0) return '';
  if (seconds < 50) return `about ${Math.max(5, Math.round(seconds / 5) * 5)} s left`;
  const minutes = Math.round(seconds / 60);
  return `about ${minutes} min left`;
}

const megabytes = (bytes: number) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

type Phase =
  | { state: 'setup' }
  | { state: 'rendering'; progress: number; left: string }
  /** `url` when downloaded; without it, written straight to a file the user picked. */
  | { state: 'done'; url?: string; fileName: string; bytes: number }
  /** `handle`: the file already picked, written to if the user exports anyway. */
  | { state: 'missing'; parts: string[]; handle?: SaveHandle }
  | { state: 'error'; message: string };

interface SaveHandle {
  name: string;
  createWritable(): Promise<WritableStream & { close(): Promise<void>; abort(reason?: unknown): Promise<void> }>;
  getFile(): Promise<File>;
}
type SavePicker = (options: { suggestedName: string; types: { description: string; accept: Record<string, string[]> }[] }) => Promise<SaveHandle>;

/** Chrome and Edge let the video be written straight into a file as it is made, so it never has to fit in memory. */
const savePicker = (): SavePicker | undefined => (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;

/** Asks where to save; null when the user closed the picker, undefined when this browser can only download. */
async function pickFile(suggestedName: string): Promise<SaveHandle | null | undefined> {
  const picker = savePicker();
  if (!picker) return undefined;
  try {
    return await picker.call(window, { suggestedName, types: [{ description: 'MP4 video', accept: { 'video/mp4': ['.mp4'] } }] });
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return null;
    // Not allowed here (in a frame, for instance): download instead.
    return undefined;
  }
}

export function ExportDialog({ onClose }: { onClose(): void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>();
  const project = useEditor((s) => s.project);
  const [sizeIndex, setSizeIndex] = useState(DEFAULT_SIZE);
  const [look, setLook] = useState<RenderQuality>('high');
  const [phase, setPhase] = useState<Phase>({ state: 'setup' });
  const abort = useRef<AbortController | null>(null);
  const { scene } = project;
  const cameras = scene.entities.filter((e) => e.kind === 'camera');
  const shots = orderedShots(scene);
  const voiceCount = allVoiceClips(scene).length;

  // Closing the dialog cancels a running export.
  useEffect(() => () => abort.current?.abort(), []);

  const rendering = phase.state === 'rendering';
  // Leaving the page while a video is being made would lose it, so the browser asks first.
  useEffect(() => {
    if (!rendering) return;
    const onLeave = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', onLeave);
    return () => window.removeEventListener('beforeunload', onLeave);
  }, [rendering]);
  useEffect(() => {
    if (rendering) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [rendering, onClose]);

  const doneUrl = phase.state === 'done' ? phase.url : null;
  useEffect(() => () => {
    if (doneUrl) URL.revokeObjectURL(doneUrl);
  }, [doneUrl]);

  const start = async (allowMissing = false, picked?: SaveHandle) => {
    const suggestedName = datedFileName(project, 'mp4');
    // The picker must open straight from the click, before anything else is awaited.
    const handle = picked ?? (await pickFile(suggestedName));
    if (handle === null) return;
    const controller = new AbortController();
    abort.current = controller;
    useEditor.getState().setPlaying(false);
    setPhase({ state: 'rendering', progress: 0, left: '' });
    const began = performance.now();
    const { width, height, compression } = SIZES[sizeIndex];
    const options: ExportOptions = {
      width,
      height,
      compression,
      render: look,
      allowMissing,
      signal: controller.signal,
      onProgress: (progress) => {
        const spent = (performance.now() - began) / 1000;
        // The first frames include loading the world, so wait a little before guessing.
        const left = progress > 0.03 && spent > 2 ? remaining((spent / progress) * (1 - progress)) : '';
        setPhase({ state: 'rendering', progress, left });
      },
    };
    let writable: Awaited<ReturnType<SaveHandle['createWritable']>> | null = null;
    try {
      if (handle) {
        writable = await handle.createWritable();
        await exportVideoTo(project, options, writable);
        await writable.close();
        writable = null;
        const saved = await handle.getFile();
        setPhase({ state: 'done', fileName: handle.name, bytes: saved.size });
        return;
      }
      const file = await exportVideo(project, options);
      const url = URL.createObjectURL(file);
      const link = document.createElement('a');
      link.href = url;
      link.download = suggestedName;
      link.click();
      setPhase({ state: 'done', url, fileName: suggestedName, bytes: file.size });
    } catch (error) {
      // An unfinished file is thrown away; one saved over keeps what it had.
      await writable?.abort().catch(() => {});
      if (controller.signal.aborted) setPhase({ state: 'setup' });
      else if (error instanceof MissingFilesError) setPhase({ state: 'missing', parts: error.parts, handle: handle ?? undefined });
      else setPhase({ state: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && !rendering && onClose()}>
      <div ref={dialogRef} className="modal export" role="dialog" aria-modal="true" aria-label="Export video">
        <header>
          <h3>Export video</h3>
          <button className="icon close" onClick={onClose} disabled={rendering} title="Close" aria-label="Close">
            ×
          </button>
        </header>
        <div className="export-body">
          {!canExportVideo() ? (
            <p className="error">This browser cannot encode video. Please use a current version of Chrome or Edge.</p>
          ) : (
            <>
              <dl className="summary">
                <dt>Length</dt>
                <dd>
                  {formatTime(scene.duration, scene.fps)} at {scene.fps} fps
                </dd>
                <dt>Cameras</dt>
                <dd>
                  {cameras.length === 0
                    ? 'None — the default view will be used. Add a camera to frame your shots.'
                    : `${cameras.length} camera(s), ${shots.length} cut(s)`}
                </dd>
                <dt>Sound</dt>
                <dd>{voiceCount === 0 ? 'No voices — the video will be silent' : `${voiceCount} voice clip(s), mixed`}</dd>
              </dl>
              <label className="inline">
                Size
                <select value={sizeIndex} disabled={rendering} onChange={(e) => setSizeIndex(Number(e.target.value))}>
                  {SIZES.map((s, i) => (
                    <option key={s.label} value={i}>
                      {s.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="inline">
                Look
                <select value={look} disabled={rendering} onChange={(e) => setLook(e.target.value as RenderQuality)}>
                  {LOOKS.map((l) => (
                    <option key={l.value} value={l.value}>
                      {l.label}
                    </option>
                  ))}
                </select>
              </label>
              <p className="hint">
                Exporting draws every frame at full quality, so it takes a while: a smaller size or the Fast look is
                quicker. Keep this tab open while it works.
              </p>

              {phase.state === 'rendering' && (
                <div className="progress">
                  <div className="bar" style={{ width: `${Math.round(phase.progress * 100)}%` }} />
                  <span>
                    Rendering… {Math.round(phase.progress * 100)}%{phase.left && ` · ${phase.left}`}
                  </span>
                </div>
              )}
              {phase.state === 'done' &&
                (phase.url ? (
                  <p className="hint">
                    Saved as <a href={phase.url} download={phase.fileName}>{phase.fileName}</a>, {megabytes(phase.bytes)} (check your
                    Downloads folder).
                  </p>
                ) : (
                  <p className="hint">
                    Saved to {phase.fileName}, {megabytes(phase.bytes)}.
                  </p>
                ))}
              {phase.state === 'missing' && (
                <div className="error" role="alert">
                  <p>Some files could not be loaded, so the video would show without them:</p>
                  <ul>
                    {phase.parts.map((part) => (
                      <li key={part}>{part}</li>
                    ))}
                  </ul>
                  <p>Open the project file again or re-import them to put them back, or export anyway.</p>
                </div>
              )}
              {phase.state === 'error' && <p className="error">Export failed: {phase.message}</p>}

              <div className="button-row end">
                {rendering ? (
                  <button onClick={() => abort.current?.abort()}>Cancel</button>
                ) : phase.state === 'missing' ? (
                  <>
                    <button onClick={() => setPhase({ state: 'setup' })}>Cancel</button>
                    <button className="primary" onClick={() => void start(true, phase.handle)}>
                      Export anyway
                    </button>
                  </>
                ) : (
                  <button className="primary" onClick={() => void start()}>
                    {phase.state === 'done' ? 'Export again' : savePicker() ? 'Export MP4…' : 'Export MP4'}
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
