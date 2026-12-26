import type { Ctx, GameEvent, HexId, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { Layer } from '@asl/engine';
import { byId, defOf, isVehicleDef, personnelAt, statics, vehiclesInHex } from '../common/pieces';
import { hexOfLoc, isGroundLoc, locOf, locationsOf, parseLoc, type LocId } from '../common/location';
import type { GunDef, IftResult } from '../common/statics';
import { FP, iftColumn, type ApplyResultFn, type FireAttackCtx } from '../sk1/fire';
import { isVisibleTo } from '../sk1/known';
import { P as MP, type FlushFn } from '../sk1/morale';
import { T, fireMarker, inMelee, isBroken, setTags, smc } from '../sk1/status';
import { terrainOf } from '../sk1/terrain';
import { heightOf } from '../sk2/elevation';
import { OP, type OrdnanceFireFn, type ShotCtx } from '../sk2/ordnance';
import { ordnanceOf } from '../sk2/status';
import { inMotion, isImmobile, isMovingTarget, isWreck } from '../sk3/status';
import { isCaveLoc } from '../sk4/caves';
import { dropConcealment } from '../sk4/concealment';
import { MF_HELD } from './afphLimits';
import { isEntrenched } from './entrenchments';
import { FIRE_PROC, type TryFlameFn } from './fire';
import { isPillboxLoc } from './fortifications';
import { isRubbled } from './rubble';
import { isUnarmored } from './trucks';
import { passengersOf } from './passengers';

/*
 * Recoilless rifles (ASLRB C12):
 *
 * - C12.1: the German RCL are Guns (no gunshield, QSU, 360 mount); the U.S. RCL "are treated as SW although they too use the
 *   C3 To Hit Table" (`ordnanceOf`: a SW of type RCL, no Covered Arc or Intensive Fire).
 * - C12.2: "Any friendly squad/HS using a RCL does so with captured weapon penalties (A21.13)", the Non-Qualified Use penalties
 *   of A21.11-.12 (SW Chart note J: "Use by MMC other than crew is non-qualified use"); a German RCL, a Gun, is so already.
 * - C12.21: "Two SMC may fire a RCL of their own nationality without penalty if they direct no other fire during that Player
 *   Turn, but leadership DRM never apply when firing a RCL." The U.S. RCL is crew-served for A21.13 (`asl/smcGuns.ts`): the
 *   SMC possessing it names the second. Without penalty when both are of the weapon's nationality and neither wears a fire
 *   marker from other fire this Player Turn; both then carry `rclPair` (the weapon) to the end of the Player Turn and direct
 *   no fire. No leader ever directs a RCL shot (Q&A: not even a MMC's RCL in his hex). A U.S. hero fires one alone adding 1
 *   (U.S. Multi-Applicable Ordnance Note D, A15.23; `asl/heroes.ts`).
 * - C12.22: Case A only for the German RCL (a SW has no Covered Arc). The U.S. 57mm RCL may fire in the AFPh after it or its
 *   possessor moved, adding Case C3's +2, which then stands in for Case B (C5.2 Case B is for ordnance "which did not enter
 *   their current hex/hexside during that Player Turn"). A RCL and its firer never keep a "?" when firing in a Good Order
 *   enemy ground unit's LOS: a German RCL is never Emplaced (C11.3), so the Concealment Table's unemplaced Gun row; the U.S.
 *   RCL's firer at any range (reason 'rcl').
 * - C12.23: never fired from a building, rubble, entrenchment, pillbox, cave or vehicle. The U.S. 57mm's exception "as per
 *   13.8" lets it fire from an entrenchment (13.8 does not list one), and from a building, rubble, pillbox or cave with the
 *   Backblast choices of C13.8 and C13.81 (`asl/latw.ts`); from a vehicle never (Passengers are not in play).
 * - C12.24: no acquisition of a moving (C.8) target nor use of one against it; a light (SW) RCL neither gains nor uses
 *   acquisition (Q&A to C6.5). Only a German RCL may Bore Sight (`asl/boreSight.ts`: a SW only if MMG/HMG/mortar).
 * - C12.3, C12.31: the Backblast Zone (`rclBackblastZone`): the RCL's own Location (Q&A to C12.3-.31: not a pillbox, culvert or
 *   the Location beneath a bridge in that hex), and every Location within one level of it in the hex(es) behind it, along
 *   the LOS extended backward one hex (both hexes along a hexspine); firing within its hex, its own Location only. Every
 *   friendly unit, or any unit in Melee, there but the firers is TI for the rest of the Player Turn; one that already fired
 *   or moved that Player Turn takes a 1 FP attack on the colored dr of the To Hit DR, no drm. Every shot made brings it, one
 *   with a blocked LOS too (it was fired), not one that never had its ammunition. An unarmored vehicle there and its
 *   Passengers are TI too; one that moved or fired takes the attack (the ★ Vehicle line, its Passengers by Collateral).
 * - C12.4: on an Original 11 To Hit DR, each zone hex with Burnable Terrain rolls on the Kindling Table with EC DRM.
 */

/**
 * The two SMC who fired a RCL (ASLRB C12.21), or a MOL-Projector "as per 12.21" (C13.51), without penalty this Player Turn: the
 * weapon's id; off as the Player Turn ends.
 */
export const RCL_PAIR = 'rclPair';

export const RCL_NO_LEADERSHIP = 'Leadership DRM never apply when firing a RCL (ASLRB C12.21)';
export const RCL_PAIR_NO_DIRECT = 'A SMC who fired a RCL without penalty directs no other fire this Player Turn (ASLRB C12.21)';
export const MOLP_PAIR_NO_DIRECT = 'A SMC who fired a MOL-Projector as one of two Russian SMC without penalty directs no other fire this Player Turn (ASLRB C13.51, C12.21)';
/** Why a SMC of a pair that fired a RCL or MOL-Projector without penalty (`RCL_PAIR`) may direct no fire, or null. */
function pairNoDirect(env: QueryEnv, id: PieceId): string | null {
  const w = env.state.pieces[id]?.tags[RCL_PAIR];
  if (w === undefined) return null;
  const p = env.state.pieces[String(w)];
  return p && ordnanceOf(env, p)?.type === 'MOLP' ? MOLP_PAIR_NO_DIRECT : RCL_PAIR_NO_DIRECT;
}
export const RCL_NO_FIRE_FROM = 'A RCL may never fire from a building, rubble, entrenchment, pillbox, cave or vehicle (ASLRB C12.23)';

/** A recoilless rifle seen as ordnance: a German Gun or a U.S. SW (ASLRB C12.1). */
export const isRcl = (d: GunDef | null | undefined): d is GunDef => d?.type === 'RCL';
/** The U.S. recoilless rifle, a SW (ASLRB C12.1). */
export const isSwRcl = (d: GunDef | null | undefined): d is GunDef => isRcl(d) && !!d.light;
/** The U.S. 57mm RCL (ASLRB C12.22, C12.23). */
const is57 = (d: GunDef) => isSwRcl(d) && d.nationality === 'am' && d.caliber === 57;

const rclOf = (env: QueryEnv, weapon: PieceId): GunDef | null => {
  const w = env.state.pieces[weapon];
  const d = w ? ordnanceOf(env, w) : null;
  return isRcl(d) ? d : null;
};
const holderOf = (env: QueryEnv, weapon: PieceId): Piece | undefined => {
  const w = env.state.pieces[weapon];
  return w?.loc.kind === 'held' ? env.state.pieces[w.loc.by] : undefined;
};

/** Whether the RCL or its possessor moved this Player Turn (ASLRB C12.22; A4.41's weapon carried). */
function rclMoved(env: QueryEnv, weapon: PieceId): boolean {
  const w = env.state.pieces[weapon];
  const h = holderOf(env, weapon);
  return !!w && (w.tags[T.moved] !== undefined || w.tags[MF_HELD] === true || (!!h && h.tags[T.moved] !== undefined));
}

/** A SMC's other fire this Player Turn: a fire marker (not an Opportunity Firer's Bounding Fire counter) but this RCL's own. */
const otherFire = (p: Piece, weapon: PieceId) => p.tags[RCL_PAIR] !== weapon && !!fireMarker(p) && fireMarker(p) !== 'opp';

/** Whether SMC `holder` and `helper` fire RCL `weapon` without penalty (ASLRB C12.21). */
export function rclPairFree(env: QueryEnv, weapon: PieceId, holder: Piece | undefined, helper: PieceId | undefined): boolean {
  const d = rclOf(env, weapon);
  const h2 = helper !== undefined ? env.state.pieces[helper] : undefined;
  if (!d || !holder || !h2 || !smc(env, holder) || !smc(env, h2)) return false;
  return [holder, h2].every((p) => defOf(env, p).nationality === d.nationality && !otherFire(p, weapon));
}

/** Why the RCL may not fire from where it is (ASLRB C12.23), or null. */
export function rclPlaceIllegal(env: QueryEnv, weapon: PieceId): string | null {
  const d = rclOf(env, weapon);
  const w = env.state.pieces[weapon];
  const loc = w ? locOf(env.state, w) : null;
  if (!d || !w || !loc) return null;
  const h = holderOf(env, weapon);
  if (h && isVehicleDef(defOf(env, h))) return RCL_NO_FIRE_FROM;
  // The U.S. 57mm fires "as per 13.8": from a building, rubble, pillbox or cave under the Backblast rules (`asl/latw.ts`).
  if (is57(d)) return null;
  if (isPillboxLoc(loc) || isCaveLoc(loc) || isRubbled(env, loc) || terrainOf(env, loc).id.startsWith('rubble')) return RCL_NO_FIRE_FROM;
  const hex = statics(env).map.hex(hexOfLoc(loc));
  if (!parseLoc(loc).sub && (!!hex?.buildingId || terrainOf(env, loc).id.startsWith('building'))) return RCL_NO_FIRE_FROM;
  if (isEntrenched(w) || (!!h && isEntrenched(h))) return RCL_NO_FIRE_FROM;
  return null;
}

/** The target vehicle of a shot when it is a moving target (ASLRB C.8; the rules' moving-vehicle predicate), or null. */
function movingTargetOf(env: QueryEnv, sc: ShotCtx): PieceId | null {
  const v = sc.targetVehicle ? env.state.pieces[sc.targetVehicle] : undefined;
  if (!v || !isVehicleDef(defOf(env, v)) || isImmobile(v)) return null;
  return sc.moving?.includes(v.id) || inMotion(v) || isMovingTarget(v) ? v.id : null;
}

/** The hexes immediately behind a hex fired from at `target`: one, or both along a hexspine (ASLRB C12.3). */
export function hexesBehind(env: QueryEnv, from: HexId, target: HexId): HexId[] {
  const map = statics(env).map;
  const f = map.hex(from);
  const t = map.hex(target);
  if (!f || !t || from === target) return [];
  const xy = (c: { q: number; r: number }) => ({ x: c.q + c.r / 2, y: (c.r * Math.sqrt(3)) / 2 });
  const fp = xy(f.cube);
  const tp = xy(t.cube);
  const back = Math.atan2(fp.y - tp.y, fp.x - tp.x);
  const scored = map
    .neighbors(from)
    .map((n) => {
      const np = xy(map.hex(n)!.cube);
      const a = Math.atan2(np.y - fp.y, np.x - fp.x);
      const d = Math.abs(Math.atan2(Math.sin(a - back), Math.cos(a - back)));
      return { n, d };
    })
    .sort((a, b) => a.d - b.d || (a.n < b.n ? -1 : 1));
  if (!scored.length) return [];
  const best = scored[0]!.d;
  return scored.filter((s) => s.d - best < 1e-9).map((s) => s.n);
}

/**
 * The Backblast Zone of RCL `weapon` fired at Location `target` (ASLRB C12.3, Q&A to C12.3-.31): its own Location, and every
 * Location within one level of it in the hex(es) behind; firing within its hex, its own Location alone.
 */
export function rclBackblastZone(env: QueryEnv, weapon: PieceId, target: LocId, firedFrom?: LocId): LocId[] {
  const w = env.state.pieces[weapon];
  const loc = firedFrom ?? (w ? locOf(env.state, w) : null);
  if (!loc) return [];
  const hex = hexOfLoc(loc);
  const to = hexOfLoc(target);
  if (hex === to) return [loc];
  const height = heightOf(env, loc);
  const behind = hexesBehind(env, hex, to).flatMap((h) => locationsOf(env, h).filter((l) => Math.abs(heightOf(env, l) - height) <= 1));
  return [loc, ...behind];
}

/** Whether a unit "already fired or moved during that Player Turn" (ASLRB C12.31). */
function firedOrMoved(env: QueryEnv, p: Piece): boolean {
  const m = fireMarker(p);
  return (!!m && m !== 'opp') || p.tags[T.firedSw] !== undefined || p.tags[T.swUsed] !== undefined || p.tags[T.moved] !== undefined;
}

/** The Backblast of a RCL shot just made (ASLRB C12.31, C12.4). */
function backblast(ctx: Ctx, weapon: PieceId, from: LocId, target: LocId, firers: PieceId[], side: SideId, mode: FireAttackCtx['mode'], dr: [number, number]): void {
  // Where it was fired from: a weapon its shot removed (its X#) has still fired there.
  const zone = rclBackblastZone(ctx, weapon, target, from);
  if (!zone.length) return;
  const ti: PieceId[] = [];
  const attacked: Record<LocId, PieceId[]> = {};
  for (const l of zone) {
    const melee = inMelee(ctx, l);
    for (const p of personnelAt(ctx, l).sort(byId)) {
      if (firers.includes(p.id) || (p.side !== side && !melee)) continue;
      if (firedOrMoved(ctx, p)) attacked[l] = [...(attacked[l] ?? []), p.id];
      if (!isBroken(p)) ti.push(p.id);
    }
    // "Any unarmored ... unit": an unarmored vehicle and its Passengers too. The vehicle that moved or fired is attacked (on
    // the ★ Vehicle line, its Passengers by General Collateral, A7.308, D.8B); else a Passenger that fired is.
    for (const v of vehiclesInHex(ctx, hexOfLoc(l)).filter((x) => locOf(ctx.state, x) === l && isUnarmored(ctx, x.id) && !isWreck(x)).sort(byId)) {
      if (v.side !== side && !melee) continue;
      const aboard = passengersOf(ctx, v.id).sort(byId);
      if (firedOrMoved(ctx, v) || isMovingTarget(v)) attacked[l] = [...(attacked[l] ?? []), v.id];
      else for (const p of aboard) if (firedOrMoved(ctx, p) && !firers.includes(p.id)) attacked[l] = [...(attacked[l] ?? []), p.id];
      ti.push(v.id);
      for (const p of aboard) if (!firers.includes(p.id) && !isBroken(p)) ti.push(p.id);
    }
  }
  const hexes = [...new Set(zone.map(hexOfLoc))];
  ctx.emit('asl.rcl.backblast', { weapon, hexes, ti, attacked: Object.values(attacked).flat(), colored: dr[1] });
  for (const id of ti) if (ctx.state.pieces[id] && ctx.state.pieces[id]!.tags['ti'] !== true) setTags(ctx, id, { ti: true });
  const results: Record<PieceId, IftResult> = {};
  for (const [l, targets] of Object.entries(attacked)) {
    const live = targets.filter((u) => ctx.state.pieces[u] && ctx.state.pieces[u]!.loc.kind !== 'eliminated');
    if (!live.length) continue;
    const attack: FireAttackCtx = { mode, side, target: l, parts: [], targets: live, hindrance: 0 };
    ctx.emit('sk1.fire.attack', {
      attack: { mode, target: l, parts: [weapon] },
      fp: 1,
      column: iftColumn(ctx, 1),
      dr: [dr[1], 0],
      drm: 0,
      cowered: false,
      explain: [{ id: 'asl.rcl.backblast', label: `RCL Backblast: 1 FP column on the colored dr (${dr[1]}), no drm` }],
    });
    ctx.proc<ApplyResultFn>(FP.applyResult)(ctx, attack, 1, dr[1], results);
  }
  ctx.proc<FlushFn>(MP.flushLeaderLoss)(ctx);
  // C12.4: an Original 11 may start a Flame in each zone hex with Burnable Terrain (the Kindling Table, EC DRM).
  if (dr[0] + dr[1] === 11) {
    const level = zone[0]!;
    for (const h of hexes) {
      const own = zone.filter((l) => hexOfLoc(l) === h);
      const at = own.find((l) => heightOf(ctx, l) === heightOf(ctx, level)) ?? own.find((l) => isGroundLoc(l)) ?? own[0] ?? h;
      ctx.proc<TryFlameFn>(FIRE_PROC.tryFlame)(ctx, at, { source: 'rcl' });
    }
  }
}

export const aslRclModule: RuleModule = {
  id: 'asl.rcl',
  ref: 'ASLRB C12',
  summary: 'Recoilless rifles: Non-Qualified Use by squads/HS, two SMC without penalty, no leadership, the U.S. 57mm in the AFPh, no fire from buildings etc., no acquisition of a moving target, the Backblast Zone (TI, 1 FP attack, Flame on an 11).',
  // Its ordnance hooks are inert in a ruleset without the ordnance modules (as `asl.smcGuns` and `asl.heroes`).
  requires: ['asl.labor', 'asl.fire'],
  install(r) {
    // C12.2, C12.21: who fires a RCL with the Non-Qualified Use penalties.
    r.contribute({
      id: 'asl.rcl.nonQualified',
      query: 'ordnance.nonQualified',
      ref: 'ASLRB C12.2, C12.21',
      apply(v, { weapon, firer, helper }, env) {
        const d = rclOf(env, weapon);
        const h = env.state.pieces[firer];
        if (!d || !h) return v;
        if (smc(env, h)) {
          if (helper === undefined) return v;
          return !rclPairFree(env, weapon, h, helper);
        }
        // A squad or HS with the U.S. SW (a Gun's non-crew user is non-qualified already).
        const kind = defOf(env, h).kind;
        return d.light && (kind === 'squad' || kind === 'hs') ? true : v;
      },
    });
    // C12.21: no leader directs a RCL shot; the pair that fired one without penalty directs nothing this Player Turn.
    r.contribute({
      id: 'asl.rcl.directorIllegal',
      query: 'ordnance.directorIllegal',
      ref: 'ASLRB C12.21',
      apply(v, { weapon, leader }, env) {
        if (v) return v;
        if (rclOf(env, weapon)) return RCL_NO_LEADERSHIP;
        return pairNoDirect(env, leader);
      },
    });
    r.contribute({
      id: 'asl.rcl.pairNoDirect',
      query: 'fire.illegal',
      ref: 'ASLRB C12.21',
      apply: (v, { decl }, env) => v ?? ((decl.directors ?? []).map((d) => pairNoDirect(env, d)).find(Boolean) ?? null),
    });
    // C12.23: never from a building, rubble, entrenchment, pillbox, cave or vehicle.
    r.contribute({ id: 'asl.rcl.place', query: 'ordnance.weaponIllegal', ref: 'ASLRB C12.23', apply: (v, { weapon }, env) => v ?? rclPlaceIllegal(env, weapon) });
    r.contribute({ id: 'asl.rcl.placeShot', query: 'ordnance.illegal', ref: 'ASLRB C12.23', apply: (v, { shot }, env) => v ?? rclPlaceIllegal(env, shot.weapon) });
    // C12.22: the U.S. 57mm fires in the AFPh after moving, with Case C3's +2 in place of Case B.
    r.contribute({
      id: 'asl.rcl.57afph',
      query: 'fire.weaponMovedForAfph',
      // After A4.41's MF test (which reads the weapon's own carried-MF mark), so the 57mm's exception decides.
      layer: Layer.Clamp,
      ref: 'ASLRB C12.22',
      apply: (v, { sw }, env) => (is57OrNull(env, sw) ? false : v),
    });
    r.contribute({
      id: 'asl.rcl.th.movedAfph',
      query: 'ordnance.thDrm',
      ref: 'ASLRB C12.22, C5.34',
      label: '+2 U.S. 57mm RCL fired in the AFPh after moving',
      when: (sc, env) => sc.mode === 'advancing' && is57(sc.def) && rclMoved(env, sc.weapon),
      apply: (v) => v + 2,
    });
    r.suppress<'ordnance.thDrm'>({ id: 'asl.rcl.noCaseBMoved', query: 'ordnance.thDrm', target: 'sk2.th.afph', ref: 'ASLRB C5.2, C12.22', when: (sc, env) => is57(sc.def) && rclMoved(env, sc.weapon) });
    // C12.24, Q&A to C6.5: no acquisition of a moving target, nor its use against one; a light RCL none at all.
    r.contribute({ id: 'asl.rcl.acquires', query: 'ordnance.acquires', ref: 'ASLRB C12.24, C6.5', apply: (v, sc, env) => v && !(isSwRcl(sc.def) || (isRcl(sc.def) && movingTargetOf(env, sc) !== null)) });
    r.suppress<'ordnance.thDrm'>({ id: 'asl.rcl.noAcqMoving', query: 'ordnance.thDrm', target: 'sk2.th.acquired', ref: 'ASLRB C12.24', when: (sc, env) => isSwRcl(sc.def) || (isRcl(sc.def) && movingTargetOf(env, sc) !== null) });
    // C12.22: the U.S. RCL's firer loses its "?" in a Good Order enemy LOS at any range (a German RCL is unemplaced: any range).
    for (const event of ['sk2.ordnance.shot', 'sk2.ordnance.noLos'])
      r.on<{ weapon: PieceId; firer: PieceId; helper?: PieceId; noAmmo?: boolean; outcome?: string }>({
        id: `asl.rcl.conceal.${event}`,
        event,
        handler(ctx, ev) {
          if (ev.payload.noAmmo || ev.payload.outcome === 'noAmmo' || !isSwRcl(rclOf(ctx, ev.payload.weapon))) return;
          const units = [ev.payload.firer, ...(ev.payload.helper !== undefined ? [ev.payload.helper] : [])];
          const hexes = [...new Set(units.map((u) => ctx.state.pieces[u]).filter((p): p is Piece => !!p).map((p) => hexOfLoc(locOf(ctx.state, p) ?? '')).filter(Boolean))];
          dropConcealment(ctx, units, 'rcl', hexes);
        },
      });
    // C12.21, C12.31, C12.4: after the shot.
    r.procedure<OrdnanceFireFn>(OP.fire, (next) => (ctx, shot, mode, opts) => {
      const d = rclOf(ctx, shot.weapon);
      if (!d) return next!(ctx, shot, mode, opts);
      const holder = holderOf(ctx, shot.weapon);
      const side = ctx.state.pieces[shot.weapon]!.side;
      const free = rclPairFree(ctx, shot.weapon, holder, shot.helper);
      const from = locOf(ctx.state, ctx.state.pieces[shot.weapon]!);
      const out = next!(ctx, shot, mode, opts);
      if (out.noAmmo) return out;
      if (free) for (const id of [holder!.id, shot.helper!]) if (ctx.state.pieces[id] && ctx.state.pieces[id]!.tags[RCL_PAIR] !== shot.weapon) setTags(ctx, id, { [RCL_PAIR]: shot.weapon });
      const firers = [...(holder ? [holder.id] : []), ...(shot.helper !== undefined ? [shot.helper] : [])];
      if (from) backblast(ctx, shot.weapon, from, shot.target, firers, side, mode, out.dr);
      return out;
    });
    r.on<{ phase: string }>({
      id: 'asl.rcl.pairEnd',
      event: 'turn.phaseEnded',
      handler(ctx, ev) {
        if (ev.payload.phase !== 'CCPh') return;
        for (const p of Object.values(ctx.state.pieces).sort(byId)) if (p.tags[RCL_PAIR] !== undefined) setTags(ctx, p.id, { [RCL_PAIR]: null });
      },
    });
    r.event<{ weapon: PieceId; hexes: HexId[]; ti: PieceId[]; attacked: PieceId[]; colored: number }>({ type: 'asl.rcl.backblast', apply() {} });
    // A unit beneath a "?" the viewer cannot see is left out of the Backblast's lists (the zone is public: the shot is).
    r.redact({
      id: 'asl.rcl.redact',
      events: ['asl.rcl.backblast'],
      redactEvent(ev: GameEvent, viewer, env) {
        const p = ev.payload as { ti: PieceId[]; attacked: PieceId[] };
        const seen = (id: PieceId) => !env.state.pieces[id] || isVisibleTo(env, env.state.pieces[id]!, viewer);
        return { ...ev, payload: { ...p, ti: p.ti.filter(seen), attacked: p.attacked.filter(seen) } };
      },
    });
  },
};

/** The U.S. 57mm RCL `id`, or null. */
function is57OrNull(env: QueryEnv, id: PieceId): GunDef | null {
  const d = rclOf(env, id);
  return d && is57(d) ? d : null;
}
