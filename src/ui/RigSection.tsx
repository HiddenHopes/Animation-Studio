import { Suspense, lazy, useEffect, useState } from 'react';
import { getLook, lookIdOf } from '../engine/characters';
import { useModelStatus } from './ModelNotice';
import { testMotions } from '../engine/rigTest';
import type { CharacterEntity } from '../engine/types';
import { setLibraryRig } from '../library';
import { useEditor } from '../store';

const RigEditor = lazy(() => import('./RigEditor').then((m) => ({ default: m.RigEditor })));

/**
 * Trying moves on a character to see how its skeleton bends, and for a model the app rigged itself,
 * the way into fixing that skeleton. A drawn character's joints are fixed with the dots on its picture.
 */
export function RigSection({ entity, drawn }: { entity: CharacterEntity; drawn: boolean }) {
  const test = useEditor((s) => (s.rigTest?.entityId === entity.id ? s.rigTest : null));
  const setRigTest = useEditor((s) => s.setRigTest);
  const setModelRig = useEditor((s) => s.setModelRig);
  const assetId = entity.source.type === 'vrm' ? entity.source.assetId : undefined;
  const status = useModelStatus(assetId ?? '');
  const [editing, setEditing] = useState(false);

  // The test belongs to this character: it ends when another is selected or this panel closes.
  useEffect(() => () => {
    const s = useEditor.getState();
    if (s.rigTest?.entityId === entity.id) s.setRigTest(null);
  }, [entity.id]);

  const body = status?.state === 'ready' ? (status.body ?? 'person') : (getLook(lookIdOf(entity)).body ?? 'person');
  const autoRigged = status?.state === 'ready' && status.kind === 'autoRigged';
  const fixed = entity.source.type === 'vrm' && !!entity.source.rig;
  const play = (motion: string) => setRigTest({ entityId: entity.id, motion, bones: test?.bones ?? !drawn, since: performance.now() });

  return (
    <>
      <h2>Test moves</h2>
      <p className="hint">
        Try a move to see how {drawn ? 'the drawing' : 'the body'} bends. It loops here in the view and is not added to the timeline.
      </p>
      <div className="test-moves" role="group" aria-label="Moves to try">
        {testMotions(body).map((m) => (
          <button key={m.id} className={test?.motion === m.id ? 'active' : ''} aria-pressed={test?.motion === m.id} onClick={() => play(m.id)}>
            {m.name}
          </button>
        ))}
      </div>
      <div className="test-controls">
        <button disabled={!test} onClick={() => setRigTest(null)}>
          ■ Stop
        </button>
        {!drawn && (
          <label className="check">
            <input type="checkbox" checked={test?.bones ?? false} disabled={!test} onChange={(e) => test && setRigTest({ ...test, bones: e.target.checked })} />
            Show bones
          </label>
        )}
      </div>
      {drawn && test && <p className="hint">Drag a coloured dot on the picture above to move a joint; the move keeps playing, so you see the change at once.</p>}
      {autoRigged && assetId && (
        <>
          <p className="hint">
            {fixed ? 'You have adjusted this skeleton.' : 'The app placed this skeleton itself.'} If an elbow, knee or the neck bends in the wrong place,
            or one part drags another along, fix the joints.
          </p>
          <div className="test-controls">
            <button onClick={() => setEditing(true)}>🦴 Fix the skeleton…</button>
            {fixed && (
              <button
                title="Forget your changes and use the skeleton the app placed"
                onClick={() => {
                  setModelRig(assetId, undefined);
                  setLibraryRig(assetId, undefined);
                }}
              >
                Use the app’s skeleton
              </button>
            )}
          </div>
        </>
      )}
      {editing && entity.source.type === 'vrm' && (
        <Suspense fallback={null}>
          <RigEditor entity={entity} source={entity.source} onClose={() => setEditing(false)} />
        </Suspense>
      )}
    </>
  );
}
