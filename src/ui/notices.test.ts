import { afterEach, describe, expect, it, vi } from 'vitest';
import { currentNotices, dismiss, notify } from './notices';

describe('notices', () => {
  afterEach(() => {
    for (const n of currentNotices()) dismiss(n.id);
    vi.useRealTimers();
  });

  it('replaces a message with the same id, so a busy line becomes its result', () => {
    notify('Opening a.json…', 'busy', 'file');
    notify('Could not open a.json: damaged', 'error', 'file');
    expect(currentNotices()).toEqual([{ id: 'file', text: 'Could not open a.json: damaged', kind: 'error' }]);
  });

  it('keeps errors until hidden, and hides information by itself', () => {
    vi.useFakeTimers();
    const error = notify('Broken');
    notify('Done', 'info');
    vi.advanceTimersByTime(6000);
    expect(currentNotices().map((n) => n.text)).toEqual(['Broken']);
    dismiss(error);
    expect(currentNotices()).toEqual([]);
  });

  it('does not let an old timer hide a message that replaced it', () => {
    vi.useFakeTimers();
    notify('Saved', 'info', 'x');
    notify('Failed', 'error', 'x');
    vi.advanceTimersByTime(6000);
    expect(currentNotices().map((n) => n.text)).toEqual(['Failed']);
  });
});
