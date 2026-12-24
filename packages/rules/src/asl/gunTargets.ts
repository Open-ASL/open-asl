import type { Ctx, Piece, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { byId, defOf, otherSide, personnelAt, statics, swHeldBy } from '../common/pieces';
import { hexOfLoc, locOf, type LocId } from '../common/location';
import type { IftResult } from '../common/statics';
import { FP, type ApplyResultFn, type FireAttackCtx } from '../sk1/fire';
import { isVisibleTo } from '../sk1/known';
import { P as MP, type CasualtyFn, type RandomSelectFn } from '../sk1/morale';
import { T, gun, isDismantled, isGoodOrder, mmc, pieceOf, setTags } from '../sk1/status';
import { isSmokeAmmo } from '../sk2/ammo';
import { emplacementDrm } from '../sk2/guns';
import { OP, chartThOutcome, toHitNumber, type GunHitFn, type HitWithoutDrFn, type ResolveHitFn, type ShotCtx } from '../sk2/ordnance';
import { T2, isEmplaced, isHidden } from '../sk2/status';
import { isPillboxLoc } from './fortifications';

/*
 * Guns as targets, as full ASL reads them (ASLRB C11–C11.6), beyond the Starter Kit's SK4 6.3, 6.6 and 6.7.
 *
 * - **To Hit (C11.2, C6.7)**: each target has its own To Hit number — "There can possibly be different To Hit Numbers for
 *   units in the same hex" (C11.2 2nd EX: an entrenched squad +2, a non-Emplaced Gun +1 [Target Size], an Emplaced Gun +3
 *   [Target Size and Emplacement]). A Gun and its manning Infantry are one target with the Gun's Target Size ("whenever a Gun
 *   is targeted by ordnance", Q&A [K33] to C6.7 & C11.2), plus on the Infantry Target Type the +2 Emplacement TEM of an
 *   Emplaced Gun's crew (never on top of a better TEM; never a squad's or HS's). The shot takes the lowest; the targets whose
 *   own number the DR misses are not hit (as `asl/entrenchments.ts` does for C3.32). None in a pillbox (B30.32: its TEM only).
 * - **Direct Hit (C11.4, C11.51, C11.52, C11.6)**: on a hit by ordnance (any but a MG; HEAT and AP-type on their HE
 *   Equivalency, C8.31), a bomb, OBA or a DC, the IFT Final DR *prior to any gunshield DRM* decides. A KIA# or K at that DR is
 *   shared by Random Selection among the targets at that DR, each Gun with its manning Infantry one target ("after any
 *   necessary Random Selection"; C11.4 EX: "depending upon Random Selection ... a Direct Hit vs ≥ 1 Gun"), ties as A.9. A
 *   Gun selected for a KIA is eliminated with its manning Infantry; for a K it is malfunctioned and its manning Infantry
 *   Casualty Reduced (all eliminated if AP/APCR/APDS/ATR was fired, note 5); a CH destroys both (not a DC's). Gunshields never
 *   modify a Direct Hit. A Gun not selected has taken a Near Miss: its crew takes the same DR with its gunshield DRM (C11.4 EX:
 *   "changing the 3MC to a 2MC"). The other units' selection is the same Random Selection (`MP.randomSelect` returns it). A
 *   Gun's DR includes its Emplacement TEM on the IFT (the Area Target Type, Indirect Fire, OBA, a Placed DC; not a Set DC,
 *   A23.71: no TEM). Even an unattended Gun checks (C11.4), but under Indirect Fire with Personnel in its Location it makes
 *   the A9.74 dr instead (note 3). A9.74 is never a Gun's survival dr against these attacks (A9.74 EXC).
 * - **Critical Hits (C3.74)**: the CH goes to one target by Random Selection, an unattended Gun included; with nothing else
 *   to affect no IFT DR is made (Q&A [K33] to C3.71 & C11.4).
 * - **Gunshields (C11.5)**: +1 against all Indirect Fire, wherever it comes from (C11.4; Q&A [K33] to C11.4 & C11.5); none
 *   against an attack from the Gun's own hex (Q&A [K33] to C11.5 & D7.15); none on a Direct Hit.
 * - **Emplacement (C11.3)**: lost when the manning Infantry voluntarily forfeits Wall Advantage (B9.322; a hidden Gun stays
 *   hidden, Q&A [K33-d] to A12.34, B9.324 & C11.3), never regained; a Gun may set up non-Emplaced (`sk2.guns`).
 *
 * OBA: a Fire For Effect resolved through `FP.applyResult` with `ordnance.indirect` is "Ordnance/Bomb/OBA" here; nothing in
 * the OBA rules needs to name Guns.
 *
 * A Gun in tow is aboard its vehicle (`asl/towing.ts`): "If in tow or being (un)hooked, a Gun can only be destroyed if its
 * vehicle is Eliminated" (C11.6 note 1, C10.1), so it never meets the Gun Destruction Table; the (un)hooking happens within
 * one action, so no attack falls while it is under way.
 *
 * Not here: RCL (C11.3, C12: no RCL counter yet); a crew possessing two Guns (Q&A to C11.1 & C11.4).
 */

export const GUN_DIRECT_HIT_EVENT = 'asl.gun.directHit';
export interface GunDirectHitEvent {
  gun: PieceId;
  unit?: PieceId;
  /** What the Gun Destruction Table gives: eliminated with its manning Infantry, or malfunctioned with them reduced. */
  result: 'elim' | 'malf';
  cause: 'KIA' | 'K' | 'CH';
  ap?: true;
  by: 'ordnance' | 'dc';
  dr?: number;
}
export const GUN_TH_MISSED_EVENT = 'asl.gun.thMissed';
export interface GunThMissedEvent {
  /**
   * Targets (units, or unattended Guns) whose own To Hit number the DR missed, with the DRM over the shot's they bring. A
   * concealed target the viewer cannot see has no id: its Target Size and Emplacement are told as they decided the shot (A12.2).
   */
  missed: { id?: PieceId; extra: number }[];
  final: number;
  th: number;
}
export const GUN_RANDOM_DESTRUCTION_EVENT = 'asl.gun.randomDestruction';
export interface GunRandomDestructionEvent {
  gun: PieceId;
  dr: number;
  column: number;
  result: 'KIA' | 'K' | 'none';
}
export const GUN_EMPLACEMENT_LOST_EVENT = 'asl.gun.emplacementLost';
export interface GunEmplacementLostEvent {
  gun: PieceId;
  unit: PieceId;
  reason: 'wa';
}

type DestroyClass = 'ordnance' | 'dc';

/** One attack's Gun resolution, read by the gunshield DRM and the Random Selection while it lasts. */
interface Firing {
  /** Units whose DRM is being read without their gunshield (the Direct Hit DR). */
  preShield: Set<PieceId>;
  /** Manning units of Guns that took a Direct Hit: no gunshield DRM for them. */
  directHit: Set<PieceId>;
  /** The Random Selection already made, per Final DR: the units that share that DR and those it selected. */
  forced: { label: string; members: Set<PieceId>; chosen: Set<PieceId> }[];
}
let firing: Firing | null = null;
/** Unattended Guns of the shot being resolved whose own To Hit number the DR missed. */
let thMissed: Set<PieceId> | null = null;

/** The Guns at `loc` of `side`, on the board (a dismantled Gun is carried as a SW, C9.2). */
export function gunsAt(env: QueryEnv, loc: LocId, side: string): Piece[] {
  return Object.values(env.state.pieces)
    .filter((p) => p.side === side && !!gun(env, p) && !isDismantled(p) && p.loc.kind !== 'eliminated' && locOf(env.state, p) === loc)
    .sort(byId);
}
const mannerOf = (g: Piece): PieceId | null => (g.loc.kind === 'held' ? g.loc.by : null);

/** Which column of the Gun Destruction Table an attack is on (C11.6): ordnance/bomb/OBA, a DC, or neither (A9.74 only). */
function destroyClass(env: QueryEnv, attack: FireAttackCtx): DestroyClass | null {
  if (attack.dc || attack.dcSet) return 'dc';
  if (!attack.ordnance) return null;
  // "A MG attacking alone ... may cause Gun Destruction only as per A9.74" (C11.52).
  const part = attack.parts[0];
  const d = part ? env.state.pieces[part.piece] && defOf(env, pieceOf(env, part.piece)) : null;
  if (d && (d as { type?: string }).type === 'MG') return null;
  return 'ordnance';
}
/** AP-type ammunition (C11.52, note 5): a K result eliminates the Gun. */
function apFired(env: QueryEnv, attack: FireAttackCtx): boolean {
  const ammo = attack.ordnance?.ammo;
  if (ammo === 'AP' || ammo === 'APCR' || ammo === 'APDS') return true;
  const part = attack.parts[0];
  const d = part && env.state.pieces[part.piece] ? (defOf(env, pieceOf(env, part.piece)) as { type?: string }) : null;
  return d?.type === 'ATR';
}

/** The Emplacement TEM an unattended Emplaced Gun has on the IFT (C11.2: "+2 TEM (once hit)"; not on top of a better TEM). */
function gunOwnDrm(env: QueryEnv, g: Piece, attack: FireAttackCtx): number {
  if (!isEmplaced(g) || attack.dcSet || isPillboxLoc(attack.target)) return 0;
  // On the Infantry Target Type the TEM went on the To Hit DR (C3.33, C11.2).
  if (attack.ordnance?.targetType === 'ITT' && !attack.ordnance.indirect) return 0;
  return Math.max(0, 2 - Math.max(0, env.query('hex.tem', { hex: attack.target }, 0)));
}

/** A target's DRM of its own for an IFT attack, without its gunshield (C11.4: "prior to any gunshield DRM"). */
function unitDrmNoShield(ctx: Ctx, attack: FireAttackCtx, unit: PieceId): number {
  const f = firing!;
  f.preShield.add(unit);
  try {
    return ctx.explain('fire.unitDrm', { attack, unit }, 0).value;
  } finally {
    f.preShield.delete(unit);
  }
}

function destroyGun(ctx: Ctx, g: PieceId, reason: string) {
  ctx.emit('sk2.gun.destroyed', { gun: g, reason });
  ctx.emit('piece.eliminated', { id: g, reason });
}
/** The manning Infantry eliminated with their Gun (C11.4: "destroyed along with its manning Infantry"). */
function eliminateManning(ctx: Ctx, unit: PieceId, reason: string) {
  const cr = ctx.proc<CasualtyFn>(MP.casualtyReduce);
  cr(ctx, unit, reason);
  if (ctx.state.pieces[unit] && ctx.state.pieces[unit]!.loc.kind !== 'eliminated') cr(ctx, unit, reason);
}

/** The Critical Hit's automatic destruction (C3.71, C11.4) of the Guns it reached: those manned by its targets, or the one alone there. */
function criticalHit(ctx: Ctx, attack: FireAttackCtx, guns: Piece[], finalDr?: number): Set<PieceId> {
  const handled = new Set<PieceId>();
  const people = attack.targets.filter((u) => ctx.state.pieces[u]?.loc.kind === 'hex');
  for (const g of guns) {
    const m = mannerOf(g);
    // An unattended Gun takes the CH only where nothing else could (C3.74: the other case is drawn by `chPool`).
    if (!m && people.length) continue;
    ctx.emit(GUN_DIRECT_HIT_EVENT, { gun: g.id, ...(m ? { unit: m } : {}), result: 'elim', cause: 'CH', by: 'ordnance' } satisfies GunDirectHitEvent);
    destroyGun(ctx, g.id, 'Critical Hit');
    if (m) {
      ctx.emit('sk1.fire.result', { unit: m, result: { kind: 'KIA' }, finalDr: finalDr ?? 0, critical: true });
      eliminateManning(ctx, m, 'Critical Hit');
      handled.add(m);
    }
  }
  return handled;
}

/**
 * The Gun Destruction Table on one attack's IFT DR (C11.4–C11.6). Returns the manning units it resolved itself (to be left
 * out of the IFT result); sets `firing.forced` and `firing.directHit` for the rest of the attack.
 */
function directHits(ctx: Ctx, cls: DestroyClass, attack: FireAttackCtx, column: number, baseFinal: number, guns: Piece[]): Set<PieceId> {
  const f = firing!;
  const tables = statics(ctx).tables;
  const handled = new Set<PieceId>();
  const people = attack.targets.filter((u) => ctx.state.pieces[u]?.loc.kind === 'hex').sort();
  const manning = new Map<PieceId, Piece[]>();
  for (const g of guns) {
    const m = mannerOf(g);
    if (m) manning.set(m, [...(manning.get(m) ?? []), g]);
  }
  // Note 3: under Indirect Fire with Personnel in the Location an unpossessed Gun makes the A9.74 dr (after the attack).
  const items = guns.filter((g) => mannerOf(g) || !(attack.ordnance?.indirect && people.length));
  const drOf = new Map<PieceId, number>();
  for (const g of items) {
    const m = mannerOf(g);
    drOf.set(g.id, m ? baseFinal + unitDrmNoShield(ctx, attack, m) : baseFinal + gunOwnDrm(ctx, g, attack));
  }
  const actual = new Map<PieceId, number>(people.map((u) => [u, baseFinal + ctx.explain('fire.unitDrm', { attack, unit: u }, 0).value]));
  const ap = cls === 'ordnance' && apFired(ctx, attack);
  // Crews of Guns that took a Near Miss whose gunshield moved them to another DR: plain targets at that DR.
  const nearMiss = new Set<PieceId>();
  // Lowest DR first: a gunshield only ever raises a crew's DR.
  for (const dr of [...new Set(drOf.values())].sort((a, b) => a - b)) {
    const res: IftResult = tables.ift(column, dr);
    const gunsHere = items.filter((g) => drOf.get(g.id) === dr);
    const shifted = (m: PieceId | null) => {
      if (m && actual.get(m) !== dr) nearMiss.add(m);
    };
    if (res.kind !== 'KIA' && res.kind !== 'K') {
      for (const g of gunsHere) shifted(mannerOf(g));
      continue;
    }
    // The other targets at this DR: units manning no Gun of this Location, and Near Miss crews whose gunshield brought them here.
    const others = people.filter((u) => (!manning.has(u) || nearMiss.has(u)) && actual.get(u) === dr);
    const label = res.kind === 'KIA' ? 'KIA result' : 'K result';
    const chosen = new Set(ctx.proc<RandomSelectFn>(MP.randomSelect)(ctx, [...others, ...gunsHere.map((g) => g.id)], res.kind === 'KIA' ? (res.n ?? 1) : 1, label, { ties: true }));
    const members = new Set(others);
    const picked = new Set(others.filter((u) => chosen.has(u)));
    for (const g of gunsHere) {
      const m = mannerOf(g);
      if (!chosen.has(g.id)) {
        // A Near Miss: the crew takes the DR with its gunshield; without one it shares this DR's result, unselected.
        if (m && actual.get(m) === dr) members.add(m);
        shifted(m);
        continue;
      }
      const elim = res.kind === 'KIA' || ap;
      ctx.emit(GUN_DIRECT_HIT_EVENT, { gun: g.id, ...(m ? { unit: m } : {}), result: elim ? 'elim' : 'malf', cause: res.kind, ...(ap && res.kind === 'K' ? { ap: true as const } : {}), by: cls, dr } satisfies GunDirectHitEvent);
      if (elim) destroyGun(ctx, g.id, `Direct Hit (${res.kind === 'KIA' ? 'KIA' : 'AP K'})`);
      else if (!g.tags[T.malf]) {
        setTags(ctx, g.id, { [T.malf]: true });
        ctx.emit('sk2.gun.malf', { gun: g.id, dr, removed: false });
      }
      if (!m || handled.has(m)) continue;
      if (res.kind === 'K' && ap) {
        // AP: "The Gun and any manning Infantry are destroyed by a CH/any K/KIA result" (C11.52).
        ctx.emit('sk1.fire.result', { unit: m, result: res, finalDr: dr });
        eliminateManning(ctx, m, 'Direct Hit (AP K)');
        handled.add(m);
        continue;
      }
      // The manning unit takes the KIA or K itself, at the DR without its gunshield (never on a Direct Hit).
      f.directHit.add(m);
      members.add(m);
      picked.add(m);
    }
    if (members.size) f.forced.push({ label, members, chosen: picked });
  }
  return handled;
}

/** Note 3 (C11.6): an unpossessed Gun in a Location with Personnel, after an Indirect Fire KIA there, checks as A9.74. */
function indirectRandomDestruction(ctx: Ctx, attack: FireAttackCtx, column: number, baseFinal: number, guns: Piece[]) {
  const tables = statics(ctx).tables;
  for (const g of guns) {
    const now = ctx.state.pieces[g.id];
    if (!now || now.loc.kind !== 'hex') continue;
    if (tables.ift(column, baseFinal + gunOwnDrm(ctx, now, attack)).kind !== 'KIA') continue;
    const dr = ctx.roll(`Random SW/Gun Destruction dr for ${g.id} (ASLRB A9.74, C11.6 note 3)`, 1).total;
    const r = tables.ift(column, dr).kind;
    const result = r === 'KIA' || r === 'K' ? r : 'none';
    ctx.emit(GUN_RANDOM_DESTRUCTION_EVENT, { gun: g.id, dr, column, result } satisfies GunRandomDestructionEvent);
    // "If the Final dr is a KIA, that SW/Gun is eliminated; if it is a K, that SW/Gun is malfunctioned (or eliminated if already malfunctioned ...)".
    if (r === 'KIA' || (r === 'K' && now.tags[T.malf])) destroyGun(ctx, g.id, 'Random SW/Gun Destruction (A9.74)');
    else if (r === 'K') {
      setTags(ctx, g.id, { [T.malf]: true });
      ctx.emit('sk2.gun.malf', { gun: g.id, dr, removed: false });
    }
  }
}

// ---------------------------------------------------------------- To Hit: each target its own number (C11.2, C6.7)

const SIZE_DRM: Record<string, number> = { verySmall: 2, small: 1, normal: 0, large: -1, veryLarge: -2 };
interface ThItem {
  id: PieceId;
  size: number;
  emplacement: number;
}
/** The targets of a shot with what a Gun brings to their To Hit DRM: a Gun's manning unit, an unattended Gun, other units 0. */
function thItems(env: QueryEnv, sc: ShotCtx): ThItem[] {
  if (sc.shot.targetType !== 'ITT' && sc.shot.targetType !== 'ATT') return [];
  const enemy = otherSide(env.state, sc.side);
  const loc = sc.target;
  const pb = isPillboxLoc(loc);
  const guns = gunsAt(env, loc, enemy);
  const sizeOf = (g: Piece) => (pb ? 0 : (SIZE_DRM[gun(env, g)!.targetSize] ?? 0));
  const units = sc.moving?.length ? sc.moving.map((u) => env.state.pieces[u]).filter((p): p is Piece => !!p && p.loc.kind === 'hex') : personnelAt(env, loc, enemy);
  const out: ThItem[] = [];
  for (const u of units) {
    const held = guns.filter((g) => mannerOf(g) === u.id);
    if (!held.length) {
      out.push({ id: u.id, size: 0, emplacement: 0 });
      continue;
    }
    // A Gun and its manning Infantry are one target (Q&A [K33] to C6.7 & C11.2); the +2 is the Emplaced Gun's crew's (C11.2).
    const emplacement = sc.shot.targetType === 'ITT' && !pb ? emplacementDrm(env, u.id) : 0;
    out.push({ id: u.id, size: Math.min(...held.map(sizeOf)), emplacement });
  }
  if (!sc.moving?.length) {
    for (const g of guns) {
      if (mannerOf(g)) continue;
      const emplacement = sc.shot.targetType === 'ITT' && !pb && isEmplaced(g) ? Math.max(0, 2 - Math.max(0, env.query('hex.tem', { hex: loc }, 0))) : 0;
      out.push({ id: g.id, size: sizeOf(g), emplacement });
    }
  }
  return out;
}
/** The target the shot's To Hit DRM is read for: the lowest Target Size and Emplacement DRM (C11.2 2nd EX). */
function lowest(items: ThItem[]): ThItem | null {
  if (!items.length) return null;
  return [...items].sort((a, b) => a.size + a.emplacement - (b.size + b.emplacement) || a.size - b.size)[0]!;
}

export const aslGunTargetsModule: RuleModule = {
  id: 'asl.gunTargets',
  ref: 'ASLRB C11.1-C11.6, C3.74, A9.74, A23.71',
  summary: 'Guns as targets: each target its own To Hit number, the Gun Destruction Table with Random Selection, gunshields vs Indirect Fire and in-hex attacks, Emplacement lost with Wall Advantage.',
  install(r) {
    r.event<GunDirectHitEvent>({ type: GUN_DIRECT_HIT_EVENT, apply() {} });
    r.event<GunThMissedEvent>({ type: GUN_TH_MISSED_EVENT, apply() {} });
    r.event<GunRandomDestructionEvent>({ type: GUN_RANDOM_DESTRUCTION_EVENT, apply() {} });
    r.event<GunEmplacementLostEvent>({ type: GUN_EMPLACEMENT_LOST_EVENT, apply() {} });

    // ------------------------------------------------------------ To Hit
    r.contribute({
      id: 'asl.gun.thDrm',
      query: 'ordnance.gunThDrm',
      ref: 'ASLRB C11.2, C6.7',
      apply(_v, { sc, part }, env) {
        const low = lowest(thItems(env, sc));
        if (!low) return 0;
        return part === 'targetSize' ? low.size : low.emplacement;
      },
    });
    // C3.74: a Critical Hit's provisions go to one target by Random Selection, an unattended Gun in the Location among them.
    r.procedure<ResolveHitFn>(OP.resolveHit, (next) => (ctx, sc, h, targets, results) => {
      if (!h.hit || !h.ch || (sc.shot.targetType !== 'ITT' && sc.shot.targetType !== 'ATT') || isSmokeAmmo(sc.ammo)) return next!(ctx, sc, h, targets, results);
      const enemy = otherSide(ctx.state, sc.side);
      const people = targets.filter((u) => ctx.state.pieces[u]?.loc.kind === 'hex');
      // Under Indirect Fire with Personnel there, an unpossessed Gun takes the A9.74 dr instead (C11.6 note 3).
      if (sc.def.type === 'MTR' && people.length) return next!(ctx, sc, h, targets, results);
      const alone = gunsAt(ctx, sc.shot.target, enemy).filter((g) => !mannerOf(g) && !thMissed?.has(g.id));
      if (!alone.length || (alone.length === 1 && !people.length)) return next!(ctx, sc, h, targets, results);
      const pool = [...people.filter((u) => !h.noCh?.includes(u)), ...alone.map((g) => g.id)];
      const pick = ctx.proc<RandomSelectFn>(MP.randomSelect)(ctx, pool, 1, 'Critical Hit')[0]!;
      if (alone.some((g) => g.id === pick)) {
        ctx.emit(GUN_DIRECT_HIT_EVENT, { gun: pick, result: 'elim', cause: 'CH', by: 'ordnance' } satisfies GunDirectHitEvent);
        destroyGun(ctx, pick, 'Critical Hit');
        // "Attacks on other units hit in that Location are resolved as if struck by a normal hit" (C3.74).
        return next!(ctx, sc, { ...h, ch: false }, targets, results);
      }
      return next!(ctx, sc, { ...h, noCh: people.filter((u) => u !== pick) }, targets, results);
    });

    // The targets whose own number the To Hit DR missed are not hit; those that are hit keep a Critical Hit only on their own
    // CH number (Infantry Target Type: a Final DR below half of it, C3.7).
    r.procedure<ResolveHitFn>(OP.resolveHit, (next) => (ctx, sc, h, targets, results) => {
      if (!h.hit || h.improbable) return next!(ctx, sc, h, targets, results);
      const items = thItems(ctx, sc);
      const low = lowest(items);
      if (!low || items.every((i) => i.size + i.emplacement === low.size + low.emplacement)) return next!(ctx, sc, h, targets, results);
      const thn = toHitNumber(ctx, sc);
      if (!thn) return next!(ctx, sc, h, targets, results);
      const base = low.size + low.emplacement;
      const missed: { id: PieceId; extra: number }[] = [];
      const noCh: PieceId[] = [...(h.noCh ?? [])];
      // Concealed units' number is two lower still (Case K, A12.13); those it already missed are not targets now.
      const caseK = new Set(ctx.query('ordnance.caseK', { sc, targets }, { present: false, units: [] }).units);
      for (const i of items) {
        if (!targets.includes(i.id) && !gun(ctx, pieceOf(ctx, i.id))) continue;
        const extra = i.size + i.emplacement - base;
        if (extra <= 0) continue;
        const final = h.original + h.drm + extra + (caseK.has(i.id) ? 2 : 0);
        const own = ctx.query('ordnance.thOutcome', { sc, original: h.original, final, th: thn.th, ch: thn.ch }, chartThOutcome(sc, h.original, final, thn.th, thn.ch));
        if (!own.hit) missed.push({ id: i.id, extra });
        else if (h.ch && !own.ch && !noCh.includes(i.id)) noCh.push(i.id);
      }
      if (!missed.length && noCh.length === (h.noCh?.length ?? 0)) return next!(ctx, sc, h, targets, results);
      if (missed.length) ctx.emit(GUN_TH_MISSED_EVENT, { missed, final: h.original + h.drm, th: thn.th } satisfies GunThMissedEvent);
      const gone = new Set(missed.map((m) => m.id!));
      const before = thMissed;
      thMissed = new Set([...(before ?? []), ...missed.map((m) => m.id!).filter((id) => !!gun(ctx, pieceOf(ctx, id)))]);
      try {
        return next!(ctx, sc, noCh.length ? { ...h, noCh } : h, targets.filter((u) => !gone.has(u)), results);
      } finally {
        thMissed = before;
      }
    });
    // "Even an unmanned Gun can be destroyed" (C11.4): one the firer sees is a target for the Infantry Target Type alone.
    r.contribute({
      id: 'asl.gun.unmannedTarget',
      query: 'ordnance.noUnitTarget',
      ref: 'ASLRB C11.4, C3.31',
      apply: (v, { shot, side }, env) => (v && gunsAt(env, shot.target, otherSide(env.state, side)).some((g) => !mannerOf(g) && isVisibleTo(env, g, side) && !isHidden(g)) ? null : v),
    });

    // C3.41: the Infantry Target Type, as the Area, "may also attack a hex devoid of such" targets: an empty Location too.
    r.contribute({ id: 'asl.ord.emptyLocation', query: 'ordnance.noUnitTarget', ref: 'ASLRB C3.41', apply: (v, { shot }) => (shot.targetType === 'ITT' ? null : v) });

    // ------------------------------------------------------------ the Gun Destruction Table
    // The Starter Kit's SK4 6.7 resolution gives way to this module's.
    r.procedure<GunHitFn>(OP.gunHit, () => () => []);
    r.procedure<ApplyResultFn>(FP.applyResult, (next) => (ctx, attack, column, baseFinal, out) => {
      const cls = firing ? null : destroyClass(ctx, attack);
      const enemy = otherSide(ctx.state, attack.side);
      const guns = cls ? gunsAt(ctx, attack.target, enemy).filter((g) => (mannerOf(g) ? attack.targets.includes(mannerOf(g)!) : !thMissed?.has(g.id))) : [];
      if (!cls || !guns.length) return next!(ctx, attack, column, baseFinal, out);
      firing = { preShield: new Set(), directHit: new Set(), forced: [] };
      try {
        // Personnel present when the attack is made (note 3), whatever it does to them.
        const people = attack.targets.some((u) => ctx.state.pieces[u]?.loc.kind === 'hex') || personnelAt(ctx, attack.target).length > 0;
        const handled = attack.ordnance?.ch ? criticalHit(ctx, attack, guns, baseFinal) : directHits(ctx, cls, attack, column, baseFinal, guns);
        next!(ctx, handled.size ? { ...attack, targets: attack.targets.filter((u) => !handled.has(u)) } : attack, column, baseFinal, out);
        if (attack.ordnance?.indirect && !attack.ordnance.ch && people) indirectRandomDestruction(ctx, attack, column, baseFinal, guns.filter((g) => !mannerOf(g)));
      } finally {
        firing = null;
      }
    });
    // The other targets' KIA/K selection is the one already made with the Guns.
    r.procedure<RandomSelectFn>(MP.randomSelect, (next) => (ctx, candidates, count, label, opts) => {
      const f = firing?.forced.find((e) => e.label === label && candidates.length > 0 && candidates.every((c) => e.members.has(c)));
      if (!f) return next!(ctx, candidates, count, label, opts);
      return candidates.filter((c) => f.chosen.has(c)).sort();
    });
    // A9.74 EXC: "to determine Gun Destruction due to ordnance/bomb/DC/OBA; see C11.4-.52".
    r.contribute({
      id: 'asl.gun.noRandomDestruction',
      query: 'fire.randomSwDestruction',
      ref: 'ASLRB A9.74, C11.6',
      apply: (v, { attack, sw }, env) => v && !(!!gun(env, pieceOf(env, sw)) && !isDismantled(pieceOf(env, sw)) && destroyClass(env, attack) !== null),
    });
    // Q&A [K33] to C3.71 & C11.4: a CH needs no IFT DR to destroy a Gun; made without one, it still does.
    r.procedure<HitWithoutDrFn>(OP.hitWithoutDr, (next) => (ctx, attack) => {
      next?.(ctx, attack);
      if (!attack.ordnance?.ch) return;
      const guns = gunsAt(ctx, attack.target, otherSide(ctx.state, attack.side)).filter((g) => (mannerOf(g) ? attack.targets.includes(mannerOf(g)!) : !thMissed?.has(g.id)));
      if (guns.length) criticalHit(ctx, attack, guns);
    });

    // ------------------------------------------------------------ gunshields (C11.4, C11.5)
    r.contribute({
      id: 'asl.gun.shield',
      query: 'gun.shieldDrm',
      ref: 'ASLRB C11.4, C11.5',
      apply(v, { unit, attack }, env) {
        // "Gunshield DRM never apply to a Direct Hit."
        if (firing && (firing.preShield.has(unit) || firing.directHit.has(unit))) return 0;
        const p = env.state.pieces[unit];
        const g = p ? swHeldBy(env.state, unit).find((w) => !!gun(env, w) && !isDismantled(w)) : undefined;
        if (!p || !g || !gun(env, g)!.gunshield || mmc(env, p)?.kind !== 'crew' || !isGoodOrder(env, p) || p.tags[T2.hazardous]) return v;
        const loc = locOf(env.state, p);
        if (!loc) return v;
        // "+1 for Indirect Fire": all forms, whether or not they come through the CA (Q&A [K33] to C11.4 & C11.5). Under an
        // Air Burst the woods TEM is a -1 that "is always applicable" (B13.3), so the +1 is chosen against no positive TEM.
        if (attack.ordnance?.indirect) return Math.max(0, 1 - (attack.ordnance.airBurst ? 0 : Math.max(0, env.query('hex.tem', { hex: loc }, 0))) - emplacementDrm(env, unit, attack));
        // "nor is manning Infantry attacked by any means from the Gun's own hex ever entitled to protective DRM from its gunshield".
        const hex = hexOfLoc(loc);
        if (attack.parts.some((part) => part.hex === hex)) return 0;
        return v;
      },
    });

    // ------------------------------------------------------------ Emplacement lost with Wall Advantage (C11.3)
    r.on<{ unit: PieceId; wa: boolean; reason: string }>({
      id: 'asl.gun.waForfeit',
      event: 'asl.wa.changed',
      handler(ctx, ev) {
        if (ev.payload.wa || !ev.payload.reason.startsWith('forfeited')) return;
        for (const g of swHeldBy(ctx.state, ev.payload.unit).sort(byId)) {
          if (!gun(ctx, g) || !isEmplaced(g)) continue;
          setTags(ctx, g.id, { [T2.emplaced]: null });
          ctx.emit(GUN_EMPLACEMENT_LOST_EVENT, { gun: g.id, unit: ev.payload.unit, reason: 'wa' } satisfies GunEmplacementLostEvent);
        }
      },
    });

    // What each side sees: a hidden or unseen Gun's loss of Emplacement and dr are its owner's alone; a To Hit miss names
    // only the targets the viewer sees.
    r.redact({
      id: 'asl.gunTargets.redact',
      events: [GUN_EMPLACEMENT_LOST_EVENT, GUN_RANDOM_DESTRUCTION_EVENT, GUN_TH_MISSED_EVENT],
      redactEvent(ev, viewer, env) {
        if (ev.type === GUN_TH_MISSED_EVENT) {
          const p = ev.payload as GunThMissedEvent;
          const missed = p.missed.flatMap((m) => {
            const q = m.id ? env.state.pieces[m.id] : undefined;
            if (!q || q.side === viewer || (isVisibleTo(env, q, viewer) && !isHidden(q))) return [m];
            return isHidden(q) ? [] : [{ extra: m.extra }];
          });
          return missed.length ? { ...ev, payload: { ...p, missed } } : null;
        }
        const g = env.state.pieces[(ev.payload as { gun: PieceId }).gun];
        if (!g || g.side === viewer || g.loc.kind === 'eliminated') return ev;
        return isVisibleTo(env, g, viewer) && !isHidden(g) ? ev : null;
      },
    });
  },
};
