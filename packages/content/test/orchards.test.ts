import { describe, expect, it } from 'vitest';
import { GEO, columnIndex, parseHexName } from '@asl/rules';
import { availableBoards, boardHexes, boardOrchardTrees } from '../src';

/*
 * The orchard tree data imported from VASL (`generated/orchards.json`, from `tools/vasl-import`) against the map: the
 * board view draws out-of-season orchards from it, so a board added without it, or data from a changed VASL palette
 * or the wrong board, must fail here rather than draw trees in the wrong places (or none). The rules never read it.
 */

const isOrchard = (h: { terrain: string; features?: string[] }) => h.terrain === 'orchard' || !!h.features?.some((f) => f === 'orchard-road' || f.startsWith('orchard-road:'));

/** A hex's board-local centre in VASL board pixels (VASL Map.java geometry). */
function centre(id: string): { x: number; y: number } {
  const p = parseHexName(id)!;
  const col = columnIndex(p.col);
  const { hexWidth, hexHeight, width } = GEO.px;
  return { x: Math.min(hexWidth * col, width - 1), y: col % 2 === 0 ? hexHeight * p.row - hexHeight / 2 : hexHeight * p.row };
}

describe('orchard tree data from VASL', () => {
  for (const board of availableBoards()) {
    it(`board ${board}: trees exactly where the map has orchards`, () => {
      const hexes = Object.entries(boardHexes(board));
      const orchards = hexes.filter(([, h]) => isOrchard(h)).map(([id]) => id);
      const trees = boardOrchardTrees(board);
      // Data for every board with orchards, and none for a board without.
      expect(trees.length > 0).toBe(orchards.length > 0);
      if (!trees.length) return;
      const centres = hexes.map(([id]) => ({ id, ...centre(id) }));
      const orchardSet = new Set(orchards);
      for (const [x, y, r] of trees) {
        // A tree stands in an orchard hex: the hex whose centre is nearest it.
        let best = centres[0]!, bd = Infinity;
        for (const c of centres) {
          const d = Math.hypot(c.x - x, c.y - y);
          if (d < bd) { bd = d; best = c; }
        }
        expect(orchardSet.has(best.id), `tree at ${x},${y} lies in ${best.id}, which is not an orchard`).toBe(true);
        // And is tree-sized (VASL draws them some 7–8 pixels in radius).
        expect(r).toBeGreaterThan(4);
        expect(r).toBeLessThan(12);
      }
      // VASL draws about four trees to an orchard hex.
      const perHex = trees.length / orchards.length;
      expect(perHex).toBeGreaterThan(2);
      expect(perHex).toBeLessThan(6);
    });
  }
});
