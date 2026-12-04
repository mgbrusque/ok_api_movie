import { describe, expect, it } from 'vitest';
import { playerBackAction } from './playerNavigation';

describe('remote Back while watching a film', () => {
  it('hides visible fullscreen controls before leaving the film', () => {
    expect(playerBackAction(true, true, false)).toBe('hide');
    expect(playerBackAction(true, false, false)).toBe('close');
  });
  it('also hides an open quality menu together with fullscreen controls', () => {
    expect(playerBackAction(true, true, true)).toBe('hide');
    expect(playerBackAction(true, false, true)).toBe('hide');
  });
  it('preserves ordinary quality cancellation outside fullscreen', () => {
    expect(playerBackAction(false, true, true)).toBe('quality');
    expect(playerBackAction(false, true, false)).toBe('close');
  });
});
