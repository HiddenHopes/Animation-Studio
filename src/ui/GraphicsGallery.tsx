import { useEffect, useRef } from 'react';
import { GRAPHIC_PRESETS, graphicFromPreset, type GraphicPreset } from '../engine/graphicPresets';
import { drawGraphic } from '../engine/motionGraphics';
import { useEditor } from '../store';

const GROUPS: GraphicPreset['group'][] = ['Text', 'Labels', 'Bubbles', 'Shapes & stickers', 'Data', 'Effects', 'Transitions'];
const THUMB_W = 128;
const THUMB_H = 72;

/** A little picture of a preset as it looks once fully on screen, drawn by the same code as the video. */
function Thumbnail({ preset }: { preset: GraphicPreset }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current!;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = THUMB_W * ratio;
    canvas.height = THUMB_H * ratio;
    const ctx = canvas.getContext('2d')!;
    ctx.scale(ratio, ratio);
    // A simple stand-in for the picture: sky, ground and a figure, so light and dark graphics both show.
    const sky = ctx.createLinearGradient(0, 0, 0, THUMB_H);
    sky.addColorStop(0, '#5d7fb0');
    sky.addColorStop(0.62, '#a9c2dd');
    sky.addColorStop(0.62, '#5f8a4c');
    sky.addColorStop(1, '#45703a');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, THUMB_W, THUMB_H);
    ctx.fillStyle = '#2b2f38';
    ctx.beginPath();
    ctx.arc(THUMB_W * 0.5, THUMB_H * 0.45, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillRect(THUMB_W * 0.5 - 4, THUMB_H * 0.52, 8, 16);
    const g = graphicFromPreset(preset, `thumb-${preset.id}`, 0);
    // Shown at the head of the figure when it follows someone.
    const locate = preset.followsCharacter ? () => [0.5, 0.38] as [number, number] : undefined;
    if (locate) g.follow = 'figure';
    const at = g.kind === 'transition' ? g.duration * 0.38 : g.kind === 'confetti' ? 0.7 : Math.min(g.enterTime + 0.6, g.duration - g.exitTime - 0.01);
    drawGraphic(ctx, g, at, THUMB_W, THUMB_H, locate);
  }, [preset]);
  return <canvas ref={ref} className="graphic-thumb" style={{ width: THUMB_W, height: THUMB_H }} aria-hidden="true" />;
}

/** The motion graphics to add, by group; each goes in at the playhead. `hit` filters them by the Add panel's search. */
export function GraphicsGallery({ hit }: { hit: (...words: string[]) => boolean }) {
  const addGraphic = useEditor((s) => s.addGraphic);
  const groups = GROUPS.map((group) => ({ group, presets: GRAPHIC_PRESETS.filter((p) => p.group === group && hit(p.name, p.group, p.hint, 'graphic', 'motion', 'text')) })).filter(
    (g) => g.presets.length,
  );
  if (!groups.length) return null;
  return (
    <>
      <h2>Motion graphics</h2>
      <p className="hint">Added at the playhead and seen in Shot view. Bubbles, tags and signs follow the selected character.</p>
      {groups.map(({ group, presets }) => (
        <div key={group} className="look-group">
          <span className="muted">{group}</span>
          <div className="graphic-grid">
            {presets.map((p) => (
              <button key={p.id} className="graphic-preset" title={p.hint} onClick={() => addGraphic(p.id)}>
                <Thumbnail preset={p} />
                <span className="label">{p.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </>
  );
}
