import { useEffect, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { graphicBox, keyedPose, type GraphicBox } from '../engine/motionGraphics';
import { OUTPUT_ASPECT } from '../engine/shots';
import type { Graphic } from '../engine/types';
import { holdUndoStep, releaseUndoStep, useEditor } from '../store';
import { viewportRef } from './Viewport';

/** For measuring text the way the overlay draws it. */
let measurer: CanvasRenderingContext2D | null = null;
const measureContext = () => (measurer ??= document.createElement('canvas').getContext('2d')!);

/** Follows the pointer until it is let go, keeping every change one undo step. */
function drag(e: ReactPointerEvent, key: string, onMove: (ev: PointerEvent) => void) {
  e.preventDefault();
  e.stopPropagation();
  holdUndoStep(key);
  const up = () => {
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerup', up);
    releaseUndoStep();
  };
  window.addEventListener('pointermove', onMove);
  window.addEventListener('pointerup', up);
}

/**
 * Over the shot view: an outline for each motion graphic on screen, to click and drag it, with
 * handles on the selected one to size and turn it (and, for a callout, to aim its pointer).
 */
export function GraphicsLayer({ container }: { container: HTMLElement | null }) {
  const graphics = useEditor((s) => s.project.scene.graphics);
  const time = useEditor((s) => s.time);
  const viewMode = useEditor((s) => s.viewMode);
  const playing = useEditor((s) => s.playing);
  const selectedId = useEditor((s) => s.selectedGraphicId);
  const [size, setSize] = useState<[number, number]>([0, 0]);
  // Characters' heads move with the picture; boxes of graphics that follow them are measured again after it is drawn.
  const [, redraw] = useState(0);

  useEffect(() => {
    if (!container) return;
    const observer = new ResizeObserver(() => setSize([container.clientWidth, container.clientHeight]));
    observer.observe(container);
    return () => observer.disconnect();
  }, [container]);
  useEffect(() => {
    if (!graphics?.some((g) => g.follow)) return;
    const id = requestAnimationFrame(() => redraw((n) => n + 1));
    return () => cancelAnimationFrame(id);
  }, [graphics, time]);

  if (viewMode !== 'shot' || playing || !graphics?.length) return null;
  const [width, height] = size;
  const frameW = Math.min(width, height * OUTPUT_ASPECT);
  const frameH = frameW / OUTPUT_ASPECT;
  if (!frameW || !frameH) return null;
  const left = (width - frameW) / 2;
  const top = (height - frameH) / 2;
  const locate = viewportRef.current?.graphicLocator();
  const ctx = measureContext();
  const boxes = graphics
    .filter((g) => g.kind !== 'transition' && g.kind !== 'backdrop')
    .map((g) => ({ g, box: graphicBox(ctx, g, time, frameW, frameH, locate) }))
    .filter((b): b is { g: Graphic; box: GraphicBox } => !!b.box);

  const { selectGraphic, placeGraphic, updateGraphic } = useEditor.getState();
  const frameRect = () => container!.getBoundingClientRect();

  const startMove = (e: ReactPointerEvent, g: Graphic, box: GraphicBox) => {
    if (e.button !== 0) return;
    selectGraphic(g.id);
    const rect = frameRect();
    const local = Math.min(Math.max(useEditor.getState().time - g.start, 0), g.duration);
    const pose = keyedPose(g, local);
    // Where the graphic was grabbed, relative to its centre, so it doesn't jump to the pointer.
    const grabX = e.clientX - (rect.left + left + box.cx);
    const grabY = e.clientY - (rect.top + top + box.cy);
    const shiftX = pose.x - box.cx / frameW;
    const shiftY = pose.y - box.cy / frameH;
    drag(e, `graphic:${g.id}`, (ev) => {
      const cx = (ev.clientX - grabX - rect.left - left) / frameW;
      const cy = (ev.clientY - grabY - rect.top - top) / frameH;
      placeGraphic(g.id, { x: cx + shiftX, y: cy + shiftY });
    });
  };

  const startScale = (e: ReactPointerEvent, g: Graphic, box: GraphicBox) => {
    const rect = frameRect();
    const cx = rect.left + left + box.cx;
    const cy = rect.top + top + box.cy;
    const from = Math.hypot(e.clientX - cx, e.clientY - cy) || 1;
    const scale = keyedPose(g, Math.min(Math.max(useEditor.getState().time - g.start, 0), g.duration)).scale;
    drag(e, `graphic:${g.id}`, (ev) => placeGraphic(g.id, { scale: Math.max(0.05, (scale * Math.hypot(ev.clientX - cx, ev.clientY - cy)) / from) }));
  };

  const startTurn = (e: ReactPointerEvent, g: Graphic, box: GraphicBox) => {
    const rect = frameRect();
    const cx = rect.left + left + box.cx;
    const cy = rect.top + top + box.cy;
    drag(e, `graphic:${g.id}`, (ev) => {
      let degrees = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
      if (ev.shiftKey) degrees = Math.round(degrees / 15) * 15;
      if (degrees > 180) degrees -= 360;
      placeGraphic(g.id, { rotation: Math.round(degrees * 10) / 10 });
    });
  };

  const startAim = (e: ReactPointerEvent, g: Graphic) => {
    const rect = frameRect();
    drag(e, `graphic:${g.id}`, (ev) =>
      updateGraphic(g.id, { target: [(ev.clientX - rect.left - left) / frameW, (ev.clientY - rect.top - top) / frameH] }),
    );
  };

  return (
    <div className="graphics-layer" style={{ left, top, width: frameW, height: frameH }}>
      {boxes.map(({ g, box }) => {
        const selected = g.id === selectedId;
        return (
          <div
            key={g.id}
            className={`graphic-hit${selected ? ' selected' : ''}`}
            style={{ left: box.cx - box.w / 2, top: box.cy - box.h / 2, width: box.w, height: box.h, transform: `rotate(${box.rotation}rad)` }}
            title={`${g.name}: drag to move${selected ? '; the corner sizes it, the top dot turns it (Shift: steps of 15°)' : ''}`}
            onPointerDown={(e) => startMove(e, g, box)}
          >
            {selected && (
              <>
                <span className="graphic-handle scale" aria-label="Drag to size" onPointerDown={(e) => startScale(e, g, box)} />
                <span className="graphic-handle turn" aria-label="Drag to turn" onPointerDown={(e) => startTurn(e, g, box)} />
              </>
            )}
          </div>
        );
      })}
      {boxes
        .filter(({ g }) => g.id === selectedId && g.kind === 'callout' && !g.follow)
        .map(({ g }) => {
          const [tx, ty] = g.target ?? [0.5, 0.5];
          return (
            <span
              key={`${g.id}-aim`}
              className="graphic-handle aim"
              title="Drag to aim the pointer"
              style={{ left: tx * frameW, top: ty * frameH }}
              onPointerDown={(e) => startAim(e, g)}
            />
          );
        })}
    </div>
  );
}
