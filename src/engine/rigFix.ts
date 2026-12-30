/**
 * The user's corrections to a skeleton the app fitted to a model (see autorig.ts): joints moved by
 * hand and how softly the body bends at them. Kept with the character in the project (and with the
 * model in My characters), and applied each time the model is rigged, so the fix survives reloads.
 */
export interface RigFix {
  /**
   * Moved joints by bone name ("LeftLowerArm" is the elbow), as [x, y, z] measured from the corner of
   * the model's bounding box (lowest x, y and z) in units of the model's height, in the space the
   * rigger works in: facing +Z, standing on y = 0. So a fix fits the model whatever its file's units.
   */
  joints?: Record<string, [number, number, number]>;
  /** 0 = sharp bends that keep each part to its own bone, 1 = soft, blended bends; 0.5 is the app's own. */
  softness?: number;
}

const isFiniteNumber = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n);

/** Whether data (from a project file, say) is a usable fix. */
export function isRigFix(data: unknown): data is RigFix {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const { joints, softness } = data as Record<string, unknown>;
  if (softness !== undefined && !(isFiniteNumber(softness) && softness >= 0 && softness <= 1)) return false;
  if (joints === undefined) return true;
  if (typeof joints !== 'object' || joints === null || Array.isArray(joints)) return false;
  return Object.values(joints).every((v) => Array.isArray(v) && v.length === 3 && v.every((n) => isFiniteNumber(n) && Math.abs(n) < 10));
}

/** A fix that changes nothing is no fix: undefined, so the project stays as if there were none. */
export function tidyRigFix(fix: RigFix | undefined): RigFix | undefined {
  if (!fix) return undefined;
  const joints = fix.joints && Object.keys(fix.joints).length ? fix.joints : undefined;
  const softness = fix.softness !== undefined && Math.abs(fix.softness - 0.5) > 1e-3 ? fix.softness : undefined;
  if (!joints && softness === undefined) return undefined;
  return { ...(joints && { joints }), ...(softness !== undefined && { softness }) };
}

/** The same fix as text, to tell when a model must be rigged again. */
export const rigFixKey = (fix: RigFix | undefined) => (fix ? JSON.stringify(fix) : '');

/** The other side's bone of a pair ("LeftHand" ↔ "RightHand"), or null for a bone on the middle line. */
export function mirrorBone(name: string): string | null {
  if (name.startsWith('Left')) return `Right${name.slice(4)}`;
  if (name.startsWith('Right')) return `Left${name.slice(5)}`;
  return null;
}

/** Joints in words, for the editor (a person's, and an animal's where its legs use the arm and leg bones). */
export function jointLabel(name: string, body: 'person' | 'quadruped'): string {
  const side = name.startsWith('Left') ? 'left ' : name.startsWith('Right') ? 'right ' : '';
  const part = name.replace(/^(Left|Right)/, '');
  const person: Record<string, string> = {
    Hips: 'pelvis', Spine: 'waist', Chest: 'chest', Neck: 'neck', Head: 'head',
    Shoulder: 'collarbone', UpperArm: 'shoulder', LowerArm: 'elbow', Hand: 'wrist',
    UpperLeg: 'hip', LowerLeg: 'knee', Foot: 'ankle', Toes: 'toes',
  };
  const animal: Record<string, string> = {
    Hips: 'hips', Spine: 'back', Chest: 'shoulders', Neck: 'neck', Head: 'head',
    UpperArm: 'front leg top', LowerArm: 'front knee', Hand: 'front ankle',
    UpperLeg: 'back leg top', LowerLeg: 'back knee', Foot: 'back ankle',
  };
  return `${side}${(body === 'quadruped' ? animal : person)[part] ?? part}`;
}
