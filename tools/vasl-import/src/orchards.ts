/**
 * Orchard trees from a VASL board image. VASL draws every orchard tree in its own palette colours (OrchL_2…OrchL6 for
 * the canopy at each level, OrchTrees for the trunk marks it shows out of season; `boardData/colors`), so each
 * connected blob of those colours is one tree. The board view redraws out-of-season orchards from this list: the
 * high-resolution redraws put their trees where VASL's are, and the LOS raster only marks the orchard's area as a
 * whole, not its trees.
 */
import sharp from 'sharp';

/** VASL's orchard colours (`boardData/colors`, VASL 6.x): the canopy at levels -2…6 and the out-of-season trunks. */
export const ORCHARD_COLORS: readonly [number, number, number][] = [
  [85, 100, 46], // OrchL_2
  [83, 98, 45], // OrchL_1
  [83, 98, 46], // OrchL0
  [83, 98, 47], // OrchL1
  [83, 98, 48], // OrchL2
  [83, 98, 49], // OrchL3
  [83, 98, 50], // OrchL4
  [83, 98, 51], // OrchL5
  [83, 98, 52], // OrchL6
  [82, 98, 46], // OrchTrees
];

/** One tree: its centre and the radius of a disc of its canopy's area, in VASL board pixels, to one decimal. */
export type OrchardTree = [x: number, y: number, r: number];

/** Smaller blobs are stray pixels of the colour, not trees (a tree is some 150–250 pixels). */
const MIN_TREE_PX = 8;

/** The trees in a board image's RGBA pixels (`w` × `h`), top to bottom then left to right. */
export function orchardTrees(rgba: Uint8Array | Buffer, w: number, h: number): OrchardTree[] {
  const keys = new Set(ORCHARD_COLORS.map(([r, g, b]) => (r << 16) | (g << 8) | b));
  const mask = new Uint8Array(w * h);
  for (let p = 0; p < w * h; p++) if (keys.has((rgba[p * 4]! << 16) | (rgba[p * 4 + 1]! << 8) | rgba[p * 4 + 2]!)) mask[p] = 1;
  const out: OrchardTree[] = [];
  const stack: number[] = [];
  for (let s = 0; s < w * h; s++) {
    if (mask[s] !== 1) continue;
    mask[s] = 2;
    stack.push(s);
    let n = 0, sx = 0, sy = 0;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p / w) | 0;
      n++;
      sx += x;
      sy += y;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const qx = x + dx, qy = y + dy;
          if (qx < 0 || qy < 0 || qx >= w || qy >= h) continue;
          const q = qy * w + qx;
          if (mask[q] === 1) {
            mask[q] = 2;
            stack.push(q);
          }
        }
      }
    }
    if (n < MIN_TREE_PX) continue;
    const r1 = (v: number) => Math.round(v * 10) / 10;
    out.push([r1(sx / n + 0.5), r1(sy / n + 0.5), r1(Math.sqrt(n / Math.PI))]);
  }
  return out;
}

/** The trees in a board's GIF (as in its VASL archive). */
export async function orchardTreesOfGif(gif: Uint8Array): Promise<OrchardTree[]> {
  const { data, info } = await sharp(Buffer.from(gif)).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return orchardTrees(data, info.width, info.height);
}

/**
 * Stops an import that found no trees on a board whose map has orchards: VASL's orchard palette has changed (or the
 * image is the wrong one), and writing empty data would silently leave the board's orchards as printed.
 */
export function checkOrchardTrees(board: string, hexes: Record<string, { terrain: string; features?: string[] }>, trees: OrchardTree[]): void {
  const orchards = Object.values(hexes).filter((h) => h.terrain === 'orchard' || h.features?.some((f) => f === 'orchard-road' || f.startsWith('orchard-road:'))).length;
  if (orchards && !trees.length) {
    throw new Error(`board ${board}: ${orchards} orchard hexes but no orchard trees found in its image; check ORCHARD_COLORS against VASL's boardData/colors`);
  }
}
