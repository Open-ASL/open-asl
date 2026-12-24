import type { Action, Ctx, Piece, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { markCcWhereShared } from './tpbf';
import { locKey, locOf } from '../common/location';
import { byId, defOf, isPersonnelDef, isWeaponDef, swHeldBy } from '../common/pieces';
import type { VehicleDef } from '../common/statics';
import { PHASE_DECISION } from '../common/turn';
import { eliminate } from '../sk1/morale';
import { VS, type EffectAppliedFn } from '../sk3/vehicleStatus';
import { BAILED_OUT, phaseKey } from './vehicleKills';
import { WRECK_BURNING_TAG } from './mgVehicles';
import { isCz, settle } from './concealment';
import { T4, isConcealed } from '../sk4/status';
import { MOVE_FINISH, moveInternals, moveState, type MoveFinishFn, type MoveState } from '../sk1/movement';
import { ROUT_START_SIDE, markRouted, routingSideIdle, type RoutStartSideFn } from '../sk1/rout';
import { T, fireMarker, ppOf, isBroken, isGoodOrder, isPinned, mmc, pieceOf, setTags, smc } from '../sk1/status';
import { crewCanAct, inMotion, isAbandoned, isBogged, isMovingTarget, isWreck, vehicle } from '../sk3/status';

/*
 * Passengers (ASLRB D6.1, D6.3, D6.31, D6.4, D6.5, D5.43, D1.5). Full ASL only: no Starter Kit vehicle carries Personnel.
 * - A Passenger rides inside its vehicle: its Location is `{ kind: 'aboard', by: vehicle }` (D6.3 "Units being transported
 *   are placed on top of the vehicle; units beneath a vehicle are on foot"). It is where the vehicle is (`locOf`) and moves
 *   with it, and is in no rule's "units in a Location" (`isAt`): a rule that reaches PRC asks for them (`passengersOf`).
 * - Capacity (D6.1): "a squad equals ten PP, a HS/Crew five PP, and ≤ four SMC equal zero PP"; "See A5.5 for
 *   equivalents" ("Five SMC equal a HS"), so n SMC count 5 × ⌊n/5⌋ PP; SW count their PP. "#PP" is the counter's capacity
 *   (D1.5), less what a rule takes off it (`vehicle.ppCapacity`: C10.13's towed Gun's ammo).
 * - Loading (D6.4): "A vehicle must be stopped to embark Passengers ... it may not move in that MPh prior to their loading
 *   (including the expenditure of a MP to bring a Motion vehicle to a stop)" (Q&A [K33]: it may spend no MP at all). "It
 *   costs one MF to board a vehicle from the same Location." The boarding stack (`move.board`) spends that MF in place; the
 *   DEFENDER may fire at it (FFNAM: it is Infantry until it is aboard, D5.43) and at the vehicle "due to its expenditure of
 *   MP" (D6.1), which is not a moving target for Case J. The units board as the stack's move ends, only those still
 *   unpinned and in Good Order, and only if the vehicle survived (D5.43, D6.1 EX). "The vehicle retains 1/4 of its MP
 *   allotment for use in that MPh for each MF remaining to the Infantry that board it. If more than one Infantry unit
 *   boards the vehicle, only the unit expending the most MF is counted" (`boardMp`, FRU as D6.5's quarters). "A leader
 *   cannot apply his MF bonus to units that load/unload during the same MPh (A4.12)": the stack's leader bonus does not
 *   count toward the MF a boarding unit has left.
 * - Unloading (D6.5): "at a cost of one-fourth (FRU) of its MP allotment ... per disembarking stack but only while stopped
 *   during its own MPh" (`pass.unload`, in the vehicle's move: it must be taken up, `vmove.begin`, or have stopped).
 *   "Disembarking Personnel must expend one MF to be placed beneath the vehicle and are additionally considered to have
 *   already expended one MF for every one-fourth of the MP allotment (FRU) used by the vehicle during that turn prior to
 *   unloading" (Q&A [K33]: a ZIS-5 (21 MP) that spent 6 MP leaves its Passengers 2 + 1 MF spent). "may not unload after a
 *   vehicle has spent > than 3/4 of its printed MP allotment". The unloaded units are DEFENDER targets of that expenditure
 *   (FFNAM; FFMO from an unarmored conveyance in Open Ground) and may then move on with what is left of "its overall limit
 *   of four MF" (`unloadMf`), but "no unit other than the conveying vehicle and any other disembarking PRC of that vehicle
 *   may move in the interim": once another unit starts to move, the right lapses.
 *   "Passengers/Riders may leave a vehicle that fired in the preceding PFPh and expended no MP in this MPh, although they
 *   could not leave the vehicle's Location" (Q&A [K33]: one MF; the vehicle is immune), and likewise from a vehicle whose
 *   crew cannot act (C7.42 "may unload in their MPh (D6.5)"): such units unload without a vehicle move. "Unloading pinned
 *   Passengers may not leave the Dismount Location". "No unloading in the turn of bogging" (Q&A [K33] to D6.5 & D8.1).
 *   "Passengers/Riders which fire ... during a MPh may not unload in that phase" (a Passenger that fired this phase).
 *   "Loading (or unloading) may never occur during the APh": both are MPh actions.
 * Not here: Riders (D6.2-D6.24), armored halftrack Passenger CE/BU (D6.6-D6.66), Carriers (D6.8-D6.84): no such counters
 * or rules yet; unloading in Bypass (no vehicle Bypass); OVR (no OVR).
 */

/** A broken Passenger placed beneath its Abandoned vehicle at the start of its side's RtPh (ASLRB D6.1). */
export const FORCED_ROUT_EVENT = 'asl.passengers.forcedRout';

/** Whether `unit` is a Passenger: Personnel aboard a vehicle (D6.1). */
const isPassenger = (env: QueryEnv, unit: PieceId): boolean => {
  const p = env.state.pieces[unit];
  return p?.loc.kind === 'aboard' && isPersonnelDef(defOf(env, p)) && !!vehicle(env, pieceOf(env, p.loc.by));
};

/**
 * A moving vehicle (C.8): in Motion, or one that has entered a new hex, used VBM or begun its MPh in Motion this Player
 * Turn (the moving-target marker), or the vehicle moving now.
 */
const isMovingVehicle = (env: QueryEnv, v: PieceId): boolean => {
  const p = env.state.pieces[v];
  if (!p) return false;
  const ms = moveState(env);
  return inMotion(p) || isMovingTarget(p) || (!!ms?.vehicle && ms.units[0] === v);
};

/**
 * D6.651 "A leader who is a Passenger can only affect the Rally/MC/TC of other Passengers in the same vehicle unless he is
 * CE in a halftrack that has not entered a new hex/hexside or been in Motion during the current phase" (no armored
 * halftrack is in the counter set). "Likewise, a non-Passenger leader may only affect Passengers of a non-moving (C.8)
 * vehicle, but regardless of whether they are CE." Why `leader` may not lend his DRM to `unit`, or null.
 */
export function passengerLeadershipBar(env: QueryEnv, leader: PieceId, unit: PieceId): string | null {
  const l = env.state.pieces[leader];
  const u = env.state.pieces[unit];
  if (!l || !u) return null;
  const lBy = l.loc.kind === 'aboard' ? l.loc.by : null;
  const uBy = u.loc.kind === 'aboard' ? u.loc.by : null;
  if (lBy && lBy !== uBy) return 'A Passenger leader affects only the Passengers of his own vehicle (ASLRB D6.651)';
  if (!lBy && uBy && isMovingVehicle(env, uBy)) return 'A leader outside a moving vehicle cannot affect its Passengers (ASLRB D6.651, C.8)';
  return null;
}

declare module '@asl/engine' {
  interface QueryCatalog {
    /** The Passenger PP a vehicle may carry now: its #PP (ASLRB D1.5), less what a rule takes off it (C10.13). */
    'vehicle.ppCapacity': { ctx: { vehicle: PieceId }; value: number };
  }
}

/** Unit tag: MF an unloaded unit has already spent this MPh, while it may still move on (ASLRB D6.5). */
export const UNLOAD_MF = 'unloadMf';
/** Vehicle tag: the MP it may still spend this MPh after Infantry boarded it (ASLRB D6.4). */
export const BOARD_MP = 'boardMp';
/** The MF a Passenger spent this MPh before it got in (its move to the vehicle and the one MF to board), which count against its four MF if it unloads in the same MPh (D6.5). */
export const BOARD_MF = 'boardMf';
/** Unit tag: the vehicle it unloaded from this MPh (ASLRB D6.5: that vehicle may move on while the unit waits its turn). */
export const UNLOADED_FROM = 'unloadedFrom';
export const SURVIVAL_EVENT = 'asl.passengers.survival';

export type PassengerAction =
  | (Action & { type: 'move.board'; vehicle: PieceId })
  | (Action & { type: 'pass.unload'; vehicle: PieceId; units: PieceId[] })
  | (Action & { type: 'pass.routBeneath'; unit: PieceId });

export const isAboard = (p: Piece | undefined): boolean => p?.loc.kind === 'aboard';
/** The vehicle a Passenger rides in. */
export const conveyorOf = (env: QueryEnv, p: Piece): Piece | null => (p.loc.kind === 'aboard' ? (env.state.pieces[p.loc.by] ?? null) : null);
/** The Personnel aboard a vehicle, in id order. */
export const passengersOf = (env: QueryEnv, v: PieceId): Piece[] =>
  Object.values(env.state.pieces)
    .filter((p) => p.loc.kind === 'aboard' && p.loc.by === v && isPersonnelDef(defOf(env, p)))
    .sort(byId);
/** The weapons lying in a vehicle (no Passenger holds them, ASLRB D6.31); not a Gun in tow or en portee (C10.1, C10.5). */
export const weaponsAboard = (env: QueryEnv, v: PieceId): Piece[] =>
  Object.values(env.state.pieces)
    .filter((p) => p.loc.kind === 'aboard' && p.loc.by === v && isWeaponDef(defOf(env, p)) && p.tags['inTow'] === undefined && p.tags['portee'] === undefined)
    .sort(byId);

const swPp = (env: QueryEnv, w: Piece) => ppOf(env, w);
/** What `units` (with their SW) take of a vehicle's Passenger capacity, counted together with `smcBefore` SMC already aboard. */
export function passengerPpOf(env: QueryEnv, units: Piece[], smcBefore = 0): number {
  let pp = 0;
  let smcs = smcBefore;
  for (const u of units) {
    const m = mmc(env, u);
    if (m) pp += m.kind === 'squad' ? 10 : 5;
    else if (smc(env, u)) smcs++;
    for (const w of swHeldBy(env.state, u.id)) pp += swPp(env, w);
  }
  return pp + 5 * Math.floor(smcs / 5) - 5 * Math.floor(smcBefore / 5);
}
/** The Passenger PP a vehicle carries now. */
export const ppAboard = (env: QueryEnv, v: PieceId): number =>
  passengerPpOf(env, passengersOf(env, v)) + weaponsAboard(env, v).reduce((n, w) => n + swPp(env, w), 0);
/** The Passenger PP a vehicle may carry. */
export const ppCapacity = (env: QueryEnv, v: PieceId): number => {
  const d = vehicle(env, pieceOf(env, v));
  return d?.pp ? env.query('vehicle.ppCapacity', { vehicle: v }, d.pp) : 0;
};

const quarter = (d: VehicleDef) => d.mp / 4;
/** MP to unload one stack: a quarter of the allotment, FRU (ASLRB D6.5). */
export const unloadMp = (d: VehicleDef): number => Math.ceil(quarter(d));

/** Why the moving stack may not board `vehicle` now (ASLRB D6.1, D6.4), or null. */
export function boardIllegal(env: QueryEnv, vehicleId: PieceId): string | null {
  if (env.state.phase !== 'MPh') return 'Infantry board a vehicle only in the MPh (ASLRB D6.1)';
  const ms = moveState(env);
  if (!ms || ms.vehicle || !ms.units.length) return 'Move the Infantry into the vehicle\'s Location first';
  const v = env.state.pieces[vehicleId];
  const d = v && vehicle(env, v);
  if (!v || !d) return 'Not a vehicle';
  if (v.side !== env.state.attacker) return 'Not your vehicle';
  if (!d.pp) return 'This vehicle carries no Passengers: it has no #PP (ASLRB D1.5, D6.1)';
  if (v.loc.kind !== 'hex' || !ms.hex || locOf(env.state, v) !== locOfMove(ms)) return 'The vehicle is not in the moving stack\'s Location (ASLRB D6.4)';
  if (isWreck(v)) return 'A wreck carries no one';
  if (isAbandoned(v)) return 'The vehicle is Abandoned (ASLRB D5.4)';
  if (inMotion(v)) return 'The vehicle is in Motion: it must be stopped to embark Passengers (ASLRB D6.4)';
  if (v.tags[T.moved]) return 'The vehicle has already moved this MPh: it may not move before its Passengers load (ASLRB D6.4)';
  if (ms.manhandle || ms.dash || ms.bypass) return 'This stack cannot board now';
  for (const u of ms.units) {
    const left = moveInternals.remaining(ms, u) - (ms.leaderBonus.includes(u) ? 2 : 0);
    if (left < 1) return `${u} has no MF left to board (one MF, ASLRB D6.4; no leader MF bonus, A4.12)`;
  }
  const room = ppCapacity(env, vehicleId) - ppAboard(env, vehicleId);
  const smcAboard = passengersOf(env, vehicleId).filter((p) => smc(env, p)).length;
  const need = passengerPpOf(env, ms.units.map((u) => pieceOf(env, u)), smcAboard);
  if (need > room) return `Not enough room: ${need} PP to load, ${Math.max(0, room)} PP free (ASLRB D6.1)`;
  return null;
}

const locOfMove = (ms: MoveState) => (ms.hex ? locKey({ kind: 'hex', hex: ms.hex, ...(ms.level ? { level: ms.level } : {}), ...(ms.sub ? { sub: ms.sub } : {}) }) : null);

/** Why `units` may not unload from `vehicleId` now (ASLRB D6.1, D6.5, D5.4), or null. */
export function unloadIllegal(env: QueryEnv, vehicleId: PieceId, units: PieceId[]): string | null {
  if (env.state.phase !== 'MPh') return 'Passengers unload only in their MPh (ASLRB D6.1, D6.5)';
  const v = env.state.pieces[vehicleId];
  const d = v && vehicle(env, v);
  if (!v || !d) return 'Not a vehicle';
  if (v.side !== env.state.attacker) return 'Not your vehicle';
  if (v.loc.kind !== 'hex') return 'Only a vehicle on the map unloads';
  if (!units.length) return 'Choose the Passengers to unload';
  if (new Set(units).size !== units.length) return 'Each Passenger once';
  for (const u of units) {
    const p = env.state.pieces[u];
    if (!p || p.loc.kind !== 'aboard' || p.loc.by !== vehicleId) return `${u} is not aboard this vehicle`;
    // "Passengers/Riders that have not yet fired may unload in the MPh" (D.3); "which fire ... during a MPh may not unload in
    // that phase" (D6.5).
    // A broken unit does not move in the MPh (A10.5): it leaves its vehicle by routing beneath it (D6.1).
    if (isBroken(p)) return `${u} is broken: it may rout beneath the vehicle in the RtPh instead (ASLRB D6.1)`;
    if (fireMarker(p)) return `${u} has fired: it may not unload this phase (ASLRB D.3, D6.5)`;
  }
  const ms = moveState(env);
  if (ms?.vehicle && ms.units[0] === vehicleId) {
    if (!ms.vehicle.stopped) return 'The vehicle must be stopped to unload (ASLRB D6.5)';
    if (isBogged(v)) return 'No unloading in the turn of bogging (ASLRB D6.5; Q&A to D6.5 & D8.1)';
    const spent = ms.spent[vehicleId] ?? 0;
    if (spent > (3 * d.mp) / 4) return 'The vehicle has spent more than 3/4 of its MP: no more unloading this MPh (ASLRB D6.5)';
    if (moveInternals.remaining(ms, vehicleId) < unloadMp(d)) return `Unloading costs ${unloadMp(d)} MP (a quarter of the allotment, ASLRB D6.5)`;
    return null;
  }
  if (ms) return 'Finish moving the current stack first';
  if (v.tags[T.moved]) return 'The vehicle has already moved this phase';
  if (inMotion(v)) return 'The vehicle is in Motion: take it up and stop it to unload (ASLRB D6.5)';
  // A vehicle that Prep Fired, or whose crew cannot act, lets its Passengers out where it stands (D6.5; C7.42).
  if (fireMarker(v) || swHeldBy(env.state, vehicleId).some((w) => fireMarker(w)) || !crewCanAct(v)) return null;
  return 'Take the vehicle up first (Stay put or Start), then unload (ASLRB D6.5: the vehicle spends a quarter of its MP)';
}

/** Why broken Passenger `unit` may not rout beneath its vehicle now (ASLRB D6.1, D5.311), or null. */
export function routBeneathIllegal(env: QueryEnv, unit: PieceId): string | null {
  const p = env.state.pieces[unit];
  if (!p || p.loc.kind !== 'aboard') return 'Not a Passenger';
  if (env.state.phase !== 'RtPh') return 'Only in the RtPh';
  const side = routingSideIdle(env);
  if (p.side !== side) return 'Not the side routing now';
  if (!isBroken(p)) return 'Only a broken Passenger routs';
  const v = conveyorOf(env, p);
  if (!v || v.loc.kind !== 'hex') return 'Its vehicle is not on the map';
  if (inMotion(v)) return 'The vehicle is in Motion: it must be Stopped (ASLRB D6.1)';
  return null;
}

/** The MF already spent by a unit unloading after the vehicle spent `spent` MP this MPh (ASLRB D6.5). */
export const unloadSpent = (d: VehicleDef, spent: number): number => Math.min(4, Math.ceil(spent / quarter(d) - 1e-9) + 1);

function placeBeneath(ctx: Ctx, v: Piece, units: PieceId[]) {
  if (v.loc.kind !== 'hex') return;
  const { hex, level, sub } = v.loc;
  for (const u of [...units].sort()) ctx.emit('piece.moved', { id: u, loc: { kind: 'hex', hex, ...(level ? { level } : {}), ...(sub ? { sub } : {}) } });
  ctx.emit('asl.passengers.unloaded', { vehicle: v.id, units: [...units].sort() });
  // Into an enemy-occupied Location: a CC counter, the units not held in Melee (D6.5).
  markCcWhereShared(ctx, units);
}

export const aslPassengersModule: RuleModule = {
  id: 'asl.passengers',
  ref: 'ASLRB D6.1, D6.3, D6.31, D6.4, D6.5, D5.43, D1.5',
  summary: 'Passengers: boarding a stopped vehicle for one MF, riding inside it within its PP capacity, and unloading for a quarter of its MP.',
  requires: ['sk1.movement'],
  install(r) {
    r.event<{ vehicle: PieceId; units: PieceId[] }>({ type: 'asl.passengers.boarded', apply() {} });
    r.event<{ vehicle: PieceId; units: PieceId[] }>({ type: 'asl.passengers.unloaded', apply() {} });
    r.event({ type: SURVIVAL_EVENT, apply() {} });
    r.event<{ unit: PieceId; vehicle: PieceId }>({ type: FORCED_ROUT_EVENT, apply() {} });

    r.action<PassengerAction & { type: 'move.board' }>({
      type: 'move.board',
      decisionKinds: [PHASE_DECISION],
      legal(env) {
        const ms = moveState(env);
        if (!ms || ms.vehicle || !ms.hex) return [];
        return Object.values(env.state.pieces)
          .filter((p) => p.side === env.state.attacker && p.loc.kind === 'hex' && p.loc.hex === ms.hex && !!vehicle(env, p)?.pp && !boardIllegal(env, p.id))
          .sort(byId)
          .map((p) => ({ type: 'move.board' as const, vehicle: p.id }));
      },
      validate: (env, a) => boardIllegal(env, a.vehicle),
      resolve(ctx, a) {
        const ms = moveState(ctx)!;
        // The vehicle shares the expenditure as a First Fire target (D6.1), not as a moving target.
        moveInternals.spendInPlace(ctx, ms, 1, { board: a.vehicle, halted: true, stopped: [...new Set([...(ms.stopped ?? []), a.vehicle])] });
        moveInternals.afterMfExpenditure(ctx);
      },
    });

    // The boarders still unpinned and in Good Order get in as the stack's move ends (D5.43, D6.1 EX).
    r.procedure<MoveFinishFn>(MOVE_FINISH, (next) => (ctx) => {
      const ms = moveState(ctx);
      const vid = ms?.board;
      if (!ms || !vid) return next?.(ctx);
      const v = ctx.state.pieces[vid];
      const d = v && vehicle(ctx, v);
      const ok = !!v && !!d && v.loc.kind === 'hex' && !isWreck(v);
      const boarders = ok
        ? ms.units.filter((u) => {
            const p = ctx.state.pieces[u];
            return !!p && !isCz(p) && p.loc.kind === 'hex' && !isPinned(p) && !isBroken(p) && isGoodOrder(ctx, p);
          })
        : [];
      const left = boarders.map((u) => moveInternals.remaining(ms, u) - (ms.leaderBonus.includes(u) ? 2 : 0));
      const spent = new Map(boarders.map((u) => [u, ms.spent[u] ?? 0]));
      next?.(ctx);
      if (!boarders.length || !d) return;
      // Concealment applies to a vehicle and its PRC alike (A12.2): "If either the vehicle or the Infantry loading up are
      // unconcealed, then the other party loses '?'" (Q&A [K33] to A12., A12.2 & D6.). The boarders' own "?" stay in the
      // Location, over the vehicle if it is still concealed, else they go with nothing beneath (A12.11).
      const loc = locKey(v!.loc as never);
      const keep = isConcealed(v!) && boarders.every((u) => isConcealed(pieceOf(ctx, u)));
      for (const u of [...boarders].sort()) {
        ctx.emit('piece.moved', { id: u, loc: { kind: 'aboard', by: vid } });
        setTags(ctx, u, { [BOARD_MF]: spent.get(u)!, ...(!keep && isConcealed(pieceOf(ctx, u)) ? { [T4.concealed]: null } : {}) });
      }
      if (!keep && isConcealed(pieceOf(ctx, vid))) for (const p of [pieceOf(ctx, vid), ...passengersOf(ctx, vid)]) if (isConcealed(p)) setTags(ctx, p.id, { [T4.concealed]: null });
      settle(ctx, loc, v!.side);
      const mfLeft = Math.max(0, Math.min(...left));
      const mp = Math.ceil((d.mp * mfLeft) / 4);
      const prev = v!.tags[BOARD_MP];
      setTags(ctx, vid, { [BOARD_MP]: typeof prev === 'number' ? Math.min(prev, mp) : mp });
      ctx.emit('asl.passengers.boarded', { vehicle: vid, units: [...boarders].sort() });
    });

    // The MP a vehicle keeps after Infantry boarded it (D6.4).
    r.contribute({
      id: 'asl.passengers.boardMp',
      query: 'unit.mf',
      layer: 7,
      when: ({ unit }, env) => typeof env.state.pieces[unit]?.tags[BOARD_MP] === 'number',
      apply: (v, { unit }, env) => Math.min(v, env.state.pieces[unit]!.tags[BOARD_MP] as number),
    });

    r.action<PassengerAction & { type: 'pass.unload' }>({
      type: 'pass.unload',
      decisionKinds: [PHASE_DECISION],
      legal(env) {
        if (env.state.phase !== 'MPh') return [];
        const out: { type: 'pass.unload'; vehicle: PieceId; units: PieceId[] }[] = [];
        for (const v of Object.values(env.state.pieces).sort(byId)) {
          if (v.side !== env.state.attacker || !vehicle(env, v)) continue;
          const ps = passengersOf(env, v.id).map((p) => p.id);
          if (ps.length && !unloadIllegal(env, v.id, ps)) out.push({ type: 'pass.unload', vehicle: v.id, units: ps });
        }
        return out;
      },
      validate: (env, a) => unloadIllegal(env, a.vehicle, a.units),
      resolve(ctx, a) {
        const v = pieceOf(ctx, a.vehicle);
        const d = vehicle(ctx, v)!;
        const units = [...a.units].sort();
        const ms = moveState(ctx);
        if (ms?.vehicle && ms.units[0] === a.vehicle) {
          const spentBefore = ms.spent[a.vehicle] ?? 0;
          placeBeneath(ctx, v, units);
          // "keeping in mind its overall limit of four MF": what it spent this MPh before boarding counts too (D6.5).
          for (const u of units) {
            const p = pieceOf(ctx, u);
            const mf = unloadSpent(d, spentBefore) + (typeof p.tags[BOARD_MF] === 'number' ? (p.tags[BOARD_MF] as number) : 0);
            // A unit that boarded this MPh has ended a move already: it may still move on (its moved mark comes back as that
            // chance lapses or the MPh ends).
            setTags(ctx, u, isPinned(p) || mf >= 4 ? { [T.moved]: true } : { [UNLOAD_MF]: mf, [T.moved]: null });
          }
          const cur = moveState(ctx)!;
          moveInternals.spendInPlace(ctx, cur, unloadMp(d), { stopped: [...new Set([...(cur.stopped ?? []), ...units])] });
          moveInternals.afterMfExpenditure(ctx);
          return;
        }
        // From a vehicle that Prep Fired or cannot act: one MF, the vehicle immune, and no further move (Q&A to D6.5).
        placeBeneath(ctx, v, units);
        for (const u of units) setTags(ctx, u, { [T.moved]: true });
        ctx.emit('sk1.move.state', {
          state: {
            units: [],
            stopped: units,
            started: units,
            hex: v.loc.kind === 'hex' ? v.loc.hex : null,
            ...(v.loc.kind === 'hex' && v.loc.level ? { level: v.loc.level } : {}),
            off: null,
            allowance: Object.fromEntries(units.map((u) => [u, 1])),
            spent: Object.fromEntries(units.map((u) => [u, 1])),
            doubleTime: false,
            assault: false,
            hexesEntered: 0,
            roadOnly: false,
            viaRoad: false,
            mfHere: 1,
            firedHere: {},
            residualDrmHere: null,
            smokeTried: false,
            leaderBonus: [],
            from: null,
            trail: [{ hex: v.loc.kind === 'hex' ? v.loc.hex : '', mp: 1 }],
            halted: true,
            ending: true,
          } satisfies MoveState,
        });
        moveInternals.afterMfExpenditure(ctx);
      },
    });

    // An unloaded unit moves on with the MF it has left of four, before any other unit moves (D6.5).
    r.contribute({
      id: 'asl.passengers.unloadedMove',
      query: 'move.startState',
      layer: 50,
      apply(v, { units }, env) {
        const pre = units.filter((u) => typeof env.state.pieces[u]?.tags[UNLOAD_MF] === 'number');
        if (!pre.length) return v;
        return { ...(v as Partial<MoveState>), leaderBonus: [] };
      },
    });
    r.contribute({
      id: 'asl.passengers.unloadedMf',
      query: 'unit.mf',
      layer: 180,
      when: ({ unit }, env) => typeof env.state.pieces[unit]?.tags[UNLOAD_MF] === 'number',
      apply: (v, { unit }, env) => Math.min(v, 4) - (env.state.pieces[unit]!.tags[UNLOAD_MF] as number),
    });
    r.contribute({
      id: 'asl.passengers.unloadedTogether',
      query: 'move.cannotStart',
      layer: 50,
      apply(v, { units }, env) {
        if (v) return v;
        const pre = units.filter((u) => typeof env.state.pieces[u]?.tags[UNLOAD_MF] === 'number');
        if (pre.length && pre.length !== units.length) return 'Units that unloaded move on by themselves this MPh (ASLRB D6.5)';
        return null;
      },
    });
    // Once a unit other than the conveying vehicle or its unloaded Passengers starts to move, the others' chance is over.
    r.on<{ state: MoveState | null }>({
      id: 'asl.passengers.lapse',
      event: 'sk1.move.state',
      handler(ctx, ev) {
        const s = ev.payload.state;
        if (!s || !s.units.length) return;
        const waiting = Object.values(ctx.state.pieces).filter((p) => typeof p.tags[UNLOAD_MF] === 'number').sort(byId);
        if (!waiting.length) return;
        const conveyors = new Set(waiting.map((p) => p.tags[UNLOADED_FROM]));
        const own = s.units.every((u) => conveyors.has(u) || typeof ctx.state.pieces[u]?.tags[UNLOAD_MF] === 'number');
        for (const p of waiting) {
          // Its own move has begun with the MF counted (`unit.mf`): the record is spent.
          if (s.units.includes(p.id)) setTags(ctx, p.id, { [UNLOAD_MF]: null });
          else if (!own) setTags(ctx, p.id, { [UNLOAD_MF]: null, [T.moved]: true });
        }
      },
    });
    r.on({
      id: 'asl.passengers.unloadedFrom',
      event: 'asl.passengers.unloaded',
      handler(ctx, ev) {
        const { vehicle: vid, units } = ev.payload as { vehicle: PieceId; units: PieceId[] };
        for (const u of units) setTags(ctx, u, { [UNLOADED_FROM]: vid });
      },
    });
    // D6.9: the vehicle is destroyed. A burning wreck or CC kills its Passengers outright (A7.308, A11.611); otherwise each
    // makes its own Survival DR against the CS# (+1 if broken; the crew's Shock/Stun DRM does not apply), and a survivor is
    // placed beneath the wreck, its MF spent, in Hazardous Movement for the phase. "SW not possessed by Surviving PRC are
    // eliminated."
    r.procedure<EffectAppliedFn>(VS.effectApplied, (next) => (ctx, id, effect, before, opts) => {
      next?.(ctx, id, effect, before, opts);
      if (effect !== 'wreck') return;
      const ps = passengersOf(ctx, id);
      const loose = weaponsAboard(ctx, id);
      if (!ps.length && !loose.length) return;
      const v = pieceOf(ctx, id);
      const d = vehicle(ctx, v);
      const burning = v.tags[WRECK_BURNING_TAG] === true;
      for (const p of ps) {
        if (burning || opts.cc || !d || d.cs === undefined || v.loc.kind !== 'hex') {
          ctx.emit(SURVIVAL_EVENT, { vehicle: id, unit: p.id, survived: false, reason: burning ? 'burning' : opts.cc ? 'cc' : 'none' });
          eliminate(ctx, p.id, burning ? 'Passenger of a burning wreck (ASLRB A7.308, D6.9)' : 'Passenger of a vehicle eliminated in CC (ASLRB A11.611)');
          continue;
        }
        const drm = isBroken(p) ? 1 : 0;
        const roll = ctx.roll(`Passenger Survival for ${p.id} (CS ${d.cs})`);
        const survived = roll.total + drm <= d.cs;
        ctx.emit(SURVIVAL_EVENT, { vehicle: id, unit: p.id, cs: d.cs, dr: roll.dice, drm, survived });
        if (!survived) {
          eliminate(ctx, p.id, 'failed its Passenger Survival DR (ASLRB D6.9)');
          continue;
        }
        placeBeneath(ctx, v, [p.id]);
        setTags(ctx, p.id, { [BAILED_OUT]: phaseKey(ctx), ...(ctx.state.phase === 'MPh' && p.side === ctx.state.attacker ? { [T.moved]: true } : {}) });
      }
      for (const w of weaponsAboard(ctx, id)) ctx.emit('piece.eliminated', { id: w.id, reason: 'SW left in a destroyed vehicle (ASLRB D6.9)' });
    });

    // D6.1: "Passengers may remain in their vehicle even while broken or may rout beneath a Stopped vehicle per 5.311"; the
    // dismount takes the unit's whole rout (D5.311 "it expends all its initial-RtPh MF"). Staying is the default: a broken
    // Passenger is "free from rout requirements".
    r.action<PassengerAction & { type: 'pass.routBeneath' }>({
      type: 'pass.routBeneath',
      decisionKinds: [PHASE_DECISION],
      legal(env) {
        const side = routingSideIdle(env);
        if (env.state.phase !== 'RtPh' || !side) return [];
        return Object.values(env.state.pieces)
          .filter((p) => p.side === side && p.loc.kind === 'aboard' && !routBeneathIllegal(env, p.id))
          .sort(byId)
          .map((p) => ({ type: 'pass.routBeneath' as const, unit: p.id }));
      },
      validate: (env, a) => routBeneathIllegal(env, a.unit),
      resolve(ctx, a) {
        const p = pieceOf(ctx, a.unit);
        const v = conveyorOf(ctx, p)!;
        placeBeneath(ctx, v, [a.unit]);
        setTags(ctx, a.unit, { [T.dm]: true });
        markRouted(ctx, a.unit);
      },
    });

    // D6.1: "unless the inherent crew (if any) is eliminated, breaks, or Abandons the vehicle, in which case any broken
    // Passengers must rout beneath the vehicle". At the start of its side's RtPh, the broken Passenger of an Abandoned
    // vehicle is placed beneath it under DM, its rout spent (D5.311). The Inherent crew is no unit of its own in this engine:
    // its break or elimination (a failed MC is a Stun on it) is not told apart, so Abandonment alone forces the rout.
    r.procedure<RoutStartSideFn>(ROUT_START_SIDE, (next) => (ctx, side) => {
      next?.(ctx, side);
      const forced = Object.values(ctx.state.pieces)
        .filter((p) => p.side === side && p.loc.kind === 'aboard' && isBroken(p) && isPersonnelDef(defOf(ctx, p)))
        .filter((p) => {
          const v = conveyorOf(ctx, p);
          return !!v && v.loc.kind === 'hex' && isAbandoned(v);
        })
        .sort(byId);
      for (const p of forced) {
        placeBeneath(ctx, conveyorOf(ctx, p)!, [p.id]);
        setTags(ctx, p.id, { [T.dm]: true });
        markRouted(ctx, p.id);
        ctx.emit(FORCED_ROUT_EVENT, { unit: p.id, vehicle: (p.loc as { by: PieceId }).by });
      }
    });

    // The side's RtPh is asked for when a broken Passenger of it may rout beneath its vehicle.
    r.contribute({
      id: 'asl.passengers.routAsk',
      query: 'rout.askOwner',
      ref: 'ASLRB D6.1',
      apply: (v, { side }, env) =>
        v || Object.values(env.state.pieces).some((p) => p.side === side && p.loc.kind === 'aboard' && isBroken(p) && !!conveyorOf(env, p) && conveyorOf(env, p)!.loc.kind === 'hex' && !inMotion(conveyorOf(env, p)!)),
    });

    // D6.31: "PRC may not Recover SW not already in their vehicle"; "SW carried by a vehicle's Passenger PP capacity can be
    // unloaded/Recovered only by Passengers of the same vehicle" (a unit outside never reaches them: they lie aboard).
    r.contribute({
      id: 'asl.passengers.recoverAboard',
      query: 'recover.aboardSw',
      ref: 'ASLRB D6.31',
      apply: (v, { unit }, env) => {
        const p = env.state.pieces[unit];
        return p?.loc.kind === 'aboard' && isPassenger(env, unit) ? [...v, ...weaponsAboard(env, p.loc.by).map((w) => w.id)] : v;
      },
    });
    r.contribute({
      id: 'asl.passengers.recoverOutside',
      query: 'recover.illegal',
      ref: 'ASLRB D6.31',
      apply: (v, { unit, sw }, env) => {
        if (v) return v;
        const p = env.state.pieces[unit];
        if (p?.loc.kind !== 'aboard') return null;
        return weaponsAboard(env, p.loc.by).some((w) => w.id === sw) ? null : 'A Passenger may Recover only a SW already in its vehicle (ASLRB D6.31)';
      },
    });
    // D6.651: a Passenger takes part in the RPh where its vehicle stands (Self-Rally, a leader's rally, its DM's removal).
    r.contribute({ id: 'asl.passengers.rallyAboard', query: 'rally.aboard', ref: 'ASLRB D6.651', apply: (v, { unit }, env) => v || isPassenger(env, unit) });
    // A10.61's -1 for woods or a building is the hex's terrain, which a Passenger aboard its vehicle is not in (it takes
    // none of the hex's TEM either): none aboard. Units on foot in the same hex keep it.
    r.suppress<'rally.drm'>({ id: 'asl.passengers.noRallyTerrain', query: 'rally.drm', target: 'sk1.rally.cover', ref: 'ASLRB A10.61, D6.651', label: 'aboard a vehicle: not in the hex\'s terrain', when: ({ unit }, env) => isPassenger(env, unit) });
    // D6.651: who may lend a leadership DRM to whom, for Rally, MC and TC alike.
    r.contribute({
      id: 'asl.passengers.leadership',
      query: 'leadership.moraleBarred',
      ref: 'ASLRB D6.651',
      apply: (v, { leader, unit }, env) => v || passengerLeadershipBar(env, leader, unit) !== null,
    });
    r.contribute({
      id: 'asl.passengers.rallyLeader',
      query: 'rally.byLeaderIllegal',
      ref: 'ASLRB D6.651',
      apply: (v, { leader, unit }, env) => v ?? passengerLeadershipBar(env, leader, unit),
    });
    // D6.651, A10.2: a Passenger leader's loss checks only the other Passengers of his vehicle; a leader outside it, none of them.
    r.contribute({
      id: 'asl.passengers.leaderLoss',
      query: 'leaderLoss.only',
      ref: 'ASLRB D6.651, A10.2',
      layer: 50,
      apply(v, { unit }, env) {
        const p = env.state.pieces[unit];
        if (p?.loc.kind !== 'aboard') return v;
        const by = p.loc.by;
        const mates = passengersOf(env, by).map((x) => x.id).filter((id) => id !== unit);
        return v ? v.filter((id) => mates.includes(id)) : mates;
      },
    });

    // The MPh ends: what is left of the D6.4/D6.5 records goes.
    r.on<{ phase: string }>({
      id: 'asl.passengers.mphEnd',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase !== 'MPh') return;
        for (const p of Object.values(ctx.state.pieces).sort(byId)) {
          // A unit that unloaded and did not move on still moved this MPh (its fire in the AFPh is Bounding Fire).
          if (p.tags[BOARD_MP] !== undefined || p.tags[BOARD_MF] !== undefined || p.tags[UNLOAD_MF] !== undefined || p.tags[UNLOADED_FROM] !== undefined)
            setTags(ctx, p.id, { [BOARD_MP]: null, [BOARD_MF]: null, [UNLOAD_MF]: null, [UNLOADED_FROM]: null, ...(p.tags[UNLOAD_MF] !== undefined ? { [T.moved]: true } : {}) });
        }
      },
    });
  },
};

/** The vehicle def of a Passenger's carrier. */
export const conveyorDef = (env: QueryEnv, p: Piece): VehicleDef | null => {
  const v = conveyorOf(env, p);
  return v ? vehicle(env, v) : null;
};
