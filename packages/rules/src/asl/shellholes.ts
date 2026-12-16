import type { HexId, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { hexOfLoc, isGroundLoc, locOf, type LocId } from '../common/location';
import { defOf, isVehicleDef, statics } from '../common/pieces';
import type { FireAttackCtx } from '../sk1/fire';
import { MOVE_ENTER, moveInternals, moveState, movingInfo, type MoveEnterFn, type MoveState } from '../sk1/movement';
import { isBroken, isPinned, pieceOf } from '../sk1/status';
import { terrainOf } from '../sk1/terrain';
import { heightOf } from '../sk2/elevation';
import { isEntrenched } from './entrenchments';
import { wallTemDelta } from './roadblocks';

/*
 * Shellholes (ASLRB B2.2-B2.4). Full ASL only: the Starter Kit knows shellholes from S35 SSR 1, entered at two MF, and
 * its terrain entry (`sk1/data/terrain.ts`) already has no LOS effect (B2.2) and the +1 TEM for Infantry only (B2.3).
 * - B2.4: Infantry choose the rate at which they enter a shellhole hex. At two MF they are in the shellholes: the TEM, and
 *   no FFMO. At one MF they are not: for the rest of that MPh the stack has no TEM there and is open to FFMO, until it is
 *   pinned. A stack that starts its MPh in the hex is in the shellholes.
 * - The rate is declared with the step (`move.step` with `declared: 1`). Along a road into the hex the road rate is the
 *   one-MF entry; the stack may take the shellholes at their own rate instead and give up the road (the `woods` form of the
 *   step, as in a Woods-Road hex).
 * - A Dash (A4.63) enters a shellhole hex at one MF with no choice, whether it is the road hex crossed or the Location
 *   Dashed to: a Dashing unit spends no MF in either beyond the minimum to enter. It is not in the shellholes (no TEM,
 *   FFMO) for the rest of that MPh, and the two-hex cost counts one MF for the hex. The hex is still no Open Ground, so
 *   a Dash to it qualifies as one to any other non-Open Ground Location.
 * - Reading: only the TEM and the FFMO change. The hex is not Open Ground for anything else, so a concealed stack entering
 *   at one MF keeps its "?".
 * - "Until pinned": a unit pinned there is in the shellholes again while the rest of its stack is not (it gets back the
 *   TEM and the FFMO); once every target of the attack is pinned the attack has the TEM and no FFMO (`movingInfo`). Once
 *   the MPh is over the stack is in them like any other unit.
 * - A stack pushing a Gun into a shellhole hex has the same choice (`move.manhandle` with `declared: 1`): the pushing cost
 *   is twice the rate chosen, and the Manhandling DR takes the shellholes' +1 only at their own rate. B2.3: no TEM for
 *   Infantry Manhandling a Gun at either rate; the shellholes' rate spares them the FFMO.
 * - B9.33 (its last sentence): a firer's elevation advantage takes the shellholes' TEM away as it lowers a wall's, one per
 *   full level by which its height above the base level of the hex exceeds the range; at 0 the unit is in Open Ground for
 *   FFMO. Judged for fire on the IFT by units and their SW, and for a Fire Group by the firer that leaves the most.
 * Not here: that reduction for ordnance (the TEM on its To Hit DR) and for Interdiction; the one-MF entry of a routing unit and its Interdiction (B2.4), a Snap Shot at a one-MF entry, and the entry
 * combined with a step beneath an entrenchment (B27.4); shellholes made in play by HE (B2.1); Cavalry, horse-drawn
 * vehicles, shellholes in a gully (B2.4, B19.4). While a stack stands in the hex at the one-MF rate the hex has no TEM
 * for every question asked of it, not for that stack alone.
 */

/** Event: units of the moving stack entered the shellhole hex `hex` at the one-MF rate (B2.4). */
export const SHELLHOLES_OPEN_EVENT = 'asl.shellholes.open';

/** Whether `loc` is a shellhole hex of the map, at ground level. */
export const isShellholes = (env: QueryEnv, loc: LocId): boolean => isGroundLoc(loc) && !!statics(env).map.hex(loc) && terrainOf(env, loc).id === 'shellholes';

/** Whether the moving stack may declare the one-MF rate for a step into `to` (B2.4): Infantry, across a hexside that is not a road's. */
export function shellholeRateChoice(env: QueryEnv, ms: MoveState, to: LocId): boolean {
  return env.state.phase === 'MPh' && !ms.vehicle && !ms.manhandle && !!ms.hex && isShellholes(env, to) && !moveInternals.roadSideTo(env, ms, hexOfLoc(to));
}

/** Whether the step into `to` is one of the two of the stack's declared Dash: into its road hex, or on into the Location Dashed to (A4.63). */
const dashingInto = (ms: MoveState, to: LocId): boolean => {
  const d = ms.dash;
  return !!d && !d.void && ((ms.hex === d.from && hexOfLoc(to) === d.road) || (ms.hex === d.road && hexOfLoc(to) === d.to));
};

/** Whether the moving stack stands in shellhole hex `hex` at the one-MF rate (a step, or a Gun's push) and is not all pinned: not in the shellholes (B2.4). */
export function outOfShellholes(env: QueryEnv, hex: LocId): boolean {
  const ms = moveState(env);
  if (!ms || ms.hex !== hex) return false;
  const open = ms.manhandle ? ms.manhandle.declared === 1 && isShellholes(env, hex) : ms.shellholeOpen === hex;
  return open && !movingInfo(env, ms).pinned;
}

/** Whether the moving stack is pushing a Gun in shellhole hex `hex` (B2.3: no TEM while Manhandling). */
const manhandlingIn = (env: QueryEnv, hex: LocId): boolean => {
  const ms = moveState(env);
  return !!ms?.manhandle && ms.hex === hex && isShellholes(env, hex);
};

/** Whether Defensive First Fire `attack` takes the FFMO of a one-MF entry (B2.4): at a moving stack out of the shellholes, with no Hindrance. */
export const shellholeFfmo = (env: QueryEnv, attack: FireAttackCtx): boolean =>
  !!attack.moving && !attack.moving.vehicle && !attack.moving.pinned && !attack.moving.noFfnamFfmo && !attack.snap && attack.hindrance === 0 && outOfShellholes(env, attack.target);

/** Whether `unit`, in the shellholes, loses their TEM to the elevation of every firer of `attack` (B9.33). */
function temLostToElevation(env: QueryEnv, attack: FireAttackCtx, unit: PieceId): boolean {
  if (!isShellholes(env, attack.target) || attack.ordnance || attack.mine || attack.dc || attack.dcThrown || !attack.parts.length || attack.snap) return false;
  const p = pieceOf(env, unit);
  // A vehicle never has the TEM (B2.3); beneath an entrenchment, behind a wall or hedge, or claiming WA, the unit is not
  // under the shellholes' TEM to begin with.
  if (isVehicleDef(defOf(env, p)) || isEntrenched(p) || env.query('hex.tem', { hex: attack.target }, 0) < 1) return false;
  const w = wallTemDelta(env, attack, unit);
  if (w.o || w.wa) return false;
  const map = statics(env).map;
  const hex = hexOfLoc(attack.target);
  const base = heightOf(env, hex);
  return attack.parts.every((part) => {
    const from = locOf(env.state, pieceOf(env, part.firer));
    return !!from && Math.floor(heightOf(env, from) - base) - map.distance(hexOfLoc(from), hex) >= terrainOf(env, hex).tem;
  });
}

export const aslShellholesModule: RuleModule = {
  id: 'asl.shellholes',
  ref: 'ASLRB B2.2-B2.4',
  summary: 'Shellholes: Infantry enter at two MF (in them: +1 TEM, no FFMO) or at one MF (no TEM, FFMO, until pinned); a stack pushing a Gun chooses too, and has no TEM while Manhandling.',
  requires: ['sk1.movement', 'sk1.terrain'],
  install(r) {
    r.event<{ units: PieceId[]; hex: HexId }>({ type: SHELLHOLES_OPEN_EVENT, apply() {} });
    // The one-MF rate, declared with the step.
    r.contribute({
      id: 'asl.shellholes.stepVariants',
      query: 'move.stepVariants',
      ref: 'ASLRB B2.4',
      apply: (v, { ms, to }, env) => (shellholeRateChoice(env, ms, to) && !dashingInto(ms, to) ? [...v, { type: 'move.step' as const, to, declared: 1 }] : v),
    });
    r.contribute({
      id: 'asl.shellholes.declared',
      query: 'move.stepIllegal',
      ref: 'ASLRB B2.4',
      apply(v, { ms, to, declared, beneath, mines }, env) {
        if (v || declared === undefined) return v;
        if (dashingInto(ms, to)) return 'A Dashing stack enters a shellhole hex at one MF with no choice (ASLRB A4.63, B2.4)';
        if (!shellholeRateChoice(env, ms, to)) return 'Only Infantry entering a shellhole hex, not along a road, declare its one-MF rate (ASLRB B2.4)';
        if (declared !== 1) return 'A shellhole hex is entered at one MF or at two (ASLRB B2.4)';
        if (beneath || mines) return 'The one-MF rate is for the entry alone (ASLRB B2.4)';
        return null;
      },
    });
    r.contribute({
      id: 'asl.shellholes.one-mf',
      query: 'move.stepCost',
      ref: 'ASLRB B2.4',
      label: 'a shellhole hex at one MF',
      when: ({ ms, to, declared, woods }, env) => (declared === 1 || (!woods && dashingInto(ms, to))) && shellholeRateChoice(env, ms, to),
      apply: (v, { to }, env) => v - (terrainOf(env, to).mf - 1),
    });
    // Along a road into the hex: the road rate, or the shellholes at their own (the `woods` form of the step).
    r.contribute({
      id: 'asl.shellholes.road-choice',
      query: 'move.roadTerrainChoice',
      ref: 'ASLRB B2.4',
      apply: (v, { to }, env) => v || isShellholes(env, to),
    });
    // Entered for less than the shellholes' own rate (declared, or along the road): the stack is not in them.
    r.procedure<MoveEnterFn>(MOVE_ENTER, (next) => (ctx, ms, to, cost, woods, extra) => {
      const open = !ms.vehicle && !ms.manhandle && ctx.state.phase === 'MPh' && isShellholes(ctx, to) && !woods && cost < ctx.query('move.stepCost', { ms, to, woods: true }, cost);
      if (!open) return next!(ctx, ms, to, cost, woods, extra);
      ctx.emit(SHELLHOLES_OPEN_EVENT, { units: [...ms.units], hex: hexOfLoc(to) });
      next!(ctx, ms, to, cost, woods, { ...extra, shellholeOpen: hexOfLoc(to) });
    });
    r.contribute({
      id: 'asl.shellholes.ffmo',
      query: 'fire.drm',
      ref: 'ASLRB B2.4',
      label: '-1 FFMO: entered the shellholes at one MF',
      when: ({ attack }, env) => shellholeFfmo(env, attack),
      apply: (v) => v - 1,
    });
    r.contribute({
      id: 'asl.shellholes.th.ffmo',
      query: 'ordnance.thDrm',
      ref: 'ASLRB B2.4',
      label: '-1 FFMO: entered the shellholes at one MF',
      when: (sc, env) => !!sc.movingInfo && !sc.movingInfo.vehicle && !sc.movingInfo.pinned && !sc.movingInfo.hazardous && sc.hindrance === 0 && outOfShellholes(env, sc.target),
      apply: (v) => v - 1,
    });
    // A unit pinned there is in the shellholes while the rest of its stack is not: it gets back the TEM and the FFMO.
    // B9.33: the firer's elevation advantage against the shellholes' TEM, and the FFMO that follows at 0.
    r.contribute({
      id: 'asl.shellholes.elevation',
      query: 'fire.unitDrm',
      ref: 'ASLRB B9.33',
      label: "no Shellholes TEM: the firer's elevation exceeds the range (ASLRB B9.33)",
      when: ({ attack, unit }, env) => temLostToElevation(env, attack, unit),
      apply: (v, { attack }, env) => v - terrainOf(env, attack.target).tem,
    });
    r.contribute({
      id: 'asl.shellholes.elevation.ffmo',
      query: 'fire.unitDrm',
      ref: 'ASLRB B9.33',
      label: '-1 FFMO: no Shellholes TEM left (ASLRB B9.33)',
      when: ({ attack, unit }, env) =>
        !!attack.moving && !attack.moving.vehicle && !attack.moving.pinned && !attack.moving.noFfnamFfmo && attack.hindrance === 0 && !isPinned(pieceOf(env, unit)) && temLostToElevation(env, attack, unit),
      apply: (v) => v - 1,
    });
    r.contribute({
      id: 'asl.shellholes.pinned',
      query: 'fire.unitDrm',
      ref: 'ASLRB B2.4',
      label: 'pinned: in the shellholes',
      when: ({ attack, unit }, env) => !!attack.moving && !attack.snap && outOfShellholes(env, attack.target) && !manhandlingIn(env, attack.target) && isPinned(pieceOf(env, unit)) && !isBroken(pieceOf(env, unit)),
      apply: (v, { attack }, env) => v + terrainOf(env, attack.target).tem + Number(shellholeFfmo(env, attack)),
    });
    r.contribute({
      id: 'asl.shellholes.no-tem',
      query: 'hex.tem',
      ref: 'ASLRB B2.4',
      label: 'no Shellholes TEM: entered at one MF',
      when: ({ hex }, env) => outOfShellholes(env, hex),
      apply: (v, { hex }, env) => v - terrainOf(env, hex).tem,
    });
    r.contribute({
      id: 'asl.shellholes.manhandling',
      query: 'hex.tem',
      ref: 'ASLRB B2.3',
      label: 'no Shellholes TEM: Manhandling a Gun',
      when: ({ hex }, env) => manhandlingIn(env, hex) && !outOfShellholes(env, hex),
      apply: (v, { hex }, env) => v - terrainOf(env, hex).tem,
    });
    // A stack pushing a Gun has the same choice: twice the rate chosen, the shellholes' +1 on the Manhandling DR only at their own.
    r.contribute({
      id: 'asl.shellholes.push-rate',
      query: 'manhandle.rates',
      ref: 'ASLRB B2.4',
      apply: (v, { to }, env) => (isShellholes(env, to) ? [...v, 1] : v),
    });
    r.contribute({
      id: 'asl.shellholes.push-cost',
      query: 'move.cost',
      ref: 'ASLRB B2.4',
      label: 'a shellhole hex at one MF',
      when: ({ to, declared }, env) => declared === 1 && isShellholes(env, to),
      apply: (v, { to }, env) => v - (terrainOf(env, to).mf - 1),
    });
    r.suppress<'manhandle.drm'>({ id: 'asl.shellholes.push-no-tem', query: 'manhandle.drm', target: 'sk2.manhandle.tem', ref: 'ASLRB B2.4', label: 'at one MF: not in the shellholes', when: ({ to, declared }, env) => declared === 1 && isShellholes(env, to) });
  },
};
