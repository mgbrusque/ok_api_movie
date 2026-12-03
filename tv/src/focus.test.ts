import { describe, it, expect } from 'vitest';
import { nextIndex } from './focus';
const box = (left: number, top: number, width = 100) => ({ left, top, width, height: 60 });
describe('remote navigation', () => {
  it('keeps horizontal movement in the same row', () => {
    expect(nextIndex(box(0, 0), [box(110, 0), box(10, 70)], 'ArrowRight')).toBe(0);
  });
  it('keeps the column when moving between result rows', () => {
    expect(nextIndex(box(110, 0), [box(0, 70), box(110, 70), box(220, 70)], 'ArrowDown')).toBe(1);
  });
  it('stays at the edge instead of jumping backwards', () => {
    expect(nextIndex(box(0, 0), [box(110, 0)], 'ArrowLeft')).toBe(-1);
  });
  it('enters the wide search input before the duration filter when moving down', () => {
    const brand = box(18, 18, 220);
    const input = box(80, 85, 840);
    const filter = box(18, 165, 165);
    expect(nextIndex(brand, [input, filter], 'ArrowDown')).toBe(0);
  });
  it('returns from a duration filter to the wide search input before the header', () => {
    const filter = box(18, 165, 165);
    const input = box(80, 85, 840);
    const brand = box(18, 18, 220);
    expect(nextIndex(filter, [brand, input], 'ArrowUp')).toBe(1);
  });
});
