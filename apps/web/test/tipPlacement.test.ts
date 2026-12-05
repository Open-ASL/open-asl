import { describe, expect, it } from 'vitest';
import { clearTip } from '../src/board/tipPlacement';

/** A hint card 100 wide between y 80 and 120, beside a hovered dot at x 200. */
const hovered = { x: 200, y: 100, r: 10 };
const place = (dots: { x: number; y: number; r: number }[], left: boolean, min = -Infinity, max = Infinity) =>
  clearTip({ edge: left ? 185 : 215, left }, left ? 215 : 185, 100, 80, 120, dots, 5, min, max);

describe('a Bypass corner hint card keeps clear of the corner dots', () => {
  it('stays beside its own dot when nothing is in the way', () => {
    expect(place([hovered], true)).toEqual({ edge: 185, left: true });
    expect(place([hovered], false)).toEqual({ edge: 215, left: false });
  });

  it('never lies on its own dot', () => {
    expect(clearTip({ edge: 205, left: true }, 215, 100, 80, 120, [hovered], 5)).toEqual({ edge: 185, left: true });
  });

  it('moves further out past a dot it would cover, and past the next one that move would cover', () => {
    const a = { x: 150, y: 100, r: 10 };
    const b = { x: 70, y: 110, r: 10 };
    expect(place([hovered, a], true)).toEqual({ edge: 135, left: true });
    expect(place([hovered, a, b], true)).toEqual({ edge: 55, left: true });
    expect(place([hovered, { x: 250, y: 100, r: 10 }], false)).toEqual({ edge: 265, left: false });
  });

  it('ignores a dot above or below the card', () => {
    expect(place([hovered, { x: 150, y: 60, r: 10 }, { x: 150, y: 140, r: 10 }], true)).toEqual({ edge: 185, left: true });
  });

  it('goes to the other side when the push would run it off the pane, and stays put when both sides would', () => {
    const a = { x: 150, y: 100, r: 10 };
    expect(place([hovered, a], true, 40)).toEqual({ edge: 215, left: false });
    expect(place([hovered, a], true, 40, 300)).toEqual({ edge: 135, left: true });
  });
});
