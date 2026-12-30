import { GraphicsGallery } from './GraphicsGallery';
import { GRAPHIC_PRESETS } from '../engine/graphicPresets';
import { useRef, useState } from 'react';
import { putAsset } from '../assets';
import { forgetModel, nameFromFile, rememberModel, renameModel, useLibrary } from '../library';
import { CHARACTER_LOOKS, type CharacterLook } from '../engine/characters';
import type { PrimitiveShape } from '../engine/types';
import { DEFAULT_LEVELS } from '../audio/soundtrack';
import { LIGHTS, MUSICS, WEATHERS, WINDS, isOutdoors, settingAt, settingIndexAt } from '../engine/setting';
import type { Setting, SoundLevels } from '../engine/types';
import { allProps } from '../engine/props';
import { IMAGE_LOOK } from '../engine/sprite2d';
import { forgetObject, rememberObject, useObjects, updateObject } from '../objectLibrary';
import { PICTURE_TYPES, importPicture, isPicture, nameFromPicture, newCharacterDrawing, newDrawing } from './pictureImport';
import { allWorlds, getWorld } from '../engine/worlds';
import { usePlaces } from '../placeLibrary';
import { MyPlaces, PlaceEditor } from './PlacesUI';
import { formatTime } from '../engine/time';
import { useEditor } from '../store';
import { boneLabel } from './labels';
import { viewportRef } from './Viewport';
import { dismiss, messageOf, notify } from './notices';

const SHAPES: { shape: PrimitiveShape; label: string }[] = [
  { shape: 'box', label: 'Box' },
  { shape: 'sphere', label: 'Sphere' },
  { shape: 'cylinder', label: 'Cylinder' },
  { shape: 'cone', label: 'Cone' },
];

const GROUPS: CharacterLook['group'][] = ['People', 'Animals', 'Fantasy', 'Dinosaurs'];

type Tab = 'scene' | 'add';
const TAB_KEY = 'animation-studio-left-tab';

/** The left panel: the scene (its setting and everything in it), or the things that can be added. */
export function Outliner() {
  const [tab, setTabState] = useState<Tab>(() => (localStorage.getItem(TAB_KEY) === 'add' ? 'add' : 'scene'));
  const count = useEditor((s) => s.project.scene.entities.length);
  const setTab = (t: Tab) => {
    setTabState(t);
    localStorage.setItem(TAB_KEY, t);
  };
  return (
    <aside className="panel outliner">
      <div className="tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'scene'} className={tab === 'scene' ? 'active' : ''} onClick={() => setTab('scene')}>
          Scene <span className="muted">{count}</span>
        </button>
        <button role="tab" aria-selected={tab === 'add'} className={tab === 'add' ? 'active' : ''} onClick={() => setTab('add')}>
          + Add
        </button>
      </div>
      {tab === 'scene' ? (
        <>
          <SceneList />
          <SettingSection />
        </>
      ) : (
        <AddSection />
      )}
    </aside>
  );
}

/** Everything in the scene: click to select, with select-all and delete. */
function SceneList() {
  const entities = useEditor((s) => s.project.scene.entities);
  const selectedId = useEditor((s) => s.selectedId);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { select, selectAll, removeSelected, removeEntity } = useEditor.getState();
  const nameOf = (id: string) => entities.find((e) => e.id === id)?.name ?? '?';
  return (
    <>
      <h2>In the scene</h2>
      <div className="list-actions">
        <button title="Select every object (Ctrl+A)" onClick={selectAll} disabled={!entities.length}>
          Select all
        </button>
        <button title="Clear the selection (Esc)" onClick={() => select(null)} disabled={!selectedIds.length}>
          None
        </button>
        <button title="Delete the selected objects (Delete)" onClick={removeSelected} disabled={!selectedIds.length}>
          Delete{selectedIds.length > 1 ? ` ${selectedIds.length}` : ''}
        </button>
      </div>
      <ul
        className="entity-list"
        role="listbox"
        aria-multiselectable="true"
        aria-label="In the scene"
        title="Click to select; Ctrl/⌘-click to add or remove; Shift-click to select a range"
      >
        {entities.map((e) => (
          <li
            key={e.id}
            className={e.id === selectedId ? 'selected' : selectedIds.includes(e.id) ? 'selected also' : ''}
            role="option"
            tabIndex={0}
            aria-selected={selectedIds.includes(e.id) || e.id === selectedId}
            onClick={(event) => select(e.id, event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'range' : 'only')}
            onKeyDown={(event) => {
              if (event.target !== event.currentTarget) return;
              if (event.key === 'Enter' || event.key === ' ') {
                event.preventDefault();
                event.stopPropagation();
                select(e.id, event.ctrlKey || event.metaKey ? 'toggle' : event.shiftKey ? 'range' : 'only');
              } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                event.preventDefault();
                event.stopPropagation();
                const row = event.key === 'ArrowDown' ? event.currentTarget.nextElementSibling : event.currentTarget.previousElementSibling;
                (row as HTMLElement | null)?.focus();
              }
            }}
          >
            <span className={`swatch ${e.kind}`} style={{ background: e.kind === 'camera' ? undefined : e.color }} />
            <span className="name">
              {e.name}
              {e.kind === 'primitive' && e.attachTo && (
                <span className="muted">
                  {' '}
                  → {nameOf(e.attachTo.entityId)}, {boneLabel(e.attachTo.bone).toLowerCase()}
                </span>
              )}
            </span>
            <button
              className="icon"
              title="Delete" aria-label="Delete"
              onClick={(event) => {
                event.stopPropagation();
                removeEntity(e.id);
              }}
            >
              ×
            </button>
          </li>
        ))}
        {entities.length === 0 && <li className="hint">The scene is empty. Open “+ Add” to put characters and objects in it, or write a script.</li>}
      </ul>
    </>
  );
}

/** Characters (yours first), a camera, objects and shapes, all found with one search box. */
function AddSection() {
  const { addPrimitive, addProp, addCharacter, addCamera } = useEditor.getState();
  const library = useLibrary();
  const modelInput = useRef<HTMLInputElement>(null);
  const [search, setSearch] = useState('');
  const [renaming, setRenaming] = useState<string | null>(null);
  const q = search.trim().toLowerCase();
  const hit = (...words: string[]) => !q || words.some((w) => w.toLowerCase().includes(q));

  const objects = useObjects();
  const objectInput = useRef<HTMLInputElement>(null);
  const [renamingObject, setRenamingObject] = useState<string | null>(null);

  const importModel = async (file: File | undefined) => {
    if (!file) return;
    const busy = notify(`Importing ${file.name}…`, 'busy');
    try {
      if (isPicture(file)) {
        // A drawn character: it stands 1.6 m tall and faces right until the user says otherwise.
        const picture = await importPicture(file, true);
        const name = nameFromPicture(file.name);
        rememberModel({ assetId: picture.assetId, fileName: file.name, name, body: 'person', drawing: newCharacterDrawing(picture, 1.6) });
        addCharacter({ type: 'look', look: `${IMAGE_LOOK}${picture.assetId}` }, name);
        return;
      }
      const assetId = await putAsset(file);
      rememberModel({ assetId, fileName: file.name });
      addCharacter({ type: 'vrm', assetId, fileName: file.name }, nameFromFile(file.name));
    } catch (error) {
      notify(`Could not import ${file.name}: ${messageOf(error)}`);
    } finally {
      dismiss(busy);
    }
  };

  const mine = library.filter((m) => hit(m.name, m.fileName, m.like ?? '', m.body === 'quadruped' ? 'animal' : 'person'));
  const groups = GROUPS.map((group) => ({ group, looks: CHARACTER_LOOKS.filter((l) => l.group === group && hit(l.name, group, ...l.keywords)) })).filter((g) => g.looks.length);
  const mineObjects = objects.filter((o) => hit(o.name, o.fileName, 'object', 'drawing'));
  const drawnIds = new Set(objects.map((o) => `${IMAGE_LOOK}${o.assetId}`));
  const props = allProps().filter((p) => !drawnIds.has(p.id) && hit(p.name, ...p.words));

  const importObject = async (file: File | undefined) => {
    if (!file) return;
    const busy = notify(`Importing ${file.name}…`, 'busy');
    try {
      const picture = await importPicture(file, true);
      rememberObject({ assetId: picture.assetId, name: nameFromPicture(file.name), fileName: file.name, drawing: newDrawing(picture, 0.4) });
      addProp(`${IMAGE_LOOK}${picture.assetId}`);
    } catch (error) {
      notify(`Could not import ${file.name}: ${messageOf(error)}`);
    } finally {
      dismiss(busy);
    }
  };
  const shapes = SHAPES.filter((x) => hit(x.label, 'shape'));
  const mannequin = hit('mannequin', 'robot');
  const camera = hit('camera');
  const places = usePlaces().filter((p) => [p.name, p.fileName, ...p.keywords, 'place', 'scene'].some((w) => hit(w)));
  const nothing = !mine.length && !mineObjects.length && !groups.length && !props.length && !shapes.length && !mannequin && !camera && !places.length;

  return (
    <>
      <input
        className="add-search"
        type="search"
        placeholder="Search characters, objects, places…"
        aria-label="Search characters, objects and places"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <h2>Characters</h2>
      <div className="look-group">
        <span className="muted">My characters</span>
        <div className="add-grid">
          {mine.map((m) =>
            renaming === m.assetId ? (
              <input
                key={m.assetId}
                className="rename"
                autoFocus
                defaultValue={m.name}
                onBlur={(e) => {
                  renameModel(m.assetId, e.target.value);
                  setRenaming(null);
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                  if (e.key === 'Escape') setRenaming(null);
                }}
              />
            ) : (
              <span key={m.assetId} className="mine">
                <button
                  title={`Add ${m.name} (${m.fileName}${m.like ? `, a ${m.like}` : ''}) to the scene.`}
                  onClick={() =>
                    m.drawing
                      ? addCharacter({ type: 'look', look: `${IMAGE_LOOK}${m.assetId}` }, m.name)
                      : addCharacter({ type: 'vrm', assetId: m.assetId, fileName: m.fileName, ...(m.like ? { like: m.like } : {}), ...(m.rig ? { rig: m.rig } : {}) }, m.name)
                  }
                  onDoubleClick={() => setRenaming(m.assetId)}
                >
                  <span className="swatch" style={{ background: m.drawing ? '#e0a8d0' : m.body === 'quadruped' ? '#c9893f' : '#6fa3c9' }} />
                  <span className="label">{m.name}</span>
                </button>
                <button className="icon forget" title={`Rename ${m.name}`} aria-label={`Rename ${m.name}`} onClick={() => setRenaming(m.assetId)}>
                  ✎
                </button>
                <button
                  className="icon forget"
                  title={`Take ${m.name} off this list (characters already in projects keep it)`} aria-label={`Take ${m.name} off this list (characters already in projects keep it)`}
                  onClick={() => confirm(`Remove “${m.name}” from My characters? Projects that use it keep it.`) && forgetModel(m.assetId)}
                >
                  ×
                </button>
              </span>
            ),
          )}
          {!q && (
            <button
              className="import"
              title={
                'Import a character from this PC. A 3D model (.glb, .gltf or .vrm): a person standing up, or an animal on four legs; ' +
                'one without a skeleton gets one automatically. Or a 2D drawing (.png, .webp, .jpg, .svg) of a whole character on a see-through ' +
                'background, seen from the side or front: it walks, talks and acts in your scripts. It is kept in My characters for every project.'
              }
              onClick={() => modelInput.current?.click()}
            >
              + Import character…
            </button>
          )}
          <input
            ref={modelInput}
            type="file"
            accept={`.vrm,.glb,.gltf,${PICTURE_TYPES}`}
            hidden
            onChange={(e) => {
              void importModel(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>
        {!library.length && !q && <p className="hint">Characters you import (3D models or 2D drawings) are kept here, ready for any project.</p>}
      </div>
      {groups.map(({ group, looks }) => (
        <div key={group} className="look-group">
          <span className="muted">{group}</span>
          <div className="add-grid">
            {looks.map((look) => (
              <button key={look.id} title={look.description} onClick={() => addCharacter({ type: 'look', look: look.id })}>
                <span className="swatch" style={{ background: look.color }} />
                <span className="label">{look.name}</span>
              </button>
            ))}
          </div>
        </div>
      ))}
      {mannequin && (
        <div className="add-grid">
          <button title="A plain jointed figure: a robot or a stand-in" onClick={() => addCharacter({ type: 'mannequin' })}>
            <span className="label">Mannequin</span>
          </button>
        </div>
      )}

      {camera && (
        <>
          <h2>Camera</h2>
          <button
            className="wide"
            title="Places a film camera where the editor view is looking from"
            onClick={() => {
              const view = viewportRef.current?.editorView();
              if (view) addCamera(view);
            }}
          >
            Camera from current view
          </button>
        </>
      )}

      {(props.length > 0 || shapes.length > 0 || mineObjects.length > 0 || !q) && <h2>Objects</h2>}
      {(mineObjects.length > 0 || !q) && (
        <div className="look-group">
          <span className="muted">My objects</span>
          <div className="add-grid">
            {mineObjects.map((o) =>
              renamingObject === o.assetId ? (
                <input
                  key={o.assetId}
                  className="rename"
                  autoFocus
                  defaultValue={o.name}
                  onBlur={(e) => {
                    const name = e.target.value.trim();
                    if (name) updateObject(o.assetId, (x) => ({ ...x, name }));
                    setRenamingObject(null);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                    if (e.key === 'Escape') setRenamingObject(null);
                  }}
                />
              ) : (
                <span key={o.assetId} className="mine">
                  <button
                    title={`Add ${o.name} (${o.fileName}) to the scene. Scripts can name it ("picks up the ${o.name.toLowerCase()}").`}
                    onClick={() => addProp(`${IMAGE_LOOK}${o.assetId}`)}
                    onDoubleClick={() => setRenamingObject(o.assetId)}
                  >
                    <span className="swatch" style={{ background: '#e0a8d0' }} />
                    <span className="label">{o.name}</span>
                  </button>
                  <button className="icon forget" title={`Rename ${o.name}`} aria-label={`Rename ${o.name}`} onClick={() => setRenamingObject(o.assetId)}>
                    ✎
                  </button>
                  <button
                    className="icon forget"
                    title={`Take ${o.name} off this list (objects already in projects keep it)`} aria-label={`Take ${o.name} off this list (objects already in projects keep it)`}
                    onClick={() => confirm(`Remove “${o.name}” from My objects?`) && forgetObject(o.assetId)}
                  >
                    ×
                  </button>
                </span>
              ),
            )}
            {!q && (
              <button
                className="import"
                title="Import an object you drew or downloaded (.png, .webp, .jpg, .svg), best on a see-through background: a cake, a ball, a lamp. Scripts can name it, and characters can pick it up and carry it."
                onClick={() => objectInput.current?.click()}
              >
                + Import object…
              </button>
            )}
            <input
              ref={objectInput}
              type="file"
              accept={PICTURE_TYPES}
              hidden
              onChange={(e) => {
                void importObject(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
          </div>
        </div>
      )}
      {props.length > 0 && (
        <div className="add-grid look-group" title="Adds the object in the middle of the scene; move it with the gizmo, or let characters pick it up in a script">
          {props.map((p) => (
            <button key={p.id} onClick={() => addProp(p.id)}>
              <span className="swatch" style={{ background: p.color }} />
              <span className="label">{p.name}</span>
            </button>
          ))}
        </div>
      )}
      {shapes.length > 0 && (
        <div className="look-group">
          <span className="muted">Plain shapes</span>
          <div className="add-grid">
            {shapes.map(({ shape, label }) => (
              <button key={shape} onClick={() => addPrimitive(shape)}>
                <span className="label">{label}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      <MyPlaces query={q} />
      <GraphicsGallery hit={hit} />
      {nothing && !GRAPHIC_PRESETS.some((p) => hit(p.name, p.group, p.hint, 'graphic', 'motion', 'text')) && <p className="hint">Nothing called “{search.trim()}”. Try another word, or import a model.</p>}
    </>
  );
}

/** World, time of day, weather and wind of the scene at the playhead; scenes can be added and removed. */
function SettingSection() {
  const scene = useEditor((s) => s.project.scene);
  const time = useEditor((s) => s.time);
  const { setSetting, setSoundLevels, addSceneChange, removeSceneChange } = useEditor.getState();
  const levels = { ...DEFAULT_LEVELS, ...scene.levels };
  const setting = settingAt(scene, time);
  const changes = [...(scene.changes ?? [])].sort((a, b) => a.start - b.start);
  const index = settingIndexAt(scene, time);
  const current = index > 0 ? changes[index - 1] : undefined;
  const outdoors = isOutdoors(setting.world);
  usePlaces();
  const place = getWorld(setting.world).place;
  const choose = <K extends keyof Setting>(key: K, value: Setting[K]) => setSetting({ [key]: value } as Partial<Setting>);

  return (
    <>
      <h2>
        Scene setting
        {changes.length > 0 && (
          <span className="muted">
            {' '}
            · scene {index + 1} of {changes.length + 1}
            {current && `, from ${formatTime(current.start, scene.fps)}`}
          </span>
        )}
      </h2>
      <div className="setting-grid">
        <label>
          World
          <select value={setting.world} onChange={(e) => choose('world', e.target.value)}>
            {allWorlds().map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Time
          <select value={setting.light} onChange={(e) => choose('light', e.target.value as Setting['light'])}>
            {LIGHTS.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label title={outdoors ? undefined : 'Indoors: no weather'}>
          Weather
          <select value={setting.weather} disabled={!outdoors} onChange={(e) => choose('weather', e.target.value as Setting['weather'])}>
            {WEATHERS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label title={outdoors ? undefined : 'Indoors: no wind'}>
          Wind
          <select value={setting.wind} disabled={!outdoors} onChange={(e) => choose('wind', e.target.value as Setting['wind'])}>
            {WINDS.map((w) => (
              <option key={w.id} value={w.id}>
                {w.name}
              </option>
            ))}
          </select>
        </label>
        <label title="Background music for this scene; it fades when the mood changes and quietens under speech">
          Music
          <select value={setting.music ?? 'none'} onChange={(e) => choose('music', e.target.value as Setting['music'])}>
            {MUSICS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="setting-grid sound-levels">
        {(
          [
            ['ambience', 'Background', 'Rain, wind, birds, traffic and other sounds of the place'],
            ['music', 'Music', 'Background music'],
            ['effects', 'Effects', 'Sound effects such as knocks and thunder'],
          ] as [keyof SoundLevels, string, string][]
        ).map(([key, name, hint]) => (
          <label key={key} title={hint}>
            {name}
            <input
              type="range"
              min={0}
              max={1}
              step={0.05}
              value={levels[key]}
              onChange={(e) => setSoundLevels({ [key]: Number(e.target.value) })}
            />
          </label>
        ))}
      </div>
      <div className="add-grid">
        <button title="From the playhead on, the video can show another place, time or weather" onClick={addSceneChange}>
          New scene here
        </button>
        <button disabled={!current} title="Join this scene to the one before it: it takes that scene's place, time and weather" onClick={() => current && removeSceneChange(current.id)}>
          Remove this scene
        </button>
      </div>
      {place && <PlaceEditor place={place} />}
    </>
  );
}