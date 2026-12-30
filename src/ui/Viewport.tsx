import { useEffect, useRef, useState } from 'react';
import { getAsset } from '../assets';
import { activeCameraId } from '../engine/shots';
import { Viewport3D } from '../engine/viewport3d';
import { useEditor, type EditorState } from '../store';
import { onPlacesChange } from '../placeLibrary';
import { GraphicsLayer } from './GraphicsLayer';

/** The mounted viewport, for actions elsewhere that need the editor camera (e.g. "add camera from view"). */
export const viewportRef: { current: Viewport3D | null } = { current: null };

function ShotLabel() {
  const name = useEditor((s) => {
    if (s.viewMode !== 'shot') return null;
    const id = activeCameraId(s.project.scene, s.time);
    return s.project.scene.entities.find((e) => e.id === id)?.name ?? 'Default view (add a camera)';
  });
  return name ? <div className="shot-label">● {name}</div> : null;
}

export function Viewport() {
  const containerRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLDivElement | null>(null);
  useEffect(() => setContainer(containerRef.current), []);

  useEffect(() => {
    const viewport = new Viewport3D(containerRef.current!, {
      onSelect: (id, mode) => useEditor.getState().select(id, mode),
      onSelectMany: (ids, add) => useEditor.getState().selectMany(ids, add),
      onTransformsCommit: (changes) => useEditor.getState().setTransforms(changes),
      loadAsset: getAsset,
    });
    viewportRef.current = viewport;
    // In development, tools can reach the viewport from the browser console.
    if (import.meta.env.DEV) (window as unknown as { viewport: Viewport3D }).viewport = viewport;
    const update = (s: EditorState) =>
      viewport.update({
        scene: s.project.scene,
        time: s.time,
        selectedId: s.selectedId,
        selectedIds: s.selectedIds,
        gizmoMode: s.gizmoMode,
        viewMode: s.viewMode,
        quality: s.renderQuality,
        playing: s.playing,
        test: s.rigTest,
      });
    update(useEditor.getState());
    const unsubscribe = useEditor.subscribe(update);
    // An imported scene that is edited (spots, size) is shown again.
    const stopPlaces = onPlacesChange(() => update(useEditor.getState()));
    return () => {
      unsubscribe();
      stopPlaces();
      viewportRef.current = null;
      viewport.dispose();
    };
  }, []);

  return (
    <div className="viewport" ref={containerRef}>
      <ShotLabel />
      <GraphicsLayer container={container} />
    </div>
  );
}
