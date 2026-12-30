import { useRef, useState } from 'react';
import { prepareVoice } from '../audio/voice';
import type { CharacterEntity } from '../engine/types';
import { useEditor } from '../store';
import { DialogueLibrary } from './DialogueLibrary';
import { NumberInput } from './fields';
import { messageOf, notify } from './notices';

export function VoiceSection({ entity }: { entity: CharacterEntity }) {
  const selectedClip = useEditor((s) => s.selectedClip);
  const { addVoice, updateClip, removeClip, selectClip, setTime } = useEditor.getState();
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [recorder, setRecorder] = useState<MediaRecorder | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const addFile = async (file: Blob, label: string) => {
    setBusy(true);
    try {
      addVoice(entity.id, await prepareVoice(file, label));
    } catch (error) {
      notify(`Could not add the voice “${label}”: ${messageOf(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const toggleRecording = async () => {
    if (recorder) {
      recorder.stop();
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      notify(
        'The microphone could not be used: access was blocked or no microphone was found. To allow it, click the lock or settings icon left of the address bar, set Microphone to Allow, then try again.',
      );
      return;
    }
    const rec = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    rec.ondataavailable = (e) => chunks.push(e.data);
    rec.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      setRecorder(null);
      void addFile(new Blob(chunks, { type: rec.mimeType }), `Recording ${new Date().toLocaleTimeString()}`);
    };
    rec.start();
    setRecorder(rec);
  };

  return (
    <>
      <h2>Voice & dialogue</h2>
      <div className="button-row">
        <button onClick={() => setLibraryOpen(true)} title="Pick a ready-made line or type one; a voice speaks it">
          Dialogue library…
        </button>
        <button onClick={() => fileInput.current?.click()} disabled={busy}>
          Upload…
        </button>
        <button className={recorder ? 'recording' : ''} onClick={() => void toggleRecording()} disabled={busy && !recorder}>
          {recorder ? '■ Stop' : '● Record'}
        </button>
        <input
          ref={fileInput}
          type="file"
          accept="audio/*"
          hidden
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void addFile(file, file.name);
            e.target.value = '';
          }}
        />
      </div>
      {busy && <p className="hint">Working out lip-sync…</p>}

      {entity.voices.length === 0 ? (
        <p className="hint">No voice yet. Lines are added at the playhead.</p>
      ) : (
        <table className="clip-table">
          <thead>
            <tr>
              <th>Line</th>
              <th>Start</th>
              <th>Volume</th>
              <th title="Move the mouth with the voice">Lips</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {[...entity.voices]
              .sort((a, b) => a.start - b.start)
              .map((clip) => {
                const ref = { entityId: entity.id, kind: 'voice' as const, clipId: clip.id };
                return (
                  <tr
                    key={clip.id}
                    className={selectedClip?.clipId === clip.id ? 'selected' : ''}
                    onClick={() => selectClip(ref)}
                  >
                    <td className="clip-name" title={`${clip.label} (double-click to jump here)`} onDoubleClick={() => setTime(clip.start)}>
                      {clip.label}
                    </td>
                    <td>
                      <NumberInput value={clip.start} min={0} onCommit={(start) => updateClip(ref, { start })} />
                    </td>
                    <td>
                      <NumberInput value={clip.volume} min={0} onCommit={(volume) => updateClip(ref, { volume })} />
                    </td>
                    <td>
                      <input
                        type="checkbox"
                        checked={clip.lipSyncEnabled}
                        onChange={(e) => updateClip(ref, { lipSyncEnabled: e.target.checked })}
                      />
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
      )}
      <p className="hint">To fix the mouth by hand, add “Mouth: …” expressions on top, or untick Lips.</p>

      {libraryOpen && <DialogueLibrary entity={entity} onClose={() => setLibraryOpen(false)} />}
    </>
  );
}
