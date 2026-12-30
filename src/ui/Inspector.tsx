import { useState } from 'react';
import { CHARACTER_LOOKS, FOUR_LEGGED_LOOKS, getLook, lookIdOf as lookOf } from '../engine/characters';
import type { WalkTarget } from '../engine/movement';
import { getWorld } from '../engine/worlds';
import { settingAt } from '../engine/setting';
import { evaluateTransform } from '../engine/evaluate';
import { keyAt } from '../engine/keyframes';
import { MOTIONS, MOTION_CATEGORIES, getMotion } from '../engine/motions';
import { formatTime } from '../engine/time';
import {
  EXPRESSIONS,
  HUMAN_BONES,
  TRANSFORM_PROPS,
  type CameraEntity,
  type CharacterEntity,
  type ClipKind,
  type Entity,
  type Expression,
  type HumanBone,
  type PrimitiveEntity,
  type TransformProp,
  type Vec3,
} from '../engine/types';
import { useEditor, type ClipPatch } from '../store';
import { DraftInput, NumberInput } from './fields';
import { EXPRESSION_LABELS, boneLabel } from './labels';
import { ClipEditor } from './ClipEditor';
import { OutfitSection } from './OutfitSection';
import { useModelStatus } from './ModelNotice';
import { VoiceSection } from './VoiceSection';
import { DrawnCharacterSection, DrawnObjectSection } from './DrawingSection';
import { RigSection } from './RigSection';
import { GraphicInspector } from './GraphicInspector';
import { imageAssetOf } from '../engine/sprite2d';

const PROP_LABELS: Record<TransformProp, string> = { position: 'Position', rotation: 'Rotation°', scale: 'Scale' };
/** One step of each transform field: 10 cm, 5 degrees, a tenth of the size. */
const PROP_STEPS: Record<TransformProp, number> = { position: 0.1, rotation: 5, scale: 0.1 };

function TransformRow({ entity, prop, value, time }: { entity: Entity; prop: TransformProp; value: Vec3; time: number }) {
  const { setTransform, toggleKey } = useEditor.getState();
  const keys = entity.tracks[prop];
  const keyed = Boolean(keyAt(keys, time));
  const animated = Boolean(keys?.length);

  const commitAxis = (axis: number, n: number) => {
    const next = [...value] as Vec3;
    next[axis] = n;
    setTransform(entity.id, prop, next);
  };

  return (
    <div className="prop-row">
      <button
        className={`key-btn ${keyed ? 'keyed' : animated ? 'animated' : ''}`}
        title={keyed ? 'Remove keyframe at this time' : 'Add keyframe at this time'}
        onClick={() => toggleKey(entity.id, prop)}
      >
        {keyed ? '◆' : '◇'}
      </button>
      <label>{PROP_LABELS[prop]}</label>
      {value.map((v, axis) => (
        <NumberInput key={axis} value={v} step={PROP_STEPS[prop]} min={prop === 'scale' ? 0.01 : undefined} onCommit={(n) => commitAxis(axis, n)} />
      ))}
    </div>
  );
}

function AttachSection({ entity }: { entity: PrimitiveEntity }) {
  const entities = useEditor((s) => s.project.scene.entities);
  const characters = entities.filter((e) => e.kind === 'character');
  const attach = useEditor((s) => s.attach);
  const target = entity.attachTo;

  return (
    <>
      <h2>Attach to character</h2>
      <div className="field">
        <label>Character</label>
        <select
          value={target?.entityId ?? ''}
          onChange={(e) =>
            attach(entity.id, e.target.value ? { entityId: e.target.value, bone: target?.bone ?? 'rightHand' } : undefined)
          }
        >
          <option value="">Nothing (free in scene)</option>
          {characters.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </div>
      {target && (
        <div className="field">
          <label>Body part</label>
          <select value={target.bone} onChange={(e) => attach(entity.id, { ...target, bone: e.target.value as HumanBone })}>
            {HUMAN_BONES.map((b) => (
              <option key={b} value={b}>
                {boneLabel(b)}
              </option>
            ))}
          </select>
        </div>
      )}
      <p className="hint">
        The object follows that body part. Attaching resets its position and rotation; pair it with a pose such as
        “Hold object” or “Sit down”.
      </p>
    </>
  );
}

interface ClipRow {
  id: string;
  label: string;
  start: number;
  duration: number;
  amount: number;
}

function ClipTable({ entity, kind, rows }: { entity: CharacterEntity; kind: ClipKind; rows: ClipRow[] }) {
  const selectedClip = useEditor((s) => s.selectedClip);
  const { updateClip, removeClip, selectClip, setTime } = useEditor.getState();
  const amountKey = kind === 'motion' ? 'speed' : 'weight';

  if (rows.length === 0) return <p className="hint">None yet.</p>;
  return (
    <table className="clip-table">
      <thead>
        <tr>
          <th />
          <th>Start</th>
          <th>Length</th>
          <th>{kind === 'motion' ? 'Speed' : 'Strength'}</th>
          <th />
        </tr>
      </thead>
      <tbody>
        {[...rows]
          .sort((a, b) => a.start - b.start)
          .map((row) => {
            const ref = { entityId: entity.id, kind, clipId: row.id };
            const patch = (p: ClipPatch) => updateClip(ref, p);
            return (
              <tr
                key={row.id}
                className={selectedClip?.clipId === row.id ? 'selected' : ''}
                onClick={() => selectClip(ref)}
              >
                <td className="clip-name" title="Jump to start" onDoubleClick={() => setTime(row.start)}>
                  {row.label}
                </td>
                <td>
                  <NumberInput value={row.start} min={0} onCommit={(start) => patch({ start })} />
                </td>
                <td>
                  <NumberInput value={row.duration} min={0.1} onCommit={(duration) => patch({ duration })} />
                </td>
                <td>
                  <NumberInput value={row.amount} min={0} onCommit={(n) => patch({ [amountKey]: n })} />
                </td>
                <td>
                  <button
                    className="icon"
                    title="Remove" aria-label="Remove"
                    onClick={(e) => {
                      e.stopPropagation();
                      removeClip(ref);
                    }}
                  >
                    ×
                  </button>
                </td>
              </tr>
            );
          })}
      </tbody>
    </table>
  );
}

/** Walk or run to someone, something or a spot of the world, starting at the playhead. */
function MoveSection({ entity }: { entity: CharacterEntity }) {
  const entities = useEditor((s) => s.project.scene.entities);
  const worldId = useEditor((s) => settingAt(s.project.scene, s.time).world);
  const walkTo = useEditor((s) => s.walkTo);
  const [target, setTarget] = useState('');
  const world = getWorld(worldId);
  const others = entities.filter((e) => e.id !== entity.id && e.kind !== 'camera');
  const parsed = (): WalkTarget | null => {
    const [kind, id] = target.split(':');
    return kind === 'spot' || kind === 'entity' ? { kind, id } : null;
  };
  const go = (run: boolean) => {
    const t = parsed();
    if (t) walkTo(entity.id, t, run);
  };

  return (
    <>
      <h2>Move</h2>
      <div className="move-row">
        <select value={target} onChange={(e) => setTarget(e.target.value)}>
          <option value="">Go to…</option>
          {others.length > 0 && (
            <optgroup label="In the scene">
              {others.map((e) => (
                <option key={e.id} value={`entity:${e.id}`}>
                  {e.name}
                </option>
              ))}
            </optgroup>
          )}
          {world.spots.length > 0 && (
            <optgroup label={world.name}>
              {world.spots.map((s) => (
                <option key={s.id} value={`spot:${s.id}`}>
                  {s.id.charAt(0).toUpperCase() + s.id.slice(1)}
                </option>
              ))}
            </optgroup>
          )}
        </select>
        <button disabled={!target} onClick={() => go(false)} title="Walk there from the playhead">
          Walk
        </button>
        <button disabled={!target} onClick={() => go(true)} title="Run there from the playhead">
          Run
        </button>
      </div>
      <p className="hint">Starts at the playhead, turns on arrival to face the target, and moves the playhead to the end.</p>
    </>
  );
}

function CharacterSections({ entity }: { entity: CharacterEntity }) {
  const { addMotion, addExpression } = useEditor.getState();

  return (
    <>
      <MoveSection entity={entity} />
      <VoiceSection entity={entity} />

      <h2>Body motion</h2>
      <select
        className="add-select"
        value=""
        onChange={(e) => e.target.value && addMotion(entity.id, e.target.value)}
      >
        <option value="">+ Add motion at playhead…</option>
        {MOTION_CATEGORIES.map((category) => (
          <optgroup key={category} label={category}>
            {MOTIONS.filter((m) => m.category === category).map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <ClipTable
        entity={entity}
        kind="motion"
        rows={entity.motions.map((m) => ({
          id: m.id,
          label: getMotion(m.motion)?.name ?? m.motion,
          start: m.start,
          duration: m.duration,
          amount: m.speed,
        }))}
      />

      <h2>Face expression</h2>
      <select
        className="add-select"
        value=""
        onChange={(e) => e.target.value && addExpression(entity.id, e.target.value as Expression)}
      >
        <option value="">+ Add expression at playhead…</option>
        {EXPRESSIONS.map((x) => (
          <option key={x} value={x}>
            {EXPRESSION_LABELS[x]}
          </option>
        ))}
      </select>
      <ClipTable
        entity={entity}
        kind="expression"
        rows={entity.expressions.map((x) => ({
          id: x.id,
          label: EXPRESSION_LABELS[x.expression],
          start: x.start,
          duration: x.duration,
          amount: x.weight,
        }))}
      />
      <p className="hint">Clips blend into each other. Drag them on the timeline to move; drag the right edge to resize.</p>
    </>
  );
}

function CameraSection({ entity }: { entity: CameraEntity }) {
  const shots = useEditor((s) => s.project.scene.shots);
  const fps = useEditor((s) => s.project.scene.fps);
  const selectedShotId = useEditor((s) => s.selectedShotId);
  const { patchEntity, addShot, removeShot, selectShot, setTime, setViewMode } = useEditor.getState();
  const mine = shots.filter((s) => s.cameraId === entity.id).sort((a, b) => a.start - b.start);

  return (
    <>
      <h2>Lens</h2>
      <div className="field">
        <label title="Smaller = zoomed in (telephoto), larger = wide angle">Field of view°</label>
        <NumberInput value={entity.fov} min={5} max={120} step={1} onCommit={(fov) => patchEntity(entity.id, { fov })} />
      </div>

      <h2>Shots</h2>
      <div className="button-row">
        <button className="primary" onClick={() => addShot(entity.id)} title="From the playhead on, the video is filmed by this camera">
          Cut to this camera here
        </button>
        <button onClick={() => setViewMode('shot')}>Shot view</button>
      </div>
      {mine.length === 0 ? (
        <p className="hint">This camera is not used in any shot yet.</p>
      ) : (
        <ul className="shot-list">
          {mine.map((shot) => (
            <li
              key={shot.id}
              className={shot.id === selectedShotId ? 'selected' : ''}
              onClick={() => {
                selectShot(shot.id);
                setTime(shot.start);
              }}
            >
              Cut at {formatTime(shot.start, fps)}
              <button
                className="icon"
                title="Remove this cut" aria-label="Remove this cut"
                onClick={(e) => {
                  e.stopPropagation();
                  removeShot(shot.id);
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="hint">
        Tip: frame the shot in Editor view, then use “Camera from current view”. Animate the camera with keyframes
        for pans and dolly moves.
      </p>
    </>
  );
}

/** An imported model: how it's doing, and which animal it is when it walks on four legs. */
function ModelFileSection({ id, source }: { id: string; source: { assetId: string; fileName: string; like?: string } }) {
  const status = useModelStatus(source.assetId);
  const actAs = (like: string) =>
    useEditor.setState((s) => ({
      project: {
        ...s.project,
        scene: {
          ...s.project.scene,
          entities: s.project.scene.entities.map((e) => (e.id === id && e.kind === 'character' && e.source.type === 'vrm' ? { ...e, source: { ...e.source, like } } : e)),
        },
      },
    }));
  return (
    <>
      <div className="field">
        <label>Model</label>
        <span className="muted">{source.fileName}</span>
      </div>
      {status?.state === 'loading' && <p className="hint">Loading the model…</p>}
      {status?.state === 'failed' && <p className="error">This model can’t be used: {status.message}</p>}
      {status?.state === 'ready' && status.kind === 'autoRigged' && status.body === 'quadruped' && (
        <p className="hint">This model came without a skeleton. It stands on four legs, so the app rigged it as an animal: it walks, sits, wags and sniffs like the built-in animals.</p>
      )}
      {status?.state === 'ready' && status.body === 'quadruped' && (
        <div className="field">
          <label title="Which animal it is in scripts and stories: the sound it makes when animals don't talk, and how the AI writes it">Animal</label>
          <select value={source.like ?? 'dog'} onChange={(e) => actAs(e.target.value)}>
            {FOUR_LEGGED_LOOKS().map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {status?.state === 'ready' && status.kind === 'autoRigged' && status.body !== 'quadruped' && (
        <p className="hint">This model came without a skeleton, so the app gave it one. Moves may look a bit stiff, especially around the shoulders and hips.</p>
      )}
    </>
  );
}

export function Inspector() {
  const graphic = useEditor((s) => (s.selectedGraphicId ? s.project.scene.graphics?.find((g) => g.id === s.selectedGraphicId) : undefined));
  if (graphic) {
    return (
      <aside className="panel inspector">
        <GraphicInspector graphic={graphic} />
      </aside>
    );
  }
  return <EntityInspector />;
}

function EntityInspector() {
  const entity = useEditor((s) => s.project.scene.entities.find((e) => e.id === s.selectedId));
  const time = useEditor((s) => s.time);
  const patchEntity = useEditor((s) => s.patchEntity);
  const setLook = useEditor((s) => s.setLook);
  const alsoSelected = useEditor((s) => s.selectedIds.length - 1);

  if (!entity) {
    return (
      <aside className="panel inspector">
        <p className="hint">Select an object, character or camera to edit it.</p>
      </aside>
    );
  }

  const current = evaluateTransform(entity, time);
  // A 2D drawing the user imported: a character's look, or an object's prop.
  const drawn = entity.kind === 'character' ? imageAssetOf(entity.source.type === 'look' ? entity.source.look : undefined) : entity.kind === 'primitive' ? imageAssetOf(entity.prop) : undefined;
  const heading = { character: 'Character', camera: 'Camera', primitive: 'Object' }[entity.kind];
  return (
    <aside className="panel inspector">
      {entity.kind === 'character' && <ClipEditor entity={entity} />}
      <h2>{heading}</h2>
      {alsoSelected > 0 && (
        <p className="hint">
          {alsoSelected + 1} objects selected. Editing shows this one; dragging the handles in the view moves them all, and Delete removes them all.
        </p>
      )}
      <div className="field">
        <label>Name</label>
        <DraftInput value={entity.name} onCommit={(name) => name.trim() && patchEntity(entity.id, { name: name.trim() })} />
      </div>
      {entity.kind === 'character' && entity.source.type !== 'vrm' && !drawn && (
        <div className="field">
          <label>Look</label>
          <select value={lookOf(entity)} onChange={(e) => setLook(entity.id, e.target.value)}>
            {CHARACTER_LOOKS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.group === 'Basic' ? l.name : `${l.name} (${l.group === 'People' ? 'person' : l.group === 'Dinosaurs' ? 'dinosaur' : l.group === 'Fantasy' ? 'fantasy' : 'animal'})`}
              </option>
            ))}
          </select>
        </div>
      )}
      {entity.kind === 'character' && entity.source.type === 'vrm' ? (
        <ModelFileSection id={entity.id} source={entity.source} />
      ) : drawn ? (
        entity.kind === 'character' ? <DrawnCharacterSection assetId={drawn} /> : <DrawnObjectSection assetId={drawn} />
      ) : entity.kind !== 'camera' ? (
        <div className="field">
          <label>{entity.kind === 'character' ? 'Main color' : 'Color'}</label>
          <input type="color" value={entity.color} onChange={(e) => patchEntity(entity.id, { color: e.target.value })} />
        </div>
      ) : null}
      {entity.kind === 'character' && entity.source.type !== 'mannequin' && <RigSection entity={entity} drawn={!!drawn} />}

      <h2>Transform{entity.kind === 'primitive' && entity.attachTo ? ' (relative to body part)' : ''}</h2>
      <div className="axis-header">
        <span />
        <span />
        <span>X</span>
        <span>Y</span>
        <span>Z</span>
      </div>
      {TRANSFORM_PROPS.map((prop) => (
        <TransformRow key={prop} entity={entity} prop={prop} value={current[prop]} time={time} />
      ))}
      <p className="hint">◆ keyframe here · blue ◇ animated · edits add keyframes while Auto-key is on.</p>

      {entity.kind === 'character' && !drawn && entity.source.type === 'look' && getLook(lookOf(entity)).group === 'People' && <OutfitSection entity={entity} />}
      {entity.kind === 'character' && <CharacterSections entity={entity} />}
      {entity.kind === 'primitive' && <AttachSection entity={entity} />}
      {entity.kind === 'camera' && <CameraSection entity={entity} />}
    </aside>
  );
}
