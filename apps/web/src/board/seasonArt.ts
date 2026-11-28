import { GEO } from '@asl/rules';

/*
 * Redrawing the board art for the season, the weather and the scenario's terrain rules, the way VASL's board SSR
 * transformations do (its `colorSSR` rules: NoGrain, PlowedFields, OrchardOutOfSeason, Winter). VASL swaps the
 * named colours of its palette boards; our boards are high-resolution redraws with no palette, so VASL's data says
 * where to redraw instead: its terrain raster (the per-pixel terrain codes the LOS uses) where the grain is, within
 * which the grain's yellow is picked out, and its board images where each orchard tree stands (`boardOrchardTrees`).
 * Black ink (hex lines, labels) and the white centre dots are never touched, so the map stays readable. Cosmetic
 * only: the rules never read any of this.
 */

/** VASL terrain codes (SharedBoardMetadata.xml) the redraw looks for. */
const CODE = { open: 0, grain: 24, orchard: 63 } as const;
/** Codes that are not ground to fill a canopy from: roads and buildings (VASL's dirt and paved roads, stone and wood). */
const NOT_GROUND = new Set([65, 66, 40, 41, 50, 51, 203, 206]);

/**
 * Where the hex IDs are printed, in art pixels: a box centred near the top of every hex (VASL draws them there). The
 * orchard redraw never touches these, so a label beside a tree is never nibbled.
 */
function labelBoxes(W: number, H: number, k: number): Uint8Array {
  const out = new Uint8Array(W * H);
  const { hexWidth, hexHeight } = GEO.px;
  const cols = Math.ceil(W / k / hexWidth) + 1;
  const rows = Math.ceil(H / k / hexHeight) + 1;
  for (let col = 0; col < cols; col++) {
    for (let row = 0; row <= rows; row++) {
      const c = boardHexCenter(col, row);
      const x0 = Math.max(0, Math.floor((c.x - 0.22 * hexWidth) * k)), x1 = Math.min(W - 1, Math.ceil((c.x + 0.22 * hexWidth) * k));
      const y0 = Math.max(0, Math.floor((c.y - 0.48 * hexHeight) * k)), y1 = Math.min(H - 1, Math.ceil((c.y - 0.25 * hexHeight) * k));
      for (let y = y0; y <= y1; y++) out.fill(1, y * W + x0, y * W + x1 + 1);
    }
  }
  return out;
}

/** What to redraw on one board. Hex positions are board-local, in VASL geometry pixels (1800 × 645). */
export interface ArtPlan {
  /** All the board's grain plays as this terrain (Open Ground out of season, Plowed Fields, Flooded): null to leave it. */
  grainTo: string | null;
  /** Single hexes that play as another terrain (an SSR's hex list): repainted inside their outline. */
  hexes: { x: number; y: number; to: string }[];
  /** Orchards are out of season: the canopies come off and each tree is a bare black mark (VASL's OrchardOutOfSeason). */
  bareOrchards: boolean;
  /** Snow on the ground whitens the board. Mud leaves the art as printed. */
  ground: 'normal' | 'snow';
}


/** A stable key for caching a board's redrawn art. */
export const planKey = (p: ArtPlan) => JSON.stringify([p.grainTo, p.hexes.map((h) => `${h.x},${h.y}:${h.to}`).sort(), p.bareOrchards, p.ground]);

export interface TerrainRaster {
  w: number;
  h: number;
  terrain: Uint8Array;
}

/** The board-local centre of a hex in VASL geometry pixels (VASL Map.java; column 0 is A). */
export function boardHexCenter(col: number, row: number): { x: number; y: number } {
  const { hexWidth, hexHeight, width } = GEO.px;
  return { x: Math.min(hexWidth * col, width - 1), y: col % 2 === 0 ? hexHeight * row - hexHeight / 2 : hexHeight * row };
}

type RGB = [number, number, number];

/** Hex lines, labels and centre dots: black or white ink stays as printed. */
const isInk = (r: number, g: number, b: number) => {
  const mx = Math.max(r, g, b);
  const mn = Math.min(r, g, b);
  return (mx < 80 && mx - mn < 40) || mn > 215;
};
/** The hex lines' and labels' black core (max channel ≈ 0–16) and the white dots; woods shading is ≥ 28 with blue in it. */
const isTrueInk = (r: number, g: number, b: number) => Math.max(r, g, b) < 24 || Math.min(r, g, b) > 215;
/** The grain field's yellow and its darker stripes; a road's tan is less saturated (g − b ≈ 70 against ≈ 125). */
const isGrain = (r: number, g: number, b: number) => r >= g - 6 && g - b > 0.4 * g && r > 120;
const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/** Paint colours, VASL's own where it has one (`boardData/colors`): PlowedFields, the winter Level 0. */
const PLOWED: RGB = [152, 112, 64];
const FLOODED: RGB = [86, 132, 178];
const SNOW: RGB = [238, 242, 247];
/** The bare trees' ink: VASL turns its OrchTrees colour Black; a very dark brown sits better on the redraw's ground. */
const BARE_TREE: RGB = [30, 26, 20];

/** A deterministic 0–1 number for a tree, so each tree's twigs differ and stay the same on every redraw. */
const hash01 = (a: number, b: number) => {
  let h = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};

/** Smooth value noise, −1…1, at a scale of `s` art pixels. */
function noise(x: number, y: number, s: number, seed: number): number {
  const fx = x / s, fy = y / s;
  const x0 = Math.floor(fx), y0 = Math.floor(fy);
  const sx = fx - x0, sy = fy - y0;
  const ux = sx * sx * (3 - 2 * sx), uy = sy * sy * (3 - 2 * sy);
  const v = (a: number, b: number) => hash01(a * 31 + seed, b) * 2 - 1;
  return (v(x0, y0) * (1 - ux) + v(x0 + 1, y0) * ux) * (1 - uy) + (v(x0, y0 + 1) * (1 - ux) + v(x0 + 1, y0 + 1) * ux) * uy;
}

/** Strokes the segments onto the art, anti-aliased: `half` is half the line width in art pixels. */
function strokeSegments(rgba: Uint8ClampedArray, W: number, H: number, segs: [number, number, number, number][], half: number, c: RGB) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [ax, ay, bx, by] of segs) {
    x0 = Math.min(x0, ax, bx); y0 = Math.min(y0, ay, by); x1 = Math.max(x1, ax, bx); y1 = Math.max(y1, ay, by);
  }
  const pad = half + 1;
  for (let y = Math.max(0, Math.floor(y0 - pad)); y <= Math.min(H - 1, Math.ceil(y1 + pad)); y++) {
    for (let x = Math.max(0, Math.floor(x0 - pad)); x <= Math.min(W - 1, Math.ceil(x1 + pad)); x++) {
      const px = x + 0.5, py = y + 0.5;
      let d = Infinity;
      for (const [ax, ay, bx, by] of segs) {
        const dx = bx - ax, dy = by - ay;
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
        d = Math.min(d, Math.hypot(px - ax - t * dx, py - ay - t * dy));
      }
      const a = Math.max(0, Math.min(1, half + 0.5 - d));
      if (a <= 0) continue;
      const i = (y * W + x) * 4;
      rgba[i] = rgba[i]! + (c[0] - rgba[i]!) * a;
      rgba[i + 1] = rgba[i + 1]! + (c[1] - rgba[i + 1]!) * a;
      rgba[i + 2] = rgba[i + 2]! + (c[2] - rgba[i + 2]!) * a;
    }
  }
}

/**
 * A bare tree as VASL draws one out of season: a small black star of branches where the canopy stood, each branch
 * forking near its tip. `r` is the canopy's radius; `seed` varies the angles from tree to tree.
 */
function bareTree(cx: number, cy: number, r: number, seed: number): [number, number, number, number][] {
  const segs: [number, number, number, number][] = [];
  const n = 6;
  const turn = hash01(seed, 7) * Math.PI;
  for (let j = 0; j < n; j++) {
    const a = turn + (j * 2 * Math.PI) / n + (hash01(seed, j) - 0.5) * 0.5;
    const len = r * (0.5 + 0.22 * hash01(seed, j + 11));
    const ex = cx + Math.cos(a) * len, ey = cy + Math.sin(a) * len;
    segs.push([cx, cy, ex, ey]);
    // A fork two-thirds out: two short twigs either side of the branch.
    const fx = cx + Math.cos(a) * len * 0.62, fy = cy + Math.sin(a) * len * 0.62;
    for (const side of [-1, 1]) {
      // Not every branch forks on both sides, so the trees look grown rather than stamped.
      if (hash01(seed, j * 2 + side + 23) < 0.35) continue;
      const b = a + side * 0.65;
      segs.push([fx, fy, fx + Math.cos(b) * len * 0.3, fy + Math.sin(b) * len * 0.3]);
    }
  }
  return segs;
}

/** A box dilation of a 0/1 mask, so the art's soft edges around the raster's terrain come along. */
function dilate(mask: Uint8Array, w: number, h: number, r: number): Uint8Array {
  const tmp = new Uint8Array(mask.length);
  const out = new Uint8Array(mask.length);
  for (let y = 0; y < h; y++) {
    let run = 0;
    for (let x = -r; x < w; x++) {
      if (x + r < w && mask[y * w + x + r]) run++;
      if (x - r - 1 >= 0 && mask[y * w + x - r - 1]) run--;
      if (x >= 0) tmp[y * w + x] = run > 0 ? 1 : 0;
    }
  }
  for (let x = 0; x < w; x++) {
    let run = 0;
    for (let y = -r; y < h; y++) {
      if (y + r < h && tmp[(y + r) * w + x]) run++;
      if (y - r - 1 >= 0 && tmp[(y - r - 1) * w + x]) run--;
      if (y >= 0) out[y * w + x] = run > 0 ? 1 : 0;
    }
  }
  return out;
}

/** Raster pixels inside the listed hexes' outlines, valued 1 + the hex's index. */
function hexMask(raster: TerrainRaster, hexes: ArtPlan['hexes']): Uint16Array {
  const out = new Uint16Array(raster.w * raster.h);
  const rx = GEO.px.hexWidth * (2 / 3);
  const ry = GEO.px.hexHeight / 2;
  hexes.forEach((hx, i) => {
    for (let y = Math.max(0, Math.floor(hx.y - ry)); y <= Math.min(raster.h - 1, Math.ceil(hx.y + ry)); y++) {
      const dy = Math.abs(y + 0.5 - hx.y);
      if (dy > ry) continue;
      const half = rx - (dy * rx) / 2 / ry;
      for (let x = Math.max(0, Math.floor(hx.x - half)); x <= Math.min(raster.w - 1, Math.ceil(hx.x + half)); x++) {
        if (Math.abs(x + 0.5 - hx.x) <= half) out[y * raster.w + x] = i + 1;
      }
    }
  });
  return out;
}

/**
 * A patch of the board's own Open Ground to tile over terrain that becomes Open Ground, so the new ground has the
 * redraw's colour and mottling: the first square of the raster that is all Open Ground (no road, no hex dot) and
 * green in the art. Null when the board has none, and then a flat average green is used.
 */
function openPatch(rgba: Uint8ClampedArray, W: number, raster: TerrainRaster, k: number, size: number): { x: number; y: number } | null {
  const rs = Math.ceil(size / k);
  for (let y = 10; y + rs < raster.h - 10; y += rs) {
    for (let x = 10; x + rs < raster.w - 10; x += rs) {
      let ok = true;
      for (let yy = y; ok && yy < y + rs; yy++) for (let xx = x; xx < x + rs; xx++) if (raster.terrain[yy * raster.w + xx] !== CODE.open) { ok = false; break; }
      if (!ok) continue;
      // Green and free of ink (no hex line or dot crosses it).
      for (let yy = y * k; ok && yy < y * k + size; yy++) {
        for (let xx = x * k; xx < x * k + size; xx++) {
          const i = (yy * W + xx) * 4;
          const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
          if (isInk(r, g, b) || g < r || g < b + 40) { ok = false; break; }
        }
      }
      if (ok) return { x: x * k, y: y * k };
    }
  }
  return null;
}

/** An orchard tree on the board art: centre and canopy radius in VASL board pixels (`boardOrchardTrees`). */
export type OrchardTree = readonly [x: number, y: number, r: number];

/**
 * Redraws the board art in place for `plan`. `rgba` is the art (W × H, `k` art pixels per VASL pixel); `raster` the
 * board's VASL terrain codes; `trees` where the art draws its orchard trees. Pure: the browser and the tests call it
 * alike.
 */
export function redrawArt(rgba: Uint8ClampedArray, W: number, H: number, raster: TerrainRaster | null, plan: ArtPlan, trees: readonly OrchardTree[] = []): void {
  const k = W / GEO.px.width;
  const R = raster;
  const at = (x: number, y: number) => (R ? Math.min(R.h - 1, (y / k) | 0) * R.w + Math.min(R.w - 1, (x / k) | 0) : 0);

  const grainArea = R && plan.grainTo ? dilate(Uint8Array.from(R.terrain, (c) => (c === CODE.grain ? 1 : 0)), R.w, R.h, 6) : null;
  const hexArea = R && plan.hexes.length ? hexMask(R, plan.hexes) : null;

  const PATCH = Math.round(48 * k);
  const patch = R ? openPatch(rgba, W, R, k, PATCH) : null;
  const src = patch ? rgba.slice() : null;
  // The board's Open Ground, for terrain that becomes it and for telling an orchard canopy from the ground under it.
  let openSum = [0, 0, 0, 0];
  if (patch && src) {
    for (let yy = 0; yy < PATCH; yy++) for (let xx = 0; xx < PATCH; xx++) {
      const i = ((patch.y + yy) * W + patch.x + xx) * 4;
      openSum = [openSum[0]! + src[i]!, openSum[1]! + src[i + 1]!, openSum[2]! + src[i + 2]!, openSum[3]! + 1];
    }
  }
  const OPEN: RGB = openSum[3] ? [openSum[0]! / openSum[3]!, openSum[1]! / openSum[3]!, openSum[2]! / openSum[3]!] : [176, 192, 104];
  const openLum = lum(...OPEN);
  const GRAIN_LUM = 225;

  /** The open-ground pixel to put at (x, y): the patch tiled mirror-wise so no seam shows. */
  const openAt = (x: number, y: number, out: number) => {
    if (!patch || !src) {
      rgba[out] = OPEN[0];
      rgba[out + 1] = OPEN[1];
      rgba[out + 2] = OPEN[2];
      return;
    }
    const tx = x % (2 * PATCH);
    const ty = y % (2 * PATCH);
    const px = tx < PATCH ? tx : 2 * PATCH - 1 - tx;
    const py = ty < PATCH ? ty : 2 * PATCH - 1 - ty;
    const i = ((patch.y + py) * W + patch.x + px) * 4;
    rgba[out] = src[i]!;
    rgba[out + 1] = src[i + 1]!;
    rgba[out + 2] = src[i + 2]!;
  };
  /** Paint `c`, shaded by how light the original pixel was against `ref` (`depth` 1: all of it; 0: flat). */
  const shade = (i: number, c: RGB, l: number, ref: number, depth: number) => {
    const t = 1 + depth * (l / ref - 1);
    rgba[i] = Math.min(255, c[0] * t);
    rgba[i + 1] = Math.min(255, c[1] * t);
    rgba[i + 2] = Math.min(255, c[2] * t);
  };
  // New Open Ground (grain out of season, an SSR's cleared woods) blends into the ground round it: its colour is the
  // board's real open ground carried smoothly in from round the area, with soft mottling the size of the board's own
  // and the open-ground patch's fine grain on top, so neither its tone nor its outline gives it away.
  const needsOpen = plan.grainTo === 'open' || plan.hexes.some((h) => h.to === 'open');
  const ground = needsOpen ? openGroundField() : null;
  const newOpenAt = (x: number, y: number, out: number) => {
    if (!ground) return openAt(x, y, out);
    const c = ground.at(x, y);
    // The real ground's texture, from the same spot in a nearby hex: what it holds on top of its own local colour.
    // Best: a real piece of the board's open ground, mottling and all, toned to this spot.
    const real = ground.piece(x, y);
    if (real) {
      rgba[out] = real[0];
      rgba[out + 1] = real[1];
      rgba[out + 2] = real[2];
      return;
    }
    const dev = ground.texture(x, y);
    if (dev) {
      const m = 1 + ground.mottle(x, y);
      rgba[out] = c[0] * m + dev[0];
      rgba[out + 1] = c[1] * m + dev[1];
      rgba[out + 2] = c[2] * m + dev[2];
      return;
    }
    openAt(x, y, out);
    // The patch's fine grain about its own mean, and the mottling as a share of the ground's lightness.
    const m = 1 + ground.mottle(x, y);
    rgba[out] = c[0] * m + (rgba[out]! - OPEN[0]) * 0.8;
    rgba[out + 1] = c[1] * m + (rgba[out + 1]! - OPEN[1]) * 0.8;
    rgba[out + 2] = c[2] * m + (rgba[out + 2]! - OPEN[2]) * 0.8;
  };

  /**
   * The board's open-ground colour everywhere, on a coarse grid: measured where the art is open ground (and not about
   * to be redrawn), carried smoothly across everything else (Laplace fill), and read back bilinearly. With it, a soft
   * mottle as strong as the variation in the measured cells.
   */
  function openGroundField() {
    const CELL = Math.max(4, Math.round(8 * k));
    const gw = Math.ceil(W / CELL), gh = Math.ceil(H / CELL);
    const sum = new Float64Array(gw * gh * 3);
    const cnt = new Float64Array(gw * gh);
    for (let y = 0; y < H; y += 2) {
      for (let x = 0; x < W; x += 2) {
        const ri = at(x, y);
        if (R && R.terrain[ri] !== CODE.open) continue;
        if (grainArea?.[ri] || hexArea?.[ri]) continue;
        const i = (y * W + x) * 4;
        const r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
        if (isInk(r, g, b) || g < r || g < b + 40) continue;
        const c = ((y / CELL) | 0) * gw + ((x / CELL) | 0);
        sum[c * 3] = sum[c * 3]! + r; sum[c * 3 + 1] = sum[c * 3 + 1]! + g; sum[c * 3 + 2] = sum[c * 3 + 2]! + b; cnt[c] = cnt[c]! + 1;
      }
    }
    const val = new Float32Array(gw * gh * 3);
    const known = new Uint8Array(gw * gh);
    const enough = (CELL * CELL) / 4 * 0.35;
    const lums: number[] = [];
    for (let c = 0; c < gw * gh; c++) {
      if (cnt[c]! >= enough) {
        known[c] = 1;
        for (let ch = 0; ch < 3; ch++) val[c * 3 + ch] = sum[c * 3 + ch]! / cnt[c]!;
        lums.push(lum(val[c * 3]!, val[c * 3 + 1]!, val[c * 3 + 2]!));
      } else for (let ch = 0; ch < 3; ch++) val[c * 3 + ch] = OPEN[ch]!;
    }
    // Carry the measured colour across the unmeasured cells: repeated averaging with the neighbours (Jacobi).
    for (let it = 0; it < 300; it++) {
      for (let cy = 0; cy < gh; cy++) {
        for (let cx = 0; cx < gw; cx++) {
          const c = cy * gw + cx;
          if (known[c]) continue;
          for (let ch = 0; ch < 3; ch++) {
            const v = (val[(cy * gw + Math.max(0, cx - 1)) * 3 + ch]! + val[(cy * gw + Math.min(gw - 1, cx + 1)) * 3 + ch]! + val[(Math.max(0, cy - 1) * gw + cx) * 3 + ch]! + val[(Math.min(gh - 1, cy + 1) * gw + cx) * 3 + ch]!) / 4;
            val[c * 3 + ch] = v;
          }
        }
      }
    }
    const mean = lums.reduce((a, b) => a + b, 0) / Math.max(1, lums.length);
    const sd = Math.sqrt(lums.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, lums.length));
    // The mottle's strength, as a share of lightness: the measured cells' spread, held to a sensible range.
    const amp = Math.min(0.06, Math.max(0.015, (0.7 * sd) / Math.max(1, mean)));
    const atCell = (x: number, y: number): RGB => {
      const fx = Math.min(gw - 1, Math.max(0, x / CELL - 0.5)), fy = Math.min(gh - 1, Math.max(0, y / CELL - 0.5));
      const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(gw - 1, x0 + 1), y1 = Math.min(gh - 1, y0 + 1);
      const wx = fx - x0, wy = fy - y0;
      const out: RGB = [0, 0, 0];
      for (let ch = 0; ch < 3; ch++) {
        const a = val[(y0 * gw + x0) * 3 + ch]!, b = val[(y0 * gw + x1) * 3 + ch]!, c = val[(y1 * gw + x0) * 3 + ch]!, d = val[(y1 * gw + x1) * 3 + ch]!;
        out[ch] = (a * (1 - wx) + b * wx) * (1 - wy) + (c * (1 - wx) + d * wx) * wy;
      }
      return out;
    };
    // Texture from the board's own open ground. The hex grid repeats every two columns across and every row down, so
    // a shift by whole grid steps lands on the same spot of another hex. Each 8-pixel block of new ground takes the
    // nearest such shift whose pixels are real open ground, and each pixel there gives its colour less the local
    // colour round it: the real ground's fine grain and mottling, laid over the new ground's own colour.
    const orig = rgba.slice();
    // Sources well inside open ground only: away from other terrain (a road's verge, a field's edge) and from ink (a
    // hex line's soft edge, a centre dot's halo, which would otherwise be copied beside the real dot).
    const nearOther = R ? dilate(Uint8Array.from(R.terrain, (c) => (c !== CODE.open ? 1 : 0)), R.w, R.h, 2) : null;
    const inkMask = new Uint8Array(W * H);
    for (let p = 0; p < W * H; p++) if (isInk(orig[p * 4]!, orig[p * 4 + 1]!, orig[p * 4 + 2]!)) inkMask[p] = 1;
    const nearInk = dilate(inkMask, W, H, Math.round(2.5 * k));
    const valid = new Uint8Array(W * H);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const ri = at(x, y);
        if ((R && R.terrain[ri] !== CODE.open) || nearOther?.[ri] || grainArea?.[ri] || hexArea?.[ri] || nearInk[y * W + x]) continue;
        const i = (y * W + x) * 4;
        const r = orig[i]!, g = orig[i + 1]!, b = orig[i + 2]!;
        const l = lum(r, g, b);
        if (g < r || g < b + 40 || l < openLum * 0.8 || l > openLum * 1.12) continue;
        valid[y * W + x] = 1;
      }
    }
    const LX = 2 * GEO.px.hexWidth * k, LY = GEO.px.hexHeight * k;
    const shifts: [number, number][] = [];
    for (let i = -5; i <= 5; i++) for (let j = -4; j <= 4; j++) if (i || j) shifts.push([Math.round(i * LX), Math.round(j * LY)]);
    shifts.sort((a, b) => Math.hypot(...a) - Math.hypot(...b));
    const BLOCK = Math.max(4, Math.round(4 * k));
    const bw = Math.ceil(W / BLOCK);
    const chosen = new Map<number, [number, number] | null>();
    const shiftFor = (x: number, y: number) => {
      const key = ((y / BLOCK) | 0) * bw + ((x / BLOCK) | 0);
      let s = chosen.get(key);
      if (s !== undefined) return s;
      s = null;
      const bx = ((x / BLOCK) | 0) * BLOCK, by = ((y / BLOCK) | 0) * BLOCK;
      for (const [dx, dy] of shifts) {
        let ok = 0;
        for (let yy = by; yy < by + BLOCK; yy += 2) for (let xx = bx; xx < bx + BLOCK; xx += 2) {
          const sx = xx + dx, sy = yy + dy;
          if (sx >= 0 && sy >= 0 && sx < W && sy < H && valid[sy * W + sx]) ok++;
        }
        if (ok >= ((BLOCK / 2) * (BLOCK / 2)) * 0.8) { s = [dx, dy]; break; }
      }
      chosen.set(key, s);
      return s;
    };
    let last: RGB | null = null;
    const texture = (x: number, y: number): RGB | null => {
      const s = shiftFor(x, y);
      if (s) {
        const sx = x + s[0], sy = y + s[1];
        if (sx >= 0 && sy >= 0 && sx < W && sy < H && valid[sy * W + sx]) {
          // Only the fine grain: the pixel against the open ground right round it. The softer mottling comes from the
          // smooth noise, which runs on unbroken where neighbouring blocks copy from different hexes.
          let mr = 0, mg = 0, mb = 0, n = 0;
          for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
            const qx = sx + dx, qy = sy + dy;
            if (qx < 0 || qy < 0 || qx >= W || qy >= H || !valid[qy * W + qx]) continue;
            const q = (qy * W + qx) * 4;
            mr += orig[q]!; mg += orig[q + 1]!; mb += orig[q + 2]!; n++;
          }
          const i = (sy * W + sx) * 4;
          last = [orig[i]! - mr / n, orig[i + 1]! - mg / n, orig[i + 2]! - mb / n];
          return last;
        }
      }
      // A stray hex line or road pixel in the source: the neighbouring pixel's texture stands in.
      return last;
    };
    // Patching with real pieces of the board's open ground. A piece is one repeat of the hex grid (two columns by one
    // row), copied from the nearest grid shift where all of it is real open ground, so its hex lines and dots fall on
    // this spot's own. Each copied pixel is moved by the difference of the smooth ground colour here and there, so the
    // piece keeps all its own texture and mottling but takes this spot's tone; pieces are blended across a narrow
    // band where they meet.
    const PW = Math.round(LX), PH = Math.round(LY);
    // Every hex prints its own ID, so a label is the one thing a copied piece must never bring along: the other hex's
    // label would smudge this one's. The pixels round the source label's letters take the finer texture instead.
    const labels = labelBoxes(W, H, k);
    const pw = Math.ceil(W / PW);
    const pieceShift = new Map<number, [number, number] | null>();
    const shiftForPiece = (px: number, py: number) => {
      const key = py * pw + px;
      let sh = pieceShift.get(key);
      if (sh !== undefined) return sh;
      sh = null;
      const x0 = px * PW, y0 = py * PH;
      let need = 0;
      for (let yy = y0; yy < Math.min(H, y0 + PH); yy += 4) for (let xx = x0; xx < Math.min(W, x0 + PW); xx += 4) {
        const ri = at(xx, yy);
        // Only the parts of the piece that are being redrawn need a source.
        if (grainArea?.[ri] || hexArea?.[ri]) need++;
      }
      if (need) {
        let best = -1;
        for (const [dx, dy] of shifts) {
          let ok = 0, tot = 0;
          for (let yy = y0; yy < Math.min(H, y0 + PH); yy += 4) for (let xx = x0; xx < Math.min(W, x0 + PW); xx += 4) {
            const ri = at(xx, yy);
            if (!(grainArea?.[ri] || hexArea?.[ri])) continue;
            tot++;
            const sx = xx + dx, sy = yy + dy;
            if (sx >= 0 && sy >= 0 && sx < W && sy < H && (valid[sy * W + sx] || nearInk[sy * W + sx])) {
              const sri = at(sx, sy);
              if (R ? R.terrain[sri] === CODE.open && !nearOther?.[sri] && !grainArea?.[sri] && !hexArea?.[sri] : true) ok++;
            }
          }
          if (tot && ok / tot > 0.97) { sh = [dx, dy]; break; }
          if (tot && ok / tot > best) best = ok / tot;
        }
      }
      pieceShift.set(key, sh);
      return sh;
    };
    /** One piece's toned copy at (x, y), or null where its source is not open ground there. */
    const fromPiece = (x: number, y: number, px: number, py: number): RGB | null => {
      if (px < 0 || py < 0 || px >= pw) return null;
      const sh = shiftForPiece(px, py);
      if (!sh) return null;
      const sx = x + sh[0], sy = y + sh[1];
      if (sx < 0 || sy < 0 || sx >= W || sy >= H) return null;
      const sri = at(sx, sy);
      if (R && (R.terrain[sri] !== CODE.open || nearOther?.[sri] || grainArea?.[sri] || hexArea?.[sri])) return null;
      if (labels[sy * W + sx] && nearInk[sy * W + sx]) return null;
      const i = (sy * W + sx) * 4;
      const r = orig[i]!, g = orig[i + 1]!, b = orig[i + 2]!;
      // Never copy ink: this spot keeps its own hex lines, dots and labels.
      if (isInk(r, g, b)) return null;
      const here = atCell(x, y), there = atCell(sx, sy);
      return [r + here[0] - there[0], g + here[1] - there[1], b + here[2] - there[2]];
    };
    const BAND = Math.round(10 * k);
    const piece = (x: number, y: number): RGB | null => {
      const px = (x / PW) | 0, py = (y / PH) | 0;
      const own = fromPiece(x, y, px, py);
      if (!own) return null;
      // Near a piece's edge, blend toward the neighbouring piece's copy (half and half at the edge itself).
      const lx = x - px * PW, ly = y - py * PH;
      let out: RGB = own, wsum = 1;
      const add = (c: RGB | null, w: number) => {
        if (!c || w <= 0) return;
        out = [out[0] + c[0] * w, out[1] + c[1] * w, out[2] + c[2] * w];
        wsum += w;
      };
      out = [own[0], own[1], own[2]];
      if (lx < BAND) add(fromPiece(x, y, px - 1, py), 1 - (lx + 0.5) / BAND);
      if (PW - lx <= BAND) add(fromPiece(x, y, px + 1, py), 1 - (PW - lx - 0.5) / BAND);
      if (ly < BAND) add(fromPiece(x, y, px, py - 1), 1 - (ly + 0.5) / BAND);
      if (PH - ly <= BAND) add(fromPiece(x, y, px, py + 1), 1 - (PH - ly - 0.5) / BAND);
      return [out[0] / wsum, out[1] / wsum, out[2] / wsum];
    };
    return {
      at: atCell,
      piece,
      texture,
      mottle: (x: number, y: number) => amp * (0.65 * noise(x, y, 26 * k, 11) + 0.35 * noise(x, y, 11 * k, 23)),
    };
  }

  const paint = (to: string, x: number, y: number, i: number, l: number) => {
    if (to === 'open') newOpenAt(x, y, i);
    else if (to === 'plowed') shade(i, PLOWED, l, GRAIN_LUM, 1.3); // the grain's stripes become furrows
    else if (to === 'flooded') {
      // Water: the grain's stripes and stalks go entirely; only a soft, slow variation in the blue.
      const t = 1 + 0.045 * noise(x, y, 30 * k, 41) + 0.02 * noise(x, y, 9 * k, 43);
      rgba[i] = Math.min(255, FLOODED[0] * t);
      rgba[i + 1] = Math.min(255, FLOODED[1] * t);
      rgba[i + 2] = Math.min(255, FLOODED[2] * t);
    }
  };

  if (plan.bareOrchards && trees.length) bareOrchards();

  /**
   * Orchards out of season, as VASL's OrchardOutOfSeason draws them: the canopy goes (VASL turns OrchL0 into Level 0)
   * and each tree is left as a bare black mark (OrchTrees into Black). Where each tree stands comes from VASL's board
   * image (`trees`), and the redraws put theirs in the same spots, so nothing is guessed from the art. The redraw's
   * canopy is a little larger than VASL's and casts a shadow, so each tree clears a disc with a margin: its middle
   * outright, its edge where the art is darker than the ground or leaf green. The cleared disc is filled from the
   * ground just outside it in the same direction (a hill's brown, the grass beside a road), never a road or building.
   */
  function bareOrchards() {
    const src0 = rgba.slice();
    const labels = labelBoxes(W, H, k);
    const ts = trees.map(([x, y, r]) => ({ cx: x * k, cy: y * k, rv: r * k }));
    /** The tree whose disc a pixel is most inside of, measured in each tree's own radii. */
    const nearest = (x: number, y: number, near: typeof ts) => {
      let best = -1, bd = Infinity;
      near.forEach((t, j) => {
        const d = Math.hypot(x - t.cx, y - t.cy) / t.rv;
        if (d < bd) { bd = d; best = j; }
      });
      return best;
    };
    for (const t of ts) {
      const inner = 1.15 * t.rv;
      const outer = 1.75 * t.rv;
      // Leaf green is cleared a little further: the redraw's canopy reaches past VASL's here and there.
      const leafReach = 2.1 * t.rv;
      const feather = 1.5 * k;
      const near = ts.filter((o) => Math.hypot(o.cx - t.cx, o.cy - t.cy) < (t.rv + o.rv) * 2.5);
      const self = near.indexOf(t);
      const isOtherTree = (qx: number, qy: number) => near.some((o) => o !== t && Math.hypot(qx - o.cx, qy - o.cy) < 1.75 * o.rv);
      // The ground round the tree, once per direction (72 of them) from a few samples beyond the disc, then smoothed
      // round the circle, so the fill follows the ground (a hill's edge, a road's grass verge) without streaks.
      const BINS = 72;
      const prof: (RGB | null)[] = [];
      for (let j = 0; j < BINS; j++) {
        const th = (j / BINS) * 2 * Math.PI;
        const got: RGB[] = [];
        for (let d = leafReach + 2 * k; d <= leafReach + 14 * k && got.length < 6; d += 1.5 * k) {
          const qx = Math.round(t.cx + Math.cos(th) * d), qy = Math.round(t.cy + Math.sin(th) * d);
          if (qx < 0 || qy < 0 || qx >= W || qy >= H) continue;
          const q = qy * W + qx;
          // Ground only: not another tree, a hex label, a road or a building (a paved road would leave a pale disc).
          if (labels[q] || isOtherTree(qx, qy)) continue;
          if (R && NOT_GROUND.has(R.terrain[at(qx, qy)]!)) continue;
          const i = q * 4;
          const r = src0[i]!, g = src0[i + 1]!, b = src0[i + 2]!;
          // Nor a shadow or a road's dark grass verge, which would tint the fill: open ground and a hill's brown are
          // both well above this.
          if (isInk(r, g, b) || lum(r, g, b) < openLum * 0.78) continue;
          got.push([r, g, b]);
        }
        // The median sample (by lightness), so one odd pixel does not colour the direction.
        got.sort((u, v) => lum(...u) - lum(...v));
        prof.push(got.length ? got[got.length >> 1]! : null);
      }
      // Directions with no ground (all road) take the nearest direction that has some; a tree with no ground round
      // it at all takes the board's open ground.
      const filled = prof.map((c, j) => {
        if (c) return c;
        for (let o = 1; o < BINS; o++) {
          const c2 = prof[(j + o) % BINS] ?? prof[(j - o + BINS) % BINS];
          if (c2) return c2;
        }
        return OPEN;
      });
      const smooth: RGB[] = filled.map((_, j) => {
        let r = 0, g = 0, b = 0;
        for (let o = -5; o <= 5; o++) {
          const c = filled[(j + o + BINS) % BINS]!;
          r += c[0]; g += c[1]; b += c[2];
        }
        return [r / 11, g / 11, b / 11];
      });
      const groundAlong = (x: number, y: number): RGB => {
        const f = ((Math.atan2(y + 0.5 - t.cy, x + 0.5 - t.cx) / (2 * Math.PI)) * BINS + BINS) % BINS;
        const j0 = Math.floor(f) % BINS, j1 = (j0 + 1) % BINS, w = f - Math.floor(f);
        const c0 = smooth[j0]!, c1 = smooth[j1]!;
        return [c0[0] + (c1[0] - c0[0]) * w, c0[1] + (c1[1] - c0[1]) * w, c0[2] + (c1[2] - c0[2]) * w];
      };
      const reach = leafReach + feather;
      for (let y = Math.max(0, Math.floor(t.cy - reach)); y <= Math.min(H - 1, Math.ceil(t.cy + reach)); y++) {
        for (let x = Math.max(0, Math.floor(t.cx - reach)); x <= Math.min(W - 1, Math.ceil(t.cx + reach)); x++) {
          const d = Math.hypot(x + 0.5 - t.cx, y + 0.5 - t.cy);
          if (d > reach) continue;
          // Where two trees' discs overlap, each pixel belongs to the tree it is more inside of.
          if (nearest(x + 0.5, y + 0.5, near) !== self) continue;
          const p = y * W + x;
          const i = p * 4;
          const r0 = rgba[i]!, g0 = rgba[i + 1]!, b0 = rgba[i + 2]!;
          if (isTrueInk(r0, g0, b0)) continue;
          const leaf = g0 - r0 >= 12 && g0 > b0 + 20 && lum(r0, g0, b0) < openLum * 0.9;
          // A hex label's letters (not leaf green) are never touched.
          if (labels[p] && !leaf) continue;
          const gc = groundAlong(x, y);
          if (d > outer && !leaf) continue;
          if (d > inner) {
            // The edge: only the canopy's soft rim and shadow, darker than the ground there and not grey (a road, a
            // roof), or leaf green overhanging the road.
            const darker = lum(r0, g0, b0) < lum(...gc) * 0.95 && Math.max(r0, g0, b0) - Math.min(r0, g0, b0) >= 20;
            if (!darker && !leaf) continue;
            if (!leaf && R && NOT_GROUND.has(R.terrain[at(x, y)]!)) continue;
          }
          // The ground's colour with a little of the open-ground mottling on it, feathered out at the rim.
          openAt(x, y, i);
          const nr = gc[0] + (rgba[i]! - OPEN[0]) * 0.5, ng = gc[1] + (rgba[i + 1]! - OPEN[1]) * 0.5, nb = gc[2] + (rgba[i + 2]! - OPEN[2]) * 0.5;
          const edge = leaf ? leafReach : outer;
          const a = d <= edge ? 1 : 1 - (d - edge) / feather;
          rgba[i] = r0 + (nr - r0) * a;
          rgba[i + 1] = g0 + (ng - g0) * a;
          rgba[i + 2] = b0 + (nb - b0) * a;
        }
      }
    }
    for (const t of ts) strokeSegments(rgba, W, H, bareTree(t.cx, t.cy, 1.25 * t.rv, Math.round(t.cx) * 7919 + Math.round(t.cy)), 0.42 * k, BARE_TREE);
  }

  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      let r = rgba[i]!, g = rgba[i + 1]!, b = rgba[i + 2]!;
      const ri = at(x, y);
      const hx = hexArea ? hexArea[ri]! : 0;
      // A hex ID printed white on dark terrain turns black on its new ground (VASL's NoWhiteHexIDs): the light, grey
      // pixels of the label at the top of the hex, above the white centre dot.
      if (hx && Math.max(r, g, b) - Math.min(r, g, b) < 48 && lum(r, g, b) > 110 && y / k < plan.hexes[hx - 1]!.y - GEO.px.hexHeight * 0.22) {
        const v = Math.max(0, 255 - lum(r, g, b)) * 0.3;
        rgba[i] = rgba[i + 1] = rgba[i + 2] = v;
        continue;
      }
      // A repainted hex keeps only true black and white: the woods' darkest shading is near-black too, and must go.
      if (hx ? isTrueInk(r, g, b) : isInk(r, g, b)) continue;
      let l = lum(r, g, b);
      // 1. Terrain that plays as another: the board's grain, then single hexes.
      if (hx) paint(plan.hexes[hx - 1]!.to, x, y, i, isGrain(r, g, b) ? l : GRAIN_LUM);
      else if (grainArea?.[ri] && isGrain(r, g, b)) paint(plan.grainTo!, x, y, i, l);
      // The grain's soft rim (its yellow blended into the ground) goes too, in proportion to how yellow it still is:
      // open ground runs r − g ≈ −16, grain ≈ +12.
      // Only light pixels: a hex label's dark letters printed on the grain stay as they are.
      else if (grainArea?.[ri] && plan.grainTo === 'open' && r - g > -20 && l > openLum * 0.85) {
        const y0 = Math.min(1, (r - g + 20) / 26);
        const r0 = r, g0 = g, b0 = b;
        newOpenAt(x, y, i);
        rgba[i] = r0 + (rgba[i]! - r0) * y0;
        rgba[i + 1] = g0 + (rgba[i + 1]! - g0) * y0;
        rgba[i + 2] = b0 + (rgba[i + 2]! - b0) * y0;
      }
      // 3. The ground: snow over everything but the ink, heaviest on fields.
      if (plan.ground === 'snow') {
        r = rgba[i]!;
        g = rgba[i + 1]!;
        b = rgba[i + 2]!;
        l = lum(r, g, b);
        const green = g >= r && g > b + 20;
        // Fields and roads go white; woods and roofs keep a darker frosting so they still read as obstacles.
        // Roads keep a trodden track (VASL's Winter keeps them too); grey roofs take a light dusting only.
        const grey = Math.max(r, g, b) - Math.min(r, g, b) < 28;
        const s = green ? (l > openLum * 0.8 ? 0.86 : 0.42) : grey ? 0.3 : 0.32;
        const t = 0.9 + (0.1 * l) / 255;
        rgba[i] = r + (SNOW[0] * t - r) * s;
        rgba[i + 1] = g + (SNOW[1] * t - g) * s;
        rgba[i + 2] = b + (SNOW[2] * t - b) * s;
      }
    }
  }
}
