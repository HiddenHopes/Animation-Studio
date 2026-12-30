import { useState } from 'react';

const SEEN_KEY = 'animation-studio-welcomed';

/** Asks the toolbar to open the Script window (it owns it). */
export const OPEN_SCRIPT = 'open-script';

function seen(): boolean {
  try {
    return localStorage.getItem(SEEN_KEY) === '1';
  } catch {
    return true;
  }
}

/** A first-visit card: the three steps from an idea to a finished video. */
export function Welcome() {
  const [open, setOpen] = useState(() => !seen());
  if (!open) return null;
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Shown again next time: harmless.
    }
  };
  return (
    <section className="welcome" role="dialog" aria-labelledby="welcome-title">
      <h3 id="welcome-title">Make a cartoon in three steps</h3>
      <ol>
        <li>
          <strong>Write a story.</strong> Type a short script (“Mia: Hello!”), or let the AI write one for you.
        </li>
        <li>
          <strong>Build the scene.</strong> Characters, voices, gestures and cameras are made from the script. Move
          things around or add your own characters, objects and places from the left panel.
        </li>
        <li>
          <strong>Export the video.</strong> Watch it in Shot view first, then press Export video… for an MP4.
        </li>
      </ol>
      <p className="hint">The example scene shows what a finished one looks like. Your work is kept in this browser as you go.</p>
      <div className="button-row end">
        <button onClick={close}>Look around first</button>
        <button
          className="primary"
          autoFocus
          onClick={() => {
            close();
            window.dispatchEvent(new Event(OPEN_SCRIPT));
          }}
        >
          ✎ Write a script
        </button>
      </div>
    </section>
  );
}
