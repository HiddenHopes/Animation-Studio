import type { RigFix } from './rigFix';
export type Vec3 = [number, number, number];

/** How the value travels from this keyframe to the next one. */
export type Interpolation = 'linear' | 'ease' | 'step';

export interface Keyframe {
  time: number;
  value: Vec3;
  interp: Interpolation;
}

export type TransformProp = 'position' | 'rotation' | 'scale';
export const TRANSFORM_PROPS: TransformProp[] = ['position', 'rotation', 'scale'];

/** Rotation is Euler XYZ in degrees. */
export interface Transform {
  position: Vec3;
  rotation: Vec3;
  scale: Vec3;
}

export type PrimitiveShape = 'box' | 'sphere' | 'cylinder' | 'cone';

/** VRM humanoid bone names. Motions are authored against these, so they play on any VRM. */
export const HUMAN_BONES = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;
export type HumanBone = (typeof HUMAN_BONES)[number];

/** VRM expression presets: emotions, blink, and mouth shapes (visemes) for lip-sync. */
export const EXPRESSIONS = ['happy', 'angry', 'sad', 'relaxed', 'surprised', 'blink', 'aa', 'ih', 'ou', 'ee', 'oh'] as const;
export type Expression = (typeof EXPRESSIONS)[number];

interface EntityBase {
  id: string;
  name: string;
  color: string;
  /** Used for any property that has no keyframes. */
  transform: Transform;
  tracks: Partial<Record<TransformProp, Keyframe[]>>;
  /** Part of the starter example (the bouncing ball, the crate…); building a script clears it. */
  example?: boolean;
}

export interface Attachment {
  entityId: string;
  bone: HumanBone;
}

/** A stretch of time a prop spends in a character's hand (picked up, then put down or given away). */
export interface HeldSpan {
  start: number;
  end: number;
  characterId: string;
  /** The hand it is in; both hands for big things like a box. */
  hand: 'left' | 'right' | 'both';
}

export interface PrimitiveEntity extends EntityBase {
  kind: 'primitive';
  shape: PrimitiveShape;
  /** When set, the transform is relative to this character bone (e.g. a cup in the right hand). */
  attachTo?: Attachment;
  /** A ready-made object from the prop library (ball, umbrella, book…), shown instead of the plain shape. */
  prop?: string;
  /** When it is carried; between these spans it rests where its position track puts it. */
  held?: HeldSpan[];
  /** Times it is not in the picture (in another scene). */
  offstage?: TimeSpan[];
  /** Placed by script mode; replaced whenever the script is rebuilt. */
  generated?: boolean;
}

export interface MotionClip {
  id: string;
  motion: string;
  start: number;
  duration: number;
  speed: number;
}

export interface ExpressionClip {
  id: string;
  expression: Expression;
  start: number;
  duration: number;
  weight: number;
}

/** Mouth shapes used for lip-sync (a subset of the expressions above). */
export const VISEMES = ['aa', 'ih', 'ou', 'ee', 'oh'] as const;
export type Viseme = (typeof VISEMES)[number];

/** Mouth movement worked out from a voice recording, one entry per frame at `rate` frames per second. */
export interface LipSync {
  rate: number;
  /** How open the mouth is, 0–1. */
  open: number[];
  shape: Viseme[];
}

export interface VoiceClip {
  id: string;
  /** Audio file in local storage. */
  assetId: string;
  /** What is said, or the file name for uploads and recordings. */
  label: string;
  start: number;
  /** Length of the audio; voice clips can be moved but not stretched. */
  duration: number;
  volume: number;
  lipSyncEnabled: boolean;
  lipSync: LipSync;
  /** How a script line was spoken, so it can be recorded again where the audio file is missing. */
  tts?: SpokenWith;
}

export interface SpokenWith {
  voice: string;
  speed: number;
  pitch: number;
}

/** Clothes, hair and accessories a script's cast line can ask for; the look's own are used where absent. */
export interface Outfit {
  /** Lower clothes: trousers, shorts or (with skirt) the legs. */
  bottom?: string;
  hair?: string;
  hairStyle?: HairStyle;
  /** The main colour is a dress or skirt. */
  skirt?: boolean;
  shorts?: boolean;
  /** A hat in this colour; `hatStyle` says which kind (a cap if absent). */
  hat?: string;
  hatStyle?: HatStyle;
  glasses?: boolean;
  /** A beard in this colour; `beardStyle` says which kind (full if absent). */
  beard?: string;
  beardStyle?: BeardStyle;
  /** A moustache on its own, in this colour. */
  mustache?: string;
  mustacheStyle?: MustacheStyle;
  shoes?: string;
  /** Tall boots in the shoe colour. */
  boots?: boolean;
  /** Shirt sleeves: long or short (each look has its own if absent). */
  sleeves?: 'short' | 'long';
  /** A shirt collar. */
  collar?: boolean;
  /** An open jacket in this colour over the shirt (with long sleeves). */
  jacket?: string;
  /** A tie or bow tie in this colour. */
  tie?: string;
  tieStyle?: 'tie' | 'bowtie';
  /** A scarf (muffler) round the neck whose ends swing. */
  scarf?: string;
  /** A cape from the shoulders that flows behind. */
  cape?: string;
  gloves?: string;
  belt?: string;
  necklace?: string;
  earrings?: string;
  backpack?: string;
}

export type HairStyle = 'short' | 'long' | 'bun' | 'pigtails' | 'balding' | 'curly' | 'ponytail' | 'bob' | 'afro' | 'spiky' | 'mohawk' | 'buzz' | 'braid';
export type HatStyle = 'cap' | 'beanie' | 'tophat' | 'cowboy' | 'sunhat' | 'crown' | 'beret' | 'headband' | 'bow' | 'hardhat';
export type BeardStyle = 'full' | 'goatee' | 'stubble';
export type MustacheStyle = 'classic' | 'handlebar' | 'pencil';

/** How a voice is made to sound: quieter or louder, higher or lower. */
export type VoiceTone = 'normal' | 'whisper' | 'shout';

export type CharacterSource =
  | { type: 'mannequin' }
  /** A built-in character (person or animal) from the character library. */
  | { type: 'look'; look: string }
  | {
      type: 'vrm';
      assetId: string;
      fileName: string;
      /**
       * The built-in look it stands in for when planning, sounds and story writing: an animal for
       * a model rigged on four legs ("dog"), none for a person.
       */
      like?: string;
      /** Where its face is, measured once the model has loaded: height and how far ahead of its feet, in metres. */
      face?: [number, number];
      /** The user's corrections to the skeleton the app fitted, for a model that came without one. */
      rig?: RigFix;
    };

/** A stretch of time, in seconds. */
export interface TimeSpan {
  start: number;
  end: number;
}

export interface CharacterEntity extends EntityBase {
  kind: 'character';
  source: CharacterSource;
  /** Text-to-speech voice used for this character's dialogue. */
  ttsVoice?: string;
  motions: MotionClip[];
  expressions: ExpressionClip[];
  voices: VoiceClip[];
  /** Times the character is not in the picture: in another scene, before entering or after leaving. */
  offstage?: TimeSpan[];
  /** Clothes and hair that differ from the look's. */
  outfit?: Outfit;
  /** Voice pitch, 1 = the voice as it is; above 1 is higher. */
  voicePitch?: number;
}

/** A camera that shots can cut to. It looks along its local -Z axis. */
export interface CameraEntity extends EntityBase {
  kind: 'camera';
  /** Vertical field of view in degrees. */
  fov: number;
  /** Placed by script mode; replaced whenever the script is rebuilt. */
  generated?: boolean;
}

export type Entity = PrimitiveEntity | CharacterEntity | CameraEntity;
export type ClipKind = 'motion' | 'expression' | 'voice';

/** A cut to a camera. It lasts until the next shot starts, or the scene ends. */
export interface Shot {
  id: string;
  cameraId: string;
  start: number;
}

/** Time of day, which sets the sky and the light. */
export type Light = 'day' | 'morning' | 'evening' | 'night';
export type Weather = 'clear' | 'cloudy' | 'rain' | 'storm' | 'snow' | 'fog';
export type Wind = 'calm' | 'breeze' | 'strong';

/** Background music, by mood. */
export type Music =
  | 'none'
  | 'happy'
  | 'calm'
  | 'sad'
  | 'tense'
  | 'mysterious'
  | 'adventure'
  | 'funny'
  | 'romantic'
  | 'spooky'
  | 'lullaby'
  | 'triumphant'
  | 'festive'
  | 'jazzy';

/** Where something takes place and in what conditions. */
export interface Setting {
  world: string;
  light: Light;
  weather: Weather;
  wind: Wind;
  /** Music playing from here on; none if absent. */
  music?: Music;
}

/** From `start` on, the video moves to another setting: a new scene, or a change of weather. */
export interface SettingChange extends Setting {
  id: string;
  start: number;
}

/** A one-off sound effect, such as a knock on the door. */
export interface SoundClip {
  id: string;
  /** Id from the sound effect library. */
  sound: string;
  start: number;
  volume: number;
}

/** Text shown over the picture: a title card, a caption such as "Later that night…", or the end card. */
export interface Caption {
  id: string;
  kind: 'title' | 'caption' | 'end';
  text: string;
  start: number;
  duration: number;
}

/** The picture fades between black (1) and visible (0) over this stretch. */
export interface Fade {
  id: string;
  start: number;
  duration: number;
  from: number;
  to: number;
}

/** How loud the background sounds and the music are, 0–1. */
export interface SoundLevels {
  ambience: number;
  music: number;
  effects: number;
}

/** How the video is drawn: 3D, or 2D (flat colours, ink outlines and a flat side-on stage). */
export type DrawStyle = '3d' | '2d';

export interface Scene {
  duration: number;
  fps: number;
  /** 3D if absent. */
  style?: DrawStyle;
  entities: Entity[];
  shots: Shot[];
  /** Voice-only lines that belong to no character (a narrator). */
  narration: VoiceClip[];
  /** The built-in world (background and scenery) the video opens in; the plain studio if absent. */
  world?: string;
  /** Opening time of day, weather and wind; day, clear and calm if absent. */
  light?: Light;
  weather?: Weather;
  wind?: Wind;
  /** Later scenes or changes of weather, in time order. */
  changes?: SettingChange[];
  /** Opening music. */
  music?: Music;
  sounds?: SoundClip[];
  captions?: Caption[];
  fades?: Fade[];
  /** Show what is said at the bottom of the picture. */
  subtitles?: boolean;
  /** Background sound, music and effects volumes; defaults if absent. */
  levels?: SoundLevels;
  /** Motion graphics drawn over the picture (text, bubbles, stickers, transitions...), back to front. */
  graphics?: Graphic[];
}

/* Motion graphics: a 2D layer over the video. Places and sizes are fractions of the frame (x across
 * and y down from the top-left), and sizes are fractions of the frame's height, so a graphic looks
 * the same at any resolution. */

export type GraphicKind =
  | 'text'
  | 'lowerThird'
  | 'banner'
  | 'bubble'
  | 'thought'
  | 'callout'
  | 'shape'
  | 'sticker'
  | 'counter'
  | 'progress'
  | 'confetti'
  | 'transition'
  /** A full-frame coloured or patterned background, under every other graphic. */
  | 'backdrop';

/** How a graphic comes in (and, played backwards, goes out). The last three reveal text bit by bit. */
export type GraphicEffect =
  | 'none'
  | 'fade'
  | 'pop'
  | 'zoom'
  | 'slide-left'
  | 'slide-right'
  | 'slide-up'
  | 'slide-down'
  | 'spin'
  | 'drop'
  | 'wipe'
  | 'blur'
  | 'typewriter'
  | 'words'
  | 'letters';

/** A movement repeated while the graphic is on screen. */
export type GraphicLoop = 'none' | 'pulse' | 'float' | 'wiggle' | 'shake' | 'flash' | 'spin' | 'bounce';

export type GraphicFont = 'sans' | 'rounded' | 'serif' | 'mono' | 'comic' | 'impact';
export type GraphicShape = 'rect' | 'round' | 'circle' | 'star' | 'heart' | 'burst' | 'arrow' | 'line';
export type GraphicTransition = 'wipe' | 'iris' | 'slide' | 'flash' | 'bars';
/** How a backdrop is painted: `color` alone, or with `accent` as a second colour. Patterns drift slowly. */
export type GraphicPattern = 'plain' | 'gradient' | 'rays' | 'dots' | 'grid' | 'stripes' | 'bokeh';

/** A graphic's place and look at a moment, `time` seconds after it starts; between keys it eases. */
export interface GraphicKey {
  time: number;
  x: number;
  y: number;
  scale: number;
  rotation: number;
  opacity: number;
}

export interface Graphic {
  id: string;
  name: string;
  kind: GraphicKind;
  start: number;
  duration: number;
  /** Centre, as fractions of the frame's width and height. */
  x: number;
  y: number;
  scale: number;
  /** Degrees, clockwise. */
  rotation: number;
  /** 0 to 1. */
  opacity: number;
  text: string;
  /** A second, smaller line: a lower third's role, a progress bar's label. */
  subtext?: string;
  font: GraphicFont;
  /** Letter height, as a fraction of the frame's height. */
  size: number;
  bold: boolean;
  color: string;
  /** A second colour: the bar of a lower third, a shape's outline, a bubble's border. */
  accent: string;
  /** Box behind text, if any. */
  background?: string;
  /** A box's size, for shapes, banners, bars and the widest a bubble's text runs (fractions of the frame's height). */
  width: number;
  height: number;
  shape?: GraphicShape;
  transition?: GraphicTransition;
  pattern?: GraphicPattern;
  /** A counter counts, and a progress bar fills, from `from` to `to` (a bar in percent). */
  from?: number;
  to?: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  enter: GraphicEffect;
  exit: GraphicEffect;
  /** How long coming in and going out take, in seconds. */
  enterTime: number;
  exitTime: number;
  loop: GraphicLoop;
  /**
   * A character to stay with as it and the camera move: a bubble or tag sits `offset` from its head
   * (fractions of the frame), and a callout points at it.
   */
  follow?: string;
  offset?: [number, number];
  /** Where a callout points when it follows no one. */
  target?: [number, number];
  /** Animated place, size, turn and opacity; when present they replace x, y, scale, rotation and opacity. */
  keys?: GraphicKey[];
  /** Made by building a script, so building it again replaces it (graphics added by hand stay). */
  fromScript?: boolean;
}

export type LineGap = 'short' | 'normal' | 'long';

/** The play-style script a scene can be built from, kept so it can be edited and rebuilt. */
export interface ScriptSettings {
  text: string;
  /** Text-to-speech voice per speaker, keyed by lower-case name. */
  voices: Record<string, string>;
  autoCamera: boolean;
  gap: LineGap;
  /** The short story idea the AI expanded into this script, kept so it can be rewritten. */
  idea?: string;
  /** Built-in look for each new speaker, keyed by lower-case name; guessed from the name if absent. */
  looks?: Record<string, string>;
  /** Show the spoken words at the bottom of the picture. */
  subtitles?: boolean;
  /** Animals speak like people; otherwise their lines are their own calls (a bark, a moo). A script's "Animals:" line wins. */
  animalsTalk?: boolean;
}

export interface Project {
  version: 1;
  name: string;
  scene: Scene;
  script?: ScriptSettings;
}
