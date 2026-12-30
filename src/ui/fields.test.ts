import { describe, expect, it } from 'vitest';
import { nudge, stepSize } from './fields';

describe('number field steps', () => {
  it('Shift takes ten steps and Alt a tenth of one', () => {
    expect(stepSize(0.1, { shiftKey: false, altKey: false })).toBe(0.1);
    expect(stepSize(0.1, { shiftKey: true, altKey: false })).toBeCloseTo(1);
    expect(stepSize(5, { shiftKey: false, altKey: true })).toBe(0.5);
  });

  it('rounds away float noise and stays in range', () => {
    expect(nudge(0.2, 0.1)).toBe(0.3);
    expect(nudge(0.05, -0.1, 0)).toBe(0);
    expect(nudge(118, 5, 5, 120)).toBe(120);
    expect(nudge(-1.7, 0.1)).toBe(-1.6);
  });
});
