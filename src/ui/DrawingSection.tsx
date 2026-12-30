import { useEffect, useRef, useState, type ReactNode } from 'react';
import { getAsset } from '../assets';
import { CHARACTER_LOOKS } from '../engine/characters';
import { pictureOf, type Drawing } from '../engine/images2d';
import { BONES, JOINTS, JOINT_NAMES, type Joint, type Point, type Rig2D } from '../engine/rig2d';
import { libraryModel, setLikeness, updateDrawing, useLibrary } from '../library';
import { updateObject, useObjects } from '../objectLibrary';
import { NumberInput } from './fields';
import { messageOf, notify } from './notices';
import { cutOutStored, rigFor } from './pictureImport';

/** The picture of a drawing, as a URL for an <img>, while it is shown. */
function usePictureUrl(assetId: string): string | null {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let made: string | null = null;
    let live = true;
    void getAsset(assetId).then((blob) => {
      if (!blob || !live) return;
      made = URL.createObjectURL(blob);
      setUrl(made);
    });
    return () => {
      live = false;
      if (made) URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [assetId]);
  return url;
}

/**
 * The drawing itself, with its mouth marked; clicking the picture moves the mouth there. The picture is
 * shown on a checkerboard so its see-through parts can be told apart.
 */
function DrawingPreview({
  assetId,
  drawing,
  onMouth,
  tall = 220,
  children,
}: {
  assetId: string;
  drawing: Drawing;
  onMouth?: (mouth: [number, number] | undefined) => void;
  tall?: number;
  children?: ReactNode;
}) {
  const url = usePictureUrl(assetId);
  if (!url) return null;
  return (
    <div className="drawing-preview">
      <div className="drawing-frame" style={{ aspectRatio: `${drawing.width} / ${drawing.height}`, width: `min(100%, ${Math.round((tall * drawing.width) / drawing.height)}px)` }}>
        <img
          src={url}
          alt=""
          draggable={false}
          style={{ cursor: onMouth ? 'crosshair' : 'default' }}
          onClick={(e) => {
            if (!onMouth) return;
            const box = e.currentTarget.getBoundingClientRect();
            const round = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
            onMouth([round((e.clientX - box.left) / box.width), round((e.clientY - box.top) / box.height)]);
          }}
        />
        {children}
        {drawing.mouth && <span className="mouth-mark" style={{ left: `${drawing.mouth[0] * 100}%`, top: `${drawing.mouth[1] * 100}%` }} />}
      </div>
      {onMouth && (
        <p className="hint">
          {drawing.mouth ? 'The red dot is its mouth: it opens there when the character talks. Click the picture to move it.' : 'Click its mouth in the picture so it moves its mouth when it talks.'}
          {drawing.mouth && (
            <>
              {' '}
              <button className="link" onClick={() => onMouth(undefined)}>
                No talking mouth
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

function FacingField({ value, onChange }: { value: Drawing['facing']; onChange: (facing: Drawing['facing']) => void }) {
  return (
    <div className="field" title="Which way the drawing faces as drawn. It is flipped to face the way it walks; a front view never is.">
      <label>Drawn facing</label>
      <select value={value} onChange={(e) => onChange(e.target.value as Drawing['facing'])}>
        <option value="right">Right →</option>
        <option value="left">← Left</option>
        <option value="front">The front</option>
      </select>
    </div>
  );
}

const SIDE_COLOUR = (j: Joint) => (j.endsWith('A') ? '#4c8bf5' : j.endsWith('B') ? '#f3a712' : '#ffffff');

/**
 * The skeleton over the picture: bones as lines, joints as dots to drag into place. The joint being
 * dragged moves at once; the drawing is changed when it is let go.
 */
function SkeletonOverlay({ rig, onChange }: { rig: Rig2D; onChange(rig: Rig2D): void }) {
  const [dragging, setDragging] = useState<{ joint: Joint; at: Point } | null>(null);
  const frame = useRef<HTMLDivElement>(null);
  const at = (j: Joint): Point => (dragging?.joint === j ? dragging.at : rig.joints[j]);
  const pointFrom = (e: React.PointerEvent): Point => {
    const box = frame.current!.getBoundingClientRect();
    const clamp = (n: number) => Math.round(Math.min(1, Math.max(0, n)) * 1000) / 1000;
    return [clamp((e.clientX - box.left) / box.width), clamp((e.clientY - box.top) / box.height)];
  };
  const nudge = (joint: Joint, dx: number, dy: number) => {
    const [x, y] = rig.joints[joint];
    onChange({ ...rig, joints: { ...rig.joints, [joint]: [Math.min(1, Math.max(0, x + dx)), Math.min(1, Math.max(0, y + dy))] } });
  };
  return (
    <div ref={frame} className="skeleton">
      <svg viewBox="0 0 1 1" preserveAspectRatio="none">
      {BONES.map((b) => (
        <line
          key={`${b.from}-${b.to}`}
          x1={at(b.from)[0]}
          y1={at(b.from)[1]}
          x2={at(b.to)[0]}
          y2={at(b.to)[1]}
          stroke={SIDE_COLOUR(b.to)}
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      </svg>
      {JOINTS.map((j) => (
        <span
          key={j}
          className="joint"
          style={{ left: `${at(j)[0] * 100}%`, top: `${at(j)[1] * 100}%`, background: SIDE_COLOUR(j) }}
          title={JOINT_NAMES[j]}
          tabIndex={0}
          role="slider"
          aria-label={`${JOINT_NAMES[j]}: drag, or use the arrow keys`}
          aria-valuetext={`${Math.round(at(j)[0] * 100)}% across, ${Math.round(at(j)[1] * 100)}% down`}
          onPointerDown={(e) => {
            e.stopPropagation();
            e.preventDefault();
            (e.target as Element).setPointerCapture(e.pointerId);
            setDragging({ joint: j, at: pointFrom(e) });
          }}
          onPointerMove={(e) => dragging?.joint === j && setDragging({ joint: j, at: pointFrom(e) })}
          onPointerUp={() => {
            if (dragging?.joint !== j) return;
            onChange({ ...rig, joints: { ...rig.joints, [j]: dragging.at } });
            setDragging(null);
          }}
          onKeyDown={(e) => {
            const step = e.shiftKey ? 0.02 : 0.005;
            const move = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
            if (!move) return;
            e.preventDefault();
            e.stopPropagation();
            nudge(j, move[0], move[1]);
          }}
        />
      ))}
    </div>
  );
}

/** Reads a stored picture as an image, for guessing its skeleton. */
async function storedPicture(assetId: string): Promise<HTMLImageElement> {
  const file = await getAsset(assetId);
  if (!file) throw new Error('the picture is not stored in this browser');
  return pictureOf(file);
}

/** A drawn character: which way it was drawn, how tall it is, what it is (for sounds), its skeleton and its mouth. */
export function DrawnCharacterSection({ assetId }: { assetId: string }) {
  useLibrary();
  const model = libraryModel(assetId);
  if (!model?.drawing) return <p className="hint">This drawn character is not in My characters on this PC. Open the project file it came in to bring it back.</p>;
  const drawing = model.drawing;
  const animals = CHARACTER_LOOKS.filter((l) => l.group === 'Animals');
  return (
    <>
      <h2>
        Drawing <span className="muted">· {model.fileName}</span>
      </h2>
      <FacingField value={drawing.facing} onChange={(facing) => updateDrawing(assetId, { facing })} />
      <div className="field" title="How tall the drawn character stands, in metres. A grown-up is about 1.7 m, a child 1.2 m, a cat 0.3 m.">
        <label>Height (m)</label>
        <NumberInput value={drawing.size} min={0.05} max={30} step={0.05} onCommit={(size) => updateDrawing(assetId, { size })} />
      </div>
      <div className="field" title="A person talks; an animal makes its animal's sounds when animals don't talk, and the AI writes it as one">
        <label>Is a</label>
        <select value={model.like ?? ''} onChange={(e) => setLikeness(assetId, e.target.value || undefined)}>
          <option value="">Person</option>
          {animals.map((l) => (
            <option key={l.id} value={l.id}>
              {l.name}
            </option>
          ))}
        </select>
      </div>
      <SkeletonControls assetId={assetId} drawing={drawing} />
      <DrawingPreview assetId={assetId} drawing={drawing} tall={drawing.rig && !drawing.rig.off ? 320 : 220} onMouth={(mouth) => updateDrawing(assetId, { mouth })}>
        {drawing.rig && !drawing.rig.off && <SkeletonOverlay rig={drawing.rig} onChange={(rig) => updateDrawing(assetId, { rig })} />}
      </DrawingPreview>
      {drawing.rig && !drawing.rig.off && (
        <p className="hint">
          Drag the dots onto the joints: <span style={{ color: '#4c8bf5' }}>blue</span> for the limbs on the picture’s left,{' '}
          <span style={{ color: '#f3a712' }}>orange</span> for the right, white for the head, neck and hips. Each dot names itself when you point at it.
        </p>
      )}
      <p className="hint">Changes apply to this character in every project.</p>
    </>
  );
}

/** Turning the skeleton on and off, guessing it again, and clearing a plain background. */
function SkeletonControls({ assetId, drawing }: { assetId: string; drawing: Drawing }) {
  const [busy, setBusy] = useState(false);
  const rig = drawing.rig;
  const on = !!rig && !rig.off;
  const guess = async () => {
    setBusy(true);
    try {
      updateDrawing(assetId, { rig: rigFor(await storedPicture(assetId)) });
    } catch (error) {
      notify(`Could not place the joints: ${messageOf(error)}`);
    } finally {
      setBusy(false);
    }
  };
  const clearPaper = async () => {
    setBusy(true);
    try {
      const file = await getAsset(assetId);
      if (!file) throw new Error('the picture is not stored in this browser');
      const done = await cutOutStored(assetId, file);
      if (!done) notify('This picture has no plain background to remove: it is already see-through, or its edges are not one colour.', 'info');
      else updateDrawing(assetId, { bounds: done.bounds, ...(rig ? {} : { rig: rigFor(done.image) }) });
    } catch (error) {
      notify(`Could not remove the background: ${messageOf(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <label className="check" title="Bend the arms, legs and head with the motions (walking, waving, sitting). Off: the drawing moves as one piece.">
        <input
          type="checkbox"
          checked={on}
          disabled={busy}
          onChange={(e) => (rig ? updateDrawing(assetId, { rig: { ...rig, off: !e.target.checked } }) : void guess())}
        />
        Bend arms, legs and head
      </label>
      <div className="button-row">
        {on && (
          <button disabled={busy} onClick={() => void guess()} title="Place every joint again from the drawing's shape">
            Guess the joints again
          </button>
        )}
        <button disabled={busy} onClick={() => void clearPaper()} title="For a drawing on white paper or a plain colour: make that background see-through">
          Remove plain background
        </button>
      </div>
    </>
  );
}

/** A drawn object: its size and the way it was drawn. */
export function DrawnObjectSection({ assetId }: { assetId: string }) {
  const object = useObjects().find((o) => o.assetId === assetId);
  if (!object) return <p className="hint">This drawn object is not in My objects on this PC. Open the project file it came in to bring it back.</p>;
  const set = (patch: Partial<Drawing>) => updateObject(assetId, (o) => ({ ...o, drawing: { ...o.drawing, ...patch } }));
  return (
    <>
      <h2>
        Drawing <span className="muted">· {object.fileName}</span>
      </h2>
      <div className="field" title="How tall the object is, in metres: a cup is 0.1 m, a chair 0.9 m, a tree 5 m.">
        <label>Height (m)</label>
        <NumberInput value={object.drawing.size} min={0.02} max={50} step={0.05} onCommit={(size) => set({ size })} />
      </div>
      <DrawingPreview assetId={assetId} drawing={object.drawing} />
    </>
  );
}
