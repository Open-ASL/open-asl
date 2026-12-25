import type { Action, Ctx, HexId, PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { statics } from '../common/pieces';
import { PHASE_DECISION } from '../common/turn';
import { P as MP, type UnitFn } from '../sk1/morale';
import { MANHANDLE_STARTED, moveInternals, moveState, ppCarried, woodsRoadChoice, type MoveState } from '../sk1/movement';
import { T, gun, gunHeldBy, mmc, pieceOf, setTags } from '../sk1/status';
import { terrainOf } from '../sk1/terrain';
import { SPINES, spineChange } from './arc';
import { revealGun } from './guns';
import { T2, coveredArc, isHidden, acqClearOf } from './status';

/*
 * Gun movement (SK4 6.5): a Quick Set Up Gun is manhandled by the MMC possessing it, hex by hex,
 * at double the terrain cost, each hex on a manhandling DR against the Gun's M# (chart: +TEM of
 * the hex entered, +MF cost, -1 per extra crew/HS and -2 per extra squad in the stack up to -4,
 * -2 crossing a road hexside). Below the M# the push goes on; equal, it moves and stops; above,
 * nothing moves. Manhandling is Hazardous Movement: -2 to fire against the stack until it is
 * pinned, no FFMO/FFNAM; the manhandlers may neither fire in the AFPh nor advance.
 */

declare module '@asl/engine' {
  interface QueryCatalog {
    /**
     * Manhandling DRM for pushing a Gun from `from` into `to` with `units` (SK4 6.5, chart); `viaRoad` when the push pays
     * the road movement rate (full ASL only, `manhandle.roadRate`).
     */
    'manhandle.drm': { ctx: ManhandleDrmCtx; value: number };
    /**
     * Whether a push from the stack's hex into `to` pays the road movement rate. The Starter Kit: never ("double the normal
     * MF for the terrain type entered", SK4 6.5). Full ASL: across a road hexside (ASLRB B3.4, C10.3).
     */
    'manhandle.roadRate': { ctx: { ms: MoveState; to: HexId }; value: boolean };
    /** Why `units` may not push a Gun for want of a crew, or null. The Starter Kit: a MMC must be among them (SK4 6.5). */
    'manhandle.crewIllegal': { ctx: { gun: PieceId; units: PieceId[] }; value: string | null };
    /** Why the pushers may not place a Low Ammo counter on `gun` before a push, or null (ASLRB C10.3; none in the Starter Kit). */
    'manhandle.lowAmmoIllegal': { ctx: { gun: PieceId }; value: string | null };
    /**
     * Why a Gun may not be pushed at all now, or null. The Starter Kit's answer: only a Quick Set Up Gun moves (SK4 6.5).
     * Full ASL: a limbered Gun too, and never a NM/RFNM one (ASLRB C10.2, C10.25, C10.26).
     */
    'gun.cannotPush': { ctx: { gun: PieceId }; value: string | null };
  }
}

export type ManhandleDrmCtx = { gun: PieceId; units: PieceId[]; from: HexId; to: HexId; cost: number; viaRoad?: boolean };
/** A push: into `to`, the Gun's new CA, the woods of a Woods-Road hex instead of the road, a Low Ammo counter placed first. */
export type ManhandleAction = Action & { type: 'move.manhandle'; to: HexId; ca?: number; woods?: boolean; lowAmmo?: boolean };
/** Emitted when the pushers place a Low Ammo counter on the Gun before the Manhandling DR (full ASL, ASLRB C10.3). */
export const MANHANDLE_LOW_AMMO = 'sk2.gun.manhandleLowAmmo';
const SK_NO_LOW_AMMO = 'No Low Ammo option in the Starter Kit';

/** Whether this push pays the road movement rate (never when the woods of a Woods-Road hex are taken). */
const roadRate = (env: QueryEnv, ms: MoveState, to: HexId, woods: boolean): boolean => !woods && env.query('manhandle.roadRate', { ms, to }, false);
/** Double the terrain cost (SK4 6.5; ASLRB C10.3 "double its normal MF cost"), the road rate only where full ASL allows it. */
export function pushCost(env: QueryEnv, ms: MoveState, to: HexId, woods = false): number {
  const viaRoad = roadRate(env, ms, to, woods);
  return Math.max(...ms.units.map((u) => env.query('move.cost', { unit: u, from: ms.hex, to, viaRoad }, 1))) * 2;
}
/** Why the stack manhandling a Gun may not push it into `to` now, or null. */
export function pushIllegal(env: QueryEnv, ms: MoveState, to: HexId, woods = false): string | null {
  if (!ms.manhandle) return 'No Gun is being manhandled';
  if (ms.manhandle.mustStop) return 'The Gun cannot be pushed any further this turn';
  if (!ms.hex) return 'The Gun must be on the map';
  if (woods && !(woodsRoadChoice(env, ms, to) && env.query('manhandle.roadRate', { ms, to }, false))) return 'Only a push along the road into a Woods-Road (or Orchard-Road) hex chooses its woods (or orchard)';
  const base = moveInternals.stepIllegal(env, ms, to);
  if (base) return base;
  const cost = pushCost(env, ms, to, woods);
  for (const u of ms.units) {
    const left = (ms.allowance[u] ?? 0) - (ms.spent[u] ?? 0);
    if (cost > left) return `${u} lacks the MF (${left}) to push the Gun in (${cost})`;
  }
  return null;
}

/** Why a stack cannot start manhandling `gunId` (null when it may). */
export function manhandleStartIllegal(env: QueryEnv, units: PieceId[], gunId: PieceId, assault: boolean): string | null {
  const g = env.state.pieces[gunId];
  if (!g || !gun(env, g)) return 'Not a Gun';
  if (g.loc.kind !== 'held' || !units.includes(g.loc.by)) return 'The Gun must be possessed by one of the moving units';
  const fixed = gunCannotPush(env, gunId);
  if (fixed) return fixed;
  if (g.tags[T.malf] === undefined && g.tags[T2.caLocked]) return 'The Gun changed its Covered Arc this Player Turn and cannot move';
  if (assault) return 'A manhandling unit cannot use Assault Movement';
  const crew = env.query('manhandle.crewIllegal', { gun: gunId, units }, units.some((u) => mmc(env, pieceOf(env, u))) ? null : 'A Gun is manhandled by a MMC');
  if (crew) return crew;
  for (const u of units) {
    const p = pieceOf(env, u);
    if (p.tags[T2.caLocked]) return `${u} turned a Gun this Player Turn and cannot move`;
    if (ppCarried(env, u) > 0) return `${u} cannot carry any PP while manhandling (drop its SW first)`;
  }
  return null;
}

const SK_FIXED = 'This Gun cannot move during the scenario (it must be limbered)';
/** Why `gunId` may not be pushed at all now (`gun.cannotPush`), or null. */
export const gunCannotPush = (env: QueryEnv, gunId: PieceId): string | null =>
  env.query('gun.cannotPush', { gun: gunId }, gun(env, pieceOf(env, gunId))?.qsu ? null : SK_FIXED);

export const manhandleModule: RuleModule = {
  id: 'sk2.manhandle',
  ref: 'SK4 6.5',
  summary: 'Manhandling Guns: double MF, the manhandling DR per hex, Hazardous Movement.',
  requires: ['sk2.guns', 'sk1.movement', 'sk1.advance'],
  install(r) {
    r.event<{ gun: PieceId; units: PieceId[]; from: HexId; to: HexId; m: number; dr: number; drm: number; explain: { id: string; label?: string }[]; outcome: 'moved' | 'stopped' | 'failed' }>({
      type: 'sk2.gun.manhandle',
      apply() {},
    });

    // Starting a move with a Gun in the stack means manhandling it (and only a QSU Gun can).
    r.contribute({
      id: 'sk2.move.cannotStart.gun',
      query: 'move.cannotStart',
      apply(v, { units, assault, manhandle }, env) {
        if (v) return v;
        if (manhandle) return manhandleStartIllegal(env, units, manhandle, assault);
        for (const u of units) {
          const g = gunHeldBy(env, u);
          if (g) return !gunCannotPush(env, g.id) ? `${u} possesses a Gun: manhandle it (double MF, manhandling DR) or drop it first` : `${u} possesses a Gun that cannot move; drop it first`;
          if (pieceOf(env, u).tags[T2.caLocked]) return `${u} turned a Gun this Player Turn and cannot move`;
        }
        return null;
      },
    });

    // The first attempt marks everyone: Hazardous Movement, and no AFPh fire or APh advance this Player Turn.
    r.procedure<(c: Ctx, gunId: PieceId, units: PieceId[]) => void>(MANHANDLE_STARTED, (next) => (ctx, gunId, units) => {
      next?.(ctx, gunId, units);
      setTags(ctx, gunId, { [T2.manhandled]: true });
      for (const u of units) setTags(ctx, u, { [T2.manhandled]: true, [T2.hazardous]: true });
      if (isHidden(pieceOf(ctx, gunId))) revealGun(ctx, gunId, 'manhandle');
    });

    r.contribute({
      id: 'sk2.manhandle.drm.base',
      query: 'manhandle.drm',
      layer: 0,
      apply: () => 0,
    });
    r.event<{ gun: PieceId; units: PieceId[] }>({ type: MANHANDLE_LOW_AMMO, apply() {} });
    const drm = (id: string, label: string | ((c: ManhandleDrmCtx, env: QueryEnv) => string), when: (c: ManhandleDrmCtx, env: QueryEnv) => boolean, value: (c: ManhandleDrmCtx, env: QueryEnv) => number) =>
      r.contribute({ id: `sk2.manhandle.${id}`, query: 'manhandle.drm', ref: 'SK4 6.5 (chart)', label, when, apply: (v, c, env) => v + value(c, env) });
    drm('tem', (c, env) => `+${env.query('hex.tem', { hex: c.to }, 0)} TEM of ${terrainOf(env, c.to).name}`, (c, env) => env.query('hex.tem', { hex: c.to }, 0) > 0, (c, env) => env.query('hex.tem', { hex: c.to }, 0));
    drm('mf', (c) => `+${c.cost} MF to enter`, (c) => c.cost > 0, (c) => c.cost);
    drm('helpers', (c, env) => `${helpersDrm(env, c.gun, c.units)} extra units pushing`, (c, env) => helpersDrm(env, c.gun, c.units) < 0, (c, env) => helpersDrm(env, c.gun, c.units));
    drm('road', '-2 crossing a road hexside', (c, env) => !!statics(env).map.roadHexside?.(c.from, c.to), () => -2);
    /** -1 per extra crew/HS and -2 per extra squad beyond the possessor, at most -4. */
    function helpersDrm(env: QueryEnv, gunId: PieceId, units: PieceId[]): number {
      const g = pieceOf(env, gunId);
      const holder = g.loc.kind === 'held' ? g.loc.by : null;
      let d = 0;
      for (const u of units) {
        if (u === holder) continue;
        const m = mmc(env, pieceOf(env, u));
        if (!m) continue;
        d -= m.kind === 'squad' ? 2 : 1;
      }
      return Math.max(-4, d);
    }

    r.action<ManhandleAction>({
      type: 'move.manhandle',
      decisionKinds: [PHASE_DECISION],
      legal(env) {
        const ms = moveState(env);
        if (!ms || !ms.manhandle || !ms.hex || env.state.phase !== 'MPh') return [];
        const low = !env.query('manhandle.lowAmmoIllegal', { gun: ms.manhandle.gun }, SK_NO_LOW_AMMO);
        return statics(env)
          .map.neighbors(ms.hex)
          .flatMap((to) => [false, true].filter((woods) => !pushIllegal(env, ms, to, woods)).map((woods) => ({ to, woods })))
          .flatMap(({ to, woods }) => [false, ...(low ? [true] : [])].map((lowAmmo) => ({ type: 'move.manhandle' as const, to, ...(woods ? { woods } : {}), ...(lowAmmo ? { lowAmmo } : {}) })));
      },
      validate(env, a) {
        const ms = moveState(env);
        if (!ms || !ms.manhandle) return 'No Gun is being manhandled';
        if (a.ca !== undefined && (!Number.isInteger(a.ca) || a.ca < 0 || a.ca >= SPINES)) return 'Covered Arc is a hexspine 0-5';
        if (a.lowAmmo) {
          const why = env.query('manhandle.lowAmmoIllegal', { gun: ms.manhandle.gun }, SK_NO_LOW_AMMO);
          if (why) return why;
        }
        return pushIllegal(env, ms, a.to, !!a.woods);
      },
      resolve(ctx, a) {
        const ms = moveState(ctx)!;
        const gunId = ms.manhandle!.gun;
        const g = pieceOf(ctx, gunId);
        const def = gun(ctx, g)!;
        const from = ms.hex!;
        const woods = !!a.woods;
        const cost = pushCost(ctx, ms, a.to, woods);
        const viaRoad = roadRate(ctx, ms, a.to, woods);
        // Full ASL: the pushers may first place a Low Ammo counter on the Gun (ASLRB C10.3).
        if (a.lowAmmo) ctx.emit(MANHANDLE_LOW_AMMO, { gun: gunId, units: ms.units });
        const drmRes = ctx.explain('manhandle.drm', { gun: gunId, units: ms.units, from, to: a.to, cost, ...(viaRoad ? { viaRoad } : {}) }, 0);
        const roll = ctx.roll(`Manhandle ${gunId} into ${a.to}`);
        const final = roll.total + drmRes.value;
        const outcome: 'moved' | 'stopped' | 'failed' = final < def.m ? 'moved' : final === def.m ? 'stopped' : 'failed';
        ctx.emit('sk2.gun.manhandle', {
          gun: gunId,
          units: ms.units,
          from,
          to: a.to,
          m: def.m,
          dr: roll.total,
          drm: drmRes.value,
          explain: drmRes.trace.filter((t) => !t.suppressedBy).map((t) => ({ id: t.id, ...(t.label ? { label: t.label } : {}) })),
          outcome,
        });
        if (outcome === 'failed') {
          // Nobody moves this turn: the MF are spent where they stand and the stack is done. It is halted, so its move
          // ends once the defender has had its First Fire chance at that expenditure (SK1 3.3.1), not before.
          moveInternals.spendInPlace(ctx, ms, cost, { manhandle: { gun: gunId, mustStop: true }, halted: true });
          moveInternals.afterMfExpenditure(ctx);
          return;
        }
        for (const id of ms.units) ctx.emit('piece.moved', { id, loc: { kind: 'hex', hex: a.to } });
        // The Gun is no longer Emplaced and loses its acquisition (SK4 6.3, 6.10); it may face a new way (6.5).
        setTags(ctx, gunId, { [T2.emplaced]: null, ...acqClearOf(g), portaged: true });
        if (a.ca !== undefined && a.ca !== coveredArc(g)) ctx.emit('sk2.gun.ca', { gun: gunId, from: coveredArc(g), to: a.ca, spines: spineChange(coveredArc(g), a.ca), reason: 'manhandle' });
        const next: MoveState = {
          ...ms,
          from,
          hex: a.to,
          off: null,
          spent: Object.fromEntries(ms.units.map((u) => [u, (ms.spent[u] ?? 0) + cost])),
          hexesEntered: ms.hexesEntered + 1,
          roadOnly: false,
          viaRoad,
          mfHere: cost,
          firedHere: {},
          residualDrmHere: null,
          manhandle: { gun: gunId, mustStop: outcome === 'stopped' },
          // A push that stops the Gun ends the stack's move there, after the defender's First Fire chance in the new hex.
          ...(outcome === 'stopped' ? { halted: true } : {}),
        };
        ctx.emit('sk1.move.state', { state: next });
        moveInternals.afterMfExpenditure(ctx);
      },
    });

    // ---------------------------------------------------------------- Hazardous Movement (SK4 6.5)
    r.contribute({
      id: 'sk2.drm.hazardous',
      query: 'fire.unitDrm',
      ref: 'SK4 6.5',
      label: '-2 Hazardous Movement (manhandling a Gun)',
      when: ({ unit }, env) => pieceOf(env, unit).tags[T2.hazardous] === true,
      apply: (v) => v - 2,
    });
    r.suppress({ id: 'sk2.hazardous.no-ffmo', query: 'fire.drm', target: 'sk1.drm.ffmo', ref: 'SK4 6.5', when: ({ attack }) => !!attack.moving?.hazardous });
    r.suppress({ id: 'sk2.hazardous.no-ffnam', query: 'fire.drm', target: 'sk1.drm.ffnam', ref: 'SK4 6.5', when: ({ attack }) => !!attack.moving?.hazardous });
    // Hazardous Movement ends when the unit is pinned.
    r.procedure<UnitFn>(MP.pin, (next) => (ctx, unit, reason) => {
      next?.(ctx, unit, reason);
      if (ctx.state.pieces[unit]?.tags[T2.hazardous]) setTags(ctx, unit, { [T2.hazardous]: null });
    });

    // Manhandlers may not advance (6.5), nor may a unit possessing a Gun ("A Gun may not move in the APh").
    r.contribute({
      id: 'sk2.advance.manhandled',
      query: 'unit.cannotAdvance',
      ref: 'SK4 6.5',
      apply(v, { unit }, env) {
        if (v) return v;
        const p = pieceOf(env, unit);
        if (p.tags[T2.manhandled]) return 'attempted to manhandle a Gun this turn and cannot advance';
        if (gunHeldBy(env, unit)) return 'possesses a Gun, which cannot move in the APh (drop it first)';
        if (p.tags[T2.caLocked]) return 'turned a Gun this Player Turn and cannot move';
        return null;
      },
    });
    // Nor fire IFE in the AFPh (an ordnance shot is refused by the ordnance module).
    r.contribute({
      id: 'sk2.fire.illegal.manhandled',
      query: 'fire.illegal',
      apply(v, { decl, mode }, env) {
        if (v || mode !== 'advancing') return v;
        for (const id of decl.sw) {
          const w = env.state.pieces[id];
          if (w && gun(env, w) && w.tags[T2.manhandled]) return 'A manhandled Gun cannot fire in the AFPh';
        }
        return null;
      },
    });
  },
};
