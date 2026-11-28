import { describe, expect, it } from 'vitest';
import { ALL_SCENARIOS, boardOrchardTrees, boardTerrainRaster, newGame } from '@asl/content';
import { DEFAULT_WEATHER, GEO, statics } from '@asl/rules';
import { artPlans, conditionLines, mapConditions, shiftNote } from '../src/game/mapConditions';
import { boardHexCenter, redrawArt, type ArtPlan } from '../src/board/seasonArt';

const game = (id: string) => {
  const sc = ALL_SCENARIOS.find((s) => s.id === id)!;
  const { engine, state } = newGame(sc, 'seed', { los: 'grid' });
  return { sc, engine, env: engine.env(state), state };
};

describe('map conditions', () => {
  it('November (S30): grain plays as Open Ground and the orchards are bare, on every board', () => {
    const { env } = game('sk-s30');
    const c = mapConditions(env);
    expect(c.grainTo).toBe('open');
    expect(c.orchardsBare).toBe(true);
    expect(c.shifts.every((s) => s.printed === 'grain' && s.now === 'open')).toBe(true);
    expect(c.shifts[0]!.why).toBe('grain out of season = Open Ground');
    const plans = artPlans(env, c);
    for (const p of Object.values(plans)) expect(p).toMatchObject({ grainTo: 'open', hexes: [], bareOrchards: true, ground: 'normal' });
    expect(conditionLines(env, c)[0]).toBe('Grain is Open Ground (grain out of season = Open Ground)');
    expect(shiftNote(env, c.shifts[0]!.hex)).toBe('printed Grain · grain out of season = Open Ground');
  });

  it('an SSR that puts grain in season in April (S28) leaves the grain as printed', () => {
    const { env } = game('sk-s28');
    const c = mapConditions(env);
    expect(c.grainTo).toBeNull();
    expect(c.shifts.filter((s) => s.printed === 'grain')).toEqual([]);
  });

  it('S33: all grain is Plowed Fields', () => {
    const { env } = game('sk-s33');
    const c = mapConditions(env);
    expect(c.grainTo).toBe('plowed');
    expect(Object.values(artPlans(env, c)).every((p) => p.grainTo === 'plowed')).toBe(true);
  });

  it('S19: the grain is flooded board-wide and the CC6 woods mass is repainted as Open Ground hex by hex', () => {
    const { env } = game('sk-s19');
    const c = mapConditions(env);
    expect(c.grainTo).toBe('flooded');
    const woods = c.shifts.filter((s) => s.printed === 'woods');
    expect(woods.length).toBeGreaterThan(0);
    expect(woods.every((s) => s.now === 'open')).toBe(true);
    const hexes = Object.values(artPlans(env, c)).flatMap((p) => p.hexes);
    expect(hexes).toHaveLength(woods.length);
    expect(hexes.every((h) => h.to === 'open')).toBe(true);
  });

  it('follows the ground: snow on the ground redraws every board', () => {
    const { engine, state } = game('sk-s29');
    const snowy = engine.env({ ...state, ext: { ...state.ext, weather: { ...DEFAULT_WEATHER, ground: 'snow' } } });
    const c = mapConditions(snowy);
    expect(c.ground).toBe('snow');
    const boards = new Set([...statics(snowy).map.hexes()].map((h) => h.board));
    expect(Object.keys(artPlans(snowy, c)).sort()).toEqual([...boards].sort());
  });

  it('mud leaves the board art as printed', () => {
    const { engine, state } = game('sk-s29');
    const muddy = engine.env({ ...state, ext: { ...state.ext, weather: { ...DEFAULT_WEATHER, ground: 'mud' } } });
    const c = mapConditions(muddy);
    expect(c.ground).toBe('mud');
    expect(artPlans(muddy, c)).toEqual({});
  });

  it('a summer map with nothing to change redraws nothing', () => {
    const { env } = game('sk-s29');
    expect(artPlans(env, mapConditions(env))).toEqual({});
  });
});

describe('redrawing the board art', () => {
  // A synthetic 1× board: the raster's grain and orchard pixels painted in the redraw's colours, with a hex line.
  const W = GEO.px.width;
  const H = GEO.px.height;
  const raster = boardTerrainRaster('y')!;
  const art = () => {
    const px = new Uint8ClampedArray(W * H * 4);
    for (let i = 0; i < W * H; i++) {
      const code = raster.terrain[i]!;
      const c = code === 24 ? [248, 236, 110] : code === 63 ? [60, 96, 40] : [176, 192, 104];
      px.set([...c, 255], i * 4);
    }
    return px;
  };
  const at = (px: Uint8ClampedArray, i: number) => [...px.slice(i * 4, i * 4 + 3)];
  /** New Open Ground carries a soft mottle, so it matches the ground to within a few levels, not exactly. */
  const nearOpen = (c: number[]) => c.every((v, j) => Math.abs(v - [176, 192, 104][j]!) <= 8);
  const first = (code: number) => raster.terrain.findIndex((c, i) => c === code && raster.terrain[i + 2] === code && raster.terrain[i - 2] === code);
  const plan = (p: Partial<ArtPlan>): ArtPlan => ({ grainTo: null, hexes: [], bareOrchards: false, ground: 'normal', ...p });

  it('grain out of season takes the board’s own Open Ground colour; ink stays', () => {
    const px = art();
    const g = first(24);
    px.set([0, 0, 0, 255], (g + 1) * 4); // a hex line through the grain
    redrawArt(px, W, H, raster, plan({ grainTo: 'open' }));
    expect(nearOpen(at(px, g))).toBe(true);
    expect(at(px, g + 1)).toEqual([0, 0, 0]);
  });

  it('bare orchards lose the canopy where VASL draws each tree, and keep a dark bare-tree mark (VASL OrchardOutOfSeason)', () => {
    const px = art();
    const trees = boardOrchardTrees('y');
    expect(trees.length).toBeGreaterThan(0);
    // Canopies painted where the trees stand.
    for (const [x, y, r] of trees) {
      for (let yy = Math.floor(y - r); yy <= Math.ceil(y + r); yy++) for (let xx = Math.floor(x - r); xx <= Math.ceil(x + r); xx++) {
        if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) <= r) px.set([60, 96, 40, 255], (yy * W + xx) * 4);
      }
    }
    redrawArt(px, W, H, raster, plan({ bareOrchards: true }), trees);
    // No canopy left inside any tree's disc.
    let canopy = 0;
    for (const [x, y, r] of trees) {
      for (let yy = Math.floor(y - r); yy <= Math.ceil(y + r); yy++) for (let xx = Math.floor(x - r); xx <= Math.ceil(x + r); xx++) {
        if (Math.hypot(xx + 0.5 - x, yy + 0.5 - y) > r) continue;
        const [cr, cg, cb] = at(px, yy * W + xx);
        if (cr === 60 && cg === 96 && cb === 40) canopy++;
      }
    }
    expect(canopy).toBe(0);
    // Each tree has its dark mark at its centre.
    for (const [x, y] of trees.slice(0, 10)) {
      let dark = 0;
      for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) if (Math.max(...at(px, (Math.round(y) + dy) * W + Math.round(x) + dx)) < 90) dark++;
      expect(dark).toBeGreaterThan(0);
    }
    expect(at(px, first(0))).toEqual([176, 192, 104]);
  });

  it('without the tree list, orchards are left as printed', () => {
    const px = art();
    const before = px.slice();
    redrawArt(px, W, H, raster, plan({ bareOrchards: true }), []);
    expect(Buffer.from(px.buffer).equals(Buffer.from(before.buffer))).toBe(true);
  });

  it('a single hex is repainted inside its outline only', () => {
    const px = art();
    const c = boardHexCenter(4, 5);
    const inside = Math.round(c.y) * W + Math.round(c.x);
    const outside = Math.round(c.y) * W + Math.round(c.x + GEO.px.hexWidth);
    px.set([60, 96, 40, 255], inside * 4);
    px.set([60, 96, 40, 255], outside * 4);
    redrawArt(px, W, H, raster, plan({ hexes: [{ ...c, to: 'open' }] }));
    expect(nearOpen(at(px, inside))).toBe(true);
    expect(at(px, outside)).toEqual([60, 96, 40]);
  });

  it('snow whitens the fields', () => {
    const px = art();
    redrawArt(px, W, H, raster, plan({ ground: 'snow' }));
    const [r, g, b] = at(px, first(0)) as [number, number, number];
    expect(Math.min(r, g, b)).toBeGreaterThan(200);
  });
});
