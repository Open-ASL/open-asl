import type { HexId, Piece, QueryEnv, RuleModule } from '@asl/engine';
import { defOf, isVehicleDef, statics } from '../common/pieces';
import { sideToward } from '../common/hexCorners';
import type { GameMap, HexsideObstacle } from '../common/statics';
import { levelOf } from '../sk2/elevation';
import { moverDef } from '../sk3/status';

/*
 * Printed walls and hedges (ASLRB B9.1-B9.42). Full ASL only: no Starter Kit board has one.
 *
 * A board's wall and hedge hexsides (`GameMap.hexside`) join the hexside obstacles every wall rule reads
 * (`'los.hexsides'`, `HexsideObstacle`), beside the roadblocks, "a stone wall in all respects" (B29.3): the LOS (B9.2,
 * B9.21), the TEM (B9.3, B9.31, B9.33, B9.34), Wall Advantage (B9.32-B9.324, `asl/wallAdvantage.ts`) and a vehicle's Hull
 * Down status behind a wall (B9.36, `asl/hullDown.ts`) are those of `asl/roadblocks.ts`.
 * - B9.1: the hexside with both its corners is the wall or hedge, whatever its drawing does at its ends. A printed wall or
 *   hedge is never removed: it is no counter, so nothing that removes a roadblock reaches it.
 * - B9.3: a wall's TEM is +2, a hedge's +1.
 * - B9.35: between hexes at different Base Levels the wall or hedge stands on the lower one unless it is a Hillside one
 *   (B9.6). Board 3 has four such hexsides (U4-V4, U5-V4, L5-M6, L6-M6), each with lower-level ground drawn between it
 *   and the Crest Line, so none is a Hillside wall or hedge and every printed one is given the lower level.
 * - B9.4: Infantry crossing one pay one MF more, after the cost of the hex entered and any doubling; a Bypass begun from
 *   the hex across it pays it too (the B9.42 EX).
 * - B9.42: a LOS to a vertex (a stack in Bypass, a Snap Shot's two) has the wall or hedge that ends there when it runs
 *   along it, or reaches the vertex through the hex across it from the target's (`hexsideCrossing`, `wallTems`).
 * - B9.4 and the Terrain Chart, vehicles: a fully tracked vehicle crosses a wall or a hedge for one MP on top of the cost
 *   of the hex; an Armored Car crosses a hedge for three, and no wall; an unarmored vehicle crosses neither. No Bog Check
 *   is taken for the crossing.
 * Not here: a halftrack's two MP across a hedge (the counters know fully tracked vehicles and Armored Cars only); gaps and
 * roads through a wall or hedge (B9.1, B9.3, B9.4: none on board 3); a Hillside wall or hedge of a board (B9.6: none on
 * board 3).
 */

/** The MP a vehicle pays to cross a wall or hedge on top of the cost of the hex (B9.4, the Terrain Chart), or null when it may not. */
export function vehicleCrossingMp(env: QueryEnv, p: Piece, kind: 'wall' | 'hedge'): number | null {
  const d = moverDef(env, p);
  if (!d || d.unarmored) return null;
  if (d.tracked) return 1;
  return kind === 'hedge' ? 3 : null;
}
const vehicleClass = (env: QueryEnv, p: Piece) => (moverDef(env, p)?.unarmored ? 'An unarmored vehicle' : 'An Armored Car');

type Printed = { a: HexId; b: HexId; k: number; kind: 'wall' | 'hedge' };
const printedMemo = new WeakMap<GameMap, Printed[]>();

/** The printed wall and hedge hexsides of the map, each once (from the hex with the lower id). */
function printedHexsides(map: GameMap): Printed[] {
  let out = printedMemo.get(map);
  if (out) return out;
  out = [];
  for (const h of map.hexes()) {
    for (const n of map.neighbors(h.id)) {
      if (!(h.id < n)) continue;
      const k = sideToward(map, h.id, n);
      if (k === null) continue;
      for (const s of map.hexside?.(h.id, n) ?? []) if (s.kind === 'wall' || s.kind === 'hedge') out.push({ a: h.id, b: n, k, kind: s.kind });
    }
  }
  out.sort((x, y) => (`${x.a}|${x.b}` < `${y.a}|${y.b}` ? -1 : 1));
  printedMemo.set(map, out);
  return out;
}

const obstacleMemo = new WeakMap<GameMap, HexsideObstacle[]>();

/**
 * The printed walls and hedges as hexside obstacles (B9.1, B9.3, B9.35). One list per map, the same every time it is asked
 * for: printed terrain does not change, and the LOS code remembers its hexside tests by the list (`HexGridMap.losAt`). Not
 * to be changed by a caller.
 */
export function printedWallObstacles(env: QueryEnv): HexsideObstacle[] {
  const map = statics(env).map;
  let out = obstacleMemo.get(map);
  if (out) return out;
  out = printedHexsides(map).map((p) => ({
    id: `${p.kind}:${p.a}|${p.b}`,
    kind: p.kind,
    a: p.a,
    b: p.b,
    k: p.k,
    level: Math.min(levelOf(env, p.a), levelOf(env, p.b)),
    hillside: false,
    tem: p.kind === 'wall' ? 2 : 1,
    extension: [],
  }));
  obstacleMemo.set(map, out);
  return out;
}

/** The printed wall or hedge on the hexside between two adjacent hexes, if any. */
export function printedWallBetween(env: QueryEnv, from: HexId, to: HexId): 'wall' | 'hedge' | null {
  const s = statics(env).map.hexside?.(from, to)?.find((x) => x.kind === 'wall' || x.kind === 'hedge');
  return s ? (s.kind as 'wall' | 'hedge') : null;
}

export const aslWallsModule: RuleModule = {
  id: 'asl.walls',
  ref: 'ASLRB B9.1-B9.42',
  summary: 'Printed walls and hedges: hexside obstacles with the LOS, TEM, Wall Advantage and Hull Down of a wall; Infantry pay one MF more to cross.',
  requires: ['asl.roadblocks', 'sk1.movement'],
  install(r) {
    // With no roadblock in play the list is the map's own, so the LOS code can remember what it found against it.
    r.contribute({
      id: 'asl.walls.los',
      query: 'los.hexsides',
      ref: 'ASLRB B9.1, B9.2',
      apply(v, _c, env) {
        const printed = printedWallObstacles(env);
        return !printed.length ? v : v.length ? [...v, ...printed] : printed;
      },
    });
    r.contribute({
      id: 'asl.walls.cross',
      query: 'move.cost',
      ref: 'ASLRB B9.4',
      label: ({ from, to }, env) => `+1 MF crossing a ${from ? (printedWallBetween(env, from, to) ?? 'wall') : 'wall'} (B9.4)`,
      when: ({ unit, from, to }, env) => {
        if (!from || from === to) return false;
        const p = env.state.pieces[unit];
        return !!p && !isVehicleDef(defOf(env, p)) && !!printedWallBetween(env, from, to);
      },
      apply: (v) => v + 1,
    });
    // The B9.42 EX: "2 MF crossing the hedge and bypassing Q5": a Bypass begun from the hex across a wall or hedge crosses it.
    r.contribute({ id: 'asl.walls.bypass', query: 'bypass.entryCost', ref: 'ASLRB B9.4, B9.42', apply: (v, { from, hex }, env) => (from !== hex && printedWallBetween(env, from, hex) ? v + 1 : v) });
    r.contribute({
      id: 'asl.walls.vehicle',
      query: 'vehicle.stepIllegal',
      ref: 'ASLRB B9.4',
      apply(v, { ms, to }, env) {
        if (v || !ms.hex) return v;
        const kind = printedWallBetween(env, ms.hex, to);
        const p = env.state.pieces[ms.units[0]!];
        return kind && p && vehicleCrossingMp(env, p, kind) === null ? `${vehicleClass(env, p)} may not cross a ${kind} (${ms.hex}–${to}; ASLRB B9.4)` : null;
      },
    });
    r.contribute({
      id: 'asl.walls.vehicle-cost',
      query: 'vehicle.extraMp',
      ref: 'ASLRB B9.4',
      apply(v, { vehicle, hex, from }, env) {
        const kind = from ? printedWallBetween(env, from, hex) : null;
        const p = env.state.pieces[vehicle];
        return kind && p ? v + (vehicleCrossingMp(env, p, kind) ?? 0) : v;
      },
    });
  },
};
