import type { Expression, HumanBone } from '../engine/types';

/** 'rightUpperArm' → 'Right upper arm' */
export function boneLabel(bone: HumanBone): string {
  const words = bone.replace(/([A-Z])/g, ' $1').toLowerCase();
  return words[0].toUpperCase() + words.slice(1);
}

export const EXPRESSION_LABELS: Record<Expression, string> = {
  happy: 'Happy',
  angry: 'Angry',
  sad: 'Sad',
  relaxed: 'Relaxed',
  surprised: 'Surprised',
  blink: 'Blink / eyes closed',
  aa: 'Mouth: A (aa)',
  ih: 'Mouth: I (ih)',
  ou: 'Mouth: U (ou)',
  ee: 'Mouth: E (ee)',
  oh: 'Mouth: O (oh)',
};
