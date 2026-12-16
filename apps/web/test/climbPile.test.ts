import { describe, expect, it } from 'vitest';
import { climbColour, climbCornerOf, qmarkClimbCorner } from '../src/board/BoardView';

/*
 * A Climbing unit on the board (ASLRB B11.42, B11.43): it is drawn on the corner of its hex it Climbs at, as a Climb counter
 * is placed with its arrow on that vertex, and its badge is the colour of its level.
 */
describe('a unit on a cliff face is drawn at its corner', () => {
  it('reads the corner from the unit\'s tags, and none for a unit that is not Climbing', () => {
    expect(climbCornerOf({ tags: { climb: 1, climbAt: '3D3|4' } })).toBe(4);
    expect(climbCornerOf({ tags: { climb: 0, climbAt: '3D3|0' } })).toBe(0);
    expect(climbCornerOf({ tags: {} })).toBeNull();
    // A tag left without the other is no position.
    expect(climbCornerOf({ tags: { climbAt: '3D3|4' } })).toBeNull();
    expect(climbCornerOf({ tags: { climb: 1, climbAt: '3D3|9' } })).toBeNull();
  });

  it('the "?" of a concealed stack is drawn with its units on the face, unless it still conceals a unit standing in the hex (A12.1)', () => {
    const climber = { tags: { concealed: true, climb: 1, climbAt: '3D3|5' } };
    const known = { tags: { climb: 1, climbAt: '3D3|5' } };
    expect(qmarkClimbCorner([climber, climber, known])).toBe(5);
    expect(qmarkClimbCorner([climber, { tags: { concealed: true } }])).toBeNull();
    // Concealed units at two corners: the "?" counters go on the first pile, in the order of the piles' places.
    expect(qmarkClimbCorner([climber, { tags: { concealed: true, climb: 1, climbAt: '3D3|0' } }])).toBe(0);
    expect(qmarkClimbCorner([{ tags: { concealed: true, climb: 2, climbAt: '3D3|5' } }, climber])).toBe(5);
    expect(qmarkClimbCorner([known])).toBeNull();
    expect(qmarkClimbCorner([])).toBeNull();
  });

  it('each level has its counter\'s colour: 0 white, 1 grey, 2 yellow', () => {
    expect([0, 1, 2].map(climbColour)).toEqual([0xffffff, 0xc4c4c4, 0xffff55]);
  });
});
