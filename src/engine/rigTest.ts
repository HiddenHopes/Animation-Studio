import { defaultClipLength, getMotion, type BodyPlan } from './motions';
import type { CharacterEntity } from './types';

/** A move being tried out on one character, looping, without changing the timeline. */
export interface RigTest {
  entityId: string;
  /** A motion of the library, or {@link STAND_STILL}. */
  motion: string;
  /** Show the skeleton's bones over the character. */
  bones: boolean;
  /** When the test started (performance.now()), so the move plays from its start. */
  since: number;
}

/** Standing at rest: the pose the skeleton was fitted in, nothing moving. */
export const STAND_STILL = 'stand';

/** The moves that show the most about a skeleton: arms up and across, legs bending, the head turning. */
const PERSON_TESTS = ['walk', 'run', 'wave', 'jump', 'sit', 'clap', 'point', 'dance', 'kick', 'bow', 'shake-head', 'celebrate'];
const ANIMAL_TESTS = ['walk', 'run', 'sit', 'lie-down', 'jump', 'sniff', 'beg', 'shake-head', 'howl'];

/** The moves to try on a body, with their names. */
export function testMotions(body: BodyPlan): { id: string; name: string }[] {
  const ids = body === 'quadruped' ? ANIMAL_TESTS : PERSON_TESTS;
  return [
    { id: STAND_STILL, name: 'Stand still' },
    ...ids.flatMap((id) => {
      const def = getMotion(id, body);
      return def ? [{ id, name: def.name }] : [];
    }),
  ];
}

/** A pause before a move that ends (a jump, a bow) plays again, in seconds. */
const BETWEEN = 0.8;

/**
 * The character as it is during a test: doing only the move, looping, `elapsed` seconds after the
 * test began; and the time to pose it at. Its place in the scene is left to the caller.
 */
export function testCharacter(entity: CharacterEntity, motion: string, elapsed: number, body: BodyPlan): { entity: CharacterEntity; time: number } {
  const def = motion === STAND_STILL ? undefined : getMotion(motion, body);
  const still: CharacterEntity = { ...entity, motions: [], expressions: [], voices: [], offstage: undefined };
  if (!def) return { entity: still, time: elapsed };
  const length = defaultClipLength(def);
  const time = def.loop ? elapsed : elapsed % (length + BETWEEN);
  return {
    entity: { ...still, motions: [{ id: 'rig-test', motion: def.id, start: 0, duration: def.loop ? Math.max(length, elapsed + 60) : length, speed: 1 }] },
    time,
  };
}
