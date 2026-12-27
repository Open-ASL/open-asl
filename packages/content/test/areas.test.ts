import { describe, expect, it } from 'vitest';
import { parseHex } from '../src/scenarios/areas';

/* The scenario area helpers read a hex id as board, hexrow and number; a board is a letter (y) or a number (3, 24). */
describe('Scenario area helpers', () => {
  it('read the hexes of a lettered and of a numbered board alike', () => {
    expect(parseHex('yN5')).toEqual({ id: 'yN5', board: 'y', row: 'N', col: 14, n: 5 });
    expect(parseHex('3N5')).toEqual({ id: '3N5', board: '3', row: 'N', col: 14, n: 5 });
    expect(parseHex('24GG10')).toEqual({ id: '24GG10', board: '24', row: 'GG', col: 33, n: 10 });
    // Not a printed hex: an offboard hex beyond column A, and a Location id.
    expect(parseHex('3#-11')).toBeNull();
    expect(parseHex('3N5:1')).toBeNull();
  });
});
