import { Texture, type TextureSource } from 'pixi.js';
import { boardOrchardTrees, boardTerrainRaster } from '@asl/content';
import { planKey, redrawArt, type ArtPlan } from './seasonArt';

/**
 * Board art redrawn for the map's conditions (`seasonArt.ts`), one texture per board and plan. The redraw takes a
 * fifth of a second on a high-resolution board, so each is made once and kept; a board drops its old texture when a
 * new plan replaces it (snow settling mid-game).
 */
const made = new Map<string, { key: string; source: Promise<TextureSource | null> }>();

function draw(base: TextureSource, board: string, plan: ArtPlan): Promise<TextureSource | null> {
  return new Promise((resolve) => {
    // Off the current frame: the board shows as printed until its redraw is ready.
    setTimeout(() => {
      try {
        const img = base.resource as CanvasImageSource | undefined;
        if (!img || typeof document === 'undefined') return resolve(null);
        const canvas = document.createElement('canvas');
        canvas.width = base.pixelWidth;
        canvas.height = base.pixelHeight;
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (!ctx) return resolve(null);
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, canvas.width, canvas.height);
        redrawArt(data.data, canvas.width, canvas.height, boardTerrainRaster(board), plan, boardOrchardTrees(board));
        ctx.putImageData(data, 0, 0);
        const source = Texture.from(canvas).source;
        source.autoGenerateMipmaps = base.autoGenerateMipmaps;
        resolve(source);
      } catch (err) {
        console.warn(`[board] could not redraw board ${board} for the map conditions`, err);
        resolve(null);
      }
    }, 0);
  });
}

/** The board's art redrawn for `plan`, or null to show it as printed (no plan, or the redraw failed). */
export function seasonSource(base: TextureSource, board: string, plan: ArtPlan | undefined): Promise<TextureSource | null> {
  if (!plan) return Promise.resolve(null);
  const key = planKey(plan);
  const had = made.get(board);
  if (had?.key === key) return had.source;
  const source = draw(base, board, plan);
  made.set(board, { key, source });
  // The replaced redraw is freed once the new one is up (it may still be on screen until then).
  if (had) void source.then(() => had.source.then((s) => s?.destroy()));
  return source;
}
