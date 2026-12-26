import type { Action, Ctx, Decision, HexId, QueryEnv, RuleBuilder, SideId } from '@asl/engine';
import type { Cube } from '@asl/engine';
import { statics } from '../common/pieces';
import { GAME_BEGIN, type GameBeginFn } from '../common/turn';
import { phaseOwner } from '../sk1/firePhases';
import { hexsideForDr } from './wind';
import { OBA_STATE_EVENT, accuracyOf, batteryState, obaBatteries, obaBattery, randomIndex, type BatteryState, type CreepingState, type ObaBatteryDef } from './oba';
import { OBA_FFE_FLIP_EVENT, resolveFfe } from './obaFfe';
import {
  DIRS,
  OBA_ACCURACY_EVENT,
  OBA_AR_EVENT,
  OBA_ERROR_EVENT,
  OBA_FFE_EVENT,
  OBA_REMOVED_EVENT,
  barrageCubes,
  barrageEnds,
  blastArea,
  cubeAdd,
  cubeDist,
  isBarrageGrain,
  posAt,
  posOf,
  type BarrageGrain,
  type ObaFfe,
  type ObaPos,
} from './obaMission';
import { PRE_REG_ACCURACY } from './obaPreReg';

/*
 * Creeping Barrage (ASLRB E12.7-E12.771): "a type of Barrage that automatically Corrects in each Scenario Attacker PFPh
 * (and possibly DFPh) without using an Observer or radio", granted by SSR (or DYO) to the Scenario Attacker: the battery's
 * `creeping` entry, with the Friendly Board Edge his units enter along.
 *
 * - E12.71 Setup, before all setup, secret (`asl.creeping.record`): a Barrage-capable Pre-Registered hex whose Barrage
 *   alignment parallels that edge; an Aiming Hex on a(n) (Alternate) Hex Grain of it and on the opposite edge (the line
 *   between them is the Creeping Barrage Hex Grain); "FFE:1" or "FFE:1-2" Corrections; the number of Game Turns of use
 *   (the EX's "Lift: GT: 4" is three). One extra black chit in its pile (`initialBatteryState`).
 * - E12.72 Timing, after both sides have set up and before the first RPh (a `sk1.scenario.begin` step): a special Battery
 *   Access draw. Black: it begins in his Turn 1 PFPh. Red: a Timing dr halved FRU gives the "pre-Game Turns", each only his
 *   PFPh and DFPh steps for this Barrage, played here before play begins; then the red chit is exchanged for a black one
 *   (one black chit leaves the pile either way).
 * - E12.73 PFPh, in lieu of Contact (at the start of the phase, `turn.phaseStarted`): step 1, the first time, an AR in the
 *   Pre-Registered hex and a direct FFE:1 (C1.731-.732: Accurate on an Original dr ≤ 4, Extent of Error dr halved); step 2,
 *   later, its FFE:C becomes a FFE:1 and is Corrected (E12.74), unless it Lifts; step 3, the FFE:1 is resolved and becomes a
 *   FFE:2. E12.731 DFPh (he is the DEFENDER, its FFE:2 onboard): with "FFE:1-2", the FFE:2 is Corrected first (or Lifts);
 *   then it is resolved and flipped to FFE:C.
 * - E12.732: when the Turn 1 (pre-Game Turn 1) FFE:1 lands off the Pre-Registered hex, the record is moved with it: the
 *   Creeping Barrage Hex Grain keeps its exact alignment and configuration from the FFE's hex.
 * - E12.74: each Correction is of two hexes, to a hex of the Creeping Barrage Hex Grain closer to the Aiming Hex than the
 *   FFE's hex; none, and it Lifts. A normal Accuracy dr (the nationality's; no Observer, so no Hindrance drm), and if
 *   inaccurate a direction of error dr and exactly one hex of error. With two such hexes the owner picks
 *   (`asl.creeping.correct`).
 * - E12.75: no SMOKE; its FFE Hindrance +2 (+1 in rain or Deep Snow: the `wet` entry), in `obaFfe.ts`.
 * - E12.76: it Lifts at the start of the first friendly fire phase in which it cannot be Corrected, or after its Game Turns
 *   of use (pre-Game Turns counted; one is used each time its FFE:2 turns FFE:C); the FFE comes off and it is done.
 * - E12.77: no Observer, no Contact, no Battery Access draw during the scenario (`obaContactIllegal`, no extra chits).
 *   E12.771: with a radio allotted by SSR, after it Lifts a Good Order Observer may gain Contact and Access with the pile as
 *   it is, for normal (Concentration/Harassing) Fire Missions; its Pre-Registered hex is no longer Pre-Registered (it never
 *   was one of the normal ones: `preRegCount` is 0 for a Creeping battery).
 */

export const CREEP_RECORD_DECISION = 'asl.creeping.record';
export const CREEP_RECORD_ACTION = 'asl.creeping.record';
export const CREEP_CORRECT_DECISION = 'asl.creeping.correct';
export const CREEP_CORRECT_ACTION = 'asl.creeping.correct';
export const CREEP_TIMING_EVENT = 'asl.creeping.timing';
export const CREEP_PREGAME_EVENT = 'asl.creeping.preGame';
export const CREEP_LIFT_EVENT = 'asl.creeping.lift';

export type CreepEdge = 'N' | 'E' | 'S' | 'W';
const OPPOSITE: Record<CreepEdge, CreepEdge> = { N: 'S', S: 'N', E: 'W', W: 'E' };

export const creepingBatteries = (env: QueryEnv, side?: SideId): ObaBatteryDef[] => obaBatteries(env, side).filter((d) => !!d.creeping);
export const creepingOf = (env: QueryEnv, id: string): CreepingState | undefined => batteryState(env, id).creeping;

// ---------------------------------------------------------------- geometry

/** The cubes of a Creeping Barrage Hex Grain from its first hex: `length` steps, alternating the two directions. */
export function creepPath(start: Cube, steps: readonly [number, number], length: number): Cube[] {
  const out: Cube[] = [{ q: start.q, r: start.r, s: start.s }];
  for (let i = 0; i < length; i++) out.push(cubeAdd(out[i]!, DIRS[steps[i % 2]!]!));
  return out;
}

/** The (Alternate) Hex Grains from a hex: the six straight ones and the twelve zigzags (two adjacent directions, either first). */
export const GRAIN_STEPS: readonly [number, number][] = [
  ...[0, 1, 2, 3, 4, 5].map((d) => [d, d] as [number, number]),
  ...[0, 1, 2, 3, 4, 5].flatMap((d) => [[d, (d + 1) % 6] as [number, number], [(d + 1) % 6, d] as [number, number]]),
];

const mapCube = (env: QueryEnv, hex: HexId): Cube => statics(env).map.hex(hex)!.cube;
const hexAtCube = (env: QueryEnv, c: Cube): HexId | undefined => posAt(env, c).hex;

/** A direction in the plane (the cube's two free coordinates as a flat vector: any linear view keeps parallels). */
const flat = (c: Cube): [number, number] => [c.q + c.r / 2, (c.r * Math.sqrt(3)) / 2];

/** The two edge hexes farthest apart: the edge's direction. */
function edgeVector(env: QueryEnv, edge: CreepEdge): [number, number] | null {
  const hexes = statics(env).map.edge(edge).map((h) => mapCube(env, h));
  let best: [Cube, Cube] | null = null;
  let far = -1;
  for (const a of hexes)
    for (const b of hexes) {
      const d = cubeDist(a, b);
      if (d > far) {
        far = d;
        best = [a, b];
      }
    }
  if (!best || far <= 0) return null;
  return flat({ q: best[1].q - best[0].q, r: best[1].r - best[0].r, s: best[1].s - best[0].s });
}

/** E12.71: whether a Barrage alignment parallels the board edge (a zigzag along a hexrow is the Alternate Hex Grain's). */
export function grainParallelTo(env: QueryEnv, grain: BarrageGrain, edge: CreepEdge): boolean {
  const v = edgeVector(env, edge);
  if (!v) return false;
  const line = barrageCubes({ q: 0, r: 0, s: 0 }, grain);
  const g = flat({ q: line[8]!.q - line[0]!.q, r: line[8]!.r - line[0]!.r, s: line[8]!.s - line[0]!.s });
  const cross = Math.abs(v[0] * g[1] - v[1] * g[0]) / (Math.hypot(...v) * Math.hypot(...g));
  return cross < 0.05;
}

/** E12.71: the Creeping Barrage Hex Grain from `hex` to an Aiming Hex on it, or null when none of the grains reaches it. */
export function grainTo(env: QueryEnv, hex: HexId, aim: HexId): { steps: [number, number]; length: number } | null {
  const from = mapCube(env, hex);
  const to = mapCube(env, aim);
  const n = cubeDist(from, to);
  if (n === 0) return null;
  for (const steps of GRAIN_STEPS) {
    const end = creepPath(from, steps, n).at(-1)!;
    if (end.q === to.q && end.r === to.r) return { steps: [steps[0], steps[1]], length: n };
  }
  return null;
}

/** The Aiming Hex of a record (it may lie off the map once E12.732 has moved the record). */
export const aimOf = (env: QueryEnv, c: Pick<CreepingState, 'hex' | 'steps' | 'length'>): ObaPos => posAt(env, creepPath(mapCube(env, c.hex), c.steps, c.length).at(-1)!);

/** E12.74: the hexes a Correction may go to: in the Creeping Barrage Hex Grain, two hexes from the FFE, closer to the Aiming Hex. */
export function creepCandidates(env: QueryEnv, c: Pick<CreepingState, 'hex' | 'steps' | 'length'>, at: ObaPos): HexId[] {
  const path = creepPath(mapCube(env, c.hex), c.steps, c.length);
  const aim = path.at(-1)!;
  const here = cubeDist(at, aim);
  return path.filter((p) => cubeDist(at, p) === 2 && cubeDist(p, aim) < here).flatMap((p) => hexAtCube(env, p) ?? []);
}

// ---------------------------------------------------------------- the record (E12.71)

export interface CreepRecord {
  hex: HexId;
  grain: BarrageGrain;
  aim: HexId;
  mode: 'ffe1' | 'ffe12';
  turns: number;
}
export type CreepRecordAction = Action & { type: typeof CREEP_RECORD_ACTION; records: Record<string, CreepRecord> };
export type CreepCorrectAction = Action & { type: typeof CREEP_CORRECT_ACTION; battery: string; hex: HexId };

/** Why one battery's record is not legal (E12.71), or null. */
export function creepRecordIllegal(env: QueryEnv, def: ObaBatteryDef, r: CreepRecord | undefined): string | null {
  const map = statics(env).map;
  const edge = def.creeping!.edge;
  if (!r) return `Record the ${def.caliber}mm Creeping Barrage (ASLRB E12.71)`;
  if (!map.hex(r.hex) || map.isHidden?.(r.hex)) return 'The Pre-Registered hex is a hex of the map (ASLRB E12.71)';
  if (!Array.isArray(r.grain) || !r.grain.every((x) => Number.isInteger(x) && x >= 0 && x < 6) || !isBarrageGrain(r.grain)) return 'Two Barrage hexes adjacent to the Pre-Registered hex but not to each other (ASLRB E12.2)';
  if (!grainParallelTo(env, r.grain, edge)) return 'Its Barrage alignment must parallel the Friendly Board Edge its units enter along (ASLRB E12.71)';
  if (!map.hex(r.aim) || !map.edge(OPPOSITE[edge]).includes(r.aim)) return 'The Aiming Hex lies on the board edge opposite the Friendly Board Edge (ASLRB E12.71)';
  if (!grainTo(env, r.hex, r.aim)) return 'The Aiming Hex lies along a(n) (Alternate) Hex Grain of the Pre-Registered hex (ASLRB E12.71)';
  if (r.mode !== 'ffe1' && r.mode !== 'ffe12') return 'Corrections in the PFPh only ("FFE:1") or in the PFPh and DFPh ("FFE:1-2") (ASLRB E12.71)';
  if (!Number.isInteger(r.turns) || r.turns < 1) return 'It is used for one or more Game Turns (ASLRB E12.71)';
  return null;
}

/** A default record (bots, tests): a hex three hexes in from the Friendly Board Edge, nearest its middle, aimed straight across. */
export function defaultCreepRecord(env: QueryEnv, def: ObaBatteryDef): CreepRecord | null {
  const map = statics(env).map;
  const edge = def.creeping!.edge;
  const own = map.edge(edge);
  const far = new Set(map.edge(OPPOSITE[edge]));
  const grain = [[0, 3], [1, 4], [2, 5], [0, 2], [1, 3], [2, 4], [3, 5], [4, 0], [5, 1]].find((g) => grainParallelTo(env, g as BarrageGrain, edge)) as BarrageGrain | undefined;
  if (!grain || !own.length) return null;
  const mid = mapCube(env, own[Math.floor(own.length / 2)]!);
  const hexes = [...map.hexes()].filter((h) => !map.isHidden?.(h.id) && Math.min(...own.map((e) => cubeDist(mapCube(env, e), h.cube))) === 3).sort((a, b) => cubeDist(a.cube, mid) - cubeDist(b.cube, mid) || (a.id < b.id ? -1 : 1));
  for (const h of hexes) {
    let best: { aim: HexId; n: number } | null = null;
    for (const steps of GRAIN_STEPS)
      for (let n = 1; n < 80; n++) {
        const c = creepPath(h.cube, steps, n).at(-1)!;
        const at = hexAtCube(env, c);
        if (!at) break;
        if (far.has(at) && (!best || n < best.n)) best = { aim: at, n };
      }
    if (best) return { hex: h.id, grain, aim: best.aim, mode: 'ffe12', turns: statics(env).scenario.turns };
  }
  return null;
}

// ---------------------------------------------------------------- the steps

function save(ctx: Ctx, id: string, next: BatteryState) {
  ctx.emit(OBA_STATE_EVENT, { battery: id, state: next });
}
function saveCreep(ctx: Ctx, id: string, patch: Partial<CreepingState>, drop: (keyof CreepingState)[] = []) {
  const st = batteryState(ctx, id);
  const c: CreepingState = { ...st.creeping!, ...patch };
  for (const k of drop) delete c[k];
  save(ctx, id, { ...st, creeping: c });
}

/** E12.76: it Lifts: the FFE comes off and the battery is no longer usable (but by E12.771). */
function lift(ctx: Ctx, def: ObaBatteryDef, why: 'noCorrection' | 'turns') {
  const st = batteryState(ctx, def.id);
  const next: BatteryState = { ...st, creeping: { ...st.creeping!, lifted: true } };
  delete next.creeping!.pending;
  if (st.ffe) {
    ctx.emit(OBA_REMOVED_EVENT, { battery: def.id, side: def.side, off: [{ what: 'ffe', at: st.ffe.at, stage: st.ffe.stage, type: st.ffe.type, ...(st.ffe.grain ? { grain: st.ffe.grain } : {}) }], why: 'lifted' });
    delete next.ffe;
  }
  save(ctx, def.id, next);
  ctx.emit(CREEP_LIFT_EVENT, { battery: def.id, side: def.side, why, used: st.creeping?.used ?? 0 });
}

/** A one-hex error from `ar` in the direction of a dr (E12.74), or the halved Extent of C1.732 for the first placement. */
function creepError(ctx: Ctx, def: ObaBatteryDef, ar: HexId, first: boolean): ObaPos {
  const from = mapCube(ctx, ar);
  if (first) {
    const roll = ctx.roll(`Error DR (${def.id})`, 2);
    const [white, coloured] = roll.dice as [number, number];
    const extent = Math.ceil(white / 2);
    const d = DIRS[hexsideForDr(coloured)]!;
    const path = Array.from({ length: extent }, (_, i) => posAt(ctx, cubeAdd(from, d, i + 1)));
    const to = path.at(-1) ?? posOf(ctx, ar);
    ctx.emit(OBA_ERROR_EVENT, { battery: def.id, side: def.side, hex: ar, dice: [white, coloured], dir: coloured, extent, cap: null, path, to, halved: true, creeping: true });
    return to;
  }
  const dr = ctx.roll(`Error DR (${def.id}) direction`, 1).total;
  const to = posAt(ctx, cubeAdd(from, DIRS[hexsideForDr(dr)]!));
  ctx.emit(OBA_ERROR_EVENT, { battery: def.id, side: def.side, hex: ar, dice: [dr], dir: dr, extent: 1, cap: 1, path: [to], to, creeping: true });
  return to;
}

/** The Accuracy dr of a Creeping Barrage AR: ≤ 4 on its Pre-Registered hex (C1.732), else the nationality's (E12.74). */
function creepAccuracy(ctx: Ctx, def: ObaBatteryDef, hex: HexId, first: boolean): boolean {
  const need = first ? PRE_REG_ACCURACY : accuracyOf(ctx, def);
  if (need <= 0) {
    ctx.emit(OBA_ACCURACY_EVENT, { battery: def.id, side: def.side, hex, dr: null, need, drm: 0, hindrance: 0, convertDrm: 0, ok: false, impossible: 'never', creeping: true });
    return false;
  }
  const dr = ctx.roll(`Accuracy dr (${def.id})`, 1).total;
  const ok = dr <= need;
  ctx.emit(OBA_ACCURACY_EVENT, { battery: def.id, side: def.side, hex, dr, need, drm: 0, hindrance: 0, convertDrm: 0, ok, creeping: true, ...(first ? { preReg: true, direct: 'barrage' } : {}) });
  return ok;
}

function emitFfe(ctx: Ctx, def: ObaBatteryDef, f: ObaFfe, from: 'direct' | 'move', was?: ObaPos) {
  ctx.emit(OBA_FFE_EVENT, { battery: def.id, side: def.side, at: f.at, from, ...(was ? { was } : {}), type: 'barrage', stage: f.stage, area: blastArea(ctx, f.at, 'barrage', f.grain), grain: f.grain, ends: barrageEnds(ctx, f), creeping: true });
}

/** E12.73 step 1: the AR in the Pre-Registered hex, a direct FFE:1 (C1.731-.732), and E12.732's adjustment. */
function firstPlacement(ctx: Ctx, def: ObaBatteryDef) {
  const c = creepingOf(ctx, def.id)!;
  ctx.emit(OBA_AR_EVENT, { battery: def.id, side: def.side, hex: c.hex, purpose: 'sr', los: true, direct: 'barrage', creeping: true });
  const hit = creepAccuracy(ctx, def, c.hex, true);
  const at = hit ? posOf(ctx, c.hex) : creepError(ctx, def, c.hex, true);
  const st = batteryState(ctx, def.id);
  const ffe: ObaFfe = { at, stage: 1, type: 'barrage', grain: c.grain, creeping: true };
  let creeping = st.creeping!;
  // E12.732: the record follows the FFE:1 (its hex may be off the map: the Hex Grain is kept all the same).
  if (!hit && at.hex && at.hex !== c.hex) creeping = { ...creeping, hex: at.hex };
  save(ctx, def.id, { ...st, ffe, creeping, missions: (st.missions ?? 0) + 1 });
  emitFfe(ctx, def, ffe, 'direct');
}

/** E12.74: the AR in `hex`, its Accuracy, a one-hex error, and the FFE moved there. */
function correctTo(ctx: Ctx, def: ObaBatteryDef, hex: HexId) {
  const st = batteryState(ctx, def.id);
  const was = st.ffe!.at;
  ctx.emit(OBA_AR_EVENT, { battery: def.id, side: def.side, hex, purpose: 'correct', los: true, creeping: true });
  const at = creepAccuracy(ctx, def, hex, false) ? posOf(ctx, hex) : creepError(ctx, def, hex, false);
  const ffe: ObaFfe = { ...batteryState(ctx, def.id).ffe!, at };
  save(ctx, def.id, { ...batteryState(ctx, def.id), ffe });
  emitFfe(ctx, def, ffe, 'move', was);
}

/** E12.73 step 3 / E12.731 step 2: the attacks, then FFE:1 → FFE:2, or FFE:2 → FFE:C (one Game Turn of use more). */
function resolveStep(ctx: Ctx, def: ObaBatteryDef, phase: 'PFPh' | 'DFPh', preGame?: number) {
  const before = batteryState(ctx, def.id).ffe;
  if (!before) return;
  resolveFfe(ctx, def.id, true);
  if (ctx.state.result) return;
  if (phase === 'DFPh') {
    const c = creepingOf(ctx, def.id)!;
    saveCreep(ctx, def.id, { used: (c.used ?? 0) + 1, ...(preGame ? { preDone: (c.preDone ?? 0) + 1 } : {}) });
  }
}

/**
 * The Creeping Barrage's part of a friendly fire phase (E12.73, E12.731), or of a "pre-Game Turn"'s. Returns false when it
 * waits on the owner's choice of Correction.
 */
export function creepPhase(ctx: Ctx, def: ObaBatteryDef, phase: 'PFPh' | 'DFPh', preGame?: number): boolean {
  const c = creepingOf(ctx, def.id);
  if (!c || !c.timed || c.lifted || c.pending) return true;
  // E12.76: after its Game Turns of use it Lifts as the next friendly fire phase begins.
  if ((c.used ?? 0) >= c.turns) {
    lift(ctx, def, 'turns');
    return true;
  }
  const st = batteryState(ctx, def.id);
  if (phase === 'PFPh') {
    if (!st.ffe) {
      firstPlacement(ctx, def);
      resolveStep(ctx, def, phase, preGame);
      return true;
    }
    if (st.ffe.stage !== 'C') return true;
  } else {
    if (st.ffe?.stage !== 2) return true;
    if (c.mode !== 'ffe12') {
      resolveStep(ctx, def, phase, preGame);
      return true;
    }
  }
  const hexes = creepCandidates(ctx, c, st.ffe.at);
  if (!hexes.length) {
    lift(ctx, def, 'noCorrection');
    return true;
  }
  if (phase === 'PFPh') {
    // E12.73 step 2: the FFE:C is exchanged for a FFE:1, then Corrected.
    save(ctx, def.id, { ...st, ffe: { ...st.ffe, stage: 1 } });
    ctx.emit(OBA_FFE_FLIP_EVENT, { battery: def.id, side: def.side, at: st.ffe.at, from: 'C', to: 1 });
  }
  if (hexes.length > 1) {
    saveCreep(ctx, def.id, { pending: { phase, ...(preGame ? { preGame } : {}), candidates: hexes } });
    ctx.pushDecision({ kind: CREEP_CORRECT_DECISION, owner: def.side, deadlineClass: 'interrupt', data: { battery: def.id } });
    return false;
  }
  correctTo(ctx, def, hexes[0]!);
  resolveStep(ctx, def, phase, preGame);
  return true;
}

// ---------------------------------------------------------------- the Timing and the "pre-Game Turns" (E12.72)

/** The special Battery Access draw: black, or red and a Timing dr halved FRU. */
function timing(ctx: Ctx, def: ObaBatteryDef) {
  const st = batteryState(ctx, def.id);
  const pile = st.black + st.red;
  const chit = randomIndex(ctx, pile, `Battery Access draw (${def.id})`) < st.black ? 'black' : 'red';
  const dr = chit === 'red' ? ctx.roll(`Creeping Barrage Timing dr (${def.id})`, 1).total : undefined;
  const pre = dr === undefined ? 0 : Math.ceil(dr / 2);
  const next: BatteryState = { ...st, creeping: { ...st.creeping!, timed: true, chit, pre, preDone: 0, ...(dr !== undefined ? { timingDr: dr } : {}) } };
  // Black: drawn and kept showing. Red: exchanged for a deliberately drawn black chit once the pre-Game Turns are over.
  if (chit === 'black') Object.assign(next, { black: st.black - 1, drawn: [...st.drawn, 'black'], held: true });
  save(ctx, def.id, next);
  ctx.emit(CREEP_TIMING_EVENT, { battery: def.id, side: def.side, chit, pile, ...(dr !== undefined ? { dr, pre } : {}) });
}

/** Runs the battery's pre-game part as far as it can; false while a choice is awaited. */
function preGame(ctx: Ctx, def: ObaBatteryDef): boolean {
  let c = creepingOf(ctx, def.id);
  if (!c) return true;
  if (!c.timed) timing(ctx, def);
  for (let guard = 0; guard < 20; guard++) {
    c = creepingOf(ctx, def.id)!;
    if (ctx.state.result) return true;
    if (c.pending) return false;
    const done = c.preDone ?? 0;
    if (done >= (c.pre ?? 0) || c.lifted) break;
    const k = done + 1;
    const st = batteryState(ctx, def.id);
    // Each pre-Game Turn: his PFPh (unless its FFE:2 already waits for the DFPh), then his DFPh.
    if (!st.ffe || st.ffe.stage === 'C') {
      ctx.emit(CREEP_PREGAME_EVENT, { battery: def.id, side: def.side, turn: k, phase: 'PFPh' });
      if (!creepPhase(ctx, def, 'PFPh', k)) return false;
      if (creepingOf(ctx, def.id)!.lifted) break;
    }
    ctx.emit(CREEP_PREGAME_EVENT, { battery: def.id, side: def.side, turn: k, phase: 'DFPh' });
    if (!creepPhase(ctx, def, 'DFPh', k)) return false;
    // A DFPh without a FFE:2 (none placed) still ends the pre-Game Turn.
    const after = creepingOf(ctx, def.id)!;
    if ((after.preDone ?? 0) < k && !after.pending) saveCreep(ctx, def.id, { preDone: k });
  }
  c = creepingOf(ctx, def.id)!;
  if (c.chit === 'red' && !c.exchanged) {
    const st = batteryState(ctx, def.id);
    save(ctx, def.id, { ...st, black: st.black - 1, drawn: [...st.drawn, 'black'], held: true, creeping: { ...st.creeping!, exchanged: true } });
    ctx.emit(CREEP_TIMING_EVENT, { battery: def.id, side: def.side, chit: 'black', exchanged: true });
  }
  return true;
}

function runPreGame(ctx: Ctx): boolean {
  for (const def of creepingBatteries(ctx)) if (!preGame(ctx, def)) return false;
  return true;
}

// ---------------------------------------------------------------- the module's part

export function installCreepingBarrage(r: RuleBuilder) {
  r.event({ type: CREEP_TIMING_EVENT, apply() {} });
  r.event({ type: CREEP_PREGAME_EVENT, apply() {} });
  r.event({ type: CREEP_LIFT_EVENT, apply() {} });

  // E12.71: "Prior to all setup", with the Pre-Registered hexes.
  r.setup({
    id: 'asl.creeping.ask',
    priority: 500,
    run(ctx) {
      if (ctx.state.phase !== 'setup') return;
      const sides = [...new Set(creepingBatteries(ctx).map((d) => d.side))];
      for (const side of sides.reverse()) ctx.pushDecision({ kind: CREEP_RECORD_DECISION, owner: side, deadlineClass: 'turn', data: { phase: 'setup', batteries: creepingBatteries(ctx, side).map((d) => d.id) } });
    },
  });
  r.action<CreepRecordAction>({
    type: CREEP_RECORD_ACTION,
    decisionKinds: [CREEP_RECORD_DECISION],
    legal(env, d) {
      const records: Record<string, CreepRecord> = {};
      for (const def of creepingBatteries(env, d.owner)) {
        const rec = defaultCreepRecord(env, def);
        if (rec) records[def.id] = rec;
      }
      return [{ type: CREEP_RECORD_ACTION, records }];
    },
    validate(env, a, d) {
      for (const def of creepingBatteries(env, d.owner)) {
        const why = creepRecordIllegal(env, def, a.records[def.id]);
        if (why) return why;
      }
      for (const id of Object.keys(a.records)) if (!creepingBatteries(env, d.owner).some((b) => b.id === id)) return 'Not one of your Creeping Barrages (ASLRB E12.7)';
      return null;
    },
    resolve(ctx, a, d: Decision) {
      for (const def of creepingBatteries(ctx, d.owner)) {
        const rec = a.records[def.id]!;
        const g = grainTo(ctx, rec.hex, rec.aim)!;
        save(ctx, def.id, { ...batteryState(ctx, def.id), creeping: { hex: rec.hex, grain: [rec.grain[0], rec.grain[1]], steps: g.steps, length: g.length, mode: rec.mode, turns: rec.turns } });
      }
      ctx.popDecision(d.id);
      if (ctx.state.decisions.length === 0) ctx.proc<GameBeginFn>(GAME_BEGIN)(ctx);
    },
  });

  // E12.72: after both sides have set up, before the first RPh.
  r.procedure<(c: Ctx) => void>('sk1.scenario.begin', (next) => (ctx) => {
    if (!runPreGame(ctx)) return;
    next?.(ctx);
  });

  // E12.73, E12.731: at the start of each friendly PFPh, and each DFPh in which he is the DEFENDER.
  r.on<{ phase: string }>({
    id: 'asl.creeping.phase',
    event: 'turn.phaseStarted',
    handler(ctx, ev) {
      const phase = ev.payload.phase;
      if (phase !== 'PFPh' && phase !== 'DFPh') return;
      for (const def of creepingBatteries(ctx, phaseOwner(ctx))) if (!creepPhase(ctx, def, phase)) return;
    },
  });

  r.action<CreepCorrectAction>({
    type: CREEP_CORRECT_ACTION,
    decisionKinds: [CREEP_CORRECT_DECISION],
    legal: (env, d) => {
      const id = String(d.data?.['battery']);
      return (creepingOf(env, id)?.pending?.candidates ?? []).map((hex) => ({ type: CREEP_CORRECT_ACTION, battery: id, hex }));
    },
    validate: (env, a, d) => (a.battery !== d.data?.['battery'] || !(creepingOf(env, a.battery)?.pending?.candidates ?? []).includes(a.hex) ? 'Two hexes along the Creeping Barrage Hex Grain, closer to the Aiming Hex (ASLRB E12.74)' : null),
    resolve(ctx, a, d: Decision) {
      const def = obaBattery(ctx, a.battery)!;
      const pending = creepingOf(ctx, a.battery)!.pending!;
      ctx.popDecision(d.id);
      saveCreep(ctx, a.battery, {}, ['pending']);
      correctTo(ctx, def, a.hex);
      resolveStep(ctx, def, pending.phase, pending.preGame);
      if (ctx.state.result) return;
      if (pending.preGame) {
        const c = creepingOf(ctx, a.battery)!;
        // A pre-Game Turn's PFPh: its DFPh follows (the loop resumes from the record).
        if (pending.phase === 'DFPh' && (c.preDone ?? 0) < pending.preGame) saveCreep(ctx, a.battery, { preDone: pending.preGame });
        if (pending.phase === 'PFPh') {
          ctx.emit(CREEP_PREGAME_EVENT, { battery: def.id, side: def.side, turn: pending.preGame, phase: 'DFPh' });
          if (!creepPhase(ctx, def, 'DFPh', pending.preGame)) return;
        }
        if (ctx.state.decisions.length) return;
        ctx.proc<(c: Ctx) => void>('sk1.scenario.begin')(ctx);
      }
    },
  });
  // A choice left to the clock: the hex nearest the Aiming Hex (then the first by id).
  r.autoResolver({
    id: 'asl.creeping.correct-timeout',
    decisionKind: CREEP_CORRECT_DECISION,
    resolve: (env, d, reason) => {
      if (reason !== 'timeout') return null;
      const id = String(d.data?.['battery']);
      const c = creepingOf(env, id);
      const hex = c?.pending?.candidates.slice().sort()[0];
      return hex ? { type: CREEP_CORRECT_ACTION, battery: id, hex } : null;
    },
  });
  r.autoResolver({
    id: 'asl.creeping.record-timeout',
    decisionKind: CREEP_RECORD_DECISION,
    resolve: (env, d, reason) => {
      if (reason !== 'timeout') return null;
      const records: Record<string, CreepRecord> = {};
      for (const def of creepingBatteries(env, d.owner)) {
        const rec = defaultCreepRecord(env, def);
        if (rec) records[def.id] = rec;
      }
      return { type: CREEP_RECORD_ACTION, records };
    },
  });
}
