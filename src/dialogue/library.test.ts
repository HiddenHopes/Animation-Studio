import { describe, expect, it } from 'vitest';
import { getMotion } from '../engine/motions';
import { evaluateExpressions, sampleLipSync } from '../engine/pose';
import { createCharacter } from '../engine/project';
import type { VoiceClip } from '../engine/types';
import { DIALOGUE } from './library';

describe('dialogue library', () => {
  it('has around 500 lines', () => {
    expect(DIALOGUE.reduce((n, c) => n + c.lines.length, 0)).toBeGreaterThanOrEqual(500);
  });

  it('uses motions that exist and has unique category ids', () => {
    for (const c of DIALOGUE) expect(getMotion(c.motion), c.id).toBeDefined();
    expect(new Set(DIALOGUE.map((c) => c.id)).size).toBe(DIALOGUE.length);
  });

  it('has no duplicate lines within a category', () => {
    for (const c of DIALOGUE) expect(new Set(c.lines).size, c.id).toBe(c.lines.length);
  });
});

describe('lip-sync playback', () => {
  const clip: VoiceClip = {
    id: 'v',
    assetId: 'a',
    label: 'Hi',
    start: 1,
    duration: 0.1,
    volume: 1,
    lipSyncEnabled: true,
    lipSync: { rate: 30, open: [0, 1, 0.5], shape: ['aa', 'oh', 'oh'] },
  };

  it('interpolates openness between frames', () => {
    const mouth = sampleLipSync(clip, 1 + 1.5 / 30)!;
    expect(mouth.shape).toBe('oh');
    expect(mouth.open).toBeCloseTo(0.75);
  });

  it('is silent outside the clip or when switched off', () => {
    expect(sampleLipSync(clip, 0.5)).toBeNull();
    expect(sampleLipSync({ ...clip, lipSyncEnabled: false }, 1.03)).toBeNull();
  });

  it('drives the mouth expressions of the character', () => {
    const c = createCharacter({ type: 'mannequin' });
    c.voices = [clip];
    expect(evaluateExpressions(c, 1 + 1 / 30).oh).toBeCloseTo(1);
  });
});
