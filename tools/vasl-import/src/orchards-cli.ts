/**
 * Regenerates `packages/content/src/generated/orchards.json` (each board's orchard trees) from the board images of a
 * VASL checkout, without a full import:
 *   pnpm --filter @asl/vasl-import orchards -- <vasl>/boards/src
 * Reads `bd<b>/bd<b>.gif` for every board in `boards.json`. The full import writes the same file from the archives.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkOrchardTrees, orchardTreesOfGif, type OrchardTree } from './orchards';

const src = process.argv.slice(2).find((a) => a !== '--');
if (!src) throw new Error('usage: orchards <vasl>/boards/src');
const genDir = join(dirname(fileURLToPath(import.meta.url)), '../../../packages/content/src/generated');
const boardData = JSON.parse(readFileSync(join(genDir, 'boards.json'), 'utf8')) as Record<string, { hexes: Record<string, { terrain: string; features?: string[] }> }>;
const boards = Object.keys(boardData).sort();
const out: Record<string, OrchardTree[]> = {};
for (const b of boards) {
  out[b] = await orchardTreesOfGif(readFileSync(join(src, `bd${b}`, `bd${b}.gif`)));
  checkOrchardTrees(b, boardData[b]!.hexes, out[b]!);
  console.log(`board ${b}: ${out[b]!.length} orchard trees`);
}
writeFileSync(join(genDir, 'orchards.json'), JSON.stringify(out) + '\n');
console.log(`wrote ${join(genDir, 'orchards.json')}`);
