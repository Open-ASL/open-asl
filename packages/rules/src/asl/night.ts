import type { Ctx, Cube, HexId, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { hexOfLoc, locOf, parseLoc, type LocId } from '../common/location';
import { defOf, isPersonnelDef, isVehicleDef, otherSide, statics } from '../common/pieces';
import type { FireAttackCtx } from '../sk1/fire';
import { inMelee, setTags } from '../sk1/status';
import type { LosTrace } from '../sk1/terrain';
import { ACQ_CLEAR, acqClearOf, isHidden } from '../sk2/status';
import type { ShotCtx } from '../sk2/ordnance';
import { interiorBuildingHex } from './levels';
import { batteryState, obaBatteries, obaStamp } from './oba';
import { cubeDist, ffeArea, isSmokeType } from './obaMission';
import { installIr } from './ir';

declare module '@asl/engine' {
  interface QueryCatalog {
    /** E1.81: whether every firer of the attack sees its target Location only as a Gunflash beyond its NVR (vs a concealed target). */
    'fire.seenAsGunflash': { ctx: { attack: FireAttackCtx }; value: boolean };
  }
}

/*
 * ASLRB E1 at its minimum: what Illumination by IR (E1.9-E1.933) and an IR-capable mortar (C8.7) need of night. Night is in
 * effect only when a SSR cites it with its Base NVR (E1.1): the `night` SSR module, `{ baseNvr }`.
 *
 * - E1.1, E1.101, E1.13: a Location farther from the viewing unit's hex than the NVR (counted in hexes to the viewed hex,
 *   inclusive of it only) is out of its LOS, unless Illuminated (E1.9) or marked by a Gunflash (E1.8). NVR 0: only its own
 *   Location. The NVR of a unit in an Illuminated Location is limited to Illuminated Locations and Gunflashes (E1.101), but
 *   an ADJACENT Location is not affected (Q&A to E1.101). A SR is seen by Observers regardless of NVR (E1.87): their LOS
 *   checks to a SR/FFE Blast Height pass `ignoreNvr`.
 * - E1.8: every unit that fires reveals its Location to any unit with a LOS to it, regardless of NVR: the firing Locations
 *   are recorded as Gunflashes. First/Final Fire's (fired in the MPh or DFPh) stay until the end of the AFPh, the others
 *   until the end of the Player Turn (the fire counters' own removal). E1.82: a Melee Location; E1.87: every hex of a HE
 *   FFE's Blast Area (both judged as they stand). E1.89: no radio, phone or Spotting use makes one.
 * - E1.81: fire at a Gunflash beyond the firer's NVR is treated as vs a concealed target: Area Fire halving once (A12.15)
 *   on the IFT (`fire.seenAsGunflash`), Case K's +2 for ordnance (C6.2).
 * - E1.74: Target Acquisition DRM are NA at night unless the target is Illuminated, and every acquisition is removed as the
 *   Illumination ends (at the end of each Player Turn: an IR's removal; no Blaze or Flame illuminates yet).
 * - E1.91: no IR is fired until a friendly unit able to fire it (or its Observer) has a LOS to an enemy unit, or a Gunflash
 *   is placed due to an enemy FFE or an attack vs an enemy unit; once any IR is fired, both sides are free.
 * - E1.923, E1.933: an IR Illuminates every non-subterranean, non-Interior Building Location within six hexes of it (even
 *   placed offboard), until the end of the Player Turn.
 */

export const NIGHT_MODULE = 'night';
export const NIGHT_EXT = 'asl.night';
/** E1.933: an IR Illuminates within six hexes. */
export const IR_RANGE = 6;

export interface NightParams {
  /** E1.1: the scenario's Base NVR. */
  baseNvr: number;
}

/** One Illumination source (an IR, E1.933): where it lies (cube; `hex` when onboard), who fired it. */
export interface IllumRecord {
  at: Cube;
  hex?: HexId;
  side: SideId;
}

/** A Gunflash Location (E1.8): `keep` 'afph' for First/Final Fire (removed at the AFPh's end), 'turn' otherwise. */
export interface GunflashRecord {
  loc: LocId;
  side: SideId;
  keep: 'afph' | 'turn';
}

export interface NightExt {
  illum?: IllumRecord[];
  flash?: GunflashRecord[];
  /** E1.91: a Starshell/IR has been fired: both sides are free to fire either. */
  irFree?: true;
  /** E1.91: the sides for which a Gunflash due to an enemy FFE or an attack vs an enemy unit has been placed. */
  trigger?: SideId[];
  /** The phase (`obaStamp`) of each side's first attack in it: an IR mortar fires only at the start of its phase. */
  firedAt?: Partial<Record<SideId, string>>;
  /** The phase in which each mortar last tried to fire an IR (one attempt each phase). */
  irTried?: Record<PieceId, string>;
  /** E1.931: the mortars that fired an IR this Player Turn: No Fire until it ends. */
  noFire?: PieceId[];
}

const paramsCache = new WeakMap<object, NightParams | null>();
/** The night SSR's parameters, or null in a day scenario. */
export function nightParams(env: QueryEnv): NightParams | null {
  const sc = statics(env).scenario;
  if (paramsCache.has(sc)) return paramsCache.get(sc)!;
  const s = sc.ssr.find((r) => r.module === NIGHT_MODULE);
  const p = s ? { baseNvr: Math.max(0, Number((s.params as { baseNvr?: number } | undefined)?.baseNvr ?? 0)) } : null;
  paramsCache.set(sc, p);
  return p;
}
export const isNight = (env: QueryEnv): boolean => nightParams(env) !== null;
export const nightExt = (env: QueryEnv): NightExt => (env.state.ext[NIGHT_EXT] as NightExt | undefined) ?? {};
/** E1.1: the NVR of a unit in `from` (the Base NVR: no vehicle or snow modifies it yet). */
export const nvrAt = (env: QueryEnv, _from: LocId): number => nightParams(env)?.baseNvr ?? Infinity;

const cubeOf = (env: QueryEnv, hex: HexId): Cube | undefined => statics(env).map.hex(hex)?.cube;

/** E1.923, E1.933: whether a Location is Illuminated (never a subterranean or Interior Building Location). */
export function illuminated(env: QueryEnv, loc: LocId): boolean {
  const ill = nightExt(env).illum;
  if (!ill?.length) return false;
  const { hex, sub } = parseLoc(loc);
  if (sub === 'cave') return false;
  const c = cubeOf(env, hex);
  if (!c || interiorBuildingHex(env, hex)) return false;
  return ill.some((i) => cubeDist(i.at, c) <= IR_RANGE);
}

/** The onboard hexes an IR at `at` Illuminates (for the screens; the Location rule is `illuminated`). */
export function illumHexes(env: QueryEnv, at: Cube): HexId[] {
  return [...statics(env).map.hexes()]
    .filter((h) => cubeDist(h.cube, at) <= IR_RANGE && !interiorBuildingHex(env, h.id))
    .map((h) => h.id)
    .sort();
}

const ffeFlashCache = new WeakMap<object, Set<HexId>>();
/** E1.87: the hexes of every HE FFE's Blast Area (Harassing Fire and Barrage are HE too; never SMOKE/WP). */
function ffeFlashHexes(env: QueryEnv): Set<HexId> {
  const key = env.state.ext['asl.oba'] as object | undefined;
  if (!key) return new Set();
  const hit = ffeFlashCache.get(key);
  if (hit) return hit;
  const out = new Set<HexId>();
  for (const def of obaBatteries(env)) {
    const f = batteryState(env, def.id).ffe;
    if (f && !isSmokeType(f.type)) for (const h of ffeArea(env, f)) out.add(h);
  }
  ffeFlashCache.set(key, out);
  return out;
}

/** E1.8, E1.82, E1.87: whether a Location is marked by a Gunflash. */
export function gunflashAt(env: QueryEnv, loc: LocId): boolean {
  if ((nightExt(env).flash ?? []).some((f) => f.loc === loc)) return true;
  if (ffeFlashHexes(env).has(hexOfLoc(loc))) return true;
  return inMelee(env, loc);
}

/**
 * E1.1, E1.101: whether a unit in `from` sees `to` by night rules alone (its LOS otherwise clear): within its NVR (an
 * Illuminated viewer: only ADJACENT ones, Q&A to E1.101), or `to` Illuminated, or `withFlash` and `to` a Gunflash.
 */
export function withinSight(env: QueryEnv, from: LocId, to: LocId, withFlash = true): boolean {
  const p = nightParams(env);
  if (!p) return true;
  const a = hexOfLoc(from);
  const b = hexOfLoc(to);
  if (a === b) return true;
  const d = statics(env).map.distance(a, b);
  const nvr = nvrAt(env, from);
  const lit = illuminated(env, from);
  if (lit ? d <= 1 && nvr >= 1 : d <= nvr) return true;
  if (illuminated(env, to)) return true;
  return withFlash && gunflashAt(env, to);
}

/** E1.81: an attack whose every firer sees the target Location only as a Gunflash. */
export function seenAsGunflashOnly(env: QueryEnv, attack: FireAttackCtx): boolean {
  if (!isNight(env) || attack.parts.length === 0) return false;
  return attack.parts.every((p) => {
    const firer = env.state.pieces[p.firer];
    const from = (firer && locOf(env.state, firer)) ?? p.hex;
    return !withinSight(env, from, attack.target, false);
  });
}

/** E1.81 for ordnance: the target Location beyond the firer's NVR and seen only as a Gunflash. */
function shotSeenAsGunflashOnly(env: QueryEnv, sc: ShotCtx): boolean {
  if (!isNight(env)) return false;
  const firer = env.state.pieces[sc.firer];
  const from = (firer && locOf(env.state, firer)) ?? sc.hex;
  return !withinSight(env, from, sc.target, false);
}

/** The pieces that are units (Personnel and vehicles), onboard, of `side`. */
function unitsOf(env: QueryEnv, side: SideId): Piece[] {
  return Object.values(env.state.pieces).filter((p) => {
    if (p.side !== side || p.loc.kind !== 'hex') return false;
    const d = defOf(env, p);
    return isPersonnelDef(d) || isVehicleDef(d);
  });
}

const losClear = (env: QueryEnv, from: LocId, to: LocId): boolean =>
  from === to || env.query('los.trace', { from, to }, { clear: true, hindrance: 0, parts: [] } as LosTrace).clear;

/** Whether a unit in `from` has a LOS (by night rules) to an enemy unit of `side`'s enemy. */
export function seesEnemyUnit(env: QueryEnv, side: SideId, from: LocId): boolean {
  const enemy = otherSide(env.state, side);
  if (!enemy) return false;
  return unitsOf(env, enemy).some((u) => {
    const loc = locOf(env.state, u);
    return !!loc && !isHidden(u) && losClear(env, from, loc);
  });
}

/** E1.91: why `side` may not fire a Starshell/IR yet from `from` (its firer's, or the Observer's, Location), or null. */
export function irUseIllegal(env: QueryEnv, side: SideId, from: LocId | null): string | null {
  if (!isNight(env)) return 'IR is fired only at night (ASLRB E1.93)';
  const ext = nightExt(env);
  if (ext.irFree || ext.trigger?.includes(side)) return null;
  if (from && seesEnemyUnit(env, side, from)) return null;
  return 'No Starshell/IR may be fired until its firer has a LOS to an enemy unit, or a Gunflash is placed due to an enemy FFE or an attack vs an enemy unit (ASLRB E1.91)';
}

// ---------------------------------------------------------------- recording

function setExt(ctx: Ctx, next: NightExt) {
  ctx.emit('asl.night.state', { ext: next });
}

/** E1.8: Gunflashes placed at `locs` by `side`'s fire now. */
export function addGunflash(ctx: Ctx, side: SideId, locs: LocId[], why: 'fire' | 'ir' | 'malf') {
  if (!isNight(ctx) || locs.length === 0) return;
  const ext = nightExt(ctx);
  const keep: GunflashRecord['keep'] = ctx.state.phase === 'MPh' || ctx.state.phase === 'DFPh' ? 'afph' : 'turn';
  const flash = [...(ext.flash ?? [])];
  const added: LocId[] = [];
  for (const loc of [...new Set(locs)].sort()) {
    const i = flash.findIndex((f) => f.loc === loc);
    // A First/Final Fire Gunflash stays to the AFPh's end even if Prep Fire marked it earlier.
    if (i >= 0) {
      if (keep === 'afph' && flash[i]!.keep === 'turn') continue;
      flash[i] = { loc, side, keep };
    } else {
      flash.push({ loc, side, keep });
      added.push(loc);
    }
  }
  // E1.91: an attack vs an enemy unit places a Gunflash: either side may answer it with IR.
  const trigger = why === 'fire' ? [...new Set([...(ext.trigger ?? []), side, otherSide(ctx.state, side)!])].sort() : ext.trigger;
  setExt(ctx, { ...ext, flash, ...(trigger?.length ? { trigger } : {}) });
  if (added.length) ctx.emit('asl.night.gunflash', { side, locs: added, why });
}

export function addIllum(ctx: Ctx, rec: IllumRecord) {
  const ext = nightExt(ctx);
  setExt(ctx, { ...ext, illum: [...(ext.illum ?? []), rec], irFree: true });
}

export function noteIrTried(ctx: Ctx, weapon: PieceId) {
  const ext = nightExt(ctx);
  setExt(ctx, { ...ext, irTried: { ...(ext.irTried ?? {}), [weapon]: obaStamp(ctx) } });
}

/** E1.931: a mortar that fired an IR is covered with a No Fire counter for the rest of the Player Turn. */
export function noteIrNoFire(ctx: Ctx, weapon: PieceId) {
  const ext = nightExt(ctx);
  setExt(ctx, { ...ext, noFire: [...new Set([...(ext.noFire ?? []), weapon])] });
}

/** Whether `side` has made an attack in the current phase (an IR mortar fires only at its start). */
export const irPhaseStarted = (env: QueryEnv, side: SideId): boolean => nightExt(env).firedAt?.[side] === obaStamp(env);

const FIRE_EVENTS = ['sk1.fire.attack', 'sk1.fire.noLos', 'sk1.fire.noDr', 'sk2.ordnance.shot', 'sk2.ordnance.noLos'];

export const aslNightModule: RuleModule = {
  id: 'asl.night',
  ref: 'ASLRB E1.1-E1.101, E1.13, E1.7-E1.91',
  summary: 'Night (by SSR): the Night Visibility Range, Gunflashes and Illumination, as IR needs them.',
  requires: ['sk1.fire', 'sk2.ordnance'],
  install(r) {
    r.event<{ ext: NightExt }>({
      type: 'asl.night.state',
      apply(d, p) {
        d.ext[NIGHT_EXT] = p.ext;
      },
    });
    for (const type of ['asl.night.gunflash', 'asl.night.cleared']) r.event({ type, apply() {} });
    // E1.93, C8.7: IR fired by OBA and onboard mortars.
    installIr(r);

    // E1.1, E1.101: beyond the NVR is out of LOS, unless Illuminated or a Gunflash.
    r.contribute({
      id: 'asl.night.nvr',
      query: 'los.trace',
      ref: 'ASLRB E1.1, E1.101',
      layer: 960,
      apply(v, { from, to, ignoreNvr }, env) {
        if (!v.clear || ignoreNvr || !nightParams(env)) return v;
        if (withinSight(env, from, to)) return v;
        return { ...v, clear: false, hindrance: 0, parts: [], blockedBy: `beyond the Night Visibility Range of ${nvrAt(env, from)} (ASLRB E1.1)` };
      },
    });
    // E1.81: fire at a Gunflash beyond NVR is vs a concealed target.
    r.contribute({ id: 'asl.night.gunflash-area', query: 'fire.seenAsGunflash', ref: 'ASLRB E1.81', apply: (v, { attack }, env) => v || seenAsGunflashOnly(env, attack) });
    r.suppress<'ordnance.thDrm'>({ id: 'asl.night.gunflash-k-once', query: 'ordnance.thDrm', target: 'sk4.th.concealed-target', ref: 'ASLRB E1.81', when: (sc, env) => shotSeenAsGunflashOnly(env, sc) });
    r.contribute({
      id: 'asl.night.gunflash-k',
      query: 'ordnance.thDrm',
      ref: 'ASLRB E1.81, C6.2',
      label: '+2 a Gunflash beyond NVR: a concealed target',
      when: (sc, env) => shotSeenAsGunflashOnly(env, sc),
      apply: (v) => v + 2,
    });
    // E1.74: Target Acquisition DRM NA unless the target is Illuminated.
    r.suppress<'ordnance.thDrm'>({ id: 'asl.night.no-acquisition', query: 'ordnance.thDrm', target: 'sk2.th.acquired', ref: 'ASLRB E1.74', when: (sc, env) => isNight(env) && !illuminated(env, sc.target) });

    // E1.8: the firing Locations of every attack (or shot) are Gunflashes; the side's first attack of the phase recorded.
    for (const event of FIRE_EVENTS)
      r.on<Record<string, unknown>>({
        id: `asl.night.flash.${event}`,
        event,
        handler(ctx, ev) {
          if (!isNight(ctx)) return;
          const p = ev.payload;
          const pieces: PieceId[] = event.startsWith('sk2') ? [String(p['firer'] ?? '')] : (((p['attack'] as { parts?: PieceId[] } | undefined)?.parts ?? []) as PieceId[]);
          const firers = pieces.map((id) => ctx.state.pieces[id]).filter((x): x is Piece => !!x);
          if (!firers.length) return;
          const side = firers[0]!.side;
          const ext = nightExt(ctx);
          if (ext.firedAt?.[side] !== obaStamp(ctx)) setExt(ctx, { ...ext, firedAt: { ...(ext.firedAt ?? {}), [side]: obaStamp(ctx) } });
          const from = event.startsWith('sk2') ? firers.map((f) => locOf(ctx.state, f)).filter((x): x is LocId => !!x) : ((p['from'] as LocId[] | undefined) ?? []);
          addGunflash(ctx, side, from, 'fire');
        },
      });
    // E1.91: a Gunflash due to an enemy (HE) FFE frees the other side's IR.
    r.on<{ battery?: string; type?: string }>({
      id: 'asl.night.ffeTrigger',
      event: 'asl.oba.ffeFire',
      handler(ctx, ev) {
        if (!isNight(ctx)) return;
        const def = obaBatteries(ctx).find((b) => b.id === ev.payload.battery);
        const f = def ? batteryState(ctx, def.id).ffe : undefined;
        if (!def || (f && isSmokeType(f.type))) return;
        const other = otherSide(ctx.state, def.side);
        const ext = nightExt(ctx);
        if (!other || ext.trigger?.includes(other)) return;
        setExt(ctx, { ...ext, trigger: [...(ext.trigger ?? []), other].sort() });
      },
    });
    // E1.8: First/Final Fire Gunflashes stay until the end of the AFPh.
    r.on<{ phase: string }>({
      id: 'asl.night.afphEnd',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase !== 'AFPh' || !isNight(ctx)) return;
        const ext = nightExt(ctx);
        const gone = (ext.flash ?? []).filter((f) => f.keep === 'afph');
        if (!gone.length) return;
        setExt(ctx, { ...ext, flash: (ext.flash ?? []).filter((f) => f.keep !== 'afph') });
        ctx.emit('asl.night.cleared', { what: 'gunflash', locs: gone.map((f) => f.loc).sort() });
      },
    });
    // E1.8, E1.923, E1.74: as the next Player Turn begins, the Gunflashes, the IR and every acquisition come off.
    r.on({
      id: 'asl.night.turnEnd',
      event: 'turn.playerTurn',
      handler(ctx) {
        if (!isNight(ctx)) return;
        const ext = nightExt(ctx);
        const locs = (ext.flash ?? []).map((f) => f.loc).sort();
        const illum = ext.illum ?? [];
        if (locs.length || illum.length || ext.firedAt || ext.irTried || ext.noFire) {
          const next: NightExt = { ...ext };
          delete next.noFire;
          delete next.flash;
          delete next.illum;
          delete next.firedAt;
          delete next.irTried;
          setExt(ctx, next);
          ctx.emit('asl.night.cleared', { what: 'turn', locs, illum: illum.map((i) => i.hex ?? null) });
        }
        for (const p of Object.values(ctx.state.pieces).sort((a, b) => (a.id < b.id ? -1 : 1))) if (Object.keys(acqClearOf(p)).length) setTags(ctx, p.id, ACQ_CLEAR);
      },
    });
  },
};
