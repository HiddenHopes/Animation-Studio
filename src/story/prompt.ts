import { CHARACTER_LOOKS, characterLook, getLook, type CharacterLook } from '../engine/characters';
import { evaluateTransform } from '../engine/evaluate';
import type { MotionDef } from '../engine/motions';
import { findSoundEffect, SOUND_EFFECTS } from '../audio/synth';
import { allProps, findProp, propWord } from '../engine/props';
import { LIGHTS, MUSICS, WEATHERS, WINDS, describeSetting, readSetting, settingAt } from '../engine/setting';
import type { CharacterEntity, Scene, Setting, Vec3 } from '../engine/types';
import { getWorld, placeWorlds, type WorldDef } from '../engine/worlds';
import { libraryModels } from '../library';
import { ANIMAL_ACTIONS, DIRECTION_HELP, SCRIPT_EXPRESSIONS, SCRIPT_MOTIONS, TONE_HELP, resolveDirections } from '../script/directions';
import { GRAPHIC_TRANSITIONS, graphicLabel, readGraphicOption } from '../script/graphicLines';
import { STAGE_POSITIONS, parseScript, readStageDirection, resolveTarget } from '../script/parse';
import { graphicsCatalogue, graphicsVideoSystem, graphicsVideoUser } from './graphicsPrompt';


export type StoryLength = 'short' | 'medium' | 'long';

export const STORY_LENGTHS: Record<StoryLength, { label: string; lines: string; scenes: string; seconds: number }> = {
  short: { label: 'Short (about 30 s)', lines: '8 to 12', scenes: '1 scene', seconds: 30 },
  medium: { label: 'Medium (about 1 min)', lines: '14 to 20', scenes: '1 or 2 scenes', seconds: 60 },
  long: { label: 'Long (about 2 min)', lines: '25 to 35', scenes: '2 or 3 scenes', seconds: 120 },
};

/** Shortest and longest custom length, in seconds (a scene can be at most 10 minutes). */
export const CUSTOM_LENGTH_RANGE = { min: 15, max: 600 };

/** A built-in length, or a custom one in seconds. */
export type StoryLengthChoice = StoryLength | { seconds: number };

/** "1 min 30 s" */
export function describeSeconds(seconds: number): string {
  const s = Math.round(seconds);
  const m = Math.floor(s / 60);
  const rest = s % 60;
  return m === 0 ? `${s} s` : rest === 0 ? `${m} min` : `${m} min ${rest} s`;
}

/**
 * How many lines and scenes make a video of the length asked for. A performed line takes about
 * 3.5 seconds with its moves and pauses, a little more in longer stories, which slow down.
 */
export function storyLengthPlan(length: StoryLengthChoice): { lines: string; scenes: string; seconds: number } {
  if (typeof length === 'string') return STORY_LENGTHS[length];
  const seconds = Math.min(Math.max(Math.round(length.seconds), CUSTOM_LENGTH_RANGE.min), CUSTOM_LENGTH_RANGE.max);
  const perLine = seconds <= 60 ? 3.2 : seconds <= 180 ? 3.7 : 4;
  const middle = seconds / perLine;
  const low = Math.max(4, Math.round(middle * 0.85));
  const high = Math.max(low + 2, Math.round(middle * 1.15));
  const sceneCount = seconds <= 40 ? [1, 1] : seconds <= 80 ? [1, 2] : seconds <= 150 ? [2, 3] : [Math.round(seconds / 60), Math.round(seconds / 60) + 1];
  const [a, b] = sceneCount.map((n) => Math.min(n, 10));
  const scenes = a === b ? `${a} scene${a > 1 ? 's' : ''}` : `${a} or ${b} scenes`;
  return { lines: `${low} to ${high}`, scenes, seconds };
}

/** A character already in the project, as the AI is told about it. */
export interface ProjectCharacter {
  name: string;
  /** What it is: a look's kind ("girl", "duck") or an imported model. */
  kind: string;
  description: string;
  /** Where it stands at the start, in script words ("left", "near the bench"). */
  where: string;
}

export interface StoryRequest {
  idea: string;
  length: StoryLengthChoice;
  /** Characters already in the project that the story should use. */
  characters: ProjectCharacter[];
  narrator: boolean;
  /** Where the project takes place now, so the story can carry on from there. */
  setting?: Setting;
  /** Animals speak like people; otherwise they only make their calls. */
  animalsTalk?: boolean;
  /** The user's own imported characters that are not in the scene: the story may cast them. */
  imported?: ImportedCharacter[];
  /** A story with characters (the default), or a video made of motion graphics only. */
  kind?: VideoKind;
  /** A story may use a few motion graphics: titles, name tags, stickers, bubbles. */
  graphics?: boolean;
  /** A motion graphics video may have characters (2D or 3D) presenting in front of its backgrounds. */
  presenters?: boolean;
}

export type VideoKind = 'story' | 'graphics';

/** One of the user's imported models, as the AI is told about it; the Cast line names it by `name`. */
export interface ImportedCharacter {
  name: string;
  description: string;
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** The word a "Cast:" line uses for a look: its main kind ("girl"), or "robot" for the mannequin. */
const kindOf = (look: CharacterLook) => (look.group === 'Basic' ? 'robot' : look.keywords[0]);

/** The kinds of character the app can show, as a script names them in its "Cast:" line. */
export const CAST_KINDS = [...CHARACTER_LOOKS.filter((l) => l.group !== 'Basic'), ...CHARACTER_LOOKS.filter((l) => l.group === 'Basic')].map(kindOf);

/** Where a point is, in words a script understands: near a spot of the world, else a stage position. */
function placeWords(p: Vec3, world: WorldDef): string {
  const spot = world.spots.find((s) => Math.hypot(s.position[0] - p[0], s.position[2] - p[2]) < 1);
  if (spot) return `near the ${spot.id}`;
  const side = p[0] < -2.7 ? 'far left' : p[0] < -0.9 ? 'left' : p[0] > 2.7 ? 'far right' : p[0] > 0.9 ? 'right' : 'center';
  const depth = p[2] > 0.9 ? 'front ' : p[2] < -0.9 ? 'back ' : '';
  return depth && side === 'center' ? depth.trim() : `${depth}${side}`;
}

/** What the AI needs to know about a project: its characters (built-in or imported) and where it takes place. */
export function projectForStory(scene: Scene): { characters: ProjectCharacter[]; setting: Setting; imported: ImportedCharacter[] } {
  const setting = settingAt(scene, 0);
  const world = getWorld(setting.world);
  const characters = scene.entities
    .filter((e): e is CharacterEntity => e.kind === 'character' && !e.example)
    .map((c) => {
      const file = c.source.type === 'vrm' ? c.source.fileName : undefined;
      const look = characterLook(c);
      // An imported animal is written as that animal, so it barks rather than talks unless animals talk.
      const animal = file !== undefined && look.body === 'quadruped';
      return {
        name: c.name,
        kind: file === undefined || animal ? kindOf(look) : 'imported 3D model',
        description:
          file === undefined ? look.description : animal ? `a ${kindOf(look)} the user imported as a 3D model (${file}); it walks on four legs` : `a character model the user imported (${file})`,
        where: placeWords(evaluateTransform(c, 0).position, world),
      };
    });
  const used = new Set(
    scene.entities.flatMap((e) =>
      e.kind !== 'character' ? [] : e.source.type === 'vrm' ? [e.source.assetId] : e.source.type === 'look' && e.source.look.startsWith('image:') ? [e.source.look.slice(6)] : [],
    ),
  );
  const imported = libraryModels()
    .filter((m) => !used.has(m.assetId))
    .map((m) => {
      if (m.drawing) {
        const like = m.like ? kindOf(getLook(m.like)) : undefined;
        return { name: m.name, description: like ? `a ${like} the user drew (a 2D drawing)` : `a 2D character the user drew (${m.fileName})` };
      }
      const animal = m.body === 'quadruped' ? kindOf(getLook(m.like ?? 'dog')) : undefined;
      return {
        name: m.name,
        description: animal ? `a ${animal} that walks on four legs (the user's own 3D model)` : `a character the user imported as a 3D model (${m.fileName})`,
      };
    });
  return { characters, setting, imported };
}

/** Short notes for the body actions that need one. */
const MOTION_NOTES: Record<string, string> = {
  walk: 'on the spot; to go somewhere use a move',
  run: 'on the spot; to go somewhere use a move',
  talk: 'added by itself while speaking',
  sit: 'best at a seat spot; stays seated until the next move',
  stand: 'stands up straight, e.g. after sitting',
  drive: 'mimes driving while seated; no car appears',
  hold: 'arms out as if carrying; for a real prop write "picks up the <prop>"',
  'hold-both': 'both arms; for a real prop write "picks up the <prop>"',
  'pick-up': 'bends down',
  give: 'hands something over',
  point: 'points forward',
};

/** The body actions, grouped by how they play, as one compact line each. */
function motionGroups(): string[] {
  const word = (m: MotionDef) => {
    const w = SCRIPT_MOTIONS.find((s) => s.motion.id === m.id)!.word;
    const note = MOTION_NOTES[m.id];
    return note ? `${w} (${note})` : w;
  };
  const motions = SCRIPT_MOTIONS.map((s) => s.motion).filter((m) => !['hug', 'handshake', 'high-five'].includes(m.id));
  return [
    `- Play once: ${motions.filter((m) => !m.loop && !m.hold).map(word).join(', ')}`,
    `- Repeat through the line: ${motions.filter((m) => m.loop).map(word).join(', ')}`,
    `- End in a pose that is held: ${motions.filter((m) => !m.loop && m.hold).map(word).join(', ')}`,
    '- Upper-body actions (wave, clap, nod, point, think…) also work while sitting.',
  ];
}

const GROUP_TITLES: Record<string, string> = { People: 'People', Animals: 'Animals', Fantasy: 'Fantasy', Dinosaurs: 'Dinosaurs', Basic: 'Other' };

/** The items in a random order, so the AI does not always reach for whatever is listed first. */
export function shuffled<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const out = [...items];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/**
 * Everything the app can show, generated from its own libraries so the AI never sees a stale list.
 * Only the one word to write is given for each thing (the app also understands many synonyms, but
 * the AI does not need them). Places, characters, props, sounds and music come in a random order
 * each time, so none of them looks like a default.
 */
export function assetCatalogue(random: () => number = Math.random): string[] {
  const groups = Object.keys(GROUP_TITLES).filter((g) => CHARACTER_LOOKS.some((l) => l.group === g));
  const characters = groups.flatMap((group) => {
    const looks = shuffled(CHARACTER_LOOKS.filter((l) => l.group === group), random);
    return [
      `${GROUP_TITLES[group] ?? group}:`,
      ...looks.map((l) => `- ${kindOf(l)}: ${l.description}${group === 'People' || group === 'Basic' ? '' : ` (about ${(l.faceHeight + 0.12).toFixed(1)} m tall)`}`),
    ];
  });
  return [
    '## 6. CATALOGUE — the only words the app understands',
    '',
    '### 6a. Characters (write the kind on the Cast line)',
    ...characters,
    '',
    '### 6b. Places (write the place on the Scene line; characters can stand at, walk to or sit on its spots)',
    ...shuffled(placeWorlds(), random).map((w) => {
      const spots = w.spots.map((s) => `${s.id}${s.seat ? ' (seat)' : ''}`);
      const kind = (w.id === 'moon' ? 'outer space, no weather' : w.indoor ? 'indoors' : 'outdoors') + (w.place ? ", the user's own imported scene" : '');
      return `- ${w.name.toLowerCase()} (${kind}): ${spots.join(', ')}`;
    }),
    `Stage positions (for "at" and moves): ${STAGE_POSITIONS.join(', ')}.`,
    '',
    '### 6c. Time, weather, wind and music',
    `- Time of day: ${LIGHTS.map((l) => l.id).join(', ')}. Night has stars and lit lamps; evening is a sunset.`,
    `- Weather (outdoors only): ${WEATHERS.map((w) => w.id).join(', ')}. Storms have lightning; snow covers the ground.`,
    `- Wind (outdoors only): ${WINDS.map((w) => w.words[0]).join(', ')}.`,
    `- Music moods (only on Scene and Music lines): ${shuffled(MUSICS.filter((m) => m.id !== 'none'), random).map((m) => m.id).join(', ')}; none for silence.`,
    '',
    '### 6d. Body actions',
    ...motionGroups(),
    `- Animal-only actions: ${ANIMAL_ACTIONS.map((a) => a.word).join(', ')}. Four-legged animals do the others their own way`,
    '  (wave wags the tail, handshake offers a paw, sit sits on the haunches, pick up uses the mouth).',
    '',
    '### 6e. Feelings and voice',
    `- Feelings, ONLY these ${SCRIPT_EXPRESSIONS.length} words: ${SCRIPT_EXPRESSIONS.map((e) => e.word).join(', ')}. Excited or laughing → happy; scared or confused →`,
    '  surprised; worried or shy → sad. The mouth moves with speech by itself.',
    `- Voice: ${TONE_HELP.whisper[0]} (quiet, secret), ${TONE_HELP.shout[0]} (loud or far away). Speed: ${DIRECTION_HELP.speed.join(', ')}.`,
    '',
    '### 6f. Moves, facing and together',
    '- Moves (at most one per line): walk to <name>, run to <name>, walk to the <spot>, run to the <spot>, walk to the left,',
    '  come closer, step back, step left, step right, enter, leave, follows <name>, walk with <name> to the <spot>,',
    '  leaves with <name>. A move happens before the line is spoken; "leave" happens after it.',
    '- Facing: facing <name>, facing the <spot>, facing the camera, turn around, look at <name>, points at <name or placed prop>.',
    '- Together (the other person joins in by themselves): hugs <name>, shakes hands with <name>, high-fives <name>;',
    '  plain hug, handshake or high five means with whoever they are talking to.',
    '',
    '### 6g. Props (objects to hold, pass and use)',
    `- ${shuffled(allProps(), random)
      .map((p) => `${propWord(p)}${p.id.includes(':') ? " (the user's own object)" : ''}${p.twoHands ? ' (two hands)' : ''}`)
      .join(', ')}.`,
    '- A colour word before a prop changes its colour: red ball, blue umbrella.',
    '- Prop actions (one per line): picks up the <prop>, gives the <prop> to <name>, puts the <prop> on the <spot>,',
    '  puts down the <prop>, throws the <prop> to <name>, kicks the <prop> to <name>, reads the <prop>, walk to the <prop>.',
    '',
    '### 6h. Sounds',
    `- Sound effects, ONLY these: ${shuffled(SOUND_EFFECTS, random)
      .map((e) => e.id)
      .join(', ')}.`,
    '- As a direction "(knocks)" or its own line "Sound: thunder". Footsteps, doors, background sound of each place, weather',
    '  and music changes are added by the app: never write those.',
    '',
    '### 6i. Camera shots (optional, one per line; the app already chooses good shots)',
    '- close-up, wide shot, two-shot, over the shoulder, follow shot, zoom in, zoom out, pan.',
    '',
    '### 6j. Clothes (on the Cast line, after the kind)',
    '- Colours: red, blue, green, yellow, orange, purple, pink, brown, black, white, grey, gold.',
    '- Clothes: t-shirt, shirt, dress, skirt, shorts, jeans, trousers, boots, long sleeves, collar, jacket or suit, tie, bow tie,',
    '  scarf, cape, gloves, necklace, earrings, backpack, belt, glasses.',
    '- Hats: cap, beanie, top hat, cowboy hat, sun hat, beret, crown, hard hat, headband, hair bow.',
    '- Hair: short, buzz cut, curly, afro, spiky, mohawk, long, bob, ponytail, braid, bun, pigtails, bald; any colour + hair.',
    '- Faces: beard, goatee, stubble, moustache (handlebar, pencil). Voice: high voice, deep voice.',
    '- A job or role dresses people by itself: magician (top hat, cape), king or queen (crown, cape), builder (hard hat),',
    '  cowboy, farmer, explorer, student (backpack), businessman (suit, tie), doctor or scientist (white coat), superhero',
    '  (cape). Everyone wraps up warm in the snow.',
  ];
}

/** The instructions that turn a one-line idea into a script the Script window can build. */
export function storyMessages(request: StoryRequest, random: () => number = Math.random): ChatMessage[] {
  if (request.kind === 'graphics') {
    const plan = storyLengthPlan(request.length);
    const presenters = request.presenters
      ? [
          `- Kinds (on the Cast line, after the name): ${CAST_KINDS.join(', ')}.`,
          '- Clothes (after the kind): a colour and t-shirt, shirt, dress, jacket, suit, tie, apron, cap, glasses, any colour + hair.',
          `- Body actions: ${SCRIPT_MOTIONS.map((m) => m.word).join(', ')}.`,
          `- Feelings: ${SCRIPT_EXPRESSIONS.map((e) => e.word).join(', ')}.`,
          `- Places to stand: ${STAGE_POSITIONS.join(', ')}. Moves: enter, leave, walk to <position or name>.`,
        ]
      : undefined;
    const known = [
      ...request.characters.map((c) => `- ${c.name}: ${c.kind}, ${c.description} (already in the project: keep the name, list it on the Cast line)`),
      ...(request.imported ?? []).map((c) => `- ${c.name}: ${c.description} (the user's own character: cast it as "${c.name} (${c.name})")`),
    ];
    return [
      { role: 'system', content: graphicsVideoSystem({ ...request, presenters }) },
      {
        role: 'user',
        content: graphicsVideoUser({ idea: request.idea, lines: plan.lines, lasts: `about ${describeSeconds(plan.seconds)}`, narrator: request.narrator, characters: request.presenters ? known : [] }),
      },
    ];
  }
  const n = request.narrator;
  const talk = !!request.animalsTalk;
  const system = [
    'You are an award-winning screenwriter and director of short animated films. You receive a story idea, often a',
    'single sentence, and write the complete film as a script that an animation app performs with 3D characters,',
    'synthetic voices, real places, weather, music and cameras.',
    '',
    '## 1. YOUR JOB',
    '1. Develop the idea into a complete short story with a beginning, a middle and an end.',
    '2. Write it as a script in the exact format of section 4, using ONLY words from the catalogue in section 6.',
    '3. Output only the script: no title page, notes, headings, markdown or explanations.',
    '',
    '## 2. WRITE A GOOD STORY',
    '- Give the main character something they want, an obstacle in the way, a turning point and an ending that pays off',
    '  something set up at the start (a prop, a promise, a joke).',
    '- Open on a moment that grabs attention; end on a warm, funny or surprising final beat.',
    '- Each character has a clear personality and their own way of speaking. Dialogue is short, natural English, under',
    '  25 words a line, and never describes what the audience can already see.',
    '- Show feelings through what characters do: they walk away, give a gift, hug, slump, celebrate.',
    '- Every scene changes something. Cut anything that does not move the story.',
    '- Choose the place, characters, music, props and sounds for THIS story. The lists are in random order and nothing is',
    '  a default. The park is not a default place. When several choices fit equally well, take the less obvious one.',
    '',
    '## 3. DIRECT IT',
    'The app is your camera crew, editor and sound designer. By itself it:',
    '- chooses the shots: an establishing shot for each scene, two-shots, over-the-shoulder shots, close-ups and slow',
    '  push-ins on strong feelings, follow shots for long walks;',
    '- adds gestures from the words ("hello" waves, "yes" nods, "watch out" points) and makes listeners react;',
    '- walks a speaker over to someone they talk to from far away;',
    '- adds footsteps, doors, paper rustles, background sound, musical accents on strong feelings and scene changes;',
    '- dresses people for their job and the weather, and puts a prop in someone\'s hands when they say "look at my kite".',
    'So you direct only what matters for the story:',
    '- Blocking: place everyone at the start of each scene, and have someone move every two or three lines, towards',
    '  people, spots and props that matter.',
    '- Acting: give the key lines a feeling and a body action from the catalogue. Not every line needs one.',
    '- Props: use them to tell the story (pick up, give, throw, read). Place each with a "Props:" line first.',
    '- Sound and music: a sound effect where the action makes one; a scene music mood that fits; "Music:" when the mood turns.',
    '- Camera: add a shot only for a special effect (a zoom in on a reveal, a wide shot for a big moment).',
    '- Pacing: (pause N) before a reveal or after a big moment, used rarely.',
    '',
    '## 4. SCRIPT FORMAT',
    'One item per line, in exactly this format:',
    'Title: <the story’s title>',
    'Cast: Name (kind, clothes), Name (kind, clothes)',
    'Animals: can talk   (or: Animals: cannot talk)',
    'Scene: <place>, <time of day>, <weather>, <wind>, <mood> music',
    'Props: <prop> (at <spot or name>), <prop> (<name who holds it>)',
    'Name: (at <position>, facing <who or what>)',
    'Name: what they say (direction, direction)',
    'Name: (direction, direction)',
    'Mia and Leo: words they say together (happy)',
    'Narrator: narration that is heard but not seen',
    'Weather: <weather>',
    'Light: <time of day>',
    'Music: <mood>',
    'Sound: <sound effect>',
    'Caption: <short text on screen, e.g. Later that day...>',
    '(pause 2)',
    'The End',
    '',
    '## 5. RULES',
    'Cast',
    '- Line 1 is "Title:". Line 2 is "Cast:" with every character, their kind from 6a and a few words of clothes (6j) so',
    '  each looks different. Use 2 to 4 characters with short names, spelled the same every time.',
    ...(talk
      ? ['- Animals CAN talk: put "Animals: can talk" after the Cast line and give animals words like anyone else.']
      : [
          '- Animals CANNOT talk: put "Animals: cannot talk" after the Cast line. Animals and dinosaurs never speak: their lines are',
          '  directions only, e.g. "Rex: (happy, run to Mia)". Their own call plays by itself. With only animals in the cast, use a Narrator.',
        ]),
    'Scenes',
    '- Each scene starts with "Scene:" giving the place, time of day, weather, wind and music mood. Indoors write "clear, calm".',
    '- Start a new scene when the story moves to another place or a later time; a "Caption:" before it can say how time passed.',
    '- Weather, light and music can change mid-scene: "Weather: rain", "Light: evening", "Music: tense".',
    'Positions',
    '- Right after "Scene:", place everyone who is there: Name: (at <spot or stage position>, facing <name, spot or the camera>).',
    '  Use only spots of that place, a different position for each. Someone who arrives later is not placed; they use (enter).',
    '- To start a scene sitting: Name: (sits on the bench, facing Mia). Only seats are for sitting.',
    '- Speakers turn to whoever they talk to by themselves: add facing only to look at something else.',
    'Directions',
    '- Directions go at the end of a line in round brackets, separated by commas: at most one move, one facing, one body',
    '  action, one feeling, one speed or tone, one prop or together action, one sound and one camera shot.',
    '- Every word in brackets is copied from the catalogue. Never invent words or describe acting in prose.',
    '- Only one prop action per line. Giving, throwing or reading a prop fetches it first.',
    '- A prop can be used, pointed at or walked to only after a "Props:" line placed it in that scene.',
    '- "meanwhile" in the brackets makes the line happen at the same time as the one before.',
    '- A line can be only directions, when a character acts silently: Mia: (walk to the pond, sad).',
    'Ending',
    n
      ? '- Begin with a Narrator line after the first scene’s positions. Use the Narrator between scenes and for the ending.'
      : '- Do not use a Narrator. Tell everything through the characters’ dialogue.',
    '- The last line is "The End". The voices only speak English.',
    '- Nothing can be driven, flown or fought with, and nobody eats or sleeps on screen: show such events through dialogue',
    '  and narration.',
    '',
    ...assetCatalogue(random),
    ...(request.graphics
      ? [
          ...graphicsCatalogue('### 6k. Motion graphics (over the picture)'),
          'Use 3 to 8 graphic lines where they add punch: a Letters or Headline title at the start, a Name tag when someone',
          'first appears, a Burst or Sticker on a surprise, a Bubble for a funny line, Confetti at a celebration, a Counter for',
          'a number that matters. A "Background:" line replaces the place with a flat background behind the characters (like a',
          'studio); use it only for a special part, e.g. a title or an explanation, then "Background: none" to go back.',
        ]
      : []),
    '',
    '## 7. COMMON MISTAKES (wrong → right)',
    '- (shrug, funny) → (shrug, happy). "funny" is a music mood, not a feeling.',
    '- (smiles and waves) → (happy, wave). One word or phrase per comma.',
    '- (walk to the bench, picks up the apple, gives the apple to Bruno) → (gives the apple to Bruno).',
    '- (points at the apple) with no "Props:" line for it → add "Props: apple (at the bench)" first.',
    '- (walk to the swings) in a place without swings → walk to a spot that place has.',
    '- (eats the apple), (sleeps), (flies) → not in the catalogue: show it with dialogue or a Narrator line.',
    '- "Sound: laughter", "Sound: footsteps", "Sound: birds singing" → leave it out: the app adds such sounds itself.',
    '- "Bruno: (at right)" and later "Bruno: ... (enter)" → someone who arrives later gets no "at" line.',
    ...(talk ? [] : ['- "Rex: Woof, I am hungry! (happy)" → "Rex: (happy, sniff)", and a person or the Narrator says it.']),
    '',
    '## 8. EXAMPLE (format only: do not copy its places, characters, props, music or sounds)',
    'Title: The Rainy Picnic',
    'Cast: Mia (girl, yellow dress, pigtails), Leo (boy, green t-shirt, shorts, cap), Grandpa (grandpa, brown sweater, glasses, deep voice), Biscuit (dog)',
    talk ? 'Animals: can talk' : 'Animals: cannot talk',
    'Scene: park, morning, clear, breeze, happy music',
    'Mia: (at the bench, facing Leo)',
    'Leo: (at left, facing Mia)',
    'Biscuit: (at right, facing Leo)',
    'Props: red ball (Leo), basket (at the bench)',
    ...(n ? ['Narrator: It was the first morning of summer.'] : []),
    'Mia: Leo! Over here! (happy, wave)',
    'Leo: Hi Mia! What are you doing? (walk to Mia)',
    'Mia: A picnic! Catch! (throws the ball to Leo)',
    'Leo: Got it! (happy, two-shot)',
    talk ? 'Biscuit: Throw it to me! (jump)' : 'Biscuit: (happy, jump)',
    'Grandpa: There you two are! (enter, wave)',
    'Mia: Grandpa! (hugs Grandpa)',
    'Leo: (meanwhile, picks up the basket)',
    'Weather: rain',
    'Music: tense',
    'Mia: Oh no, it is starting to rain! (surprised, zoom in)',
    'Sound: thunder',
    ...(n ? ['Narrator: They hurried home.'] : []),
    'Caption: That evening...',
    'Scene: living room, evening, clear, calm, calm music',
    'Props: book (at the table)',
    'Grandpa: (sits on the sofa, facing the camera)',
    'Mia: (at the window, facing Grandpa)',
    'Leo: (at right, facing Grandpa)',
    'Grandpa: Who wants a story? (happy, picks up the book)',
    'Mia and Leo: Me! Me! (jump)',
    'Grandpa: Once upon a time... (whispers, reads the book, close-up)',
    'The End',
  ].join('\n');

  const { characters, setting } = request;
  const plan = storyLengthPlan(request.length);
  const user = [
    '## STORY REQUEST',
    `Story idea: ${request.idea.trim()}`,
    `Length: ${plan.lines} lines in ${plan.scenes}, so the finished video lasts about ${describeSeconds(plan.seconds)}.`,
    `Narrator: ${request.narrator ? 'yes' : 'no'}. Animals: ${request.animalsTalk ? 'can talk' : 'cannot talk'}.`,
    ...(characters.length
      ? [
          'Main characters, already in the project (keep their names; list them in the Cast line with their kind):',
          ...characters.map((c) => `- ${c.name}: ${c.kind}, ${c.description}; standing ${c.where}`),
          'Add others only if the story really needs them.',
        ]
      : []),
    ...(request.imported?.length
      ? [
          "The user's own imported characters, not in the scene yet. Cast one when it suits the story: write its name as the kind",
          `on the Cast line, e.g. "Cast: Buddy (${request.imported[0].name})". Its look comes from the model:`,
          ...request.imported.map((c) => `- ${c.name}: ${c.description}`),
        ]
      : []),
    ...ownPlaces(),
    ...placeHint(request.idea, random),
    ...(setting && setting.world !== 'studio'
      ? [`The project now shows: ${describeSetting(setting).toLowerCase()}. Use it only if it suits this idea; otherwise choose the place that fits the story best.`]
      : []),
  ].join('\n');

  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

/** The user's imported scenes, which a story should prefer when one fits. */
function ownPlaces(): string[] {
  const own = placeWorlds().filter((w) => w.place);
  if (!own.length) return [];
  return [`The user's own imported places (prefer one if it suits the idea; write its full name on the Scene line): ${own.map((w) => w.name.toLowerCase()).join(', ')}.`];
}

/** Where the idea says it happens, else a few places picked at random that the AI may use if they fit. */
function placeHint(idea: string, random: () => number): string[] {
  const named = readSetting(idea).world;
  if (named && !named.grid) return [`The idea takes place in: ${named.name.toLowerCase()}.`];
  const ideas = shuffled(placeWorlds(), random).slice(0, 3).map((w) => w.name.toLowerCase());
  return [`Places to consider for variety, only if one suits the story (otherwise pick the best fit): ${ideas.join(', ')}.`];
}

const NOT_SPEAKERS = new Set(['story', 'note', 'notes', 'summary', 'moral', 'author', 'genre', 'logline']);
/** Lines the script reads as they are: "Title: ...", "Props: ...", "Sound: ...". */
const PASS_THROUGH: Record<string, string> = {
  title: 'Title',
  caption: 'Caption',
  chapter: 'Caption',
  card: 'Caption',
  props: 'Props',
  prop: 'Props',
  animals: 'Animals',
  objects: 'Props',
  items: 'Props',
  sound: 'Sound',
  sounds: 'Sound',
  sfx: 'Sound',
  transition: 'Transition',
  end: 'The End',
  bubbles: 'Bubbles',
};
const END_LINE = /^(?:the\s+end|fin)[.!]*$/i;
const TRANSITION_LINE = /^(fade (?:out|in|to black)|dissolve(?: to)?|cut to|smash cut(?: to)?)\s*[:.]?$/i;
const SCENE_NAMES = new Set(['place', 'scene', 'setting', 'location', 'world']);
const SETTING_NAMES: Record<string, string> = { light: 'Light', time: 'Light', weather: 'Weather', wind: 'Wind', sky: 'Weather', music: 'Music', song: 'Music' };
const CAST_NAMES = new Set(['cast', 'characters']);
const BRACKETS = /[([]([^)\]]*)[)\]]/g;

/** Keeps the direction words the app understands; "waves happily" becomes "happy" via its parts. */
function knownDirections(phrases: string[], isKnown: (w: string) => boolean, dropped: string[] = []): string[] {
  const kept: string[] = [];
  for (const phrase of phrases) {
    for (const part of phrase.split(/[,;]/)) {
      const w = part.trim().toLowerCase();
      if (!w) continue;
      // A whole phrase that names a sound ("door knock", "phone rings") is kept as it is.
      if (isKnown(w) || findSoundEffect(w)) {
        kept.push(w);
        continue;
      }
      const before = kept.length;
      // A move or turn to somewhere that does not exist is dropped whole, not read word by word.
      if (!readStageDirection(w)) for (const token of w.split(/\s+/)) if (isKnown(token)) kept.push(token);
      if (kept.length === before) dropped.push(w);
    }
  }
  return [...new Set(kept)];
}

function tidyName(name: string): string {
  const n = name.trim();
  return n === n.toUpperCase() && n.length > 1 ? n.charAt(0) + n.slice(1).toLowerCase() : n;
}

const NAMED = /^([^:()[\]]{1,40}?)\s*(?:[([]([^)\]]*)[)\]])?\s*:\s*(.*)$/;
const label = (name: string) => name.trim().toLowerCase().split(/\s+/)[0];

/** Strips list markers and markdown from a line. */
function tidy(line: string): string {
  return line
    .trim()
    .replace(/^(?:[-•]|\d+[.)])\s+/, '')
    .replace(/[*`_]/g, '')
    .trim();
}

/**
 * Turns what a language model wrote into a script the parser accepts: drops reasoning and markdown,
 * moves directions to the end of the line, keeps only direction words the app knows (and moves to
 * people and spots that exist), and turns any line that is not part of the script into a comment so
 * nothing is silently lost.
 */
/** What cleaning had to leave out, so the AI can be asked to fix it. */
export interface CleanNotes {
  /** Directions the app does not know, with the line they were on. */
  dropped: { line: string; words: string[] }[];
  /** Lines that were not part of the script and became comments. */
  commented: string[];
}

export function cleanScript(raw: string, notes?: CleanNotes): string {
  const text = raw.replace(/<think>[\s\S]*?(?:<\/think>|$)/g, '');
  const rows = text.split(/\r?\n/);

  // Everyone who speaks or is in the cast, so moves towards them can be checked.
  const names = new Set<string>();
  for (const row of rows) {
    const named = NAMED.exec(tidy(row));
    if (!named) continue;
    const l = label(named[1]);
    if (CAST_NAMES.has(l)) for (const m of named[3].matchAll(/([^,(;]+?)\s*(?:\([^)]*\))?\s*(?:[,;]|$)/g)) names.add(m[1].trim().split(/\s+(?:the|a|an)\s+/i)[0]);
    else if (!SCENE_NAMES.has(l) && !(l in SETTING_NAMES) && !(l in PASS_THROUGH) && !NOT_SPEAKERS.has(l) && !graphicLabel(named[1])) {
      // "Mia and Leo: ..." names both.
      for (const name of named[1].split(/\s*(?:,|&|\band\b)\s*/i)) if (name.trim()) names.add(tidyName(name));
    }
  }
  const speakers = [...names].filter(Boolean);

  let world: WorldDef = getWorld(undefined);
  const isKnown = (word: string) => {
    if (resolveDirections([word]).unknown.length === 0) return true;
    const stage = readStageDirection(word);
    if (!stage) return false;
    const someone = (name: string) => resolveTarget(name, speakers, world)?.kind === 'character';
    if (stage.move?.kind === 'to' && !resolveTarget(stage.move.target, speakers, world) && !findProp(stage.move.target)) return false;
    if (stage.move && 'with' in stage.move && stage.move.with && !someone(stage.move.with)) return false;
    if (stage.follow && !someone(stage.follow)) return false;
    if (stage.interact?.target && !someone(stage.interact.target)) return false;
    if (stage.prop?.action === 'give' && (!stage.prop.to || !someone(stage.prop.to))) return false;
    if (stage.at && !resolveTarget(stage.at, speakers, world)) return false;
    if (stage.face && !resolveTarget(stage.face, speakers, world, true) && !findProp(stage.face)) return false;
    return true;
  };

  const out: string[] = [];
  for (const original of rows) {
    let line = original.trim();
    if (!line || line.startsWith('```')) continue;
    if (/^(#|\/\/)/.test(line)) {
      out.push(line);
      continue;
    }
    line = tidy(line);
    if (!line) continue;

    const pause = /^[([]\s*(?:pause|wait|beat|silence)\b([^)\]]*)[)\]]$/i.exec(line);
    if (pause) {
      const seconds = /\d+(?:\.\d+)?/.exec(pause[1])?.[0] ?? '1';
      out.push(`(pause ${seconds})`);
      continue;
    }

    if (END_LINE.test(line)) {
      out.push('The End');
      continue;
    }
    const transition = TRANSITION_LINE.exec(line);
    if (transition) {
      out.push(`Transition: ${/cut/i.test(transition[1]) ? 'cut' : 'fade'}`);
      continue;
    }

    // Screenplay headings: "EXT. PARK - NIGHT".
    const heading = /^(?:INT|EXT|INT\/EXT)\.?\s+(.+)$/i.exec(line);
    if (heading) line = `Scene: ${heading[1].replace(/\s+[-–—]\s+/g, ', ')}`;

    // "Alex (happy): Hi" → name "Alex", directions "happy".
    const named = NAMED.exec(line);
    if (!named || NOT_SPEAKERS.has(label(named[1]))) {
      notes?.commented.push(line);
      out.push(`# ${line}`);
      continue;
    }
    const l = label(named[1]);
    const flat = (s: string) => s.replace(BRACKETS, (_, inner: string) => ` ${inner} `).replace(/\s+/g, ' ').trim();
    if (SCENE_NAMES.has(l)) {
      const description = flat(`${named[3]} ${named[2] ?? ''}`);
      world = readSetting(description).world ?? world;
      out.push(`Scene: ${description}`);
      continue;
    }
    if (l in SETTING_NAMES) {
      out.push(`${SETTING_NAMES[l]}: ${flat(named[3])}`);
      continue;
    }
    if (CAST_NAMES.has(l)) {
      out.push(`Cast: ${named[3].trim()}`);
      continue;
    }
    if (l in PASS_THROUGH && !/^\s*\(/.test(named[3])) {
      const text = named[3].trim().replace(/^["“](.*)["”]$/, '$1');
      if (l === 'end') out.push(text ? `End: ${text}` : 'The End');
      else if (l === 'transition') {
        const style = text.toLowerCase().replace(/[.!]+$/, '').trim();
        out.push(`Transition: ${GRAPHIC_TRANSITIONS[style] ?? GRAPHIC_TRANSITIONS[style.split(' ')[0]] ?? (/cut/i.test(text) ? 'cut' : 'fade')}`);
      }
      else if (text) out.push(`${PASS_THROUGH[l]}: ${text}`);
      continue;
    }

    // A motion graphic: its text as written, and only the options the app knows (or names of the cast).
    if (graphicLabel(named[1])) {
      const options = named[2] ? [named[2]] : [];
      const text = named[3]
        .replace(BRACKETS, (_, inner: string) => {
          options.push(inner);
          return ' ';
        })
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^["“](.*)["”]$/, '$1')
        .trim();
      const kept: string[] = [];
      const dropped: string[] = [];
      for (const word of options.flatMap((o) => o.split(/[,;]/)).map((w) => w.trim()).filter(Boolean)) {
        if (readGraphicOption(word) || speakers.some((s) => word.toLowerCase().includes(s.toLowerCase()))) kept.push(word);
        else dropped.push(word);
      }
      const name = tidyName(named[1]);
      if (dropped.length) notes?.dropped.push({ line: `${name}: ${text}`, words: dropped });
      out.push(`${name}:${text ? ` ${text}` : ''}${kept.length ? ` (${kept.join(', ')})` : ''}`);
      continue;
    }

    const phrases = named[2] ? [named[2]] : [];
    let body = named[3].replace(BRACKETS, (_, inner: string) => {
      phrases.push(inner);
      return ' ';
    });
    body = body
      .replace(/\s+/g, ' ')
      .trim()
      .replace(/^["“](.*)["”]$/, '$1')
      .trim();

    const dropped: string[] = [];
    const directions = knownDirections(phrases, isKnown, dropped);
    if (dropped.length) notes?.dropped.push({ line: `${tidyName(named[1])}: ${body}`.trim(), words: dropped });
    if (!body && !directions.length) continue;
    out.push(`${tidyName(named[1])}: ${body}${body && directions.length ? ' ' : ''}${directions.length ? `(${directions.join(', ')})` : ''}`);
  }
  return out.join('\n');
}

/** How many problems are sent back to the AI at most. */
const MAX_ISSUES = 15;

/**
 * Everything wrong with a script the AI wrote, in words the AI can act on: lines the app cannot read,
 * directions it does not know and text that is not part of a script. Empty when the script is fine.
 */
export function scriptIssues(script: string, notes: CleanNotes, sceneWorld?: string): string[] {
  const rows = script.split(/\r?\n/);
  const issues: string[] = [];
  for (const problem of parseScript(script, sceneWorld).problems) {
    issues.push(`Line "${rows[problem.lineNo - 1]?.trim() ?? ''}": ${problem.message}`);
  }
  for (const { line, words } of notes.dropped) {
    issues.push(`Line "${line}": ${words.map((w) => `"${w}"`).join(', ')} ${words.length > 1 ? 'are' : 'is'} not in the lists, so it was left out.`);
  }
  for (const line of notes.commented) {
    if (line.length > 3) issues.push(`"${line}" is not a script line (a name or label, a colon, then text).`);
  }
  return issues.slice(0, MAX_ISSUES);
}

/** Asks the AI to correct its own script: the conversation so far, its answer, and what was wrong with it. */
export function repairMessages(messages: ChatMessage[], answer: string, issues: string[]): ChatMessage[] {
  return [
    ...messages,
    { role: 'assistant', content: answer },
    {
      role: 'user',
      content: [
        'The app could not use parts of that script:',
        ...issues.map((i) => `- ${i}`),
        '',
        'Write the whole script again with these fixed. Use only the places, spots, props, animations, feelings and other',
        'words from the lists, exactly as written there, and only one prop action per line. Keep the story the same.',
        'Output ONLY the script.',
      ].join('\n'),
    },
  ];
}

/**
 * The same instructions the built-in AI gets, as one message to paste into any AI chat app (ChatGPT,
 * Gemini, Claude, Copilot…). Its reply is pasted back and tidied with cleanScript.
 */
export function externalPrompt(messages: ChatMessage[]): string {
  const part = (role: ChatMessage['role']) =>
    messages
      .filter((m) => m.role === role)
      .map((m) => m.content)
      .join('\n\n');
  const graphicsOnly = part('system').includes('motion designer');
  return [
    graphicsOnly
      ? 'I am making a motion graphics video in an app that performs a script written in a special format.'
      : 'I am making a 3D animated film in an app that performs a script written in a special format.',
    'Please write the script for me, following the instructions below exactly.',
    '',
    '# INSTRUCTIONS',
    '',
    part('system'),
    '',
    '# MY STORY',
    '',
    part('user'),
    '',
    '# BEFORE YOU REPLY, CHECK',
    ...(graphicsOnly
      ? [
          '1. Every line starts with a label from the catalogue (section 5) and every word in brackets is from its lists.',
          '2. Each part starts with a "Background:" line, and the text on screen is short.',
          '3. The reply starts with the "Title:" line and ends with "The End".',
        ]
      : [
          '1. Every word inside brackets is in the catalogue (section 6); replace any other with the nearest one that is.',
          '2. Every "Scene:", "Music:" and "Sound:" line uses only catalogue words, and every prop used was placed first.',
          '3. Each scene places its characters, someone moves every two or three lines, and the story has a clear ending.',
          '4. The reply starts with the "Title:" line and ends with "The End".',
        ]),
    '',
    'Reply with ONLY the script: no introduction, no explanation, no markdown and no code block.',
  ].join('\n');
}

/** A follow-up for the other AI app listing what the app could not use, so it rewrites the script. */
export function externalFixPrompt(issues: string[]): string {
  return repairMessages([], '', issues).at(-1)!.content;
}
