import { useState, useSyncExternalStore } from 'react';
import { latestModelFailure, modelStatus, modelStatusVersion, subscribeModelStatus } from '../engine/modelStatus';

/** How an imported model is doing, kept up to date. */
export function useModelStatus(assetId: string) {
  useSyncExternalStore(subscribeModelStatus, modelStatusVersion);
  return modelStatus(assetId);
}

/** Tells the user when an imported model can't be used as a character, and why. */
export function ModelNotice() {
  useSyncExternalStore(subscribeModelStatus, modelStatusVersion);
  const [hiddenAt, setHiddenAt] = useState(0);
  const failure = latestModelFailure();
  if (!failure || failure.at <= hiddenAt) return null;
  return (
    <div className="voice-notice" role="alert">
      <span>
        <strong>“{failure.fileName}” can’t be used as a character.</strong> {failure.message} The plain built-in figure is shown in its place.
      </span>
      <button className="icon" title="Hide" aria-label="Hide message" onClick={() => setHiddenAt(failure.at)}>
        ×
      </button>
    </div>
  );
}
