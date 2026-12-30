import { animalForName, getLook } from './engine/characters';
import { modelStatus, subscribeModelStatus } from './engine/modelStatus';
import type { Entity } from './engine/types';
import { rememberModel } from './library';
import { useEditor } from './store';

/**
 * Writes what a loaded model turned out to be onto the characters that use it: the animal it stands
 * in for when it walks on four legs (kept if the user picked one), and where its face is. Script
 * planning, cameras, sounds and story writing read these from the project.
 */
export function syncModelFacts(entities: Entity[]): Entity[] | null {
  let changed = false;
  const next = entities.map((e) => {
    if (e.kind !== 'character' || e.source.type !== 'vrm') return e;
    const status = modelStatus(e.source.assetId);
    if (status?.state !== 'ready' || !status.face) return e;
    const { like, face, ...rest } = e.source;
    const animal = status.body === 'quadruped' ? (like && getLook(like).body === 'quadruped' ? like : animalForName(e.source.fileName)) : undefined;
    if (animal === like && face?.[0] === status.face[0] && face?.[1] === status.face[1]) return e;
    changed = true;
    return { ...e, source: { ...rest, face: status.face, ...(animal ? { like: animal } : {}) } };
  });
  return changed ? next : null;
}

/**
 * Keeps the project in step with models as they load. Statuses are reported while the viewport is
 * building its actors, so the project is only touched afterwards, and only when something changed.
 */
export function startModelSync(): () => void {
  let queued = false;
  return subscribeModelStatus(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => {
      queued = false;
      const s = useEditor.getState();
      const entities = syncModelFacts(s.project.scene.entities);
      if (entities) useEditor.setState({ project: { ...s.project, scene: { ...s.project.scene, entities } } });
      // Every model that loads is kept in My characters, ready for other projects.
      for (const e of entities ?? s.project.scene.entities) {
        if (e.kind !== 'character' || e.source.type !== 'vrm') continue;
        const status = modelStatus(e.source.assetId);
        if (status?.state !== 'ready') continue;
        rememberModel({ assetId: e.source.assetId, fileName: e.source.fileName, body: status.body, ...(e.source.like ? { like: e.source.like } : {}) });
      }
    });
  });
}
