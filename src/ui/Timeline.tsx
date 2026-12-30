import { useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { getMotion } from '../engine/motions';
import { shotSpans } from '../engine/shots';
import { formatTime, snapToFrame } from '../engine/time';
import { TRANSFORM_PROPS, type CharacterEntity, type ClipKind, type Entity, type TransformProp } from '../engine/types';
import { holdUndoStep, releaseUndoStep, useEditor } from '../store';
import { EXPRESSION_LABELS } from './labels';
import { NumberInput } from './fields';

const HEIGHT_KEY = 'animation-studio-timeline-height';
const setTimelineHeight = (px: number) => {
  const h = Math.round(Math.min(Math.max(px, 110), window.innerHeight - 240));
  document.documentElement.style.setProperty('--timeline-h', `${h}px`);
  return h;
};
// The height chosen last time.
const saved = Number(localStorage.getItem(HEIGHT_KEY));
if (saved > 0) setTimelineHeight(saved);

/** The divider above the timeline: drag it to give the timeline or the view more room; double-click resets it. */
function ResizeHandle() {
  return (
    <div
      className="tl-resize"
      title="Drag to resize the timeline · double-click to reset"
      onPointerDown={(e) => {
        e.preventDefault();
        const handle = e.currentTarget;
        handle.setPointerCapture(e.pointerId);
        const move = (ev: PointerEvent) => localStorage.setItem(HEIGHT_KEY, String(setTimelineHeight(window.innerHeight - ev.clientY)));
        const up = () => {
          handle.removeEventListener('pointermove', move);
          handle.removeEventListener('pointerup', up);
          window.dispatchEvent(new Event('resize'));
        };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', up);
      }}
      onDoubleClick={() => {
        localStorage.removeItem(HEIGHT_KEY);
        document.documentElement.style.removeProperty('--timeline-h');
        window.dispatchEvent(new Event('resize'));
      }}
    />
  );
}

interface KeyDrag {
  entityId: string;
  props: TransformProp[];
  from: number;
  to: number;
}

type Row =
  | { type: 'keys'; entity: Entity; props: TransformProp[]; label: string; child: boolean }
  | { type: 'clips'; entity: CharacterEntity; kind: ClipKind; label: string };

const PROP_LABELS: Record<TransformProp, string> = { position: 'Position', rotation: 'Rotation', scale: 'Scale' };
const MIN_CLIP_LENGTH = 0.1;
const sameTime = (a: number, b: number) => Math.abs(a - b) < 1e-4;

/** Every distinct key time across the given properties. */
function keyTimes(entity: Entity, props: TransformProp[]): number[] {
  const times: number[] = [];
  for (const prop of props) {
    for (const k of entity.tracks[prop] ?? []) if (!times.some((t) => sameTime(t, k.time))) times.push(k.time);
  }
  return times;
}

function clipsOf(entity: CharacterEntity, kind: ClipKind) {
  switch (kind) {
    case 'voice':
      return entity.voices.map((v) => ({ id: v.id, start: v.start, duration: v.duration, label: v.label }));
    case 'motion':
      return entity.motions.map((m) => ({ ...m, label: getMotion(m.motion)?.name ?? m.motion }));
    case 'expression':
      return entity.expressions.map((x) => ({ ...x, label: EXPRESSION_LABELS[x.expression] }));
  }
}

function rowsFor(entity: Entity, selected: boolean): Row[] {
  const rows: Row[] = [{ type: 'keys', entity, props: TRANSFORM_PROPS, label: entity.name, child: false }];
  if (entity.kind === 'character') {
    rows.push(
      { type: 'clips', entity, kind: 'voice', label: 'Voice' },
      { type: 'clips', entity, kind: 'motion', label: 'Motion' },
      { type: 'clips', entity, kind: 'expression', label: 'Expression' },
    );
  }
  if (selected) {
    for (const prop of TRANSFORM_PROPS) {
      rows.push({ type: 'keys', entity, props: [prop], label: PROP_LABELS[prop], child: true });
    }
  }
  return rows;
}

const rowKey = (row: Row) => `${row.entity.id}-${row.label}`;

/** Listens on window until the pointer is released, so drags keep working outside the element. */
function trackPointer(onMove: (e: PointerEvent) => void, onUp?: () => void) {
  const up = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', up);
    onUp?.();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', up);
}

export function Timeline() {
  const scene = useEditor((s) => s.project.scene);
  const time = useEditor((s) => s.time);
  const playing = useEditor((s) => s.playing);
  const viewMode = useEditor((s) => s.viewMode);
  const autoKey = useEditor((s) => s.autoKey);
  const selectedId = useEditor((s) => s.selectedId);
  const selectedClip = useEditor((s) => s.selectedClip);
  const selectedShotId = useEditor((s) => s.selectedShotId);
  const selectedGraphicId = useEditor((s) => s.selectedGraphicId);
  const graphics = scene.graphics ?? [];
  const lanesRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<KeyDrag | null>(null);
  const { duration, fps } = scene;
  const editor = useEditor.getState;

  const percent = (t: number) => `${(t / duration) * 100}%`;
  const secondsPerPixel = () => duration / lanesRef.current!.getBoundingClientRect().width;

  const timeAt = (clientX: number) => {
    const rect = lanesRef.current!.getBoundingClientRect();
    const t = ((clientX - rect.left) / rect.width) * duration;
    return snapToFrame(Math.min(Math.max(t, 0), duration), fps);
  };

  const startScrub = (e: ReactPointerEvent) => {
    if (e.button !== 0) return;
    editor().setPlaying(false);
    editor().setTime(timeAt(e.clientX));
    trackPointer((ev) => editor().setTime(timeAt(ev.clientX)));
  };

  const startKeyDrag = (e: ReactPointerEvent, entityId: string, props: TransformProp[], keyTime: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    editor().select(entityId);
    editor().setPlaying(false);
    editor().setTime(keyTime);
    let current: KeyDrag = { entityId, props, from: keyTime, to: keyTime };
    setDrag(current);
    trackPointer(
      (ev) => {
        const to = timeAt(ev.clientX);
        if (to === current.to) return;
        current = { ...current, to };
        setDrag(current);
        editor().setTime(to);
      },
      () => {
        setDrag(null);
        if (!sameTime(current.from, current.to)) editor().moveKeys(entityId, props, current.from, current.to);
      },
    );
  };

  const startClipDrag = (
    e: ReactPointerEvent,
    entityId: string,
    kind: ClipKind,
    clip: { id: string; start: number; duration: number },
    mode: 'move' | 'resize',
  ) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    const ref = { entityId, kind, clipId: clip.id };
    editor().selectClip(ref);
    editor().setPlaying(false);
    const x0 = e.clientX;
    const perPixel = secondsPerPixel();
    trackPointer((ev) => {
      const delta = (ev.clientX - x0) * perPixel;
      if (mode === 'move') {
        const start = snapToFrame(Math.min(Math.max(clip.start + delta, 0), duration - 1 / fps), fps);
        editor().updateClip(ref, { start });
      } else {
        editor().updateClip(ref, { duration: Math.max(MIN_CLIP_LENGTH, snapToFrame(clip.duration + delta, fps)) });
      }
    });
  };

  const startShotDrag = (e: ReactPointerEvent, shotId: string, start: number) => {
    e.stopPropagation();
    if (e.button !== 0) return;
    editor().selectShot(shotId);
    editor().setPlaying(false);
    const x0 = e.clientX;
    const perPixel = secondsPerPixel();
    trackPointer((ev) => {
      const next = snapToFrame(Math.min(Math.max(start + (ev.clientX - x0) * perPixel, 0), duration - 1 / fps), fps);
      editor().updateShot(shotId, { start: next });
    });
  };

  /** Moves a graphic along the timeline, or trims its start or end. */
  const startGraphicDrag = (e: ReactPointerEvent, g: { id: string; start: number; duration: number }, mode: 'move' | 'start' | 'end') => {
    e.stopPropagation();
    if (e.button !== 0) return;
    editor().selectGraphic(g.id);
    editor().setPlaying(false);
    const x0 = e.clientX;
    const perPixel = secondsPerPixel();
    const end = g.start + g.duration;
    holdUndoStep(`graphic:${g.id}`);
    trackPointer(
      (ev) => {
        const delta = (ev.clientX - x0) * perPixel;
        if (mode === 'move') {
          const start = snapToFrame(Math.min(Math.max(g.start + delta, 0), duration - 1 / fps), fps);
          editor().updateGraphic(g.id, { start });
        } else if (mode === 'start') {
          const start = snapToFrame(Math.min(Math.max(g.start + delta, 0), end - MIN_CLIP_LENGTH), fps);
          editor().updateGraphic(g.id, { start, duration: end - start });
        } else {
          editor().updateGraphic(g.id, { duration: Math.max(MIN_CLIP_LENGTH, snapToFrame(g.duration + delta, fps)) });
        }
      },
      releaseUndoStep,
    );
  };

  const shownTime = (row: Row & { type: 'keys' }, t: number) =>
    drag && drag.entityId === row.entity.id && sameTime(drag.from, t) && row.props.some((p) => drag.props.includes(p))
      ? drag.to
      : t;

  const rows = scene.entities.flatMap((entity) => rowsFor(entity, entity.id === selectedId));
  const labelStep = duration <= 10 ? 1 : duration <= 60 ? 5 : 10;
  const ticks = Array.from({ length: Math.floor(duration / labelStep) + 1 }, (_, i) => i * labelStep);

  return (
    <section className="timeline">
      <ResizeHandle />
      <div className="tl-controls">
        <button title="Go to start (Home)" onClick={() => editor().setTime(0)}>
          ⏮
        </button>
        <button className="play" title="Play / pause (Space)" onClick={() => editor().setPlaying(!playing)}>
          {playing ? '⏸' : '▶'}
        </button>
        <button
          className="replay"
          title="Play the video from the beginning through its cameras, as it was built (Shift+R)"
          onClick={() => editor().replay()}
        >
          ↻ Replay
        </button>
        <button
          className={`view-toggle ${viewMode === 'shot' ? 'active' : ''}`}
          title={
            viewMode === 'shot'
              ? 'Playing through the scene cameras, as the video will look. Click for the free editor camera (C).'
              : 'Playing from the free editor camera. Click to play through the scene cameras (C).'
          }
          onClick={() => editor().setViewMode(viewMode === 'shot' ? 'editor' : 'shot')}
        >
          {viewMode === 'shot' ? '🎥 Cameras' : '✋ Free view'}
        </button>
        <span className="timecode">
          {formatTime(time, fps)} / {formatTime(duration, fps)}
        </span>
        <label className="inline">
          Length (s)
          <NumberInput value={duration} min={1} max={600} step={1} onCommit={(n) => editor().setDuration(n)} />
        </label>
        <span className="muted">{fps} fps</span>
        <button
          className={`autokey ${autoKey ? 'active' : ''}`}
          title="When on, every change to an object adds a keyframe at the current time"
          onClick={() => editor().setAutoKey(!autoKey)}
        >
          ● Auto-key
        </button>
        <span className="muted hint-inline">Drag ◆ or clips to move · double-click or right-click ◆ to delete · Del removes selected clip</span>
      </div>

      <div className="tl-body">
        <div className="tl-labels">
          <div className="tl-ruler-spacer" />
          <div className="tl-label shots-label" title="Which camera films each part of the video">
            Shots
          </div>
          {scene.narration.length > 0 && (
            <div className="tl-label child" title="Narrator lines from the script (edit the script to change them)">
              Narration
            </div>
          )}
          {graphics.map((g) => (
            <div
              key={g.id}
              className={`tl-label graphic-label ${g.id === selectedGraphicId ? 'selected' : ''}`}
              title="A motion graphic: click to edit it"
              onClick={() => editor().selectGraphic(g.id)}
            >
              ✦ {g.name}
            </div>
          ))}
          {rows.map((row) => {
            const isHeader = row.type === 'keys' && !row.child;
            return (
              <div
                key={rowKey(row)}
                className={`tl-label ${isHeader ? '' : 'child'} ${isHeader && row.entity.id === selectedId ? 'selected' : ''}`}
                onClick={() => editor().select(row.entity.id)}
              >
                {row.label}
              </div>
            );
          })}
        </div>

        <div className="tl-scroll">
          <div className="tl-lanes" ref={lanesRef} onPointerDown={startScrub}>
            <div className="tl-ruler">
              {ticks.map((t) => (
                <span key={t} className="tick" style={{ left: percent(t) }}>
                  {t}s
                </span>
              ))}
            </div>
            <div className="tl-lane shots-lane">
              {shotSpans(scene).map(({ shot, end }) => {
                const name = scene.entities.find((e) => e.id === shot.cameraId)?.name ?? '?';
                return (
                  <div
                    key={shot.id}
                    className={`clip shot ${shot.id === selectedShotId ? 'selected' : ''}`}
                    style={{ left: percent(shot.start), width: percent(end - shot.start) }}
                    title={`${name} from ${formatTime(shot.start, fps)} — drag to move the cut`}
                    onPointerDown={(e) => startShotDrag(e, shot.id, shot.start)}
                  >
                    <span>{name}</span>
                  </div>
                );
              })}
            </div>
            {scene.narration.length > 0 && (
              <div className="tl-lane child">
                {scene.narration.map((clip) => (
                  <div
                    key={clip.id}
                    className="clip voice fixed"
                    style={{ left: percent(clip.start), width: percent(clip.duration) }}
                    title={`Narrator: ${clip.label}`}
                  >
                    <span>{clip.label}</span>
                  </div>
                ))}
              </div>
            )}
            {graphics.map((g) => (
              <div key={g.id} className="tl-lane graphic-lane">
                <div
                  className={`clip graphic ${g.kind === 'transition' ? 'transition' : ''} ${g.id === selectedGraphicId ? 'selected' : ''}`}
                  style={{ left: percent(g.start), width: percent(g.duration) }}
                  title={`${g.name} · ${formatTime(g.start, fps)} for ${g.duration.toFixed(2)}s — drag to move, drag the ends to trim`}
                  onPointerDown={(e) => startGraphicDrag(e, g, 'move')}
                >
                  <div className="clip-handle start" onPointerDown={(e) => startGraphicDrag(e, g, 'start')} />
                  <span>{g.name}</span>
                  {(g.keys ?? []).map((k) => (
                    <span
                      key={k.time}
                      className="diamond small graphic-key"
                      style={{ left: `${(k.time / g.duration) * 100}%` }}
                      title={`Key at ${formatTime(g.start + k.time, fps)}: click to go there; right-click to delete`}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        editor().selectGraphic(g.id);
                        editor().setTime(g.start + k.time);
                      }}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        editor().removeGraphicKey(g.id, k.time);
                      }}
                    />
                  ))}
                  <div className="clip-handle" onPointerDown={(e) => startGraphicDrag(e, g, 'end')} />
                </div>
              </div>
            ))}
            {rows.map((row) =>
              row.type === 'keys' ? (
                <div key={rowKey(row)} className={`tl-lane ${row.child ? 'child' : ''}`}>
                  {keyTimes(row.entity, row.props).map((t) => (
                    <span
                      key={t}
                      className={`diamond ${row.child ? 'small' : ''}`}
                      style={{ left: percent(shownTime(row, t)) }}
                      title={`Key at ${formatTime(t, fps)}: drag to move; double-click or right-click to delete`}
                      onPointerDown={(e) => e.button === 0 && startKeyDrag(e, row.entity.id, row.props, t)}
                      onDoubleClick={() => editor().deleteKeys(row.entity.id, row.props, t)}
                      onContextMenu={(e) => {
                        e.preventDefault();
                        editor().deleteKeys(row.entity.id, row.props, t);
                      }}
                    />
                  ))}
                </div>
              ) : (
                <div key={rowKey(row)} className="tl-lane child">
                  {clipsOf(row.entity, row.kind).map((clip) => (
                    <div
                      key={clip.id}
                      className={`clip ${row.kind} ${selectedClip?.clipId === clip.id ? 'selected' : ''}`}
                      style={{ left: percent(clip.start), width: percent(clip.duration) }}
                      title={`${clip.label} · ${formatTime(clip.start, fps)} for ${clip.duration.toFixed(2)}s`}
                      onPointerDown={(e) => startClipDrag(e, row.entity.id, row.kind, clip, 'move')}
                    >
                      <span>{clip.label}</span>
                      {row.kind !== 'voice' && (
                        <div
                          className="clip-handle"
                          onPointerDown={(e) => startClipDrag(e, row.entity.id, row.kind, clip, 'resize')}
                        />
                      )}
                    </div>
                  ))}
                </div>
              ),
            )}
            <div className="playhead" style={{ left: percent(time) }} />
          </div>
        </div>
      </div>
    </section>
  );
}
