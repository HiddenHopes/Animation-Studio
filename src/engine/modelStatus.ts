/**
 * How imported character models are doing: loading, in use, or refused (and why), by asset id. The
 * viewport's actors report here; the editor's panels show it to the user.
 */
export type ModelStatus =
  | { state: 'loading'; fileName: string }
  | { state: 'ready'; fileName: string; kind: 'vrm' | 'rigged' | 'autoRigged'; body?: 'person' | 'quadruped'; face?: [number, number] }
  | { state: 'failed'; fileName: string; message: string; at: number };

const statuses = new Map<string, ModelStatus>();
const listeners = new Set<() => void>();
let version = 0;

export function setModelStatus(assetId: string, status: ModelStatus) {
  statuses.set(assetId, status);
  version++;
  for (const listener of listeners) listener();
}

export function modelStatus(assetId: string): ModelStatus | undefined {
  return statuses.get(assetId);
}

/** The most recent model that could not be used. */
export function latestModelFailure(): (ModelStatus & { state: 'failed'; assetId: string }) | undefined {
  let latest: (ModelStatus & { state: 'failed'; assetId: string }) | undefined;
  for (const [assetId, s] of statuses) if (s.state === 'failed' && (!latest || s.at > latest.at)) latest = { ...s, assetId };
  return latest;
}

export function subscribeModelStatus(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Changes whenever any status changes. */
export const modelStatusVersion = () => version;
