import { useRef, useState } from 'react';
import { putAsset } from '../assets';
import { evaluateTransform } from '../engine/evaluate';
import { analysePlace, resizePlace } from '../engine/placeAnalysis';
import { keepPlaceModel, readPlaceModel } from '../engine/placeModel';
import type { Vec3 } from '../engine/types';
import { PLACE_PREFIX, type ImportedPlace, type WorldSpot } from '../engine/worlds';
import { nameFromFile } from '../library';
import { forgetPlace, rememberPlace, updatePlace, usePlaces } from '../placeLibrary';
import { useEditor } from '../store';
import { DraftInput, NumberInput } from './fields';
import { PICTURE_TYPES, importPicture, isPicture, nameFromPicture } from './pictureImport';

/** What importing found, in words: "Found 4 spots (sofa, table, door, window) and 9 things to walk round." */
export function placeSummary(place: ImportedPlace): string {
  if (place.picture) return `A background picture${place.spots.length ? ` with ${place.spots.length} spot${place.spots.length === 1 ? '' : 's'}` : ''}.`;
  const spots = place.spots.length ? `${place.spots.length} spot${place.spots.length === 1 ? '' : 's'} (${place.spots.map((s) => s.id).join(', ')})` : 'no spots';
  return `Found ${spots} and ${place.blocks.length} thing${place.blocks.length === 1 ? '' : 's'} to walk round${place.indoor ? ', indoors' : ''}.`;
}

/** "My places" in the Add tab: the user's imported scenes, and the button to import one. */
export function MyPlaces({ query }: { query: string }) {
  const places = usePlaces();
  const input = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<{ text: string; error?: boolean } | null>(null);
  const shown = places.filter((p) => !query || [p.name, p.fileName, ...p.keywords, 'place', 'scene'].some((w) => w.toLowerCase().includes(query)));
  const use = (place: ImportedPlace) => useEditor.getState().setSetting({ world: place.id });

  const importScene = async (file: File | undefined) => {
    if (!file) return;
    setStatus({ text: `Reading ${file.name}…` });
    try {
      if (isPicture(file)) {
        // A painted background: the horizon a bit above the middle, a grown-up at the front 40% as tall as the picture.
        const picture = await importPicture(file);
        const name = nameFromPicture(file.name);
        const place: ImportedPlace = {
          id: `${PLACE_PREFIX}${picture.assetId}`,
          assetId: picture.assetId,
          fileName: file.name,
          name,
          keywords: [],
          indoor: false,
          scale: 1,
          offset: [0, 0, 0],
          spots: [],
          blocks: [],
          picture: { width: picture.width, height: picture.height, horizon: 0.45, person: 0.4 },
        };
        rememberPlace(place);
        use(place);
        setStatus({ text: `${name}: set its horizon and how big a person looks under Scene → Setting, so characters stand on the painted ground.` });
        return;
      }
      const model = await readPlaceModel(file);
      const assetId = await putAsset(file);
      keepPlaceModel(assetId, model);
      const place: ImportedPlace = { id: `${PLACE_PREFIX}${assetId}`, assetId, fileName: file.name, ...analysePlace(model, nameFromFile(file.name)) };
      rememberPlace(place);
      use(place);
      setStatus({ text: `${place.name}: ${placeSummary(place)} Check its spots under Scene → Setting.` });
    } catch (error) {
      setStatus({ text: `Could not read ${file.name}: ${error instanceof Error ? error.message : error}`, error: true });
    }
  };

  if (query && !shown.length) return null;
  return (
    <>
      <h2>Places</h2>
      <div className="add-grid">
        {shown.map((p) => (
          <span key={p.id} className="mine">
            <button title={`Show ${p.name} from the playhead on. ${placeSummary(p)}`} onClick={() => use(p)}>
              <span className="swatch" style={{ background: p.picture ? '#e0a8d0' : p.indoor ? '#b58b63' : '#6fae4f' }} />
              <span className="label">{p.name}</span>
            </button>
            <button
              className="icon forget"
              title={`Take ${p.name} off this list`} aria-label={`Take ${p.name} off this list`}
              onClick={() => confirm(`Remove “${p.name}” from My places? Projects that use it show the plain studio until it is imported again.`) && forgetPlace(p.id)}
            >
              ×
            </button>
          </span>
        ))}
        {!query && (
          <button
            className="import"
            title={
              'Import a scene: a 3D model (.glb or .gltf) of a room, a street, a garden, whose parts named like furniture ("Sofa", "Door") ' +
              'become spots characters go to; or a 2D background picture (.png, .jpg, .webp, .svg) that characters walk about in. ' +
              'Scripts and AI stories can then use it by name.'
            }
            onClick={() => input.current?.click()}
          >
            + Import scene…
          </button>
        )}
      </div>
      {status && <p className={status.error ? 'hint error' : 'hint'}>{status.text}</p>}
      <input
        ref={input}
        type="file"
        accept={`.glb,.gltf,${PICTURE_TYPES}`}
        hidden
        onChange={(e) => {
          void importScene(e.target.files?.[0]);
          e.target.value = '';
        }}
      />
    </>
  );
}

const round = (n: number) => Math.round(n * 100) / 100;

/** Where the selected object stands and which way it faces, for placing a spot there. */
function selectedStand(): { position: Vec3; facing: number; name: string } | undefined {
  const { project, selectedId, time } = useEditor.getState();
  const entity = project.scene.entities.find((e) => e.id === selectedId);
  if (!entity || entity.kind === 'camera') return undefined;
  const { position, rotation } = evaluateTransform(entity, time);
  return { position: [round(position[0]), 0, round(position[2])], facing: Math.round(rotation[1]), name: entity.name };
}

/** A spot name not used yet in the place. */
function freeName(place: ImportedPlace, wanted: string, except?: WorldSpot): string {
  const base = wanted.trim().toLowerCase().replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim() || 'spot';
  const taken = new Set(place.spots.filter((s) => s !== except).map((s) => s.id));
  if (!taken.has(base)) return base;
  for (const word of ['second', 'third', 'fourth', 'fifth', 'other']) if (!taken.has(`${word} ${base}`)) return `${word} ${base}`;
  return `${base} ${'x'.repeat(taken.size)}`;
}

/**
 * What the app knows about the imported scene being shown, to check and correct: its name and the
 * words that pick it, indoors or out, its size, and its spots. A spot is moved by standing a
 * character (or any object) where it should be and pressing "Here".
 */
export function PlaceEditor({ place }: { place: ImportedPlace }) {
  useEditor((s) => s.selectedId);
  const selected = selectedStand();
  const change = (f: (p: ImportedPlace) => ImportedPlace) => updatePlace(place.id, f);
  const setSpot = (spot: WorldSpot, patch: Partial<WorldSpot>) =>
    change((p) => ({ ...p, spots: p.spots.map((s) => (s.id === spot.id ? { ...s, ...patch } : s)) }));
  const step = 10 ** Math.floor(Math.log10(place.scale)) / 10;
  const needsSelection = 'Select a character or object standing where the spot should be';

  return (
    <div className="place-editor">
      <h2>
        Imported place <span className="muted">· {place.fileName}</span>
      </h2>
      <div className="field">
        <label>Name</label>
        <DraftInput value={place.name} onCommit={(name) => name.trim() && change((p) => ({ ...p, name: name.trim() }))} />
      </div>
      <div className="field" title='Words in a script&apos;s Scene line that pick this place, besides its name, e.g. "my room, bedroom"'>
        <label>Words</label>
        <DraftInput
          value={place.keywords.join(', ')}
          onCommit={(text) => change((p) => ({ ...p, keywords: [...new Set(text.split(',').map((w) => w.trim().toLowerCase()).filter(Boolean))] }))}
        />
      </div>
      <div className="field">
        <label title="Indoors there is no rain, snow or wind">Indoors</label>
        <input type="checkbox" checked={place.indoor} onChange={(e) => change((p) => ({ ...p, indoor: e.target.checked }))} />
      </div>
      {place.picture ? (
        <PictureFields place={{ ...place, picture: place.picture }} />
      ) : (
        <div className="field" title="How big the model is shown; its spots and obstacles grow and shrink with it. A door should be about 2 m tall.">
          <label>Size ×</label>
          <NumberInput value={place.scale} min={step} step={step} onCommit={(scale) => change((p) => resizePlace(p, scale))} />
        </div>
      )}

      <h3>
        Spots <span className="muted">· where characters stand, sit and go</span>
      </h3>
      {place.spots.length === 0 && <p className="hint">No spots found. Stand a character where one should be, then press “+ Spot here”.</p>}
      <table className="spot-table">
        <tbody>
          {place.spots.map((spot) => (
            <tr key={spot.id}>
              <td>
                <DraftInput value={spot.id} onCommit={(name) => setSpot(spot, { id: freeName(place, name, spot), aliases: [] })} />
              </td>
              <td title="Characters can sit here">
                <label className="inline">
                  <input type="checkbox" checked={!!spot.seat} onChange={(e) => setSpot(spot, { seat: e.target.checked || undefined })} />
                  seat
                </label>
              </td>
              <td>
                <button
                  disabled={!selected}
                  title={selected ? `Move the spot to where ${selected.name} stands, facing the same way` : needsSelection}
                  onClick={() => selected && setSpot(spot, { position: selected.position, facing: selected.facing })}
                >
                  Here
                </button>
              </td>
              <td>
                <button className="icon" title="Remove this spot" aria-label="Remove this spot" onClick={() => change((p) => ({ ...p, spots: p.spots.filter((s) => s.id !== spot.id) }))}>
                  ×
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="add-grid">
        <button
          disabled={!selected}
          title={selected ? `Add a spot where ${selected.name} stands, facing the same way` : needsSelection}
          onClick={() =>
            selected &&
            change((p) => ({ ...p, spots: [...p.spots, { id: freeName(p, 'spot'), aliases: [], position: selected.position, facing: selected.facing }] }))
          }
        >
          + Spot here
        </button>
        {!place.picture && <button
          disabled={!place.blocks.length}
          title="Characters walk round solid things found in the model. Clear them if they get in the way."
          onClick={() => confirm(`Forget the ${place.blocks.length} things characters walk round?`) && change((p) => ({ ...p, blocks: [] }))}
        >
          Clear {place.blocks.length} obstacles
        </button>}
      </div>
    </div>
  );
}

/**
 * How a background picture's camera is matched: where its horizon (eye level) is, and how tall a
 * grown-up standing at the bottom edge looks. Characters then stand on the painted ground.
 */
function PictureFields({ place }: { place: ImportedPlace & { picture: NonNullable<ImportedPlace['picture']> } }) {
  const set = (patch: Partial<NonNullable<ImportedPlace['picture']>>) =>
    updatePlace(place.id, (p) => (p.picture ? { ...p, picture: { ...p.picture, ...patch } } : p));
  const pct = (n: number) => Math.round(n * 1000) / 10;
  return (
    <>
      <div className="field" title="Where eye level is in the picture, from the top: where the floor or ground would meet the sky far away. Characters further back stand closer to it.">
        <label>Horizon %</label>
        <NumberInput value={pct(place.picture.horizon)} min={2} max={95} step={1} onCommit={(v) => set({ horizon: v / 100 })} />
      </div>
      <div className="field" title="How tall a grown-up standing at the very front (bottom edge) looks, as a percentage of the picture's height. Smaller makes the place look bigger.">
        <label>Person %</label>
        <NumberInput value={pct(place.picture.person)} min={2} max={150} step={1} onCommit={(v) => set({ person: v / 100 })} />
      </div>
      <p className="hint">Characters stand on the ground in front of the painting. Spots work as in any place: stand a character there and press “+ Spot here”.</p>
    </>
  );
}
