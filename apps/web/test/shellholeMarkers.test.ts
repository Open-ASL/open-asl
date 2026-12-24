import { describe, expect, it } from 'vitest';
import { ASL_TESTBED_SHELLHOLES_SCENARIO, staticsFor } from '@asl/content';
import { redrawnShellholeMarkers } from '../src/board/shellholeMarkers';

/*
 * The shellhole counter on hexes an SSR redraws as shellholes (ASLRB B2): drawn where the board art does not show them,
 * left off where the scenario draws the board with its own art.
 */
describe('redrawn shellholes on the map', () => {
  it('marks every hex the redraw makes shellholes when the board has no art of its own', () => {
    const st = staticsFor(ASL_TESTBED_SHELLHOLES_SCENARIO, { los: 'grid' });
    const marked = redrawnShellholeMarkers(st);
    const orchards = [...st.map.hexes()].filter((h) => h.terrain === 'shellholes').map((h) => h.id);
    expect(orchards.length).toBeGreaterThan(0);
    expect([...marked].sort()).toEqual(orchards.sort());
    expect(marked.has('uQ4')).toBe(true);
    // A hex the redraw leaves alone gets none.
    expect(marked.has('uR3')).toBe(false);
  });

  it('marks none on a board drawn with the scenario\'s own overlay', () => {
    const sc = { ...ASL_TESTBED_SHELLHOLES_SCENARIO, boards: ASL_TESTBED_SHELLHOLES_SCENARIO.boards.map((b) => (b.board === 'u' ? { ...b, art: { overlays: ['shellholes'] } } : b)) };
    const st = staticsFor(sc, { los: 'grid' });
    expect([...st.map.hexes()].some((h) => h.terrain === 'shellholes')).toBe(true);
    expect(redrawnShellholeMarkers(st).size).toBe(0);
  });

  it('marks none without a redraw', () => {
    const sc = { ...ASL_TESTBED_SHELLHOLES_SCENARIO, ssr: ASL_TESTBED_SHELLHOLES_SCENARIO.ssr.filter((s) => s.module !== 'redraw-terrain') };
    expect(redrawnShellholeMarkers(staticsFor(sc, { los: 'grid' })).size).toBe(0);
  });
});
