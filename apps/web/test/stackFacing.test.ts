import { describe, expect, it } from 'vitest';
import { spineCompassIndex, spineName } from '../src/board/StackPeek';

describe('spineName (vehicle/Gun facing in scenario compass orientation)', () => {
  it('maps spines 0..5 to NE, E, SE, SW, W, NW when north is up (default)', () => {
    expect([0, 1, 2, 3, 4, 5].map((d) => spineName(d))).toEqual(['NE', 'E', 'SE', 'SW', 'W', 'NW']);
    expect([0, 1, 2, 3, 4, 5].map((d) => spineName(d, { N: 'N' }))).toEqual(['NE', 'E', 'SE', 'SW', 'W', 'NW']);
  });

  it('rotates spines 180° when scenario north is at the bottom (N: S)', () => {
    expect([0, 1, 2, 3, 4, 5].map((d) => spineName(d, { N: 'S' }))).toEqual(['SW', 'W', 'NW', 'NE', 'E', 'SE']);
  });

  it('rotates spines 270° when scenario north is on the right (N: E, e.g. NORTH_RIGHT)', () => {
    expect([0, 1, 2, 3, 4, 5].map((d) => spineName(d, { N: 'E' }))).toEqual(['NW', 'N', 'NE', 'SE', 'S', 'SW']);
  });

  it('rotates spines 90° when scenario north is on the left (N: W, e.g. NORTH_LEFT)', () => {
    expect([0, 1, 2, 3, 4, 5].map((d) => spineName(d, { N: 'W' }))).toEqual(['SE', 'S', 'SW', 'NW', 'N', 'NE']);
  });

  it('returns "?" / null for out-of-range spine directions', () => {
    expect(spineCompassIndex(-1)).toBeNull();
    expect(spineCompassIndex(6)).toBeNull();
    expect(spineName(99)).toBe('?');
  });
});
