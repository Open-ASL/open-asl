import type { Ctx, GameEvent, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { hasLos } from '../sk1/known';
import { moveState, type MoveState } from '../sk1/movement';
import { OP, shotContext, type OrdnanceFireFn, type ShotCtx } from '../sk2/ordnance';
import { continuousMpInLos } from '../sk3/vehicleFire';
import { otherSide } from '../common/pieces';
import { gunDuelResolving } from './gunDuel';

/*
 * C6.17, the MP a moving vehicle spends in one Location and the Defensive First Fire shots at it there:
 * - "An ordnance weapon may not Defensive First Fire at the same target in the same Location more times (including the use
 *   of Multiple-ROF/Intensive-Fire) than the number of MF/MP ... expended by that target ... in that Location (FRD, but a
 *   minimum of once per hex). Within this restriction, all MF/MP thusly expended by the target in that Location before the
 *   firer takes his first shot may ... be used to minimize the application of Case J1/J2 DRM to that first shot, or ... may
 *   be applied in increments to a series of shots at it." The C6.17 EX: five MP spent entering W6 in the Gun's LOS; the
 *   first shot takes Case J alone by using 3½ of them, so "it can fire only one more time (again using Case J) because the
 *   tank has expended only an additional 1½ MP"; or five shots at J2, J1, J1, J, J.
 * - Each shot is credited MP of the vehicle's Location: at least one (the once-per-MP limit), or what is left for a first
 *   shot (the once-per-hex minimum), and as many more as the lowest Case J DRM the Location's MP allow needs: J beyond three
 *   MP in the continuous LOS, J1 beyond one (C6.11, C6.12). The Case uses the MP in LOS before this Location plus those
 *   credited so far; a shot is refused once less than one MP is left uncredited. Firing earlier in the move (after each MP)
 *   is how a series of shots at the higher DRM is taken.
 * - "... or (if not engaging in a Gun Duel) may be applied in increments to a series of shots at it": a shot declared with
 *   `mpSplit` is credited one MP (or what is left, if less) whatever Case J that gives, so the rest stay for more shots (the
 *   EX's J2, J1, J1, J, J). Offered only where it changes the credit (the fewest MP for the best Case J are more than one),
 *   never in a Gun Duel ("must, if engaging in a Gun Duel" minimize; a duel declared on a split shot credits it as any other).
 * - The MP before the Location keep the C6.15 count (`sk3/vehicleFire.ts`: a vehicle that began its MPh in the firer's LOS
 *   takes Case J alone, nothing credited).
 * Not here: the AFV's Target Facing (the MP "in its current Target Facing"): the move's trail keeps no VCA per MP.
 */

const CASE_J_EXT = 'asl.caseJ';
interface CaseJLedger {
  /** The moving stack's Location (`locKey`) the credits are for. */
  key: string;
  /** Weapon → MP of that Location credited to its shots. */
  used: Record<PieceId, number>;
  /** The firing side: the record is its own (a hidden Gun's id is never shown to the enemy, A12.1). */
  side?: SideId;
}
const DFF = new Set(['first', 'subsequentFirst', 'fpf']);
const locKey = (ms: MoveState) => `${ms.hex}|${ms.level ?? 0}|${ms.hexesEntered}`;
const ledgerOf = (env: QueryEnv): CaseJLedger | undefined => env.state.ext[CASE_J_EXT] as CaseJLedger | undefined;

/** The MP spent by the moving vehicle in the firer's continuous LOS before its present Location, and in it. */
function caseJPool(env: QueryEnv, sc: ShotCtx, vehicle: PieceId, mp: number): { prior: number; pool: number; ms: MoveState } | null {
  if (!DFF.has(sc.mode)) return null;
  const ms = moveState(env);
  if (!ms?.vehicle || ms.units[0] !== vehicle || !ms.hex) return null;
  const trail = ms.trail ?? [];
  let pool = 0;
  for (let i = trail.length - 1; i >= 0 && trail[i]!.hex === ms.hex; i--) pool += trail[i]!.mp;
  if (pool <= 0 || (!sc.losBlind && !hasLos(env, sc.hex, ms.hex))) return null;
  return { prior: Math.max(0, mp - pool), pool, ms };
}

/** What weapon `sc.weapon`'s shot is credited (C6.17), and the MP Case J1/J2 then count; null when C6.17 does not apply. */
export function caseJCredit(env: QueryEnv, sc: ShotCtx, vehicle: PieceId, mp: number): { credit: number; mp: number; used: number; pool: number } | null {
  const j = caseJPool(env, sc, vehicle, mp);
  if (!j) return null;
  const ledger = ledgerOf(env);
  const used = ledger && ledger.key === locKey(j.ms) ? (ledger.used[sc.weapon] ?? 0) : 0;
  const avail = j.pool - used;
  const base = j.prior + used;
  const best = base + avail;
  const needed = best > 3 ? 3.5 - base : best > 1 ? 1.5 - base : 0;
  const split = sc.shot.mpSplit === true && !gunDuelResolving(env);
  const credit = Math.min(avail, split ? 1 : Math.max(1, needed));
  return { credit, mp: base + credit, used, pool: j.pool };
}

/** Why `sc`'s shot may not be credited a single MP (C6.17 "applied in increments to a series of shots"), or null. */
export function mpSplitRefusal(env: QueryEnv, sc: ShotCtx): string | null {
  const v = sc.targetVehicle;
  if (!DFF.has(sc.mode) || !v || sc.shot.targetType !== 'VTT') return 'Only Defensive First Fire at a moving vehicle splits its MP (ASLRB C6.17)';
  if (gunDuelResolving(env)) return 'A Gun Duel shot must minimize its Case J (ASLRB C6.17, C2.2401)';
  const mp = continuousMpInLos(env, sc, env.state.pieces[v]!);
  const j = mp === null ? null : caseJCredit(env, { ...sc, shot: { ...sc.shot, mpSplit: undefined } }, v, mp);
  if (!j) return 'Only Defensive First Fire at a moving vehicle splits its MP (ASLRB C6.17)';
  if (j.credit <= 1) return 'Its MP here give no more shots than the best Case J does (ASLRB C6.17)';
  return null;
}

/** Why `sc`'s shot at the moving vehicle is refused by C6.17's MP left in its Location, or null. */
function caseJRefusal(env: QueryEnv, sc: ShotCtx): string | null {
  const v = sc.targetVehicle;
  if (!v || sc.shot.targetType !== 'VTT') return null;
  const ms = moveState(env);
  if (!ms?.vehicle || ms.units[0] !== v) return null;
  const mp = continuousMpInLos(env, sc, env.state.pieces[v]!);
  const j = mp === null ? null : caseJCredit(env, sc, v, mp);
  if (!j || j.used === 0 || j.pool - j.used >= 1) return null;
  return `${v} has spent only ${j.pool - j.used} MP here since the MP this weapon's earlier shots used (ASLRB C6.17)`;
}

export const caseJModule: RuleModule = {
  id: 'asl.caseJ',
  ref: 'ASLRB C6.17',
  summary: 'Defensive First Fire at a moving vehicle: each shot is credited MP of its Location for Cases J1/J2, one at least.',
  requires: ['sk1.fire'],
  install(r) {
    r.event<{ ext: CaseJLedger | null; side?: SideId }>({
      type: 'asl.caseJ.ledger',
      apply(d, p) {
        if (p.ext) d.ext[CASE_J_EXT] = p.ext;
        else delete d.ext[CASE_J_EXT];
      },
    });
    r.contribute({
      id: 'asl.caseJ.mp',
      query: 'ordnance.caseJMp',
      ref: 'ASLRB C6.17',
      apply: (v, { sc, vehicle, mp }, env) => caseJCredit(env, sc, vehicle, mp)?.mp ?? v,
    });
    r.contribute({
      id: 'asl.caseJ.split',
      query: 'ordnance.mpSplitIllegal',
      ref: 'ASLRB C6.17',
      apply: (_v, { shot, mode, side, moving }, env) => mpSplitRefusal(env, shotContext(env, shot, mode, side, moving ? { moving } : {})),
    });
    r.contribute({
      id: 'asl.caseJ.limit',
      query: 'ordnance.illegal',
      ref: 'ASLRB C6.17',
      apply(v, { shot, mode, side, moving }, env) {
        if (v || !DFF.has(mode)) return v;
        return caseJRefusal(env, shotContext(env, shot, mode, side, moving ? { moving } : {}));
      },
    });
    // The shot made: its credit is recorded against the weapon for the vehicle's present Location.
    r.procedure<OrdnanceFireFn>(OP.fire, (next) => (ctx, shot, mode, opts) => {
      const credit = DFF.has(mode) ? creditBefore(ctx, shot, mode, opts) : null;
      const out = next!(ctx, shot, mode, opts);
      if (credit) {
        const ms = moveState(ctx);
        if (ms) {
          const key = locKey(ms);
          const prev = ledgerOf(ctx);
          const used = prev && prev.key === key ? prev.used : {};
          const side = ctx.state.pieces[shot.weapon]?.side;
          ctx.emit('asl.caseJ.ledger', { ext: { key, used: { ...used, [shot.weapon]: credit.used + credit.credit }, ...(side ? { side } : {}) } });
        }
      }
      return out;
    });
    r.redact({
      id: 'asl.caseJ.redact',
      ext: CASE_J_EXT,
      redactExt: (slice, viewer) => ((slice as CaseJLedger).side === viewer ? slice : undefined),
      events: ['asl.caseJ.ledger'],
      redactEvent: (ev: GameEvent, viewer) => {
        const p = ev.payload as { ext: CaseJLedger | null; side?: SideId };
        return (p.ext?.side ?? p.side) === viewer ? ev : null;
      },
      quietWhenUnchanged: () => true,
    });
    // Off when the phase ends: the next move starts afresh.
    r.on<{ phase: string }>({
      id: 'asl.caseJ.clear',
      event: 'turn.phaseEnded',
      handler(ctx) {
        const l = ledgerOf(ctx);
        if (l) ctx.emit('asl.caseJ.ledger', { ext: null, ...(l.side ? { side: l.side } : {}) });
      },
    });
  },
};

function creditBefore(ctx: Ctx, shot: Parameters<OrdnanceFireFn>[1], mode: Parameters<OrdnanceFireFn>[2], opts: Parameters<OrdnanceFireFn>[3]) {
  const side = otherSide(ctx.state, ctx.state.attacker);
  if (!side || shot.targetType !== 'VTT') return null;
  const sc = shotContext(ctx, shot, mode, side, opts ?? {});
  const v = sc.targetVehicle;
  const mp = v ? continuousMpInLos(ctx, sc, ctx.state.pieces[v]!) : null;
  return v && mp !== null ? caseJCredit(ctx, sc, v, mp) : null;
}
