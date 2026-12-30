import type { ReactNode } from 'react';
import type { BeardStyle, CharacterEntity, HairStyle, HatStyle, MustacheStyle, Outfit } from '../engine/types';
import { useEditor } from '../store';

const HAIR: { value: HairStyle; label: string }[] = [
  { value: 'short', label: 'Short' },
  { value: 'buzz', label: 'Buzz cut' },
  { value: 'curly', label: 'Curly' },
  { value: 'afro', label: 'Afro' },
  { value: 'spiky', label: 'Spiky' },
  { value: 'mohawk', label: 'Mohawk' },
  { value: 'long', label: 'Long' },
  { value: 'bob', label: 'Bob' },
  { value: 'ponytail', label: 'Ponytail' },
  { value: 'braid', label: 'Braid' },
  { value: 'pigtails', label: 'Pigtails' },
  { value: 'bun', label: 'Bun' },
  { value: 'balding', label: 'Balding' },
];

const HATS: { value: HatStyle; label: string }[] = [
  { value: 'cap', label: 'Cap' },
  { value: 'beanie', label: 'Beanie' },
  { value: 'tophat', label: 'Top hat' },
  { value: 'cowboy', label: 'Cowboy hat' },
  { value: 'sunhat', label: 'Sun hat' },
  { value: 'beret', label: 'Beret' },
  { value: 'crown', label: 'Crown' },
  { value: 'hardhat', label: 'Hard hat' },
  { value: 'headband', label: 'Headband' },
  { value: 'bow', label: 'Hair bow' },
];

const BEARDS: { value: BeardStyle; label: string }[] = [
  { value: 'full', label: 'Full beard' },
  { value: 'goatee', label: 'Goatee' },
  { value: 'stubble', label: 'Stubble' },
];

const MUSTACHES: { value: MustacheStyle; label: string }[] = [
  { value: 'classic', label: 'Classic' },
  { value: 'handlebar', label: 'Handlebar' },
  { value: 'pencil', label: 'Pencil' },
];

/** A thing worn or not, in a colour: a checkbox to put it on, and its colour once it is on. */
type ColourKey = 'jacket' | 'scarf' | 'cape' | 'gloves' | 'necklace' | 'earrings' | 'backpack' | 'belt';
const EXTRAS: { key: ColourKey; label: string; colour: string }[] = [
  { key: 'jacket', label: 'Jacket', colour: '#2b2f45' },
  { key: 'scarf', label: 'Scarf', colour: '#c8423b' },
  { key: 'cape', label: 'Cape', colour: '#8a2be2' },
  { key: 'gloves', label: 'Gloves', colour: '#3a3a40' },
  { key: 'backpack', label: 'Backpack', colour: '#e8a33a' },
  { key: 'necklace', label: 'Necklace', colour: '#e3b341' },
  { key: 'earrings', label: 'Earrings', colour: '#e3b341' },
  { key: 'belt', label: 'Belt colour', colour: '#3a2a20' },
];

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="outfit-row">
      <span>{label}</span>
      {children}
    </div>
  );
}

/** A style picker with "none" (or the look's own) first, and a colour picker once a style is chosen. */
function StyleAndColour<T extends string>({
  styles,
  style,
  colour,
  none,
  fallbackColour,
  onChange,
}: {
  styles: { value: T; label: string }[];
  style: T | undefined;
  colour: string | undefined;
  none: string;
  fallbackColour: string;
  onChange(style: T | undefined, colour: string | undefined): void;
}) {
  return (
    <>
      <select value={style ?? ''} onChange={(e) => onChange((e.target.value || undefined) as T | undefined, e.target.value ? (colour ?? fallbackColour) : undefined)}>
        <option value="">{none}</option>
        {styles.map((s) => (
          <option key={s.value} value={s.value}>
            {s.label}
          </option>
        ))}
      </select>
      <input type="color" value={colour ?? fallbackColour} disabled={!style} onChange={(e) => onChange(style, e.target.value)} />
    </>
  );
}

/**
 * Clothes, hair and accessories for a person: hats, beards and moustaches, a jacket, tie, scarf, cape,
 * gloves, boots, jewellery and a backpack. They are sculpted onto the body's own bones, so they move
 * with every motion; scarf ends and capes swing.
 */
export function OutfitSection({ entity }: { entity: CharacterEntity }) {
  const { setOutfit } = useEditor.getState();
  const o: Outfit = entity.outfit ?? {};
  const set = (patch: Partial<Outfit>) => setOutfit(entity.id, patch);
  const bottomKind = o.skirt ? 'skirt' : o.shorts ? 'shorts' : o.skirt === false && o.shorts === false ? 'trousers' : '';

  return (
    <>
      <h2>Clothes & accessories</h2>
      <div className="outfit-grid">
        <Row label="Hair">
          <select value={o.hairStyle ?? ''} onChange={(e) => set({ hairStyle: (e.target.value || undefined) as HairStyle | undefined })}>
            <option value="">Their own</option>
            {HAIR.map((h) => (
              <option key={h.value} value={h.value}>
                {h.label}
              </option>
            ))}
          </select>
          <input type="color" value={o.hair ?? '#2b1d14'} onChange={(e) => set({ hair: e.target.value })} title="Hair colour" />
        </Row>
        <Row label="Hat">
          <StyleAndColour
            styles={HATS}
            style={o.hat ? (o.hatStyle ?? 'cap') : undefined}
            colour={o.hat}
            none="None / their own"
            fallbackColour="#c8423b"
            onChange={(style, colour) => set({ hat: colour, hatStyle: style })}
          />
        </Row>
        <Row label="Beard">
          <StyleAndColour
            styles={BEARDS}
            style={o.beard ? (o.beardStyle ?? 'full') : undefined}
            colour={o.beard}
            none="None / their own"
            fallbackColour="#4a3626"
            onChange={(style, colour) => set({ beard: colour, beardStyle: style })}
          />
        </Row>
        <Row label="Moustache">
          <StyleAndColour
            styles={MUSTACHES}
            style={o.mustache ? (o.mustacheStyle ?? 'classic') : undefined}
            colour={o.mustache}
            none="None"
            fallbackColour="#4a3626"
            onChange={(style, colour) => set({ mustache: colour, mustacheStyle: style })}
          />
        </Row>
        <Row label="Tie">
          <StyleAndColour
            styles={[
              { value: 'tie' as const, label: 'Tie' },
              { value: 'bowtie' as const, label: 'Bow tie' },
            ]}
            style={o.tie ? (o.tieStyle ?? 'tie') : undefined}
            colour={o.tie}
            none="None"
            fallbackColour="#b3263a"
            onChange={(style, colour) => set({ tie: colour, tieStyle: style })}
          />
        </Row>
        <Row label="Sleeves">
          <select value={o.sleeves ?? ''} onChange={(e) => set({ sleeves: (e.target.value || undefined) as Outfit['sleeves'] })}>
            <option value="">Their own</option>
            <option value="short">Short</option>
            <option value="long">Long</option>
          </select>
        </Row>
        <Row label="Collar">
          <label className="check">
            <input type="checkbox" checked={!!o.collar} onChange={(e) => set({ collar: e.target.checked || undefined })} />
            Shirt collar
          </label>
        </Row>
        <Row label="Bottom">
          <select
            value={bottomKind}
            onChange={(e) => {
              const v = e.target.value;
              set(v === 'skirt' ? { skirt: true, shorts: false } : v === 'shorts' ? { shorts: true, skirt: false } : v === 'trousers' ? { skirt: false, shorts: false } : { skirt: undefined, shorts: undefined });
            }}
          >
            <option value="">Their own</option>
            <option value="trousers">Trousers</option>
            <option value="shorts">Shorts</option>
            <option value="skirt">Dress / skirt</option>
          </select>
          <input type="color" value={o.bottom ?? '#2f3a4d'} onChange={(e) => set({ bottom: e.target.value })} title="Trousers or shorts colour" />
        </Row>
        <Row label="Shoes">
          <label className="check">
            <input type="checkbox" checked={!!o.boots} onChange={(e) => set({ boots: e.target.checked || undefined })} />
            Boots
          </label>
          <input type="color" value={o.shoes ?? '#3a2a22'} onChange={(e) => set({ shoes: e.target.value })} title="Shoe colour" />
        </Row>
        <Row label="Glasses">
          <label className="check">
            <input type="checkbox" checked={!!o.glasses} onChange={(e) => set({ glasses: e.target.checked || undefined })} />
            Wear glasses
          </label>
        </Row>
        {EXTRAS.map(({ key, label, colour }) => (
          <Row key={key} label={label}>
            <label className="check">
              <input type="checkbox" checked={!!o[key]} onChange={(e) => set({ [key]: e.target.checked ? colour : undefined })} />
              {key === 'belt' ? 'Own colour' : 'Wear'}
            </label>
            <input type="color" value={o[key] ?? colour} disabled={!o[key]} onChange={(e) => set({ [key]: e.target.value })} />
          </Row>
        ))}
      </div>
      <button className="wide" disabled={!entity.outfit} onClick={() => useEditor.getState().setOutfit(entity.id, Object.fromEntries(Object.keys(o).map((k) => [k, undefined])))}>
        Back to their usual clothes
      </button>
      <p className="hint">Everything here moves with the body in every motion; scarf ends and capes swing as they walk.</p>
    </>
  );
}
