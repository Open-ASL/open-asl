import { describe, expect, it } from 'vitest';
import type { GameState } from '@asl/engine';
import { cornerLabel, humanize, parseHexName, scenarioHexName, withoutBoard, type ScenarioDef } from '../src';
import { testMap } from './fixtures';

/*
 * Hex names for people (`labels.ts`, `common/map.ts`): a board is named by a lowercase letter (y, z) or by a number
 * (the ASL boards 1, 2, 3, ...), and a hex id starts with it (yN5, 3N5, 24N5). Players read the hex without it
 * unless the map has several boards.
 */

const on = (...boards: string[]) => ({ boards: boards.map((board) => ({ board, position: 'A' })) }) as Pick<ScenarioDef, 'boards'>;
const env = (...boards: string[]) => ({ statics: { scenario: on(...boards) }, state: { pieces: {} } as unknown as GameState });

describe('Hex names on a numbered board', () => {
  it('a hex or Location id loses its board letter or number, and nothing else', () => {
    expect(withoutBoard('yN5')).toBe('N5');
    expect(withoutBoard('3N5')).toBe('N5');
    expect(withoutBoard('24GG10')).toBe('GG10');
    expect(withoutBoard('3M2:1')).toBe('M2:1');
    expect(withoutBoard('3#-11')).toBe('#-11');
    // Not a board id: a hex already without one, and a number that is no prefix of a hex.
    expect(withoutBoard('N5')).toBe('N5');
    expect(withoutBoard('12')).toBe('12');
    expect(parseHexName('3N5')).toEqual({ board: '3', col: 'N', row: 5 });
  });

  it('one board: the hex is named without the board; several boards: with it', () => {
    expect(scenarioHexName(on('3'), '3N5')).toBe('N5');
    expect(scenarioHexName(on('3'), '3M2:2')).toBe('M2 level 2');
    expect(scenarioHexName(on('24'), '24N5')).toBe('N5');
    expect(scenarioHexName(on('y'), 'yN5')).toBe('N5');
    expect(scenarioHexName(on('3', 'y'), '3N5')).toBe('3N5');
    expect(scenarioHexName(on('3', 'y'), 'yN5')).toBe('yN5');
  });

  it('a message names the hexes of a numbered board as it does a lettered one', () => {
    expect(humanize(env('3'), 'No LOS from 3N5 to 3BB10')).toBe('No LOS from N5 to BB10');
    expect(humanize(env('y'), 'No LOS from yN5 to yBB10')).toBe('No LOS from N5 to BB10');
    expect(humanize(env('3', 'y'), 'No LOS from 3N5 to yBB10')).toBe('No LOS from 3N5 to yBB10');
    // A number before a hex name is a board only when the map has that board.
    expect(humanize(env('y'), 'range 3N5')).toBe('range 3N5');
  });

  it('a corner on the edge of a numbered board is named as on a lettered one, without the board', () => {
    // Two of the hexes round A1 are offboard beyond column A: they have no printed label, only an id.
    const labels = (board: string) => [0, 1, 2, 3, 4, 5].map((k) => cornerLabel(testMap({}, board), `${board}A1`, k));
    expect(labels('3')).toEqual(['A1-B0-B1', 'A1-B1-A2', 'A1-A2-#-11', 'A1-#-11-#-10', 'A1-#-10-A0', 'A1-A0-B0']);
    expect(labels('3')).toEqual(labels('y'));
  });
});
