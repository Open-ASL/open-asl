import type { Action, Ctx, Cube, HexId, Piece, PieceId, QueryEnv, RuleBuilder, SideId } from '@asl/engine';
import { hexOfLoc, locOf, type LocId } from '../common/location';
import { defOf, otherSide, statics } from '../common/pieces';
import { PHASE_DECISION } from '../common/turn';
import { noteOriginalDr } from '../common/dice';
import { markFirers, type FireAttackCtx, type FireMode } from '../sk1/fire';
import { phaseOwner } from '../sk1/firePhases';
import { T, pieceOf, setTags } from '../sk1/status';
import type { LosTrace } from '../sk1/terrain';
import { stepAt } from '../sk2/ammo';
import { isKnownTo } from '../sk1/known';
import { ordnanceWeaponIllegal } from '../sk2/ordnance';
import { ACQ_CLEAR, isHidden, shotWeaponOf } from '../sk2/status';
import { dropConcealment } from '../sk4/concealment';
import type { IrAmmo } from '../common/statics';
import { batteryState, obaBattery, obaStamp, setBatteryState, type BatteryState, type ObaBatteryDef } from './oba';
import { actingIllegal, observerLoc, obaStep, posAt, setStep, type ObaPos } from './obaMission';
import { alongGrain } from './sniperTarget';
import { hexsideForDr } from './wind';
import { IR_RANGE, addGunflash, addIllum, irPhaseStarted, illumHexes, irUseIllegal, isNight, nightExt, noteIrNoFire, noteIrTried } from './night';

/*
 * ASLRB E1.93-E1.933 Illuminating Rounds, fired by OBA with IR (the battery's `ir`) or by an onboard mortar with IR listed
 * (C8.7; the counter's `ir`, or its SW `ordnance.ir`).
 *
 * - E1.931: no Usage dr for OBA; an onboard mortar must make a Usage dr ≤ 4 first (a failure is not firing) and then a To Hit
 *   DR, only for malfunction (its B#), Low Ammo and the SAN. One IR uses all of the firer's ROF for that Player Turn: the
 *   mortar is marked as having fired (No Fire) and fires nothing else; it loses any acquisition (Q&A to C6.5 & E1.93). The
 *   mortar's firing (or malfunction, Q&A to E1.932) makes a Gunflash and may lose it its concealment.
 * - A mortar fires IR only at the start of its PFPh or DFPh (Q&A to E1.93: never in the MPh), before its side's first
 *   attack of the phase. Reading: one attempt per mortar per phase.
 * - OBA: an IR Fire Mission is declared before the Mission's first Battery Access draw (on its Contact attempt) and needs
 *   Radio Contact and Battery Access as usual; its IR is fired as a SR is, never as a FFE, and its FFE:1/2/C status is kept
 *   offboard. Reading: the Mission fires one IR in each of the phases its SR, FFE:1 and FFE:2 would have been placed or
 *   resolved in, and is completed with the third (its FFE:C has no attack); each black chit drawn solely for it is then
 *   reshuffled into the pile.
 * - E1.932 placement (E1.922 methods 2 and 3, Q&A: not mutually exclusive): with a LOS to a Gunflash or Known enemy unit,
 *   the initial hex is that target's hex or a hex along that LOS (no range limit for IR), and the Random Direction DR's white
 *   Extent of Error dr is halved (FRU); otherwise (or by choice) any hex exactly six hexes, or a whole multiple of six, from
 *   the mortar/Observer, with the white dr unhalved. A mortar's initial hex must be within its normal range (C2.25); its CA
 *   does not change.
 * - E1.933: the IR Illuminates within six hexes, even placed offboard, until the end of the Player Turn (`night.ts`).
 */

export const IR_MORTAR_ACTION = 'asl.ir.mortar';
export const OBA_IR_ACTION = 'asl.oba.ir';
export const IR_FIRED_EVENT = 'asl.ir.fired';
export const IR_USAGE_EVENT = 'asl.ir.usage';
export const IR_MALF_EVENT = 'asl.ir.malf';
export const IR_MISSION_DONE_EVENT = 'asl.oba.irDone';

export type IrMethod = 2 | 3;
export type IrMortarAction = Action & { type: typeof IR_MORTAR_ACTION; weapon: PieceId; hex: HexId; method: IrMethod };
export type ObaIrAction = Action & { type: typeof OBA_IR_ACTION; battery: string; hex: HexId; method: IrMethod };

/** An IR Fire Mission (E1.931): the IR fired so far (SR, FFE:1, FFE:2) and the black chits drawn solely for it. */
export interface IrMission {
  fired: number;
  chits: number;
}

/** E1.93: whether IR is available to an onboard mortar at the scenario date. */
export function mortarIr(env: QueryEnv, w: Piece): boolean {
  const d = defOf(env, w);
  const ir: IrAmmo | undefined = d.kind === 'gun' ? d.ir : d.kind === 'sw' && d.type === 'MTR' ? d.ordnance?.ir : undefined;
  if (!ir) return false;
  return ir === true || stepAt(env, [{ n: 1, from: ir.from }]) !== null;
}

const losClear = (env: QueryEnv, from: LocId, to: LocId): boolean =>
  from === to || env.query('los.trace', { from, to }, { clear: true, hindrance: 0, parts: [] } as LosTrace).clear;

/** E1.932 method 2: the hexes of the Gunflashes and Known enemy units in the viewer's LOS. */
export function irTargets(env: QueryEnv, side: SideId, from: LocId): HexId[] {
  const enemy = otherSide(env.state, side);
  const out = new Set<HexId>();
  for (const p of Object.values(env.state.pieces)) {
    if (p.loc.kind !== 'hex') continue;
    const loc = locOf(env.state, p);
    if (!loc || out.has(hexOfLoc(loc))) continue;
    if (p.side === enemy && !isHidden(p) && isKnownTo(env, p, side) && losClear(env, from, loc)) out.add(hexOfLoc(loc));
  }
  for (const f of nightExt(env).flash ?? []) if (!out.has(hexOfLoc(f.loc)) && losClear(env, from, f.loc)) out.add(hexOfLoc(f.loc));
  return [...out].sort();
}

/** E1.932: why an IR may not be initially placed in `hex` by `method` from `from`, or null. `range`: a mortar's limits. */
export function irPlacementIllegal(env: QueryEnv, side: SideId, from: LocId, hex: HexId, method: IrMethod, range?: { min: number; max: number }, targets?: HexId[]): string | null {
  const map = statics(env).map;
  if (!map.hex(hex)) return 'Place the IR on a hex of the map (ASLRB E1.932)';
  const fromHex = hexOfLoc(from);
  const d = map.distance(fromHex, hex);
  if (range && (d < range.min || d > range.max)) return `The initial placement hex must be within the mortar's normal range of ${range.min}-${range.max} hexes (ASLRB E1.932, C2.25)`;
  if (method === 3) return d > 0 && d % 6 === 0 ? null : 'Method 3 places the IR exactly six hexes, or a whole multiple of six, away (ASLRB E1.932)';
  return method2Illegal(map, fromHex, hex, targets ?? irTargets(env, side, from));
}

function method2Illegal(map: ReturnType<typeof statics>['map'], fromHex: HexId, hex: HexId, targets: HexId[]): string | null {
  if (!targets.length) return 'No Gunflash or Known enemy unit in LOS: use method 3 (ASLRB E1.932)';
  if (targets.includes(hex)) return null;
  const along = targets.some((t) => (map.lineSteps?.(fromHex, t) ?? []).some((step) => step.includes(hex)));
  return along ? null : 'Method 2 places the IR in a Gunflash or Known enemy unit hex in LOS, or along the LOS to one (ASLRB E1.922, E1.932)';
}

/** E1.932: the Random Direction DR from the initial hex, the IR placed and its Illumination recorded. */
export function placeIr(ctx: Ctx, side: SideId, hex: HexId, method: IrMethod, by: { weapon?: PieceId; battery?: string; from: HexId }): ObaPos {
  const roll = ctx.roll(`IR placement DR (${by.battery ?? 'mortar'})`, 2);
  const [white, coloured] = roll.dice as [number, number];
  const extent = method === 2 ? Math.ceil(white / 2) : white;
  const from = statics(ctx).map.hex(hex)!.cube;
  const dir = hexsideForDr(coloured);
  const path: ObaPos[] = [];
  for (let i = 1; i <= extent; i++) path.push(posAt(ctx, alongGrain(from, dir, i)));
  const at = posAt(ctx, alongGrain(from, dir, extent));
  const cube: Cube = { q: at.q, r: at.r, s: at.s };
  addIllum(ctx, { at: cube, ...(at.hex ? { hex: at.hex } : {}), side });
  ctx.emit(IR_FIRED_EVENT, { side, ...by, method, initial: hex, dice: [white, coloured], dir: coloured, extent, ...(method === 2 ? { halved: true } : {}), path, at, lit: illumHexes(ctx, cube), range: IR_RANGE });
  return at;
}

// ---------------------------------------------------------------- the onboard mortar

const irMode = (env: QueryEnv): FireMode => (env.state.phase === 'DFPh' ? 'final' : 'prep');

/** The mortar's normal range limits (C2.25). */
function mortarRange(env: QueryEnv, w: Piece): { min: number; max: number } {
  const g = shotWeaponOf(env, w);
  return { min: g?.minRange ?? 0, max: g?.maxRange ?? 99 };
}

/** Why the mortar may not attempt an IR now (placement aside), or null. */
export function mortarIrIllegal(env: QueryEnv, side: SideId, weapon: PieceId): string | null {
  const w = env.state.pieces[weapon];
  if (!w || w.side !== side) return 'Not your mortar';
  if (!isNight(env)) return 'IR is fired only at night (ASLRB E1.93)';
  if (!mortarIr(env, w)) return 'This mortar has no IR listed for this date (ASLRB E1.93, C8.7)';
  if (env.state.phase !== 'PFPh' && env.state.phase !== 'DFPh') return 'A mortar fires IR only at the start of its PFPh or DFPh (ASLRB E1.93)';
  if (phaseOwner(env) !== side) return 'Not your fire phase (ASLRB E1.93)';
  if (irPhaseStarted(env, side)) return 'Only at the start of the phase, before any attack (ASLRB E1.93)';
  if (nightExt(env).irTried?.[weapon] === obaStamp(env)) return 'This mortar has already tried to fire an IR this phase';
  if (w.tags[T.fire] !== undefined || w.tags[T.rofFired] !== undefined) return 'The mortar has already fired this Player Turn (ASLRB E1.931)';
  const why = ordnanceWeaponIllegal(env, weapon, irMode(env), side);
  if (why) return why;
  const manner = w.loc.kind === 'held' ? env.state.pieces[w.loc.by] : undefined;
  return irUseIllegal(env, side, manner ? locOf(env.state, manner) : null);
}

/** The full check: the mortar's, then the placement's. */
export function mortarIrActionIllegal(env: QueryEnv, side: SideId, weapon: PieceId, hex: HexId, method: IrMethod): string | null {
  const why = mortarIrIllegal(env, side, weapon);
  if (why) return why;
  const w = pieceOf(env, weapon);
  const manner = pieceOf(env, (w.loc as { by: PieceId }).by);
  return irPlacementIllegal(env, side, locOf(env.state, manner)!, hex, method, mortarRange(env, w));
}

/** The side's mortars able to attempt an IR now. */
export function irMortars(env: QueryEnv, side: SideId): Piece[] {
  if (!isNight(env)) return [];
  return Object.values(env.state.pieces)
    .filter((p) => p.side === side && p.loc.kind === 'held' && mortarIr(env, p) && mortarIrIllegal(env, side, p.id) === null)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
}

/** The hexes the mortar's IR may be initially placed in by `method` (for the screens' picks and the legal lists). */
export function irHexes(env: QueryEnv, side: SideId, from: LocId, method: IrMethod, range?: { min: number; max: number }): HexId[] {
  const targets = method === 2 ? irTargets(env, side, from) : [];
  if (method === 2 && !targets.length) return [];
  return [...statics(env).map.hexes()]
    .filter((h) => irPlacementIllegal(env, side, from, h.id, method, range, targets) === null)
    .map((h) => h.id)
    .sort();
}

function resolveMortarIr(ctx: Ctx, a: IrMortarAction) {
  const w = pieceOf(ctx, a.weapon);
  const manner = pieceOf(ctx, (w.loc as { by: PieceId }).by);
  const from = locOf(ctx.state, manner)!;
  noteIrTried(ctx, w.id);
  const usage = ctx.roll(`IR Usage dr (${w.id})`, 1).total;
  const ok = usage <= 4;
  ctx.emit(IR_USAGE_EVENT, { side: a.side, weapon: w.id, from: hexOfLoc(from), dr: usage, need: 4, ok });
  // E1.931: a failed Usage dr is not firing.
  if (!ok) return;
  const th = ctx.roll(`IR To Hit DR (${w.id})`, 2);
  noteOriginalDr(ctx, th, 'TH', a.side, manner.id);
  const g = shotWeaponOf(ctx, w);
  const b = g?.b ?? 12;
  const mode = irMode(ctx);
  const part = { piece: w.id, firer: manner.id, kind: 'ordnance' as const, hex: hexOfLoc(from), range: 99, dist: statics(ctx).map.distance(hexOfLoc(from), a.hex) };
  const attack: FireAttackCtx = { mode, side: a.side, target: a.hex, parts: [part], targets: [], hindrance: 0 };
  markFirers(ctx, attack, mode, false, []);
  setTags(ctx, w.id, { ...ACQ_CLEAR });
  noteIrNoFire(ctx, w.id);
  addGunflash(ctx, a.side, [from], th.total >= b ? 'malf' : 'ir');
  dropConcealment(ctx, [manner.id], 'fired an IR (ASLRB E1.931)');
  if (th.total >= b) {
    // E1.932: a malfunctioning mortar places no IR (but still makes its Gunflash, Q&A).
    setTags(ctx, w.id, { [T.malf]: true });
    ctx.emit(IR_MALF_EVENT, { side: a.side, weapon: w.id, from: hexOfLoc(from), dice: th.dice, b });
    ctx.emit('sk2.gun.malf', { gun: w.id, dr: th.total, removed: false });
    return;
  }
  placeIr(ctx, a.side, a.hex, a.method, { weapon: w.id, from: hexOfLoc(from) });
}

// ---------------------------------------------------------------- OBA

/** E1.93: why the battery may not declare an IR Fire Mission on this Contact attempt (its Access draw to follow), or null. */
export function irDeclareIllegal(env: QueryEnv, side: SideId, def: ObaBatteryDef): string | null {
  if (!def.ir) return 'This battery has no IR (ASLRB E1.93)';
  if (!isNight(env)) return 'IR is fired only at night (ASLRB E1.93)';
  const st = batteryState(env, def.id);
  if (st.ir) return 'An IR Fire Mission is already in progress (ASLRB E1.931)';
  if (st.sr || (st.ffe && st.ffe.stage !== 'C')) return 'An IR Fire Mission is declared before its first Battery Access draw: this battery has a Fire Mission onboard (ASLRB E1.931)';
  if (st.access && st.contact) return 'An IR Fire Mission is declared before its first Battery Access draw (ASLRB E1.931)';
  return irUseIllegal(env, side, observerLoc(env, def));
}

/** Why the battery's Observer may not fire its IR Fire Mission's IR into `hex` now, or null. */
export function obaIrIllegal(env: QueryEnv, side: SideId, id: string, hex: HexId | null, method: IrMethod = 3): string | null {
  const why = actingIllegal(env, side, id);
  if (why) return why;
  const st = batteryState(env, id);
  if (!st.ir) return 'The battery has no IR Fire Mission (declared with its Contact attempt, ASLRB E1.931)';
  if (obaStep(env, id) !== 'ar') return "This battery's OBA actions are over for the phase (ASLRB C1.322)";
  const def = obaBattery(env, id)!;
  const from = observerLoc(env, def);
  if (!from) return 'The battery has no Observer (ASLRB C1.2)';
  const use = irUseIllegal(env, side, from);
  if (use) return use;
  return hex === null ? null : irPlacementIllegal(env, side, from, hex, method);
}

/** E1.931: the IR Fire Mission is completed (or Cancelled): its black chits go back into the pile. */
export function endIrMission(st: BatteryState): BatteryState {
  if (!st.ir) return st;
  const next: BatteryState = { ...st, black: st.black + st.ir.chits, drawn: [...st.drawn] };
  for (let n = st.ir.chits; n > 0; n--) {
    const i = next.drawn.lastIndexOf('black');
    if (i >= 0) next.drawn.splice(i, 1);
  }
  delete next.ir;
  delete next.held;
  return next;
}

function resolveObaIr(ctx: Ctx, a: ObaIrAction) {
  const def = obaBattery(ctx, a.battery)!;
  const from = observerLoc(ctx, def)!;
  setStep(ctx, def.id, 'done');
  placeIr(ctx, a.side, a.hex, a.method, { battery: def.id, from: hexOfLoc(from) });
  const st = batteryState(ctx, def.id);
  const fired = (st.ir?.fired ?? 0) + 1;
  if (fired >= 3) {
    setBatteryState(ctx, def.id, endIrMission(st));
    ctx.emit(IR_MISSION_DONE_EVENT, { battery: def.id, side: def.side, chits: st.ir?.chits ?? 0 });
  } else setBatteryState(ctx, def.id, { ...st, ir: { fired, chits: st.ir?.chits ?? 0 } });
}

/** The method-2 and method-3 hexes from `from` (the legal lists name each once, method 2 first). */
function placements(env: QueryEnv, side: SideId, from: LocId, range?: { min: number; max: number }): { hex: HexId; method: IrMethod }[] {
  const two = irHexes(env, side, from, 2, range);
  const three = irHexes(env, side, from, 3, range).filter((h) => !two.includes(h));
  return [...two.map((hex) => ({ hex, method: 2 as const })), ...three.map((hex) => ({ hex, method: 3 as const }))];
}

export function installIr(r: RuleBuilder) {
  for (const type of [IR_FIRED_EVENT, IR_USAGE_EVENT, IR_MALF_EVENT, IR_MISSION_DONE_EVENT]) r.event({ type, apply() {} });
  // E1.931: "Firing one IR uses all of a mortar's ROF for that Player Turn" (a No Fire counter): no other shot, Intensive
  // Fire included, until the Player Turn ends.
  r.contribute({
    id: 'asl.ir.noFire',
    query: 'ordnance.weaponIllegal',
    ref: 'ASLRB E1.931',
    apply: (v, { weapon }, env) => v ?? (nightExt(env).noFire?.includes(weapon) ? 'The mortar fired an IR this Player Turn: No Fire (ASLRB E1.931)' : null),
  });
  r.action<IrMortarAction>({
    type: IR_MORTAR_ACTION,
    decisionKinds: [PHASE_DECISION],
    legal(env, decision) {
      return irMortars(env, decision.owner).flatMap((w) => {
        const manner = pieceOf(env, (w.loc as { by: PieceId }).by);
        return placements(env, decision.owner, locOf(env.state, manner)!, mortarRange(env, w)).map((p) => ({ type: IR_MORTAR_ACTION, weapon: w.id, ...p }));
      });
    },
    validate: (env, a) => mortarIrActionIllegal(env, a.side, a.weapon, a.hex, a.method === 2 ? 2 : 3),
    resolve: (ctx, a) => resolveMortarIr(ctx, a),
  });
  r.action<ObaIrAction>({
    type: OBA_IR_ACTION,
    decisionKinds: [PHASE_DECISION],
    legal(env, decision) {
      const out: Omit<ObaIrAction, 'side' | 'decisionId'>[] = [];
      for (const [id, st] of Object.entries((env.state.ext['asl.oba'] as { batteries?: Record<string, BatteryState> } | undefined)?.batteries ?? {})) {
        if (!st.ir || obaIrIllegal(env, decision.owner, id, null) !== null) continue;
        const from = observerLoc(env, obaBattery(env, id)!)!;
        for (const p of placements(env, decision.owner, from)) out.push({ type: OBA_IR_ACTION, battery: id, ...p });
      }
      return out as ObaIrAction[];
    },
    validate: (env, a) => obaIrIllegal(env, a.side, a.battery, a.hex, a.method === 2 ? 2 : 3),
    resolve: (ctx, a) => resolveObaIr(ctx, a),
  });
}
