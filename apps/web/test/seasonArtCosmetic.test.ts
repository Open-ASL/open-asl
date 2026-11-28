import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { QueryEnv } from '@asl/engine';
import { ALL_SCENARIOS, boardOrchardTrees, boardTerrainRaster, newGame } from '@asl/content';
import { DEFAULT_WEATHER, GEO, statics } from '@asl/rules';
import { redrawArt } from '../src/board/seasonArt';
import { artPlans, mapConditions } from '../src/game/mapConditions';

/*
 * The season and SSR board redraw is cosmetic only: it changes the pictures of the boards and nothing the rules see.
 * The rules read the map data and the VASL terrain raster; the redraw reads them too (to find the grain and the
 * orchards), and the raster it reads is the very object the pixel-accurate LOS uses. These tests hold it to that:
 * running it leaves the raster, the map, the game state and every rules answer exactly as they were, and nothing
 * outside the board view depends on it.
 */

/** Pixel LOS (the default): the mode that reads the shared terrain raster. */
const game = (id: string) => {
  const sc = ALL_SCENARIOS.find((s) => s.id === id)!;
  const { engine, state } = newGame(sc, 'cosmetic');
  return { engine, state };
};

const NO_LOS = { clear: true, hindrance: 0, parts: [] };

/** What the rules say about the map: every hex's terrain, TEM and Open Ground, and LOS across a spread of hex pairs. */
function rulesFingerprint(env: QueryEnv): string {
  const hexes = [...statics(env).map.hexes()];
  const out: unknown[] = [];
  for (const h of hexes) {
    out.push([h.id, env.query('hex.terrain', { hex: h.id }, h.terrain), env.query('hex.tem', { hex: h.id }, 0), env.query('hex.openGround', { hex: h.id }, false)]);
  }
  const sample = hexes.filter((_, i) => i % 11 === 0);
  for (const a of sample) {
    for (const b of sample.slice(0, 30)) {
      if (a.id === b.id) continue;
      const t = env.query('los.trace', { from: a.id, to: b.id }, NO_LOS);
      out.push([a.id, b.id, t.clear, t.hindrance, t.blockedBy ?? null]);
    }
  }
  return JSON.stringify(out);
}

/** A checksum of a raster's terrain codes and elevations, to prove not one byte changed. */
function rasterSum(board: string): string {
  const r = boardTerrainRaster(board)!;
  let h = 0;
  for (let i = 0; i < r.terrain.length; i++) h = (Math.imul(h, 31) + r.terrain[i]!) | 0;
  if (r.elevation) for (let i = 0; i < r.elevation.length; i++) h = (Math.imul(h, 31) + r.elevation[i]!) | 0;
  return `${r.terrain.length}:${h}`;
}

/** Runs everything the board view does for the season art: the conditions, the plans and the redraw of each board. */
function runRedraw(env: QueryEnv) {
  const plans = artPlans(env, mapConditions(env));
  for (const [board, plan] of Object.entries(plans)) {
    const art = new Uint8ClampedArray(GEO.px.width * GEO.px.height * 4).fill(180);
    redrawArt(art, GEO.px.width, GEO.px.height, boardTerrainRaster(board), plan, boardOrchardTrees(board));
  }
  return plans;
}

describe('the season and SSR board redraw is cosmetic only', () => {
  // S19 (flooded grain, a woods mass repainted hex by hex), S30 (November: grain out of season, bare orchards),
  // S33 (Plowed Fields), and snow on the ground.
  const cases: { id: string; snow?: boolean }[] = [{ id: 'sk-s19' }, { id: 'sk-s30' }, { id: 'sk-s33' }, { id: 'sk-s29', snow: true }];

  for (const c of cases) {
    it(`${c.id}${c.snow ? ' in snow' : ''}: the rules give the same answers, and the map, raster and state are untouched`, () => {
      const { engine, state: s0 } = game(c.id);
      const state = c.snow ? { ...s0, ext: { ...s0.ext, weather: { ...DEFAULT_WEATHER, ground: 'snow' as const } } } : s0;
      const env = engine.env(state);
      const boards = [...new Set([...statics(env).map.hexes()].map((h) => h.board))];

      const rulesBefore = rulesFingerprint(env);
      const rastersBefore = boards.map(rasterSum);
      const hexesBefore = JSON.stringify([...statics(env).map.hexes()]);
      const stateBefore = JSON.stringify(state);

      const plans = runRedraw(env);
      // The case really redraws something, or it would prove nothing.
      expect(Object.keys(plans).length).toBeGreaterThan(0);

      expect(boards.map(rasterSum)).toEqual(rastersBefore);
      expect(JSON.stringify([...statics(env).map.hexes()])).toBe(hexesBefore);
      expect(JSON.stringify(state)).toBe(stateBefore);
      // A fresh environment (no query cache) agrees too: nothing the rules read has changed underneath.
      expect(rulesFingerprint(engine.env(state))).toBe(rulesBefore);
    }, 30_000);
  }

  it('playing on gives the same game with or without the redraw', () => {
    // Two copies of the same game: one runs the redraw before every action, one never does. Same actions, same states.
    const a = game('sk-s30');
    const b = game('sk-s30');
    let sa = a.state;
    let sb = b.state;
    let steps = 0;
    for (let step = 0; step < 12; step++) {
      runRedraw(a.engine.env(sa));
      const d = a.engine.currentDecision(sa);
      if (!d) break;
      expect(b.engine.currentDecision(sb)?.id).toBe(d.id);
      const legalA = a.engine.legalActions(sa, d.owner);
      const legalB = b.engine.legalActions(sb, d.owner);
      expect(JSON.stringify(legalA)).toBe(JSON.stringify(legalB));
      // Any action that keeps the game going (never a concession).
      const pick = legalA.find((x) => !/concede|resign|surrender/i.test(x.type));
      if (!pick) break;
      sa = a.engine.submit(sa, pick).state;
      sb = b.engine.submit(sb, pick).state;
      expect(JSON.stringify(sa)).toBe(JSON.stringify(sb));
      steps++;
    }
    expect(steps).toBeGreaterThan(0);
    // It redraws two boards before every move: slow when the whole suite runs in parallel.
  }, 30_000);

  it('only the board view and its settings use the redraw: no rules, content or game logic imports it', () => {
    const root = join(__dirname, '../../..');
    const cosmetic = /(board\/seasonArt|board\/seasonTexture|settings\/seasonArt|game\/mapConditions)(\.ts)?['"]/;
    // The files allowed to import it: the redraw itself, the board view, the screen that hands it the plans, the
    // settings panel, and the stack card's "printed Grain" note.
    const allowed = new Set([
      'apps/web/src/board/seasonTexture.ts',
      'apps/web/src/board/BoardView.tsx',
      'apps/web/src/game/mapConditions.ts',
      'apps/web/src/GameScreen.tsx',
      'apps/web/src/settings/SettingsPanel.tsx',
      'apps/web/src/board/StackPeek.tsx',
    ]);
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        if (name === 'node_modules' || name.startsWith('.') || name === 'dist') continue;
        const p = join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) files.push(p);
      }
    };
    for (const dir of ['packages', 'apps/web/src', 'functions/src']) {
      try {
        walk(join(root, dir));
      } catch {
        /* a package dir that does not exist in this checkout */
      }
    }
    const importers = files.filter((f) => /^\s*import\b[^;]*from\s*['"][^'"]+['"]/m.test(readFileSync(f, 'utf8')) && readFileSync(f, 'utf8').split('\n').some((l) => /^\s*import\b/.test(l) && cosmetic.test(l))).map((f) => relative(root, f));
    expect(importers.filter((f) => !allowed.has(f))).toEqual([]);
    expect(importers.length).toBeGreaterThan(0);
  });

  it('the game screen hands the plans to the board view and nowhere else', () => {
    const src = readFileSync(join(__dirname, '../src/GameScreen.tsx'), 'utf8');
    // Every use of the plans, leaving out the setting's import: their definition and the board view's prop.
    const uses = src.split('\n').filter((l) => /\bseasonArt\b/.test(l) && !l.includes('settings/seasonArt')).map((l) => l.trim());
    expect(uses).toHaveLength(2);
    expect(uses[0]).toMatch(/^const seasonArt = useMemo\(/);
    expect(uses[1]).toBe('seasonArt={seasonArt}');
  });
});
