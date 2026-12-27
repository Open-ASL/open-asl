import type { Action, Ctx, Decision, HexId, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, defOf, isVehicleDef, otherSide, statics, swHeldBy } from '../common/pieces';
import { locOf, type LocId } from '../common/location';
import type { HexsideObstacle } from '../common/statics';
import { PHASE_DECISION, PHASE_DONE, type PhaseDoneFn } from '../common/turn';
import { isFortified } from '../sk1/fortified';
import { visibleEnemyAt } from '../sk1/known';
import { FP, type AttackResolvedFn } from '../sk1/fire';
import { moveInternals, moveState } from '../sk1/movement';
import { fireMarker, isBroken, isPinned, mmc, pieceOf, setTags, smc } from '../sk1/status';
import { nonInfantryTem } from '../sk1/terrain';
import { levelOf } from '../sk2/elevation';
import { isTi } from './labor';
import { isPrisoner } from './prisoners';
import { vehicle } from '../sk3/status';

/*
 * Wall Advantage (ASLRB B9.32–B9.323, B9.41) over the hexside obstacles in play: today the roadblocks (B29.3, a stone wall
 * "in all respects"); printed walls and hedges reuse it when a board has them.
 *
 * A unit claiming WA carries the `wa` tag (the Location it claimed in): it has WA over every wall hexside of its hex at
 * its level (B9.321), takes the wall TEM against fire across those hexsides and no in-hex TEM at all (B9.31), and denies
 * WA to every enemy unit across a shared wall hexside, which then may claim it over none of its hexsides (B9.321).
 * - Who may claim (B9.32): an armed, unbroken ground-level Infantry unit not in a pillbox, beneath an entrenchment, on top
 *   of Wire, nor in a Location holding a Known enemy unit, at the level of the wall (a Hillside wall: only from the higher
 *   hex, B9.6). Broken or unarmed units may (must, under B9.323) claim it beside a unit of theirs claiming it there.
 * - Mandatory WA (B9.323): a unit unable to claim an in-hex TEM of at least +1 claims WA as soon as it can, and cannot
 *   forfeit it voluntarily; the engine grants it after every move, status change and phase start, ATTACKER first.
 * - Voluntary claim and forfeit (B9.322): in the owner's MPh and APh, and at the end of any RPh (ASOP 1.32B,
 *   ATTACKER first): a `waRph` decision for the ATTACKER, then the DEFENDER, once both have done their rallying, offered
 *   only to a side with a claim or forfeit open to it; never by a pinned or TI unit.
 * - Loss (B9.32, B9.41): at once when the unit no longer qualifies (broken, pinned beneath nothing changes this, moved to
 *   another Location, an enemy in its Location), or when its hex has no wall hexside left (the roadblock removed).
 * - Vehicles (B9.32, B9.323): a vehicle may claim WA (and must, under B9.323) unless it is eligible for an in-hex TEM of +1
 *   or more; a vehicle subject to the wall TEM is HD to Direct Fire ordnance instead (B9.36, `asl/hullDown.ts`). Its wall
 *   TEM against non-ordnance (an IFT attack on its crew) is `asl/roadblocks.ts` (B9.36); Bypass WA (B9.32) waits for VBM.
 * Concealment (B9.324): a claim, voluntary or mandatory, over a hexside a "?" or concealed enemy may hold WA over is
 * contested (`WA_CONTEST`, built by the concealment module). Deluxe ASL per-hexside WA waits for its chapter.
 */

export const WA_TAG = 'wa';
export type WaAction = Action & { type: 'wa.claim' | 'wa.forfeit'; unit: PieceId };
/** The end-of-RPh WA step (B9.322, ASOP 1.32B): the ATTACKER's, then the DEFENDER's. */
export const WA_RPH_DECISION = 'waRph';
const WA_RPH_EXT = 'asl.wa.rph';
/**
 * The forfeit window (B9.322 "may be forfeited at any other time", never "between an enemy action being declared and that
 * action being completed"): once an enemy attack on a Location is resolved, the side attacked is asked if units of its own
 * there hold WA they may give up, and answers `wa.forfeit` or `wa.done` (the B9.31 EX: the 4-6-7 in 41Q5 after the 5-2-7's
 * attack). A side also forfeits whenever it has the move. Not asked at other moments of the enemy's turn: the question
 * would interrupt every enemy action for a choice that is all but always "no".
 */
export const WA_WINDOW_DECISION = 'waWindow';
/**
 * The claim asked of a side in the middle of an enemy move (B9.322 "whenever all enemy units lose/forfeit WA over shared
 * wall/hedge hexsides"; the B9.41 EX): a unit that loses WA by starting to move lets the enemy across claim it before the
 * mover can gain it in its new hex. Answered with `wa.answer` through the suspended move.
 */
export const WA_CLAIM_DECISION = 'waClaim';
export type WaAnswerAction = Action & { type: 'wa.answer'; claim: PieceId[] };
/** What WA keeps between actions: the attack just resolved, the phase last seen, the claims opened by an enemy's loss and already asked, and the units that may not re-claim this MPh (B9.41). */
interface WaNote {
  attackBy?: SideId | null;
  /** The hex that attack was on. */
  attackAt?: string;
  phase?: string;
  open?: PieceId[];
  asked?: PieceId[];
  noReclaim?: PieceId[];
}
const WA_NOTE_EXT = 'asl.wa.note';
const waNote = (env: QueryEnv): WaNote => (env.state.ext[WA_NOTE_EXT] as WaNote | undefined) ?? {};

const obstacles = (env: QueryEnv): HexsideObstacle[] => env.query('los.hexsides', {}, []);
/** The hex across obstacle `o` from `hex` (one of its two hexes). */
export const acrossObstacle = (o: HexsideObstacle, hex: HexId): HexId => (o.a === hex ? o.b : o.a);

/** The wall hexsides of a unit's hex it could have WA over: at its level, from the higher hex of a Hillside wall (B9.32, B9.6). */
export function wallSidesOf(env: QueryEnv, p: Piece): HexsideObstacle[] {
  if (p.loc.kind !== 'hex' || p.loc.level || p.loc.sub) return [];
  const hex = p.loc.hex;
  return obstacles(env).filter((o) => (o.a === hex || o.b === hex) && levelOf(env, hex) === o.level);
}

/** Holds WA in the Location it claimed it in. */
export const hasWa = (env: QueryEnv, p: Piece | undefined): boolean => !!p && typeof p.tags[WA_TAG] === 'string' && locOf(env.state, p) === p.tags[WA_TAG];
/** Holds WA over `o` (B9.321: over every possible wall hexside of its hex). */
export const hasWaOver = (env: QueryEnv, p: Piece, o: HexsideObstacle): boolean => hasWa(env, p) && wallSidesOf(env, p).some((x) => x.id === o.id);

/** A "?" counter: a Dummy stack may claim WA as a concealed unit may (B9.324). */
const isCzPiece = (p: Piece) => p.defId === 'asl.cz' || p.defId === 'asl.cz5';
/** A unit whose WA the other side cannot see: concealed, or a "?" (B9.324: contested when claimed against, not refused). */
const unseen = (p: Piece) => isCzPiece(p) || p.tags['concealed'] === true;

const armed = (env: QueryEnv, p: Piece): boolean => {
  if (isCzPiece(p)) return true;
  const v = vehicle(env, p);
  if (v) return !!v.ma || Object.values(v.mg).some((fp) => !!fp);
  const m = mmc(env, p);
  if (m) return (m.fp ?? 0) > 0 || swHeldBy(env.state, p.id).length > 0;
  return swHeldBy(env.state, p.id).length > 0;
};

/** The enemy units across a wall hexside of `p`'s hex that claim WA (and so deny it to `p`, B9.321). */
export function waDeniers(env: QueryEnv, p: Piece): Piece[] {
  if (p.loc.kind !== 'hex') return [];
  const hex = p.loc.hex;
  const enemy = otherSide(env.state, p.side);
  const across = new Set(wallSidesOf(env, p).map((o) => acrossObstacle(o, hex)));
  return Object.values(env.state.pieces)
    .filter((e) => e.side === enemy && e.loc.kind === 'hex' && across.has(e.loc.hex) && hasWa(env, e))
    .sort(byId);
}

/**
 * Why `p` may not hold WA (B9.32), or null. `withOthers`: units of its side in its Location claim WA, which lets a broken or
 * unarmed unit claim it too.
 */
export function waIneligible(env: QueryEnv, p: Piece, withOthers = false): string | null {
  if (p.loc.kind !== 'hex') return 'Not on the map';
  const isVehicle = isVehicleDef(defOf(env, p));
  if (isVehicle) {
    // B9.32: of vehicles only "a vehicle eligible to receive in-hex TEM of ≥ 1" is barred (Height Advantage excepted: it is
    // no in-hex TEM here); a wreck is no unit. Column/Convoy, bridges and VBM do not exist here.
    if (p.tags['wreck'] === true) return 'A wreck is not a unit';
    // A TEM for Infantry only (shellholes, B2.3) is no in-hex TEM of a vehicle's.
    if (nonInfantryTem(env, locOf(env.state, p)!) >= 1) return 'In-hex TEM of +1 or more: no WA for a vehicle (ASLRB B9.32)';
  } else if (!mmc(env, p) && !smc(env, p) && !isCzPiece(p)) return 'Not an Infantry unit';
  if (p.loc.level || p.loc.sub === 'pb') return p.loc.sub === 'pb' ? 'A unit in a pillbox may not claim WA (ASLRB B9.32)' : 'Only a ground-level unit may claim WA (ASLRB B9.32)';
  if (wallSidesOf(env, p).length === 0) return 'No wall hexside of its hex at its level (ASLRB B9.32, B9.6)';
  if (p.loc.pos?.ent) return 'A unit beneath an entrenchment may not claim WA (ASLRB B9.32)';
  if (p.loc.pos?.wire === 'on') return 'A unit on top of Wire may not claim WA (ASLRB B9.32)';
  // "In a Fortified building possessing a Gun"; "a Location containing a non-hidden, non-prisoner enemy unit": a concealed
  // enemy counts, a hidden one and a prisoner do not.
  if (isFortified(env, locOf(env.state, p)!) && swHeldBy(env.state, p.id).some((s) => defOf(env, s).kind === 'gun')) return 'A unit possessing a Gun in a Fortified building may not claim WA (ASLRB B9.32)';
  if (visibleEnemyAt(env, locOf(env.state, p)!, p.side).some((e) => !isPrisoner(e))) return 'An enemy unit is in its Location (ASLRB B9.32)';
  if ((isBroken(p) || !armed(env, p)) && !withOthers) return `${isBroken(p) ? 'A broken' : 'An unarmed'} unit claims WA only beside a unit of its side claiming it (ASLRB B9.32)`;
  return null;
}

/** A unit unable to claim an in-hex TEM of at least +1 must claim WA (B9.323). */
export const mandatoryWa = (env: QueryEnv, p: Piece): boolean =>
  p.loc.kind === 'hex' && (isVehicleDef(defOf(env, p)) ? nonInfantryTem(env, locOf(env.state, p)!) : env.query('hex.tem', { hex: locOf(env.state, p)! }, 0)) < 1;

const othersClaim = (env: QueryEnv, p: Piece) => Object.values(env.state.pieces).some((q) => q.id !== p.id && q.side === p.side && locOf(env.state, q) === locOf(env.state, p) && hasWa(env, q) && !isBroken(q) && armed(env, q));

/** Why `p` may not claim WA now of its own choice (B9.32, B9.321, B9.322), or null. */
export function waClaimIllegal(env: QueryEnv, p: Piece): string | null {
  if (hasWa(env, p)) return 'Already claiming WA';
  const why = waIneligible(env, p, othersClaim(env, p));
  if (why) return why;
  if (isPinned(p) || isTi(p)) return 'A pinned or TI unit cannot voluntarily claim or forfeit WA (ASLRB B9.322)';
  if (env.state.phase === 'MPh' && waNote(env).noReclaim?.includes(p.id) && !mandatoryWa(env, p)) return 'Its exit from the Location failed: no WA again this MPh (ASLRB B9.41)';
  // B9.322 ties a claim in the MPh to the unit's movement: one that Prep Fired may not claim it then (Q&A [K33] to B9.322).
  if (env.state.phase === 'MPh' && fireMarker(p) === 'prep') return 'A unit that Prep Fired cannot claim WA in its MPh (ASLRB B9.322)';
  // Nor one marked for Opportunity Fire (Q&A to B9.322: "No").
  if (env.state.phase === 'MPh' && fireMarker(p) === 'opp') return 'A unit designated Opportunity Fire cannot claim WA in its MPh (ASLRB B9.322, A7.25)';
  // A concealed or Dummy denier is contested when the claim is made (B9.324), never refused up front: whether it holds WA
  // is not the claimant's to know.
  const d = waDeniers(env, p).filter((e) => !unseen(e));
  if (d.length) return `Denied: the enemy across ${d[0]!.loc.kind === 'hex' ? d[0]!.loc.hex : ''} claims WA over the shared hexside (ASLRB B9.321)`;
  return null;
}
/** Why `p` may not forfeit WA now of its own choice (B9.322, B9.323), or null. */
export function waForfeitIllegal(env: QueryEnv, p: Piece): string | null {
  if (!hasWa(env, p)) return 'Not claiming WA';
  if (isPinned(p) || isTi(p)) return 'A pinned or TI unit cannot voluntarily claim or forfeit WA (ASLRB B9.322)';
  if (mandatoryWa(env, p)) return 'Mandatory WA: with no in-hex TEM of +1 or more it cannot be forfeited (ASLRB B9.323)';
  return null;
}

/** Whether `side` may claim or forfeit WA of its own choice in this decision (B9.322): its MPh and APh, and the end of a RPh. */
const waPhase = (env: QueryEnv, side: SideId, d?: Pick<Decision, 'kind' | 'owner'>): boolean => {
  if (env.state.phase === 'MPh' || env.state.phase === 'APh') return env.state.attacker === side && (!d || d.kind === PHASE_DECISION);
  return env.state.phase === 'RPh' && !!d && d.kind === WA_RPH_DECISION && d.owner === side;
};
/** Whether `side` may forfeit WA in this decision (B9.322 "at any other time"): whenever it has the move, and in its forfeit window. */
const waForfeitTime = (env: QueryEnv, side: SideId, d?: Pick<Decision, 'kind' | 'owner'>): boolean =>
  waPhase(env, side, d) || (!!d && d.owner === side && (d.kind === PHASE_DECISION || d.kind === WA_WINDOW_DECISION) && env.state.phase !== 'RPh' && env.state.phase !== 'setup');
/** Whether `p` may claim WA in this decision (B9.322): at its side's times, or at once when every enemy across has lost or given it up. */
const waClaimTime = (env: QueryEnv, p: Piece, d?: Pick<Decision, 'kind' | 'owner'>): boolean =>
  waPhase(env, p.side, d) || (!!d && d.owner === p.side && (d.kind === PHASE_DECISION || d.kind === WA_WINDOW_DECISION) && !!waNote(env).open?.includes(p.id));
/** A claim or forfeit `side` could make of its own choice now (B9.32, B9.322, B9.323). */
const waChoices = (env: QueryEnv, side: SideId): boolean =>
  Object.values(env.state.pieces).some((p) => p.side === side && p.loc.kind === 'hex' && (!waClaimIllegal(env, p) || !waForfeitIllegal(env, p)));
/** The units of `side` holding WA they may give up of their own choice. */
const voluntaryHolders = (env: QueryEnv, side: SideId): Piece[] =>
  Object.values(env.state.pieces).filter((p) => p.side === side && p.loc.kind === 'hex' && hasWa(env, p) && !waForfeitIllegal(env, p)).sort(byId);

function setWa(ctx: Ctx, p: Piece, on: boolean, reason: string, mandatory = false) {
  // The Location it held WA in (it may have left it already): the enemy across its wall hexsides there may now claim.
  const was = typeof p.tags[WA_TAG] === 'string' ? (p.tags[WA_TAG] as string) : null;
  setTags(ctx, p.id, { [WA_TAG]: on ? (locOf(ctx.state, p) as string) : null });
  ctx.emit('asl.wa.changed', { unit: p.id, wa: on, reason, ...(mandatory ? { mandatory: true } : {}) });
  const note = waNote(ctx);
  if (on) {
    if (note.open?.includes(p.id)) ctx.emit('asl.wa.note', { open: note.open.filter((u) => u !== p.id) });
    return;
  }
  if (!was) return;
  const opened = openedBy(ctx, p.side, was).map((e) => e.id);
  if (opened.length) ctx.emit('asl.wa.note', { open: [...new Set([...(note.open ?? []), ...opened])].sort() });
}

/** The enemy units across the wall hexsides of Location `was` that may claim WA of their own choice now that `side` lost it there (B9.322). */
function openedBy(env: QueryEnv, side: SideId, was: string): Piece[] {
  const hex = was.split(':')[0]!;
  const across = new Set(obstacles(env).filter((o) => o.a === hex || o.b === hex).map((o) => acrossObstacle(o, hex)));
  return Object.values(env.state.pieces)
    .filter((e) => e.side !== side && e.loc.kind === 'hex' && across.has(e.loc.hex) && !hasWa(env, e) && !isCzPiece(e) && !mandatoryWa(env, e) && !isPinned(e) && !isTi(e))
    .filter((e) => !waIneligible(env, e, othersClaim(env, e)) && waDeniers(env, e).length === 0)
    .sort(byId);
}

/** The mandatory claims already contested under B9.324, as `unit@Location` (once per Location the unit stands in). */
const CONTESTED_EXT = 'asl.wa.contested';
const contested = (env: QueryEnv): string[] => (env.state.ext[CONTESTED_EXT] as string[] | undefined) ?? [];
const contestKey = (env: QueryEnv, p: Piece) => `${p.id}@${locOf(env.state, p)}`;
/** Records that `p`'s claim in its Location has been contested (keys of units no longer where they were are dropped). */
function markContested(ctx: Ctx, p: Piece) {
  const here = new Set(Object.values(ctx.state.pieces).map((q) => (q.loc.kind === 'hex' ? contestKey(ctx, q) : '')));
  ctx.emit('asl.wa.contested', { keys: [...new Set([...contested(ctx).filter((k) => here.has(k)), contestKey(ctx, p)])].sort() });
}

/** The engine's part of WA: forfeits that are forced (B9.32, B9.41) and the mandatory claims (B9.323), ATTACKER first. */
function sweep(ctx: Ctx) {
  if (ctx.state.phase === 'setup') return;
  for (let pass = 0; pass < 4; pass++) {
    let changed = false;
    const pieces = Object.values(ctx.state.pieces).sort(byId);
    for (const p of pieces) {
      if (p.tags[WA_TAG] === undefined) continue;
      const moved = locOf(ctx.state, p) !== p.tags[WA_TAG];
      const why = moved ? 'entered another Location (ASLRB B9.41)' : waIneligible(ctx, p, othersClaim(ctx, p));
      if (why) {
        setWa(ctx, p, false, why);
        changed = true;
      }
    }
    // B9.41 EX: a unit that loses WA by starting to move lets the enemy across claim it before it can gain it where it
    // goes. A mandatory claim there is the engine's and comes first (the moving units last); a voluntary one is asked of
    // that side at once, once for each opening.
    const movers = new Set(ctx.state.phase === 'MPh' ? (moveState(ctx)?.units ?? []) : []);
    if (movers.size) {
      const note = waNote(ctx);
      const ask = (note.open ?? []).filter((u) => !note.asked?.includes(u) && !movers.has(u)).map((u) => ctx.state.pieces[u]).filter((e): e is Piece => !!e && e.side !== ctx.state.attacker && !waClaimIllegal(ctx, e));
      if (ask.length) {
        const owner = ask[0]!.side;
        const answer = (ctx.answer() ?? ctx.suspend({ kind: WA_CLAIM_DECISION, owner, deadlineClass: 'window', data: { units: ask.map((e) => e.id) } })) as WaAnswerAction;
        ctx.emit('asl.wa.note', { asked: [...new Set([...(note.asked ?? []), ...ask.map((e) => e.id)])].sort() });
        for (const e of ask) {
          if (!answer.claim?.includes(e.id)) continue;
          const now = ctx.state.pieces[e.id]!;
          if (!waClaimIllegal(ctx, now)) {
            setWa(ctx, now, true, 'claimed as the enemy across gave it up (ASLRB B9.322)');
            changed = true;
          }
        }
      }
    }
    const order = (q: Piece) => (movers.has(q.id) ? 2 : q.side === ctx.state.attacker ? 0 : 1);
    for (const p of Object.values(ctx.state.pieces).sort((x, y) => order(x) - order(y) || byId(x, y))) {
      const fresh = ctx.state.pieces[p.id]!;
      if (hasWa(ctx, fresh) || fresh.loc.kind !== 'hex' || isCzPiece(fresh) || !mandatoryWa(ctx, fresh)) continue;
      if (waIneligible(ctx, fresh, othersClaim(ctx, fresh)) || waDeniers(ctx, fresh).some((e) => !unseen(e))) continue;
      // B9.324: the claim is made against concealed units or "?" across a shared hexside too: once per Location the
      // claimant reaches, the "?" side shows a non-Dummy unit holding WA there or forfeits it. Opened whether or not the
      // "?" across holds WA (the claimant cannot know), so its opening tells nothing.
      if (waUnseenAcross(ctx, fresh).length) {
        if (!contested(ctx).includes(contestKey(ctx, fresh))) {
          markContested(ctx, fresh);
          if (!ctx.proc<WaContestFn>(WA_CONTEST)(ctx, fresh)) continue;
        }
        const now = ctx.state.pieces[fresh.id];
        if (!now || hasWa(ctx, now) || waDeniers(ctx, now).length || waIneligible(ctx, now, othersClaim(ctx, now))) continue;
      }
      setWa(ctx, fresh, true, 'no in-hex TEM of +1 or more (ASLRB B9.323)', true);
      changed = true;
    }
    if (!changed) break;
  }
}

export const aslWallAdvantageModule: RuleModule = {
  id: 'asl.wallAdvantage',
  ref: 'ASLRB B9.32–B9.323, B9.41',
  summary: 'Wall Advantage over hexside obstacles: who may claim it, mandatory WA, denial across a shared hexside, loss on moving.',
  requires: ['sk1.movement', 'asl.labor'],
  install(r) {
    r.event<{ unit: PieceId; wa: boolean; reason: string; mandatory?: true }>({ type: 'asl.wa.changed', apply() {} });
    r.event<{ keys: string[] }>({
      type: 'asl.wa.contested',
      apply(d, p) {
        if (p.keys.length) d.ext[CONTESTED_EXT] = p.keys;
        else delete d.ext[CONTESTED_EXT];
      },
    });
    r.event<WaNote>({
      type: 'asl.wa.note',
      apply(d, p) {
        const next = { ...((d.ext[WA_NOTE_EXT] as WaNote | undefined) ?? {}), ...p };
        if (!next.attackBy) {
          delete next.attackBy;
          delete next.attackAt;
        }
        for (const k of ['open', 'asked', 'noReclaim'] as const) if (!next[k]?.length) delete next[k];
        d.ext[WA_NOTE_EXT] = next;
      },
    });
    // The side an attack was made by, for the forfeit window that follows its resolution (B9.322).
    r.procedure<AttackResolvedFn>(FP.attackResolved, (next) => (ctx, info) => {
      next?.(ctx, info);
      if (obstacles(ctx).length && info.side) ctx.emit('asl.wa.note', { attackBy: info.side, attackAt: String(info.target).split(':')[0]! });
    });
    // B9.41: a unit whose exit from its Location fails has lost WA all the same, and takes none again in that MPh unless it must.
    r.on<{ unit: PieceId }>({
      id: 'asl.wa.failedExit',
      event: 'asl.cz.repulsed',
      handler(ctx, ev) {
        const p = ctx.state.pieces[ev.payload.unit];
        if (!p || !obstacles(ctx).length) return;
        ctx.emit('asl.wa.note', { noReclaim: [...new Set([...(waNote(ctx).noReclaim ?? []), p.id])].sort() });
        if (p.tags[WA_TAG] !== undefined) setWa(ctx, p, false, 'started to enter another Location (ASLRB B9.41)');
      },
    });
    // After every action: the forfeit window for the side just attacked, where units of its own in that Location hold WA they
    // may give up; the openings and the B9.41 bar end with their phase.
    r.afterAction({
      id: 'asl.wa.window',
      run(ctx) {
        if (ctx.state.phase === 'setup' || !obstacles(ctx).length) return;
        const note = waNote(ctx);
        const key = `${ctx.state.turn}|${ctx.state.attacker}|${ctx.state.phase}`;
        const top = ctx.state.decisions[ctx.state.decisions.length - 1];
        let side: SideId | null = null;
        const at = note.attackAt;
        if (note.attackBy) {
          side = otherSide(ctx.state, note.attackBy);
          ctx.emit('asl.wa.note', { attackBy: null });
        }
        // A new phase ends the openings and the B9.41 bar; the first phase seen only starts the count.
        if (note.phase !== key) ctx.emit('asl.wa.note', note.phase === undefined ? { phase: key } : { phase: key, open: [], asked: [], noReclaim: [] });
        if (!side || !at || !top || top.kind === WA_WINDOW_DECISION || top.kind === WA_RPH_DECISION || top.kind === WA_CLAIM_DECISION || ctx.state.phase === 'RPh') return;
        if (voluntaryHolders(ctx, side).some((p) => p.loc.kind === 'hex' && p.loc.hex === at)) ctx.pushDecision({ kind: WA_WINDOW_DECISION, owner: side, deadlineClass: 'interrupt', data: { hex: at } });
      },
    });
    // B9.324's contest: none without a concealment ruleset; any concealed or Dummy denier then simply forfeits.
    r.procedure<WaContestFn>(WA_CONTEST, () => (ctx, p) => {
      for (const e of waDeniers(ctx, p)) setWa(ctx, e, false, 'a claim across the hexside (ASLRB B9.324)');
      return true;
    });
    let busy = false;
    const run = (ctx: Ctx) => {
      if (busy || !obstacles(ctx).length) return;
      busy = true;
      try {
        sweep(ctx);
      } finally {
        busy = false;
      }
    };
    for (const event of ['piece.moved', 'piece.tagged', 'piece.eliminated', 'turn.phaseStarted', 'asl.fort.removed', 'asl.fort.revealed']) r.on({ id: `asl.wa.sweep.${event}`, event, handler: run });

    // B9.322: at the end of any RPh, ASOP 1.32B, the ATTACKER first: once the DEFENDER's rallying is done, the
    // ATTACKER's WA step and then the DEFENDER's, each only for a side with a claim or forfeit open to it.
    r.event<{ step: 'attacker' | 'defender' | null }>({
      type: 'asl.wa.rph',
      apply(d, p) {
        if (p.step) d.ext[WA_RPH_EXT] = p.step;
        else delete d.ext[WA_RPH_EXT];
      },
    });
    const askWa = (ctx: Ctx, side: SideId) => ctx.pushDecision({ kind: WA_RPH_DECISION, owner: side, deadlineClass: 'turn' });
    const nextWaStep = (ctx: Ctx) => {
      const att = ctx.state.attacker;
      const def = otherSide(ctx.state, att);
      const step = ctx.state.ext[WA_RPH_EXT] as 'attacker' | 'defender' | undefined;
      if (!step && waChoices(ctx, att)) {
        ctx.emit('asl.wa.rph', { step: 'attacker' });
        askWa(ctx, att);
        return;
      }
      if (step !== 'defender' && waChoices(ctx, def)) {
        ctx.emit('asl.wa.rph', { step: 'defender' });
        askWa(ctx, def);
        return;
      }
      if (step) ctx.emit('asl.wa.rph', { step: null });
      const decision: Decision = { id: 'auto', kind: PHASE_DECISION, owner: def, deadlineClass: 'turn' };
      ctx.proc<PhaseDoneFn>(PHASE_DONE)(ctx, { ...decision, data: { waDone: true } });
    };
    r.procedure<PhaseDoneFn>(PHASE_DONE, (next) => (ctx, decision) => {
      if (ctx.state.phase !== 'RPh' || decision.owner === ctx.state.attacker || decision.data?.['waDone'] || !obstacles(ctx).length) return next!(ctx, decision);
      nextWaStep(ctx);
    });
    r.action<Action & { type: 'wa.done' }>({
      type: 'wa.done',
      decisionKinds: [WA_RPH_DECISION, WA_WINDOW_DECISION],
      legal: () => [{ type: 'wa.done' }],
      resolve(ctx, _a, d) {
        ctx.popDecision();
        if (d.kind === WA_RPH_DECISION) nextWaStep(ctx);
      },
    });
    // The answer to a claim asked in the middle of an enemy move: the suspended move takes it up (`sweep`).
    r.action<WaAnswerAction>({
      type: 'wa.answer',
      decisionKinds: [WA_CLAIM_DECISION],
      legal(_env, d) {
        const units = (d.data?.['units'] as PieceId[] | undefined) ?? [];
        return [{ type: 'wa.answer', claim: [] }, { type: 'wa.answer', claim: units }];
      },
      validate(_env, a, d) {
        const units = (d.data?.['units'] as PieceId[] | undefined) ?? [];
        return Array.isArray(a.claim) && a.claim.every((u) => units.includes(u)) ? null : 'Claim WA with the units named, or with none';
      },
      resolve() {
        throw new Error('answered through the suspended resolution');
      },
    });

    for (const type of ['wa.claim', 'wa.forfeit'] as const) {
      r.action<WaAction>({
        type,
        decisionKinds: [PHASE_DECISION, WA_RPH_DECISION, WA_WINDOW_DECISION],
        legal(env, d) {
          if (!obstacles(env).length) return [];
          return Object.values(env.state.pieces)
            .filter((p) => p.side === d.owner && p.loc.kind === 'hex')
            .sort(byId)
            .filter((p) => (type === 'wa.claim' ? waClaimTime(env, p, d) && !waClaimIllegal(env, p) : waForfeitTime(env, d.owner, d) && !waForfeitIllegal(env, p)))
            .map((p) => ({ type, unit: p.id }) as WaAction);
        },
        validate(env, a) {
          const p = env.state.pieces[a.unit];
          if (!p || p.side !== a.side) return 'Not your unit';
          const d = env.state.decisions[env.state.decisions.length - 1];
          if (env.state.phase === 'RPh' && !waPhase(env, a.side, d)) return 'In the RPh WA is claimed or forfeited at its end, the ATTACKER first (ASLRB B9.322)';
          if (type === 'wa.claim' && !waClaimTime(env, p, d)) return 'WA is claimed in your MPh or APh, at the end of a RPh, or when every enemy across has lost or given it up (ASLRB B9.322)';
          if (type === 'wa.forfeit' && !waForfeitTime(env, a.side, d)) return 'WA is forfeited when you have the move, or once an enemy action is completed (ASLRB B9.322)';
          return type === 'wa.claim' ? waClaimIllegal(env, p) : waForfeitIllegal(env, p);
        },
        resolve(ctx, a) {
          // B9.324: a claim over a hexside a concealed or Dummy enemy may hold WA over is contested first.
          if (type === 'wa.claim' && waUnseenAcross(ctx, pieceOf(ctx, a.unit)).length) markContested(ctx, pieceOf(ctx, a.unit));
          const ok = type === 'wa.forfeit' || ctx.proc<WaContestFn>(WA_CONTEST)(ctx, pieceOf(ctx, a.unit));
          if (ok) setWa(ctx, pieceOf(ctx, a.unit), type === 'wa.claim', type === 'wa.claim' ? 'claimed (ASLRB B9.322)' : 'forfeited (ASLRB B9.322)');
          // The end-of-RPh step stays open for more claims until the side is done (or has nothing left to choose).
          const d = ctx.state.decisions[ctx.state.decisions.length - 1];
          if (d?.kind === WA_RPH_DECISION && !waChoices(ctx, a.side)) {
            ctx.popDecision();
            nextWaStep(ctx);
          }
          // The forfeit window closes when nothing is left to give up.
          if (d?.kind === WA_WINDOW_DECISION && !voluntaryHolders(ctx, a.side).length) ctx.popDecision();
          // B9.322: a unit claiming in its MPh while its stack's move is open draws the First Fire its MF spent allows.
          const ms = moveState(ctx);
          if (ok && type === 'wa.claim' && d?.kind === PHASE_DECISION && ctx.state.phase === 'MPh' && ms?.hex && !ms.vehicle && [...ms.units, ...(ms.stopped ?? [])].includes(a.unit) && ms.hexesEntered > 0) moveInternals.offerFirstFire(ctx);
        },
      });
    }
    void statics;
  },
};

/**
 * B9.324: `p` claims WA over a hexside an enemy concealed unit or Dummy stack may hold it over. True when the claim stands
 * (the enemy's WA forfeited), false when the enemy showed a non-Dummy unit and keeps it.
 */
export const WA_CONTEST = 'asl.wa.contest';
export type WaContestFn = (ctx: Ctx, p: Piece) => boolean;

/** Units across a wall hexside of `p` the claimant cannot see the WA of (concealed, or "?"): who a claim is contested with. */
export function waUnseenAcross(env: QueryEnv, p: Piece): Piece[] {
  if (p.loc.kind !== 'hex') return [];
  const hex = p.loc.hex;
  const enemy = otherSide(env.state, p.side);
  const across = new Set(wallSidesOf(env, p).map((o) => acrossObstacle(o, hex)));
  return Object.values(env.state.pieces).filter((e) => e.side === enemy && e.loc.kind === 'hex' && across.has(e.loc.hex) && unseen(e)).sort(byId);
}

/** Forfeit `e`'s WA (B9.324). */
export const forfeitWa = (ctx: Ctx, e: Piece, reason: string) => setWa(ctx, e, false, reason);

/** The WA a viewer may see for the board's chits: the units claiming it, by Location. */
export function waUnits(env: QueryEnv): Record<LocId, PieceId[]> {
  const out: Record<LocId, PieceId[]> = {};
  for (const p of Object.values(env.state.pieces).sort(byId)) if (hasWa(env, p)) (out[locOf(env.state, p)!] ??= []).push(p.id);
  return out;
}
