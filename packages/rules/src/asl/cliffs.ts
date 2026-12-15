import type { HexId, Piece, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { hexOfLoc, locOf, type LocId } from '../common/location';
import { defOf, statics } from '../common/pieces';
import type { GunDef, SwDef } from '../common/statics';
import { pieceOf } from '../sk1/status';
import { levelOf } from '../sk2/elevation';

/*
 * Cliffs (ASLRB B11.1-B11.32). Full ASL only: no Starter Kit board has one. Board 3's is C4-D3, a two-level drop.
 * - B11.2: a cliff is no LOS obstacle of its own: its pixels are plain ground in the LOS raster and the heights are the
 *   hill's. B11.21: the hex at its foot is a Blind Hex to every viewer beyond the hex at its top (`HexGridMap.losAt`).
 * - B11.3: no TEM beyond the Crest Line's.
 * - B11.31, B11.32: fire through a cliff hexside at the ADJACENT Location. Downward, no vehicle armament, IFE or ordnance,
 *   except a LATW other than the PIAT and a mortar whose minimum range is one hex; other SW and Small Arms fire. Upward,
 *   only an AA weapon, a MG counter, an ATR, a PIAT, such a mortar and inherent Small Arms.
 * - B11.4: a cliff hexside is crossed only by Good Order Infantry, Climbing (`asl/climbing.ts`): no move, rout, advance
 *   or Bypass crosses it, and no vehicle or Gun.
 * Readings: an ATR is allowed downward as a LATW; a flamethrower, a SW not named in B11.32, fires down but not up; a
 * DC is placed or thrown, not fired, so neither paragraph governs it.
 * A vehicle's MGs are vehicle armament: none fires down, and only its AAMG, an AA weapon, fires up.
 * Not here: Depression cliffs (B11.1, B11.2); a Bypass that runs along a cliff hexside without crossing it is not
 * refused.
 */

/** Whether the hexside between two adjacent hexes is a cliff. */
export function cliffBetween(env: QueryEnv, a: HexId, b: HexId): boolean {
  return !!statics(env).map.hexside?.(a, b)?.some((s) => s.kind === 'cliff');
}

/** Fire from `from` at the ADJACENT Location `to` through a cliff hexside: 'down', 'up', or null when the rule does not apply. */
export function cliffFire(env: QueryEnv, from: LocId, to: LocId): 'down' | 'up' | null {
  const a = hexOfLoc(from);
  const b = hexOfLoc(to);
  if (a === b || !cliffBetween(env, a, b)) return null;
  const la = levelOf(env, a);
  const lb = levelOf(env, b);
  return la > lb ? 'down' : la < lb ? 'up' : null;
}

const MG = new Set(['LMG', 'MMG', 'HMG']);
/** A vehicle's machine guns (pieces of their own, held by the vehicle): vehicle armament, the AAMG an AA weapon. */
const VEHICLE_MG = new Set(['BMG', 'CMG', 'RMG', 'AAMG']);
/** A mortar whose minimum range is one hex (B11.31, B11.32). */
const oneHexMortar = (d: SwDef | GunDef): boolean => d.type === 'MTR' && (d.kind === 'sw' ? d.ordnance?.minRange : d.minRange) === 1;
const hexOf = (env: QueryEnv, p: Piece): HexId | null => {
  const loc = locOf(env.state, p);
  return loc ? hexOfLoc(loc) : null;
};

/** Why `weapon` (a unit's inherent fire, a SW, a Gun's IFE or a vehicle's MG/IFE) may not fire on the IFT through a cliff hexside at `target`, or null. */
export function iftCliffRefusal(env: QueryEnv, weapon: PieceId, target: LocId): string | null {
  const p = pieceOf(env, weapon);
  const from = hexOf(env, p);
  const way = from ? cliffFire(env, from, target) : null;
  if (!way) return null;
  const d = defOf(env, p);
  if (way === 'down') {
    if (d.kind === 'vehicle' || (d.kind === 'sw' && VEHICLE_MG.has(d.type))) return 'No vehicle armament may fire down through a cliff hexside at the adjacent Location (ASLRB B11.31)';
    if (d.kind === 'gun') return 'No IFE may fire down through a cliff hexside at the adjacent Location (ASLRB B11.31)';
    return null;
  }
  if (d.kind === 'vehicle' || (d.kind === 'sw' && VEHICLE_MG.has(d.type) && d.type !== 'AAMG')) return 'No vehicle armament but an AA weapon may fire up through a cliff hexside at the adjacent Location (ASLRB B11.32)';
  if (d.kind === 'sw' && d.type === 'AAMG') return null;
  if (d.kind === 'gun') return d.type === 'AA' ? null : 'Only an AA weapon, a MG, an ATR, a PIAT, a mortar with a minimum range of one hex or Small Arms may fire up through a cliff hexside at the adjacent Location (ASLRB B11.32)';
  if (d.kind === 'sw') return MG.has(d.type) || d.type === 'ATR' || d.type === 'PIAT' || oneHexMortar(d) ? null : `A ${d.type} may not fire up through a cliff hexside at the adjacent Location (ASLRB B11.32)`;
  return null;
}

/** Why ordnance `weapon` may not fire through a cliff hexside at `target`, or null (B11.31, B11.32). */
export function ordnanceCliffRefusal(env: QueryEnv, weapon: PieceId, target: LocId): string | null {
  const p = pieceOf(env, weapon);
  const from = hexOf(env, p);
  const way = from ? cliffFire(env, from, target) : null;
  if (!way) return null;
  const d = defOf(env, p);
  if (d.kind !== 'sw' && d.kind !== 'gun') return way === 'down' ? 'No vehicle armament may fire down through a cliff hexside at the adjacent Location (ASLRB B11.31)' : 'No vehicle armament but an AA weapon may fire up through a cliff hexside at the adjacent Location (ASLRB B11.32)';
  if (oneHexMortar(d)) return null;
  if (way === 'down') return d.type === 'BAZ' || d.type === 'PSK' || d.type === 'PF' || d.type === 'ATR' ? null : 'No ordnance but a LATW other than the PIAT, or a mortar with a minimum range of one hex, may fire down through a cliff hexside at the adjacent Location (ASLRB B11.31)';
  return d.type === 'AA' || d.type === 'ATR' || d.type === 'PIAT' ? null : 'Only an AA weapon, a MG, an ATR, a PIAT, a mortar with a minimum range of one hex or Small Arms may fire up through a cliff hexside at the adjacent Location (ASLRB B11.32)';
}

const CROSS = 'A cliff hexside is crossed only by Good Order Infantry, Climbing (ASLRB B11.4)';

export const aslCliffsModule: RuleModule = {
  id: 'asl.cliffs',
  ref: 'ASLRB B11.1-B11.4',
  summary: 'Cliff hexsides: crossed only by Climbing; the hex at the foot blind from beyond the top; what may fire up or down one at the adjacent Location.',
  requires: ['sk1.movement', 'sk1.fire'],
  install(r) {
    // B11.4: no move, rout, advance or Bypass across it; no vehicle.
    r.contribute({ id: 'asl.cliffs.step', query: 'move.stepIllegal', ref: 'ASLRB B11.4', apply: (v, { ms, to }, env) => v ?? (ms.hex && cliffBetween(env, ms.hex, hexOfLoc(to)) ? CROSS : null) });
    r.contribute({ id: 'asl.cliffs.vehicle', query: 'vehicle.stepIllegal', ref: 'ASLRB B11.4', apply: (v, { ms, to }, env) => v ?? (ms.hex && cliffBetween(env, ms.hex, to) ? CROSS : null) });
    // After the Bypass rules' own answer (`asl.bypass.illegal`, which starts afresh): entering the hex across the cliff by
    // one of its corners is crossing the cliff all the same.
    r.contribute({ id: 'asl.cliffs.bypass', query: 'move.bypassIllegal', layer: 50, ref: 'ASLRB B11.4', apply: (v, { ms, to }, env) => v ?? (ms.hex && cliffBetween(env, ms.hex, hexOfLoc(to)) ? CROSS : null) });
    r.contribute({ id: 'asl.cliffs.no-bypass-steps', query: 'move.bypassSteps', layer: 900, ref: 'ASLRB B11.4', apply: (v, { ms }, env) => (ms.hex ? v.filter((a) => !cliffBetween(env, ms.hex!, hexOfLoc(a.to))) : v) });
    r.contribute({ id: 'asl.cliffs.rout', query: 'rout.stepIllegal', ref: 'ASLRB B11.4', apply: (v, { from, to }, env) => v ?? (cliffBetween(env, hexOfLoc(from), hexOfLoc(to)) ? CROSS : null) });
    r.contribute({
      id: 'asl.cliffs.advance',
      query: 'advance.illegal',
      ref: 'ASLRB B11.4',
      apply(v, { units, to }, env) {
        if (v) return v;
        return units.some((u) => {
          const from = hexOf(env, pieceOf(env, u));
          return !!from && cliffBetween(env, from, hexOfLoc(to));
        })
          ? CROSS
          : null;
      },
    });
    // B11.31, B11.32: fire through it at the ADJACENT Location.
    r.contribute({
      id: 'asl.cliffs.fire',
      query: 'fire.illegal',
      ref: 'ASLRB B11.31, B11.32',
      apply(v, { decl }, env) {
        if (v) return v;
        for (const w of [...decl.units, ...decl.sw]) {
          const why = env.state.pieces[w] ? iftCliffRefusal(env, w, decl.target) : null;
          if (why) return why;
        }
        return null;
      },
    });
    r.contribute({
      id: 'asl.cliffs.ordnance',
      query: 'ordnance.illegal',
      ref: 'ASLRB B11.31, B11.32',
      apply: (v, { shot }, env) => v ?? (env.state.pieces[shot.weapon] ? ordnanceCliffRefusal(env, shot.weapon, shot.target) : null),
    });
  },
};
