import type { Piece, QueryEnv, RuleModule } from '@asl/engine';
import { gun, pieceOf } from '../sk1/status';
import type { ShotCtx } from '../sk2/ordnance';
import { T3, vehicle } from '../sk3/status';
import { ammoShortage } from './ammoShortage';

/*
 * Low Ammo for Guns, and the circled B# an Ammunition Shortage gives every Gun and vehicle (ASLRB D3.71, A19.131).
 *
 * - D3.71: "A Gun with a B# [circled] malfunctions on an Original 12 To-Hit/IFT DR and suffers Low Ammo on any other Original
 *   To-Hit/IFT DR ≥ the B#. ... A vehicle suffering from Low Ammo is marked with a Low Ammo counter, which changes the original
 *   B# to an X# (as per A.11) and creates a new B# one less than the Original B#." The Starter Kit has it for a vehicle's MA
 *   (SK4 7.2.1, `sk3.ordnance.lowAmmo`); here a Gun whose counter circles its B# (`GunDef.lowAmmo`) has it too, and keeps the
 *   `lowAmmo` tag (lasting) as the vehicle does.
 * - A19.131: under an Ammunition Shortage "All vehicles and Guns are considered to have a circled B# (D3.71) one lower than
 *   their inherent B#": an inherent B12 Gun has a circled B11 (Q&A [K33] to A19.131 & D3.71), a printed B11 a circled B10, a
 *   vehicle's MA likewise. Low Ammo then makes that circled B# the X# and the B# one less.
 * - C10.3: pushers may place a Low Ammo counter on a Gun for the Manhandling DR. On a Gun without a circled B# it does what
 *   D3.71 says the counter does: "changes the original B# to an X# (as per A.11) and creates a new B# one less than the
 *   Original B#" (its printed B#, 12 when none).
 * Not here: the IFE (IFT DR) half of D3.71 (no Gun or vehicle IFE in the set has a circled B#; under a Shortage an IFE attack
 * keeps its normal breakdown).
 */

/** The circled B# of the weapon a shot fires (a Gun or a vehicle's MA), or null when it has none (D3.71, A19.131). */
export function circledB(env: QueryEnv, w: Piece): number | null {
  const shortage = ammoShortage(env, w.side,w.id) ? 1 : 0;
  const g = gun(env, w);
  if (g) {
    if (g.light) return null;
    return g.lowAmmo || shortage ? (g.b ?? 12) - shortage : null;
  }
  const ma = vehicle(env, w)?.ma;
  if (!ma || ma.type === 'MG') return null;
  return ma.lowAmmo || shortage ? (ma.b ?? 12) - shortage : null;
}

/** The B# a Low Ammo counter turns into the X# (D3.71): the circled one, else (a counter placed by pushers, C10.3) the original B#. */
export function lowAmmoX(env: QueryEnv, w: Piece): number | null {
  const c = circledB(env, w);
  if (c !== null) return c;
  const g = gun(env, w);
  return g && !g.light && w.tags[T3.lowAmmo] === true ? (g.b ?? 12) : null;
}

const firesFromCircled = (sc: ShotCtx, env: QueryEnv) => sc.shot.targetType !== 'IFE' && !!env.state.pieces[sc.weapon] && lowAmmoX(env, pieceOf(env, sc.weapon)) !== null;

export const aslLowAmmoModule: RuleModule = {
  id: 'asl.lowAmmo',
  ref: 'ASLRB D3.71, A19.131',
  summary: 'Low Ammo for Guns with a circled B#; under an Ammunition Shortage every Gun and vehicle MA has a circled B# one lower.',
  requires: ['asl.ammoShortage'],
  install(r) {
    r.contribute({
      id: 'asl.lowAmmo.circled',
      query: 'ordnance.lowAmmo',
      ref: 'ASLRB D3.71, A19.131',
      layer: 150,
      when: (sc, env) => firesFromCircled(sc, env),
      apply: (_v, sc, env) => {
        const w = pieceOf(env, sc.weapon);
        return { circled: true, under: w.tags[T3.lowAmmo] === true, b: lowAmmoX(env, w)! };
      },
    });
    // Under Low Ammo the B# is one less than the circled one (D3.71); the circled one is then the X# (`ordnance.lowAmmo`).
    r.contribute({
      id: 'asl.lowAmmo.b',
      query: 'sw.breakdown',
      ref: 'ASLRB D3.71',
      label: 'Low Ammo: B# one less than the circled B#',
      layer: 6,
      when: ({ sw: id }, env) => {
        const w = env.state.pieces[id];
        return !!w && w.tags[T3.lowAmmo] === true && lowAmmoX(env, w) !== null;
      },
      apply: (_v, { sw: id }, env) => lowAmmoX(env, pieceOf(env, id))! - 1,
    });
  },
};
