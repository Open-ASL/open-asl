import type { Action, Ctx, DiceRoll, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { noteOriginalDr } from '../common/dice';
import type { LocId } from '../common/location';
import { OP, type EffectsRollFn, type HitInfo, type ResolveHitFn, type ShotCtx } from '../sk2/ordnance';
import { aspectHit, hitLocationOf, tkNumber, type TkAmmo } from '../sk3/toKill';
import { shotHullDown } from './hullDown';

/*
 * Multiple Hits (ASLRB C3.8; closes the Multiple Hits part of A5.132).
 *
 * "A Gun of ≥ 15mm but ≤ 40mm that scores a non-CH hit while rolling an Original Doubles TH DR on the Vehicle/Infantry
 * Target Type has achieved two hits instead of one": two Effects DR, of which the firer uses one (his choice), against the
 * same target (on the Infantry Target Type every unarmored unit of the Location is that target). Not IFE, LATW (an ATR
 * among them, C13.2), MG (12.7mm included) fire, nor Deliberate Immobilization (no Effects DR, C5.72); an Improbable Hit
 * (C3.6) never achieves it. The Vehicle and Ordnance Notes that grant it to bigger Guns, or ≥ 2 TK DR per hit, are not in
 * the counter data.
 *
 * - Vehicle Target Type: the first hit is placed by the To Hit DR (C3.9), the second by the first To Kill DR's dice ("The
 *   first To Kill DR of a Multiple Hit vs a vehicle is also used to determine the location of the second hit as per 3.9").
 *   A first hull hit vs a Hull Down target has no effect and no TK DR is made, so the second hit is forfeited too (Q&A
 *   C3.8 & D4.2); a second hull hit vs a Hull Down target has no effect, so there is nothing to choose. A To Kill DR is not
 *   one A14.1 counts, so the firer always rolls both and then picks.
 * - Infantry Target Type: the firer may decline to roll the second IFT DR (to keep clear of an enemy SAN), and once rolled
 *   either DR equal to the SAN activates the Sniper, whichever is used (Q&A A14.1 & C3.8): so he is asked first whether to
 *   roll it, then which to use; both rolled DR are Original IFT DR (`dr.original`).
 * - A stray hit on another overstacked vehicle (A5.132) also achieves Multiple Hits (Q&A A5.132 & C3.8): the wrapper sits
 *   inside the overstacking one.
 * The choices are a suspension of the shot's resolution (`ctx.suspend`); at the deadline the second DR is rolled and the
 * better result taken.
 */

export const MULTIPLE_HIT_DECISION = 'asl.multipleHit';
export const MULTIPLE_HIT_EVENT = 'asl.multipleHit';

/** One Effects DR the firer may use, as the choice shows it. */
export interface MultipleHitOption {
  dice: [number, number];
  total: number;
  /** Vehicle Target Type: the aspect, facing and Final TK# of this hit, and what the DR does. */
  location?: 'hull' | 'turret';
  facing?: string;
  finalTk?: number | null;
  /** Infantry Target Type: each Location's column, DRM and result. */
  groups?: { loc: LocId; column: number; drm: number; result: string }[];
  /** What the DR does, for the deadline's choice (higher is better for the firer). */
  rank: number;
  result: string;
}
/** The question put to the firer: whether to roll the second IFT DR (`roll`), or which DR to use (`pick`). */
export interface MultipleHitQuestion {
  stage: 'roll' | 'pick';
  weapon: PieceId;
  target: LocId;
  targetType: 'VTT' | 'ITT';
  vehicle?: PieceId;
  options: MultipleHitOption[];
}
export type MultipleHitAction = Action & { type: 'multipleHit.choose'; pick: 'keep' | 'roll' | 'first' | 'second' };
export interface MultipleHitEvent {
  weapon: PieceId;
  target: LocId;
  targetType: 'VTT' | 'ITT';
  dice: [number, number][];
  /** The DR used (0 the first, 1 the second); the second hit forfeited vs a Hull Down target; the second DR declined. */
  used: 0 | 1;
  forfeited?: true;
  declined?: true;
}

/** Whether a hit achieves Multiple Hits (C3.8). */
export function multipleHits(sc: ShotCtx, hit: HitInfo): boolean {
  const { def, shot } = sc;
  if (!hit.hit || hit.ch || hit.improbable || hit.dice[0] !== hit.dice[1]) return false;
  if (shot.targetType !== 'VTT' && shot.targetType !== 'ITT') return false;
  if (shot.deliberateImmobilization || def.latw || def.type === 'ATR' || def.type === 'MG' || def.maMg) return false;
  return def.caliber >= 15 && def.caliber <= 40;
}

const TK_RANK: Record<string, number> = { kill: 5, shock: 4, immobilized: 4, possibleShock: 3, stun: 2, none: 0, dud: 0 };
/** What a To Kill DR does at a Final TK# (as `sk3/toKill` resolves it), for the choice's text. */
function tkResult(dr: number, finalTk: number | null, location: 'hull' | 'turret', ammo: string): string {
  if (finalTk === null) return 'none';
  if (dr === 12) return 'dud';
  if (dr < finalTk) return 'kill';
  if (dr === finalTk) return location === 'hull' ? 'immobilized' : 'shock';
  if (dr === finalTk + 1) return ammo === 'HE' ? (location === 'hull' ? 'immobilized' : 'shock') : 'possibleShock';
  return 'none';
}

function tkOption(env: QueryEnv, sc: ShotCtx, target: PieceId, roll: DiceRoll, place: Pick<HitInfo, 'locDice'> | undefined, thDice: [number, number]): MultipleHitOption {
  const { location, facing, af } = aspectHit(env, target, sc.hex, thDice, false, sc.loc ?? sc.hex, place);
  const tk = tkNumber(env, sc.def, sc.ammo as TkAmmo, sc.range);
  const finalTk = tk === null ? null : tk + (facing === 'rear' ? 1 : 0) - af;
  const result = tkResult(roll.total, finalTk, location, sc.ammo);
  return { dice: roll.dice as [number, number], total: roll.total, location, facing, finalTk, rank: TK_RANK[result] ?? 0, result };
}

const IFT_RANK = (r: string): number => (/KIA/.test(r) ? 6 : r.startsWith('K/') ? 5 : /MC/.test(r) ? 3 + Number(r.replace(/MC.*/, '') || 0) / 10 : r === 'PTC' ? 1 : 0);
function iftOption(roll: DiceRoll, groups: { loc: LocId; column: number; drm: number; result: string }[]): MultipleHitOption {
  const result = groups.map((g) => g.result).join(', ');
  return { dice: roll.dice as [number, number], total: roll.total, groups, rank: Math.max(0, ...groups.map((g) => IFT_RANK(g.result))) * 100 - roll.total, result };
}

function ask(ctx: Ctx, side: SideId, q: MultipleHitQuestion): MultipleHitAction {
  return (ctx.answer() ?? ctx.suspend({ kind: MULTIPLE_HIT_DECISION, owner: side, deadlineClass: 'interrupt', data: q as unknown as Record<string, unknown> })) as MultipleHitAction;
}

export const multipleHitsModule: RuleModule = {
  id: 'asl.multipleHits',
  ref: 'ASLRB C3.8',
  summary: 'Multiple Hits: a 15-40mm Gun\'s non-CH hit on Original Doubles on the Vehicle or Infantry Target Type gives two Effects DR, the firer using one.',
  requires: ['sk1.fire', 'asl.hullDown'],
  install(r) {
    r.event<MultipleHitEvent>({ type: MULTIPLE_HIT_EVENT, apply() {} });

    // Vehicle Target Type: both To Kill DR, the second hit placed by the first DR (C3.8, C3.9).
    r.procedure<ResolveHitFn>(OP.resolveHit, (next) => (ctx, sc, hit, targets, results) => {
      if (sc.shot.targetType !== 'VTT' || !sc.targetVehicle || !ctx.state.pieces[sc.targetVehicle] || !multipleHits(sc, hit)) return next!(ctx, sc, hit, targets, results);
      const target = sc.targetVehicle;
      const from = sc.loc ?? sc.hex;
      const hd = shotHullDown(ctx, sc, target);
      // A first hull hit vs a Hull Down target: no effect, no TK DR, no second hit (Q&A C3.8 & D4.2).
      if (hd && (hit.location ?? hitLocationOf(ctx, target, hit.dice, false, from)) === 'hull') return next!(ctx, sc, hit, targets, results);
      const first = ctx.roll(`To Kill ${target}: the first of two hits (Multiple Hits)`);
      const dice1 = first.dice as [number, number];
      const base = { weapon: sc.weapon, target: sc.target, targetType: 'VTT' as const };
      if (hd && hitLocationOf(ctx, target, dice1, false, from) === 'hull') {
        ctx.emit(MULTIPLE_HIT_EVENT, { ...base, dice: [dice1], used: 0, forfeited: true } satisfies MultipleHitEvent);
        return next!(ctx, sc, { ...hit, effectsDice: dice1 }, targets, results);
      }
      const second = ctx.roll(`To Kill ${target}: the second hit (Multiple Hits)`);
      const options = [tkOption(ctx, sc, target, first, undefined, hit.dice), tkOption(ctx, sc, target, second, { locDice: dice1 }, hit.dice)];
      const a = ask(ctx, sc.side, { stage: 'pick', ...base, vehicle: target, options });
      const used = a.pick === 'second' ? 1 : 0;
      ctx.emit(MULTIPLE_HIT_EVENT, { ...base, dice: [dice1, second.dice as [number, number]], used } satisfies MultipleHitEvent);
      return next!(ctx, sc, { ...hit, effectsDice: used ? (second.dice as [number, number]) : dice1, ...(used ? { locDice: dice1 } : {}) }, targets, results);
    });

    // Infantry Target Type: the second IFT DR if the firer rolls it, then the one he uses (C3.8; Q&A A14.1 & C3.8).
    r.procedure<EffectsRollFn>(OP.effectsRoll, (next) => (ctx, sc, hit, label, preview) => {
      if (sc.shot.targetType !== 'ITT' || !multipleHits(sc, hit)) return next!(ctx, sc, hit, label, preview);
      const first = next!(ctx, sc, hit, `${label}: the first of two hits (Multiple Hits)`, preview);
      const base = { weapon: sc.weapon, target: sc.target, targetType: 'ITT' as const };
      const firstOpt = iftOption(first, preview(first.total));
      if (ask(ctx, sc.side, { stage: 'roll', ...base, options: [firstOpt] }).pick === 'keep') {
        ctx.emit(MULTIPLE_HIT_EVENT, { ...base, dice: [first.dice as [number, number]], used: 0, declined: true } satisfies MultipleHitEvent);
        return first;
      }
      const second = ctx.roll(`${label}: the second hit (Multiple Hits)`);
      const a = ask(ctx, sc.side, { stage: 'pick', ...base, options: [firstOpt, iftOption(second, preview(second.total))] });
      const used = a.pick === 'second' ? 1 : 0;
      // Both are Original IFT DR (A14.1): the one not used is told of here, the one used by the caller.
      noteOriginalDr(ctx, used ? first : second, 'IFT', sc.side);
      ctx.emit(MULTIPLE_HIT_EVENT, { ...base, dice: [first.dice as [number, number], second.dice as [number, number]], used } satisfies MultipleHitEvent);
      return used ? second : first;
    });

    r.action<MultipleHitAction>({
      type: 'multipleHit.choose',
      decisionKinds: [MULTIPLE_HIT_DECISION],
      legal: (_env, d) => ((d.data as unknown as MultipleHitQuestion).stage === 'roll' ? [{ type: 'multipleHit.choose', pick: 'roll' }, { type: 'multipleHit.choose', pick: 'keep' }] : [{ type: 'multipleHit.choose', pick: 'first' }, { type: 'multipleHit.choose', pick: 'second' }]) as MultipleHitAction[],
      validate: (_env, a, d) => {
        const stage = (d.data as unknown as MultipleHitQuestion).stage;
        if (stage === 'roll') return a.pick === 'roll' || a.pick === 'keep' ? null : 'Roll the second Effects DR or keep the first (ASLRB C3.8)';
        return a.pick === 'first' || a.pick === 'second' ? null : 'Use the first or the second Effects DR (ASLRB C3.8)';
      },
      resolve: () => {
        throw new Error('answered through the suspended resolution');
      },
    });
    // At the deadline: roll the second DR, then use the better of the two.
    r.autoResolver({
      id: 'asl.multipleHit.timeout',
      decisionKind: MULTIPLE_HIT_DECISION,
      resolve: (_env, d, reason) => {
        if (reason !== 'timeout') return null;
        const q = d.data as unknown as MultipleHitQuestion;
        if (q.stage === 'roll') return { type: 'multipleHit.choose', pick: 'roll' };
        return { type: 'multipleHit.choose', pick: (q.options[1]?.rank ?? -Infinity) > (q.options[0]?.rank ?? -Infinity) ? 'second' : 'first' };
      },
    });
  },
};
