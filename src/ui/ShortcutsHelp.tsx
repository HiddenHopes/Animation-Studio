import { useEffect } from 'react';
import { useDialogFocus } from './dialogFocus';

/** Every keyboard shortcut, in groups. Keep in step with useShortcuts (hooks.ts) and the viewport. */
const SHORTCUTS: [string, [string, string][]][] = [
  [
    'Playback',
    [
      ['Space', 'Play / pause'],
      ['← / →', 'One frame back / forward'],
      ['Home', 'Back to the start'],
      ['Shift + R', 'Replay from where you last pressed play'],
    ],
  ],
  [
    'Editing',
    [
      ['W / E / R', 'Move / rotate / scale the selection'],
      ['Ctrl + A', 'Select everything'],
      ['Esc', 'Clear the selection'],
      ['Delete', 'Delete the selected clip, shot or objects'],
      ['Ctrl + Z', 'Undo'],
      ['Ctrl + Y  or  Ctrl + Shift + Z', 'Redo'],
    ],
  ],
  [
    'View',
    [
      ['C', 'Switch between the editor view and the camera shot'],
      ['?', 'Show or hide this list'],
    ],
  ],
  [
    'Mouse',
    [
      ['Click', 'Select an object in the view or the scene list'],
      ['Ctrl / ⌘ + click', 'Add to or take from the selection'],
      ['Shift + click', 'Select a range in the scene list'],
      ['Drag in the view', 'Orbit the editor camera (right-drag pans, wheel zooms)'],
      ['Drag ◆ or a clip', 'Move it in time; double-click ◆ deletes it'],
    ],
  ],
];

export function ShortcutsHelp({ onClose }: { onClose: () => void }) {
  const dialogRef = useDialogFocus<HTMLDivElement>();
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div ref={dialogRef} className="modal shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts">
        <header>
          <h3>Keyboard shortcuts</h3>
          <button className="icon close" onClick={onClose} title="Close" aria-label="Close">
            ×
          </button>
        </header>
        <div className="shortcuts-body">
          {SHORTCUTS.map(([group, rows]) => (
            <section key={group}>
              <h4>{group}</h4>
              <table>
                <tbody>
                  {rows.map(([keys, what]) => (
                    <tr key={keys}>
                      <td>
                        <kbd>{keys}</kbd>
                      </td>
                      <td>{what}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Opens or closes the shortcuts list from anywhere (the ? key). */
export const toggleShortcuts = () => window.dispatchEvent(new Event('toggle-shortcuts'));
