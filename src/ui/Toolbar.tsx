import { Suspense, lazy, useEffect, useRef, useState } from 'react';
import { RENDER_QUALITIES, type RenderQuality } from '../engine/renderPipeline';
import { datedFileName, projectFileBlob, readProjectFile } from '../projectFile';
import { useEditor, type GizmoMode } from '../store';
import { ShortcutsHelp } from './ShortcutsHelp';
import type { SidePanel } from '../App';
import { OPEN_SCRIPT } from './Welcome';
import { useSaveStatus } from '../autosave';
import { dismiss, messageOf, notify } from './notices';

// Loaded when first opened: the video encoder and the story tools are large and not needed to start.
const ExportDialog = lazy(() => import('./ExportDialog').then((m) => ({ default: m.ExportDialog })));
const ScriptDialog = lazy(() => import('./ScriptDialog').then((m) => ({ default: m.ScriptDialog })));

/** Whether the project is kept in this browser, and a warning when it cannot be. */
function SaveState() {
  const status = useSaveStatus();
  if (status.state === 'failed')
    return (
      <span
        className="save-state failed"
        role="alert"
        title={`Changes are no longer kept in this browser because ${status.message}. Press Save to keep the project as a file, then remove imported things you no longer need.`}
      >
        ⚠ Not saved
      </span>
    );
  return (
    <span className="save-state" title="The project is kept in this browser as you work, and comes back when you open the app again. Press Save to keep a copy as a file.">
      {status.state === 'pending' ? 'Saving…' : '✓ Saved'}
    </span>
  );
}

const MODES: { mode: GizmoMode; label: string; key: string }[] = [
  { mode: 'translate', label: 'Move', key: 'W' },
  { mode: 'rotate', label: 'Rotate', key: 'E' },
  { mode: 'scale', label: 'Scale', key: 'R' },
];

/** Saves the project as "<title> - <date>.anim.json", with its voices inside so it plays anywhere. */
async function downloadProject() {
  const { project } = useEditor.getState();
  const busy = notify('Saving the project file…', 'busy', 'file');
  try {
    const url = URL.createObjectURL(await projectFileBlob(project));
    const link = document.createElement('a');
    link.href = url;
    link.download = datedFileName(project, 'anim.json');
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    dismiss(busy);
  } catch (error) {
    notify(`Could not save the project: ${messageOf(error)}`, 'error', 'file');
  }
}

export function Toolbar({ panel, onPanel }: { panel: SidePanel; onPanel(panel: SidePanel): void }) {
  const gizmoMode = useEditor((s) => s.gizmoMode);
  const setGizmoMode = useEditor((s) => s.setGizmoMode);
  const viewMode = useEditor((s) => s.viewMode);
  const setViewMode = useEditor((s) => s.setViewMode);
  const renderQuality = useEditor((s) => s.renderQuality);
  const setRenderQuality = useEditor((s) => s.setRenderQuality);
  const style = useEditor((s) => s.project.scene.style ?? '3d');
  const setStyle = useEditor((s) => s.setStyle);
  const canUndo = useEditor((s) => s.canUndo);
  const canRedo = useEditor((s) => s.canRedo);
  const [exporting, setExporting] = useState(false);
  const [writing, setWriting] = useState(false);
  const [help, setHelp] = useState(false);
  useEffect(() => {
    const toggle = () => setHelp((h) => !h);
    const script = () => setWriting(true);
    window.addEventListener('toggle-shortcuts', toggle);
    window.addEventListener(OPEN_SCRIPT, script);
    return () => {
      window.removeEventListener('toggle-shortcuts', toggle);
      window.removeEventListener(OPEN_SCRIPT, script);
    };
  }, []);
  const fileInput = useRef<HTMLInputElement>(null);

  const openFile = async (file: File | undefined) => {
    if (!file) return;
    const busy = notify(`Opening ${file.name}…`, 'busy', 'file');
    try {
      useEditor.getState().loadProject(await readProjectFile(await file.text()));
      dismiss(busy);
    } catch (error) {
      notify(`Could not open ${file.name}: ${messageOf(error)}`, 'error', 'file');
    }
  };

  const newProject = () => {
    if (confirm('Start a new project? It replaces the one kept in this browser (Undo brings it back until you close the app). Press Save first to keep it as a file.'))
      useEditor.getState().newProject();
  };

  return (
    <header className="toolbar">
      <span className="brand">Animation Studio</span>
      <div className="group panel-toggles">
        <button className={panel === 'add' ? 'active' : ''} aria-pressed={panel === 'add'} onClick={() => onPanel('add')} title="Show the scene list and things to add">
          ☰ Scene
        </button>
        <button className={panel === 'details' ? 'active' : ''} aria-pressed={panel === 'details'} onClick={() => onPanel('details')} title="Show the selected thing's details">
          Details
        </button>
      </div>
      <div className="group">
        <button onClick={newProject}>New</button>
        <button onClick={() => fileInput.current?.click()}>Open…</button>
        <button onClick={() => void downloadProject()} title="Save the project as a file named with its title and today's date. Voices are saved inside it.">
          Save
        </button>
        <input
          ref={fileInput}
          type="file"
          accept=".json"
          hidden
          onChange={(e) => {
            void openFile(e.target.files?.[0]);
            e.target.value = '';
          }}
        />
      </div>
      <div className="group">
        <button disabled={!canUndo} title="Undo the last change (Ctrl+Z)" onClick={() => useEditor.getState().undo()}>
          ↶ Undo
        </button>
        <button disabled={!canRedo} title="Redo what was undone (Ctrl+Y or Ctrl+Shift+Z)" onClick={() => useEditor.getState().redo()}>
          ↷ Redo
        </button>
      </div>
      <div className="group">
        {MODES.map(({ mode, label, key }) => (
          <button
            key={mode}
            className={gizmoMode === mode ? 'active' : ''}
            title={`${label} (${key})`}
            onClick={() => setGizmoMode(mode)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="group" title="How the video is drawn. 2D: flat colours, ink outlines and a flat, side-on stage. Scripts, characters, voices and export work the same in both.">
        <button className={style === '3d' ? 'active' : ''} onClick={() => setStyle('3d')}>
          3D
        </button>
        <button className={style === '2d' ? 'active' : ''} onClick={() => setStyle('2d')}>
          2D
        </button>
      </div>
      <div className="group">
        <button
          className={viewMode === 'editor' ? 'active' : ''}
          title="Free camera for arranging the scene (C to switch)"
          onClick={() => setViewMode('editor')}
        >
          Editor view
        </button>
        <button
          className={viewMode === 'shot' ? 'active' : ''}
          title="See exactly what the finished video shows, cutting between cameras (C to switch)"
          onClick={() => setViewMode('shot')}
        >
          Shot view
        </button>
        <select
          value={renderQuality}
          title="How nicely the view is drawn. High adds soft contact shadows, glow and smooth edges; the exported video is always High."
          onChange={(e) => setRenderQuality(e.target.value as RenderQuality)}
        >
          {RENDER_QUALITIES.map((q) => (
            <option key={q.id} value={q.id}>
              {q.name}
            </option>
          ))}
        </select>
      </div>
      <div className="group push-right">
        <SaveState />
        <button className="primary" onClick={() => setWriting(true)} title="Write the story as a script; the scene is built for you">
          ✎ Script…
        </button>
        <button className="primary" onClick={() => setExporting(true)}>
          Export video…
        </button>
        <button className="help" title="Keyboard shortcuts (?)" aria-label="Keyboard shortcuts" onClick={() => setHelp(true)}>
          ?
        </button>
      </div>
      <Suspense fallback={null}>
        {writing && <ScriptDialog onClose={() => setWriting(false)} />}
        {exporting && <ExportDialog onClose={() => setExporting(false)} />}
      </Suspense>
      {help && <ShortcutsHelp onClose={() => setHelp(false)} />}
    </header>
  );
}
