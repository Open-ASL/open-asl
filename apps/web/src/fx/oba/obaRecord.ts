import type { HexId, QueryEnv } from '@asl/engine';
import { creepPath, creepRecordIllegal, dirBetween, grainParallelTo, grainTo, isBarrageGrain, preRegIllegal, statics, type BarrageGrain, type CreepRecord, type ObaBatteryDef, type PreRegBarrage } from '@asl/rules';
import { t } from '../../i18n';

/*
 * The records made before setup on the map (ASLRB C1.73, E12.2, E12.71): which hexes a click adds or takes away, and why a
 * click is refused. The composer shows the reason; the rules' own checks (`preRegIllegal`, `creepRecordIllegal`) decide.
 */

const cubeOf = (env: QueryEnv, hex: HexId) => statics(env).map.hex(hex)?.cube;

/** The direction (0-5) from a hex to an adjacent one, or null when they are not adjacent. */
export function dirTo(env: QueryEnv, from: HexId, to: HexId): number | null {
  const a = cubeOf(env, from);
  const b = cubeOf(env, to);
  return a && b ? dirBetween(a, b) : null;
}

/** The hex adjacent to `hex` in direction `d`, if it is on the map. */
export function neighbourAt(env: QueryEnv, hex: HexId, d: number): HexId | null {
  const c = cubeOf(env, hex);
  if (!c) return null;
  const dirs = [
    { q: 1, r: -1, s: 0 },
    { q: 1, r: 0, s: -1 },
    { q: 0, r: 1, s: -1 },
    { q: -1, r: 1, s: 0 },
    { q: -1, r: 0, s: 1 },
    { q: 0, r: -1, s: 1 },
  ];
  const v = dirs[d]!;
  const at = { q: c.q + v.q, r: c.r + v.r, s: c.s + v.s };
  for (const h of statics(env).map.hexes()) if (h.cube.q === at.q && h.cube.r === at.r) return h.id;
  return null;
}

/** The Barrage hexes picked around each Pre-Registered hex, by battery (E12.2): up to two directions each. */
export type BarragePicks = Record<string, Record<HexId, number[]>>;

/** The Barrage options as the action records them: only a hex with both of its hexes picked. */
export function barrageOf(picks: BarragePicks): PreRegBarrage {
  const out: PreRegBarrage = {};
  for (const [id, rec] of Object.entries(picks)) {
    const done = Object.entries(rec).filter(([, d]) => d.length === 2);
    if (done.length) out[id] = Object.fromEntries(done.map(([h, d]) => [h, [d[0]!, d[1]!] as BarrageGrain]));
  }
  return out;
}

/**
 * A click on the map while a Pre-Registered hex's Barrage hexes are being picked (E12.2): a hex adjacent to it is added (or
 * taken off when already picked); two that are adjacent to each other are refused, as is a third.
 */
export function barrageClick(env: QueryEnv, picks: BarragePicks, battery: string, hex: HexId, clicked: HexId): { picks: BarragePicks; why: string | null } {
  const cur = picks[battery]?.[hex] ?? [];
  const d = dirTo(env, hex, clicked);
  if (d === null) return { picks, why: t('screen.obaPreReg.barrageNotAdjacent') };
  const next = cur.includes(d) ? cur.filter((x) => x !== d) : [...cur, d];
  if (next.length > 2) return { picks, why: t('screen.obaPreReg.barrageTwo') };
  if (next.length === 2 && !isBarrageGrain(next)) return { picks, why: t('screen.obaPreReg.barrageAdjacentPair') };
  return { picks: { ...picks, [battery]: { ...(picks[battery] ?? {}), [hex]: next } }, why: null };
}

/** Why the recording as it stands may not be made (C1.73, E12.2): the rules' reason, or a Barrage hex left half picked. */
export function preRegRecordIllegal(env: QueryEnv, side: string, hexes: Record<string, HexId[]>, picks: BarragePicks): string | null {
  for (const rec of Object.values(picks)) for (const d of Object.values(rec)) if (d.length === 1) return t('screen.obaPreReg.barrageHalf');
  // A Barrage option recorded for a hex no longer chosen is dropped with it.
  const kept: BarragePicks = Object.fromEntries(Object.entries(picks).map(([id, rec]) => [id, Object.fromEntries(Object.entries(rec).filter(([h]) => (hexes[id] ?? []).includes(h)))]));
  return preRegIllegal(env, side, hexes, barrageOf(kept));
}

/** The Barrage hexes picked around the recorded hexes, to ring on the map. */
export function barrageHexesPicked(env: QueryEnv, picks: BarragePicks): HexId[] {
  return Object.values(picks).flatMap((rec) => Object.entries(rec).flatMap(([h, ds]) => ds.flatMap((d) => neighbourAt(env, h, d) ?? [])));
}

// ---------------------------------------------------------------- the Creeping Barrage record (E12.71)

/** What a map click sets in the Creeping Barrage record. */
export type CreepPickMode = 'hex' | 'grain' | 'aim';

const OPPOSITE: Record<string, 'N' | 'E' | 'S' | 'W'> = { N: 'S', S: 'N', E: 'W', W: 'E' };

/** The nearest Aiming Hex on the opposite edge along a Hex Grain of `hex` (E12.71), or null. */
export function nearestAim(env: QueryEnv, def: ObaBatteryDef, hex: HexId): HexId | null {
  const map = statics(env).map;
  const far = map.edge(OPPOSITE[def.creeping!.edge]!);
  let best: { aim: HexId; n: number } | null = null;
  for (const aim of far) {
    const g = grainTo(env, hex, aim);
    if (g && (!best || g.length < best.n)) best = { aim, n: g.length };
  }
  return best?.aim ?? null;
}

/** The hexes of the Creeping Barrage Hex Grain from the record's hex to its Aiming Hex. */
export function creepPathHexes(env: QueryEnv, rec: Pick<CreepRecord, 'hex' | 'aim'>): HexId[] {
  const g = grainTo(env, rec.hex, rec.aim);
  const c = cubeOf(env, rec.hex);
  if (!g || !c) return [];
  const cubes = creepPath(c, g.steps, g.length);
  const out: HexId[] = [];
  for (const h of statics(env).map.hexes()) if (cubes.some((x) => x.q === h.cube.q && x.r === h.cube.r)) out.push(h.id);
  return out;
}

/**
 * A click on the map for the Creeping Barrage record: its Pre-Registered hex (the Aiming Hex follows to the nearest one it
 * may have), one of its two Barrage hexes (`grainPick`: the directions picked so far), or its Aiming Hex.
 */
export function creepClick(env: QueryEnv, def: ObaBatteryDef, rec: CreepRecord, mode: CreepPickMode, grainPick: number[], hex: HexId): { rec: CreepRecord; grainPick: number[]; why: string | null } {
  if (mode === 'hex') {
    const aim = nearestAim(env, def, hex);
    if (!aim) return { rec, grainPick, why: t('screen.creepRecord.noAim') };
    return { rec: { ...rec, hex, aim }, grainPick, why: null };
  }
  if (mode === 'aim') {
    const next = { ...rec, aim: hex };
    const why = creepRecordIllegal(env, def, next);
    return why ? { rec, grainPick, why } : { rec: next, grainPick, why: null };
  }
  const d = dirTo(env, rec.hex, hex);
  if (d === null) return { rec, grainPick, why: t('screen.obaPreReg.barrageNotAdjacent') };
  const next = grainPick.includes(d) ? grainPick.filter((x) => x !== d) : [...grainPick, d].slice(-2);
  if (next.length < 2) return { rec, grainPick: next, why: null };
  const grain: BarrageGrain = [next[0]!, next[1]!];
  if (!isBarrageGrain(grain)) return { rec, grainPick, why: t('screen.obaPreReg.barrageAdjacentPair') };
  if (!grainParallelTo(env, grain, def.creeping!.edge)) return { rec, grainPick, why: t('screen.creepRecord.notParallel') };
  return { rec: { ...rec, grain }, grainPick: [], why: null };
}
