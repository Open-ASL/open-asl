import type { Action, HexId, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { acrossSide, mod6, sideToward } from '../common/hexCorners';
import { hexOfLoc, locOf, type LocId } from '../common/location';
import { hexsideCrossing } from '../common/map';
import { byId, defOf, statics, swHeldBy } from '../common/pieces';
import { UNKNOWN_DEF_ID } from '../common/statics';
import { PHASE_DECISION } from '../common/turn';
import { firingSideOf, simpleDeclarations, type FireAttackCtx, type FireDeclaration } from '../sk1/fire';
import { eliminate } from '../sk1/morale';
import { terrainOf, type LosTrace } from '../sk1/terrain';
import { moveInternals, moveState, ppCarried, type MoveState } from '../sk1/movement';
import { T, isBroken, isCx, isGoodOrder, isPinned, mmc, pieceOf, setTags, smc } from '../sk1/status';
import { weatherOf } from '../sk1/weather';
import { heightOf, levelOf } from '../sk2/elevation';
import { isSmokeAmmo } from '../sk2/ammo';
import type { ShotCtx } from '../sk2/ordnance';
import { shotWeaponOf } from '../sk2/status';
import { isHidden } from '../sk2/status';
import { concealmentActive, dropConcealment } from '../sk4/concealment';
import { concealedAt, standInDoneTags } from '../sk4/status';
import { cliffBetween } from './cliffs';
import { isGurkha } from './nationality';
import { windAt } from './wind';

/*
 * Climbing (ASLRB B11.4-B11.434). Full ASL only. The one way across a cliff hexside.
 * - B11.4, B11.43: only Good Order Infantry, with all of its MF: the moving stack declares it before spending any
 *   (`move.climb`). The units stand in the lower hex of the hexside, on the cliff face at a level (the Climb counter:
 *   the `climb` tag), beside one corner of the hexside (`climbAt`). A stack at the foot starts at the lower hex's level, one
 *   at the top is put on the face at the upper hex's.
 * - B11.41: the Falling DR, made in the MPh the climb is declared and in each MPh after, by each unit: 9 or less, one
 *   level up or down; 10 or 11, no progress, still Climbing; 12 or more, eliminated with the SW it possesses. No leader
 *   modifies it; +1 each for rain, for snow of any kind and for Heavy Winds in effect (`fallingDrm`). Not broken or
 *   wounded; no more PP than its CX IPC, one less than its normal IPC: a unit that is CX already (as every unit on the
 *   face is) has had that PP taken off its IPC and loses no second one.
 * - B11.433: a Commando (a Gurkha here) makes no progress only on a 12, and falls only on a 13 or more.
 * - B11.42, B11.434: on the face a unit is CX and using Hazardous Movement (-2), is never pinned, has no favourable TEM
 *   on the IFT (the hex's own, Height Advantage, a wall's or hedge's: `asl.climb.no-tem`; Hindrances still apply),
 *   and is eliminated if it breaks or is wounded. B11.4: it recovers and transfers no SW, and moves or advances only by
 *   Climbing.
 * - B11.431: it fires only in its own AFPh, inherent Small Arms only, never beyond Normal Range.
 * - B11.432: in the APh a unit at the level of the upper hex may advance across the hexside, and one at the level of the
 *   lower hex may step off the face; either way it is CX. Stepping off is its choice.
 * - B11.42, fire at it: Small Arms and SW fire is declared at the corner of the hex a Climbing unit is at
 *   (`FireDeclaration.face`): the attack is on the units on the face at that corner alone, each of them reached only when
 *   every firing Location sees the corner at its level on the face (`climberSeenFrom`), and fire declared at the hex
 *   reaches no unit on a face. A LOS is never drawn from the far side of the cliff hexside, but from one of the hexside's
 *   two hexes. Read as: a firer whose hex lies beyond the line of the hexside, on the upper hex's side, would see it
 *   through the cliff; one on that line (the third hex at either corner) sees along it.
 * - B11.42, Indirect Fire: above the base level of its hex a Climbing unit is attacked by a mortar's hit only when the
 *   line of fire enters the hex by the hexside opposite the cliff (`ordnance.hitSpares`).
 *   Defensive First Fire is at the moving stack: at a stack moving on the face it is traced to the stack's own corner,
 *   which the declaration may name (`face`, no other corner) or leave to the hex, the centre dot of the hex in sight or
 *   not (`fire.los`, `LosTrace.faceOnly`). With no LOS to that corner the fire is wasted and leaves no Residual FP
 *   (A6.11). An ordnance hit on the hex reaches a unit on the face only if seen at its corner.
 * - B11.431: its own fire is traced from its corner at its level, by the same thread (`climberLos`); a stack with units
 *   on the face and off it needs both LOS. That level is its height as a firer: a target no higher has no Height Advantage
 *   over it (`asl.climb.firer-level`).
 * - B11.43: each level of the face stacks apart from the hex and from the other levels (`stack.apart`,
 *   `asl/overstacking.ts`).
 * - Concealment (A12.14): a concealed unit keeps its "?" on the face, but Climbing is movement that is not Assault
 *   Movement: each Climb costs the "?" in the LOS of a Good Order enemy ground unit within 16 hexes, as any such move
 *   does (a Hindrance short of blocking the LOS does not save it), judged where the unit is after its Falling DR. That
 *   LOS, and the one for every other "?" loss of a unit on the face, is the one to its corner at its level
 *   (`'concealment.watcherSees'`).
 * - B11.42, the other attacks at a corner. Ordnance (`OrdnanceShot.face`): the Infantry or Area Target Type, or IFE, by
 *   Direct Fire, its LOS to the corner; its To Hit DR has no TEM of the hex, Height Advantage, wall or entrenchment, and
 *   takes the -2 of Hazardous Movement, which the IFT DR of its hit then does not take again; a hit is on the units at the
 *   corner the weapon sees, and a Direct Fire shot at the hex reaches no unit on a face. The same To Hit DRM hold for
 *   Defensive First Fire at a stack Climbing, traced to its corner (none to it: a shot with no LOS). A mortar's fire is
 *   placed in the hex (the Indirect Fire sentence above), never at a corner. Spraying Fire: either target point, or both,
 *   may be a corner (`FireDeclaration.face`, `sprayFace`; `asl/sprayingFire.ts`). A Thrown DC: at the units at a corner
 *   the thrower sees that are not a full level above him (`asl/dcThrown.ts`). A Fire Lane attacks a unit on the face only
 *   at the level of the Location it exerts FP in and where its manning Infantry sees the unit's corner
 *   (`'fireLane.reaches'`), and none is declared with fire at a stack on the face off the MG's level.
 * Not here: the LOS between two units each on a face (traced from the firer's corner to the hex), the overstacking penalty
 * of the face's own attacks (A5.12), OBA's line of fire (B11.42), unpossessed equipment on the face (B11.43), the pin on
 * stepping off under another movement penalty (B11.432), berserk units, scaling buildings and bridges (B11.4), Bounding
 * First Fire and Residual FP at a corner, a Snap Shot or a MOL at one.
 */

/** The level a unit stands at on a cliff face (the Climb counter's number). */
export const CLIMB = 'climb';
/** The hexside and corner of that face: `<upper hex>|<corner of the lower hex>`. */
export const CLIMB_AT = 'climbAt';
/** Event: a unit's Falling DR and what came of it (B11.41). */
export const CLIMB_EVENT = 'asl.climb';

export type ClimbAction = Action & { type: 'move.climb'; across: HexId; corner: number; dir?: 'up' | 'down' };
export type ClimbOffAction = Action & { type: 'climb.off'; units: PieceId[] };

export const isClimbing = (p: Piece | undefined): boolean => !!p && typeof p.tags[CLIMB] === 'number';
export const climbLevel = (p: Piece): number => p.tags[CLIMB] as number;
/** The face a Climbing unit is on: the lower hex it stands in, the upper hex, and its corner of the lower hex. */
export function climbFace(p: Piece): { lower: HexId; upper: HexId; corner: number } | null {
  if (!isClimbing(p) || p.loc.kind !== 'hex' || typeof p.tags[CLIMB_AT] !== 'string') return null;
  const [upper, corner] = (p.tags[CLIMB_AT] as string).split('|');
  return { lower: p.loc.hex, upper: upper!, corner: Number(corner) };
}

/** A Climbing unit with its place on the face recorded. */
const onTheFace = (p: Pick<Piece, 'tags'>): boolean => typeof p.tags[CLIMB] === 'number' && typeof p.tags[CLIMB_AT] === 'string';
/** A Climbing unit's place on the face as one key: the upper hex, the corner and the level. Units of one key are one pile. */
const facePlace = (p: Pick<Piece, 'tags'>): string => `${p.tags[CLIMB_AT]}|${p.tags[CLIMB]}`;
/**
 * The pile on the face that the "?" counters of one Location and side lie on, as one of its units (A12.1): `concealed`
 * is the side's concealed units there. A "?" lies on units it conceals, so the counters stay in the hex while a concealed
 * unit stands in it (null, as with none on the face); with every one on the face they go on the first pile, in the order
 * of the piles' places.
 */
export function qmarkFacePile<P extends Pick<Piece, 'tags'>>(concealed: P[]): P | null {
  if (!concealed.length || !concealed.every(onTheFace)) return null;
  return concealed.reduce((a, b) => (facePlace(b) < facePlace(a) ? b : a));
}

/** The two corners (of the lower hex) of the cliff hexside between `lower` and `upper`, or null when it is no cliff. */
export function climbCorners(env: QueryEnv, lower: HexId, upper: HexId): [number, number] | null {
  if (!cliffBetween(env, lower, upper)) return null;
  const k = sideToward(statics(env).map, lower, upper);
  return k === null ? null : [mod6(k), mod6(k + 1)];
}

/** The cliff hexside of a face as the LOS code reads a hexside: from the lower hex, toward the upper. */
const faceSide = (env: QueryEnv, f: { lower: HexId; upper: HexId }, k: number) => ({ id: 'climb', kind: 'wall' as const, a: f.lower, b: f.upper, k, level: 0, hillside: false, tem: 0, extension: [] });

const SEEN: LosTrace = { clear: true, hindrance: 0, parts: [] };
const THROUGH_CLIFF = 'the cliff hexside it is Climbing: a LOS is drawn through it only from one of its two hexes (ASLRB B11.42)';

/**
 * The LOS between Climbing unit `p` and Location `other` (B11.42, B11.431: the same thread both ways, A6.5): clear between
 * it and either hex of the cliff hexside; to anywhere else traced from its corner at its level on the face, and never to
 * a hex beyond the hexside.
 */
export function climberLos(env: QueryEnv, other: LocId, p: Piece): LosTrace {
  const f = climbFace(p);
  if (!f) return SEEN;
  const hex = hexOfLoc(other);
  if (hex === f.lower || hex === f.upper) return SEEN;
  const map = statics(env).map;
  const k = sideToward(map, f.lower, f.upper);
  if (k === null || !map.hex(hex)) return { clear: false, hindrance: 0, parts: [], blockedBy: THROUGH_CLIFF };
  const at = { hex: f.lower, height: climbLevel(p), vertex: f.corner };
  if (hexsideCrossing(map, { hex, height: 0 }, at, faceSide(env, f, k)).vertexFrom === f.upper) return { clear: false, hindrance: 0, parts: [], blockedBy: THROUGH_CLIFF };
  return env.query('los.trace', { from: other, to: f.lower, toAt: { vertex: f.corner, height: climbLevel(p) } }, SEEN);
}
/** Whether a firer in Location `from` sees Climbing unit `p` (B11.42). */
export const climberSeenFrom = (env: QueryEnv, from: LocId, p: Piece): boolean => climberLos(env, from, p).clear;

/** Whether a line of fire from `fromHex` enters the lower hex of a face by the hexside opposite its cliff (B11.42). */
function entersOpposite(env: QueryEnv, fromHex: HexId, f: { lower: HexId; upper: HexId }): boolean {
  const map = statics(env).map;
  const k = sideToward(map, f.lower, f.upper);
  if (k === null || !map.hex(fromHex) || fromHex === f.lower) return false;
  const beyond = acrossSide(map, f.lower, mod6(k + 3));
  if (!beyond) return false;
  const c = hexsideCrossing(map, { hex: fromHex, height: 0 }, { hex: f.lower, height: 0 }, faceSide(env, { lower: f.lower, upper: beyond }, mod6(k + 3)));
  return c.crossed && !c.along;
}

/** The units of the side `side` fires on that are Climbing at `corner` of the target Location's hex (B11.42), in id order. */
export const faceTargets = (env: QueryEnv, target: LocId, corner: number, side: SideId): Piece[] =>
  Object.values(env.state.pieces)
    .filter((p) => p.side !== side && p.loc.kind === 'hex' && p.loc.hex === hexOfLoc(target) && climbFace(p)?.corner === corner)
    .sort(byId);

/** The corners of `target`'s hex with units on a cliff face that `side` fires on (B11.42), in order. */
export const faceCorners = (env: QueryEnv, target: LocId, side: SideId): number[] => [
  ...new Set(
    Object.values(env.state.pieces)
      .filter((p) => p.side !== side && p.loc.kind === 'hex' && p.loc.hex === hexOfLoc(target))
      .map((p) => climbFace(p)?.corner)
      .filter((c): c is number => c !== undefined),
  ),
].sort();

/** The best LOS from `from` to the units of the other side Climbing at `corner` of `target`'s hex: a clear one with the least Hindrance, else the first blocked. */
function faceLos(env: QueryEnv, from: LocId, target: LocId, corner: number, side: SideId, fallback: LosTrace): LosTrace {
  const traces = faceTargets(env, target, corner, side).map((p) => climberLos(env, from, p));
  const seen = traces.filter((t) => t.clear).sort((a, b) => a.hindrance - b.hindrance)[0];
  return seen ? { ...seen, faceOnly: true as const } : (traces[0] ?? fallback);
}

/** An ordnance shot aimed at units on a cliff face: at their corner, or Defensive First Fire at a stack all of it Climbing. */
const shotAtFace = (sc: ShotCtx, env: QueryEnv): boolean => sc.shot.face !== undefined || (!!sc.moving?.length && sc.moving.every((u) => isClimbing(env.state.pieces[u])));

const isInfantry = (env: QueryEnv, p: Piece) => !!mmc(env, p) || !!smc(env, p);
/** A "?" counter of a concealed stack: it goes where its units go and is no unit itself. */
const isCz = (p: Piece) => p.defId === 'asl.cz' || p.defId === 'asl.cz5';
const wounded = (p: Piece) => ((p.tags[T.wounds] as number | undefined) ?? 0) > 0;

/** The PP a unit may carry up or down a cliff (B11.41): its CX IPC, one less than its normal IPC, taken off once. */
export const climbIpc = (env: QueryEnv, p: Piece): number => {
  const ipc = env.query('unit.ipc', { unit: p.id }, 0);
  return isCx(p) ? ipc : Math.max(0, ipc - 1);
};

/**
 * The DRM to a Falling DR made in `hex` (B11.41): +1 each for rain, for snow of any kind (falling, or on the ground) and
 * for Heavy Winds in effect there. Gusts are not Heavy Winds.
 */
export function fallingDrm(env: QueryEnv, hex: HexId): { drm: number; notes: string[] } {
  const w = weatherOf(env);
  const notes = [...(w.sky === 'rain' ? ['+1 rain'] : []), ...(w.sky === 'fallingSnow' || w.ground === 'snow' ? ['+1 snow'] : []), ...(windAt(env, hex).force === 'heavy' ? ['+1 Heavy Winds'] : [])];
  return { drm: notes.length, notes };
}

/** Why these units may not Climb, whatever the cliff (B11.4, B11.41), or null: Good Order Infantry, unwounded, carrying no more than their IPC less one. */
export function climbersIllegal(env: QueryEnv, ids: PieceId[]): string | null {
  for (const p of ids.map((u) => pieceOf(env, u)).filter((q) => !isCz(q))) {
    if (!isInfantry(env, p) || isBroken(p) || !isGoodOrder(env, p)) return `${p.id} is not Good Order Infantry: it may not Climb (ASLRB B11.4)`;
    if (wounded(p)) return `${p.id} is wounded: it may not Climb (ASLRB B11.41)`;
    const ipc = climbIpc(env, p);
    if (ppCarried(env, p.id) > ipc) return `${p.id} carries more than its IPC less one (${ipc} PP): it may not Climb (ASLRB B11.41)`;
  }
  return null;
}

/** What the moving stack's climb across the hexside to `across` would be, or why it may not Climb (B11.4-B11.43). */
export function climbPlan(env: QueryEnv, a: Pick<ClimbAction, 'across' | 'corner' | 'dir'>): { lower: HexId; upper: HexId; low: number; high: number; from: number; dir: 'up' | 'down'; starting: boolean } | string {
  const ms = moveState(env);
  if (!ms || env.state.phase !== 'MPh') return 'No stack is moving';
  if (ms.vehicle || ms.manhandle) return 'Only Good Order Infantry Climb (ASLRB B11.4)';
  if (!ms.hex || ms.off) return 'A climb starts on the map';
  if (ms.halted || ms.ending) return 'The stack has ended its movement';
  if (ms.hexesEntered > 0 || ms.mfHere > 0 || ms.units.some((u) => (ms.spent[u] ?? 0) > 0)) return "Climbing takes all of a unit's MF: nothing may be spent before it (ASLRB B11.43)";
  const unfit = climbersIllegal(env, ms.units);
  if (unfit) return unfit;
  const units = ms.units.map((u) => pieceOf(env, u)).filter((p) => !isCz(p));
  const on = units.filter((p) => isClimbing(p));
  if (on.length && on.length !== units.length) return 'Units on the cliff face and units off it Climb separately';
  const starting = on.length === 0;
  let lower: HexId;
  let upper: HexId;
  if (starting) {
    if (!cliffBetween(env, ms.hex, a.across)) return `${ms.hex}–${a.across} is no cliff hexside (ASLRB B11.4)`;
    [lower, upper] = levelOf(env, ms.hex) <= levelOf(env, a.across) ? [ms.hex, a.across] : [a.across, ms.hex];
  } else {
    const faces = on.map((p) => climbFace(p)!);
    if (faces.some((f) => f.upper !== faces[0]!.upper || f.corner !== faces[0]!.corner) || on.some((p) => climbLevel(p) !== climbLevel(on[0]!))) return 'Units at different places on the cliff face Climb separately';
    lower = ms.hex;
    upper = faces[0]!.upper;
    if (a.across !== upper) return `The stack is Climbing the ${lower}–${upper} hexside`;
    if (a.corner !== faces[0]!.corner) return 'The stack keeps the corner of the hexside it is Climbing at';
  }
  const corners = climbCorners(env, lower, upper);
  if (!corners || !corners.includes(a.corner)) return 'A climb is made at one of the two corners of the cliff hexside (ASLRB B11.42)';
  const low = levelOf(env, lower);
  const high = levelOf(env, upper);
  if (high <= low) return 'A cliff is climbed between two levels (ASLRB B11.43)';
  const from = starting ? (ms.hex === lower ? low : high) : climbLevel(on[0]!);
  const dir = a.dir ?? (from <= low ? 'up' : from >= high ? 'down' : undefined);
  if (!dir) return 'Partway up the cliff the stack says whether it ascends or descends (ASLRB B11.43)';
  if ((dir === 'up' && from >= high) || (dir === 'down' && from <= low)) return dir === 'up' ? 'The stack is at the top of the cliff: it advances across in the APh (ASLRB B11.432)' : 'The stack is at the foot of the cliff: it steps off in the APh (ASLRB B11.432)';
  return { lower, upper, low, high, from, dir, starting };
}

/** What a Final Falling DR does (B11.41; a Commando, B11.433). */
export function fallingResult(final: number, commando: boolean): 'climbs' | 'stays' | 'falls' {
  if (commando) return final >= 13 ? 'falls' : final === 12 ? 'stays' : 'climbs';
  return final >= 12 ? 'falls' : final >= 10 ? 'stays' : 'climbs';
}

/** Why the units may not leave the cliff face now (B11.432), or null: in their APh, at the level of the top or of the foot. */
export function climbOffIllegal(env: QueryEnv, a: ClimbOffAction): string | null {
  if (env.state.phase !== 'APh') return 'A unit leaves its Climb counter in its APh (ASLRB B11.432)';
  if (!a.units.length) return 'Name the units leaving the cliff face';
  for (const u of a.units) {
    const p = env.state.pieces[u];
    const f = p && climbFace(p);
    if (!p || p.side !== a.side || !f) return `${u} is not Climbing`;
    const level = climbLevel(p);
    if (level !== levelOf(env, f.upper) && level !== levelOf(env, f.lower)) return `${u} is partway up the cliff: it leaves it at the level of the top or of the foot (ASLRB B11.432)`;
  }
  return null;
}

/** The favourable TEM of its target hex an IFT attack's DRM took (B11.42 gives a Climbing unit none), or 0. */
function hexTemTaken(env: QueryEnv, attack: FireAttackCtx): number {
  const t = env.explain('fire.drm', { attack }, 0).trace.find((x) => x.id === 'sk1.drm.tem' && !x.suppressedBy);
  return t ? Math.max(0, (t.after as number) - (t.before as number)) : 0;
}
/** The TEM a unit has of its own in an IFT attack, which a unit on the face never has (B11.42). */
const CLIMB_NO_TEM = ['sk2.drm.height-advantage', 'asl.roadblock.tem'];

const anyClimbing = (env: QueryEnv, ms: MoveState) => ms.units.some((u) => isClimbing(env.state.pieces[u]));

/**
 * The units of the moving stack in `target`'s hex when all of them are on the cliff face: the stack Defensive First Fire
 * there is at, at its corner (B11.42). `moving` is the stack the fire was declared at, else the one now moving.
 */
const movingClimbers = (env: QueryEnv, target: LocId, moving?: PieceId[]): Piece[] => {
  const hex = hexOfLoc(target);
  const there = (moving ?? moveState(env)?.units ?? []).map((u) => env.state.pieces[u]).filter((p): p is Piece => !!p && p.loc.kind === 'hex' && p.loc.hex === hex);
  return there.length && there.every((p) => isClimbing(p)) ? there.sort(byId) : [];
};
/** The LOS of Defensive First Fire from `from` to the moving stack `on` the face: a clear one with the least Hindrance, else the first blocked. */
function movingFaceLos(env: QueryEnv, from: LocId, on: Piece[]): LosTrace {
  const traces = on.map((p) => climberLos(env, from, p));
  return traces.filter((t) => t.clear).sort((a, b) => a.hindrance - b.hindrance)[0] ?? traces[0]!;
}

export const aslClimbingModule: RuleModule = {
  id: 'asl.climbing',
  ref: 'ASLRB B11.4-B11.434',
  summary: 'Climbing a cliff hexside: all MF, a Falling DR each MPh for a level up or down, CX and Hazardous Movement on the face, off it in the APh.',
  requires: ['asl.cliffs', 'sk1.movement', 'sk1.fire', 'sk1.morale'],
  install(r) {
    // The "?" of concealed units on the face stand there with them: a Climb counter and its vertex are in plain view, as
    // fire at the units is traced to that corner (B11.42; A12.1). Each pile on the face (one corner, one level) is a "?"
    // of its own for the enemy, as high as its units and the weapons they hold; the "?" counters and the concealed units
    // in the hex keep the Location's own stand-in, which is on the face too when no concealed unit stands in the hex
    // (`qmarkFacePile`).
    r.contribute({
      id: 'asl.climbing.standIn',
      query: 'piece.standIn',
      layer: 950,
      ref: 'ASLRB B11.42, A12.1',
      apply(v, { piece }, env) {
        const p = env.state.pieces[piece];
        if (!v || v.defId !== UNKNOWN_DEF_ID || !p || p.loc.kind !== 'hex') return v;
        const under = concealedAt(env, locOf(env.state, p)!, p.side).filter((q) => !isHidden(q));
        const onFace = under.filter(onTheFace);
        if (!onFace.length) return v;
        const top = qmarkFacePile(under);
        const pile = (of: Piece) => onFace.filter((q) => facePlace(q) === facePlace(of));
        const height = (units: Piece[]) => units.reduce((n, q) => n + 1 + swHeldBy(env.state, q.id).filter((w) => !isHidden(w)).length, 0);
        const where = (of: Piece) => ({ [CLIMB]: climbLevel(of), [CLIMB_AT]: of.tags[CLIMB_AT]! });
        const mine = onFace.find((q) => q.id === p.id);
        if (mine && !(top && facePlace(top) === facePlace(mine))) {
          const units = pile(mine);
          return { id: `${v.id}|${facePlace(mine)}`, defId: UNKNOWN_DEF_ID, side: v.side, loc: v.loc, tags: { concealed: true, counters: height(units), ...standInDoneTags(units), ...where(mine) } };
        }
        // The Location's own stand-in, less the piles that stand apart from it.
        const apart = height(top ? onFace.filter((q) => facePlace(q) !== facePlace(top)) : onFace);
        const tags: Piece['tags'] = { ...v.tags, ...(top ? where(top) : {}) };
        if (typeof v.tags['counters'] === 'number') tags['counters'] = v.tags['counters'] - apart;
        return { ...v, tags };
      },
    });
    r.event<{ unit: PieceId; lower: HexId; upper: HexId; corner: number; from: number; to: number; dr: number[]; drm?: number; notes?: string[]; final: number; outcome: 'climbs' | 'stays' | 'falls'; dir: 'up' | 'down'; commando?: true }>({ type: CLIMB_EVENT, apply() {} });
    r.event<{ units: PieceId[]; lower: HexId; upper: HexId; to: HexId }>({ type: 'asl.climb.off', apply() {} });

    r.action<ClimbAction>({
      type: 'move.climb',
      decisionKinds: [PHASE_DECISION],
      legal(env) {
        const ms = moveState(env);
        if (!ms?.hex || env.state.phase !== 'MPh' || ms.vehicle) return [];
        const map = statics(env).map;
        const on = ms.units.map((u) => pieceOf(env, u)).find((p) => isClimbing(p));
        const face = on ? climbFace(on) : null;
        const sides = face ? [face.upper] : map.neighbors(ms.hex).filter((n) => cliffBetween(env, ms.hex!, n));
        const out: ClimbAction[] = [];
        for (const across of sides) {
          const [lower, upper] = face ? [face.lower, face.upper] : levelOf(env, ms.hex) <= levelOf(env, across) ? [ms.hex, across] : [across, ms.hex];
          for (const corner of face ? [face.corner] : (climbCorners(env, lower, upper) ?? [])) {
            for (const dir of ['up', 'down'] as const) {
              const a = { type: 'move.climb' as const, across, corner, dir };
              if (typeof climbPlan(env, a) !== 'string') out.push(a as ClimbAction);
            }
          }
        }
        return out;
      },
      validate(env, a) {
        const plan = climbPlan(env, a);
        return typeof plan === 'string' ? plan : null;
      },
      resolve(ctx, a) {
        const plan = climbPlan(ctx, a) as Exclude<ReturnType<typeof climbPlan>, string>;
        let ms = moveState(ctx)!;
        const all = [...ms.units].sort();
        const units = all.filter((u) => !isCz(pieceOf(ctx, u)));
        // From the top the stack is put on the face, in the lower hex (B11.43), its "?" with it.
        if (plan.starting && ms.hex !== plan.lower) {
          for (const u of all) ctx.emit('piece.moved', { id: u, loc: { kind: 'hex', hex: plan.lower } });
          ms = { ...moveState(ctx)!, from: ms.hex, hex: plan.lower };
          ctx.emit('sk1.move.state', { state: ms });
        }
        for (const u of units) setTags(ctx, u, { [CLIMB]: plan.from, [CLIMB_AT]: `${plan.upper}|${a.corner}`, [T.cx]: true });
        // All of its MF (B11.43): the move is over where it stands, Hazardous Movement to the First Fire it draws.
        const left = Math.max(1, ...units.map((u) => (ms.allowance[u] ?? 0) - (ms.spent[u] ?? 0)));
        moveInternals.spendInPlace(ctx, moveState(ctx)!, left, { halted: true, hazardous: true });
        for (const u of units) {
          const p = pieceOf(ctx, u);
          const commando = isGurkha(p);
          const roll = ctx.roll(`Falling DR for ${u}`);
          const { drm, notes } = fallingDrm(ctx, plan.lower);
          const final = roll.total + drm;
          const outcome = fallingResult(final, commando);
          const to = outcome === 'climbs' ? plan.from + (plan.dir === 'up' ? 1 : -1) : plan.from;
          ctx.emit(CLIMB_EVENT, { unit: u, lower: plan.lower, upper: plan.upper, corner: a.corner, from: plan.from, to, dr: roll.dice, ...(drm ? { drm, notes } : {}), final, outcome, dir: plan.dir, ...(commando ? { commando: true as const } : {}) });
          if (outcome === 'climbs') setTags(ctx, u, { [CLIMB]: to });
          else if (outcome === 'falls') {
            for (const s of swHeldBy(ctx.state, u).sort(byId)) ctx.emit('piece.eliminated', { id: s.id });
            eliminate(ctx, u, 'fell from the cliff (ASLRB B11.41)');
          }
        }
        moveInternals.pruneMovers(ctx);
        // A12.14: Climbing is movement that is not Assault Movement, so it costs a "?" in the LOS of a Good Order enemy
        // (`'concealment.watcherSees'`: the LOS to where the unit now is on the face), before the First Fire it draws.
        if (concealmentActive(ctx)) dropConcealment(ctx, units.filter((u) => ctx.state.pieces[u]?.loc.kind === 'hex'), 'moved', [plan.lower]);
        moveInternals.afterMfExpenditure(ctx);
      },
    });

    r.action<ClimbOffAction>({
      type: 'climb.off',
      decisionKinds: [PHASE_DECISION],
      legal(env, d) {
        if (env.state.phase !== 'APh') return [];
        return Object.values(env.state.pieces)
          .filter((p) => p.side === d.owner && isClimbing(p))
          .sort(byId)
          .map((p) => ({ type: 'climb.off', units: [p.id] }) as ClimbOffAction)
          .filter((a) => !climbOffIllegal(env, { ...a, side: d.owner } as ClimbOffAction));
      },
      validate: (env, a) => climbOffIllegal(env, a),
      resolve(ctx, a) {
        for (const u of [...a.units].sort()) {
          const p = pieceOf(ctx, u);
          const f = climbFace(p)!;
          const top = climbLevel(p) === levelOf(ctx, f.upper);
          setTags(ctx, u, { [CLIMB]: null, [CLIMB_AT]: null, [T.cx]: true });
          // At the top it advances across the hexside; at the foot it is on the ground of the lower hex (B11.432).
          if (top) ctx.emit('piece.moved', { id: u, loc: { kind: 'hex', hex: f.upper } });
          ctx.emit('asl.climb.off', { units: [u], lower: f.lower, upper: f.upper, to: top ? f.upper : f.lower });
        }
      },
    });

    // B11.4: no other movement or advance; no SW recovered or transferred.
    const ONLY = 'A Climbing unit moves only by Climbing (ASLRB B11.4)';
    r.contribute({ id: 'asl.climb.step', query: 'move.stepIllegal', ref: 'ASLRB B11.4', apply: (v, { ms }, env) => v ?? (anyClimbing(env, ms) ? ONLY : null) });
    r.contribute({ id: 'asl.climb.bypass', query: 'move.bypassIllegal', layer: 50, ref: 'ASLRB B11.4', apply: (v, { ms }, env) => v ?? (anyClimbing(env, ms) ? ONLY : null) });
    r.contribute({ id: 'asl.climb.no-bypass-steps', query: 'move.bypassSteps', layer: 900, ref: 'ASLRB B11.4', apply: (v, { ms }, env) => (anyClimbing(env, ms) ? [] : v) });
    r.contribute({ id: 'asl.climb.advance', query: 'advance.illegal', ref: 'ASLRB B11.432', apply: (v, { units }, env) => v ?? (units.some((u) => isClimbing(env.state.pieces[u])) ? 'A Climbing unit advances only off its Climb counter (ASLRB B11.432)' : null) });
    r.contribute({ id: 'asl.climb.recover', query: 'recover.illegal', ref: 'ASLRB B11.4', apply: (v, { unit }, env) => v ?? (isClimbing(env.state.pieces[unit]) ? 'A Climbing unit may not recover a SW (ASLRB B11.4)' : null) });
    r.contribute({
      id: 'asl.climb.transfer',
      query: 'transfer.illegal',
      ref: 'ASLRB B11.4',
      apply: (v, { from, to }, env) => v ?? (isClimbing(env.state.pieces[from]) || isClimbing(env.state.pieces[to]) ? 'A Climbing unit may not transfer a SW (ASLRB B11.4)' : null),
    });
    // B11.431: fire only in its AFPh, inherent Small Arms, within Normal Range.
    r.contribute({
      id: 'asl.climb.fire',
      query: 'fire.illegal',
      ref: 'ASLRB B11.431',
      apply(v, { decl, mode }, env) {
        if (v) return v;
        const firers = decl.units.map((u) => env.state.pieces[u]).filter((p): p is Piece => isClimbing(p));
        const holders = decl.sw.map((s) => env.state.pieces[s]).filter((s) => s?.loc.kind === 'held' && isClimbing(env.state.pieces[(s.loc as { by: PieceId }).by]));
        if (!firers.length && !holders.length) return null;
        if (holders.length) return 'A Climbing unit may not use a SW (ASLRB B11.4)';
        if (mode !== 'advancing') return 'A Climbing unit fires only in its AFPh (ASLRB B11.431)';
        const map = statics(env).map;
        for (const p of firers) {
          const d = defOf(env, p);
          const range = 'range' in d ? (d.range as number) : 0;
          if (p.loc.kind === 'hex' && map.distance(p.loc.hex, hexOfLoc(decl.target)) > range) return `${p.id} is Climbing: it never fires beyond its Normal Range (ASLRB B11.431)`;
        }
        return null;
      },
    });
    // B11.42: fire at a corner of the hex is at the enemy units Climbing there, by Small Arms and SW, on its own.
    r.contribute({
      id: 'asl.climb.fire-face',
      query: 'fire.illegal',
      layer: 50,
      ref: 'ASLRB B11.42',
      apply(v, { decl, side, moving }, env) {
        if (v || decl.face === undefined) return v;
        if (moving || env.state.phase === 'MPh') {
          // Defensive First Fire is at the moving stack: the corner it Climbs at may be named, no other.
          if (!movingClimbers(env, decl.target, moving).some((p) => climbFace(p)?.corner === decl.face) || decl.dcThrow !== undefined) return 'Defensive First Fire is at the moving stack: on a cliff face it is traced to the corner it Climbs at (ASLRB B11.42)';
          return decl.at || decl.snap || decl.vsVehicle !== undefined || decl.mol !== undefined ? 'Fire at a corner of a cliff face is an attack of its own on the units Climbing there (ASLRB B11.42)' : null;
        }
        if (decl.at || decl.snap || decl.vsVehicle !== undefined || decl.fireLane?.length || decl.mol !== undefined) return 'Fire at a corner of a cliff face is an attack of its own on the units Climbing there (ASLRB B11.42)';
        if (!faceTargets(env, decl.target, decl.face, side).length) return `No enemy unit is Climbing at that corner of ${hexOfLoc(decl.target)} (ASLRB B11.42)`;
        return null;
      },
    });
    // A spray's second target point at a corner (`sprayFace`) is judged as the first's, by the spray's own check of its
    // second Location (`asl/sprayingFire.ts`); without a spray it names nothing.
    r.contribute({
      id: 'asl.climb.spray-face',
      query: 'fire.illegal',
      layer: 50,
      ref: 'ASLRB B11.42, A9.5',
      apply: (v, { decl }) => v ?? (decl.sprayFace !== undefined && decl.spray === undefined ? 'Only Spraying Fire has a second target point (ASLRB A9.5)' : null),
    });
    r.contribute({ id: 'asl.climb.faces', query: 'fire.faces', ref: 'ASLRB B11.42', apply: (v, { target, side }, env) => [...new Set([...v, ...faceCorners(env, target, side)])].sort() });
    // Offered to `legal()`: each simple declaration at a hex with enemy units on a face, at each of their corners.
    r.contribute({
      id: 'asl.climb.face-offered',
      query: 'fire.extraDeclarations',
      ref: 'ASLRB B11.42',
      apply(v, { side, mode }, env) {
        const corners = new Map<HexId, number[]>();
        for (const p of Object.values(env.state.pieces).sort(byId)) {
          const f = p.side !== side ? climbFace(p) : null;
          if (f && !corners.get(f.lower)?.includes(f.corner)) corners.set(f.lower, [...(corners.get(f.lower) ?? []), f.corner].sort());
        }
        if (!corners.size) return v;
        const atCorners: FireDeclaration[] = simpleDeclarations(env, side, [...corners.keys()].sort(), mode).flatMap((decl) => (corners.get(hexOfLoc(decl.target)) ?? []).map((face) => ({ ...decl, face })));
        // And each of them as Spraying Fire with a Location beside it, or with a corner there (A9.5).
        const sprays = atCorners.filter((decl) => decl.dcThrow === undefined).flatMap((decl) => env.query('fire.sprayOptions', { decl, mode, side }, [] as FireDeclaration[]));
        return [...v, ...atCorners, ...sprays];
      },
    });
    // B11.431, B11.42: the LOS of fire by a unit on the face is from its corner; fire at a corner of the hex is traced to
    // it, at the level of the unit there that is seen best; Defensive First Fire at a hex whose centre is out of sight may
    // still be declared at a unit on the face there the firing Location sees at its corner.
    r.contribute({
      id: 'asl.climb.los',
      query: 'fire.los',
      layer: 60,
      ref: 'ASLRB B11.42, B11.431',
      apply(v, { from, decl }, env) {
        const here = (decl.units ?? []).map((u) => env.state.pieces[u]).filter((p): p is Piece => !!p && locOf(env.state, p) === from);
        const climbers = here.filter((p) => isClimbing(p));
        if (climbers.length) {
          if (hexOfLoc(decl.target) === hexOfLoc(from)) return v;
          // Each firing unit needs its own LOS: the units on the face from their corner, any other from the hex.
          let out: LosTrace | null = here.length > climbers.length ? v : null;
          if (out && !out.clear) return out;
          for (const p of climbers) {
            const t = climberLos(env, decl.target, p);
            if (!t.clear) return t;
            if (!out || t.hindrance > out.hindrance) out = t;
          }
          return out ?? v;
        }
        const firer = decl.units?.[0] ?? decl.sw?.[0];
        const side = firer === undefined ? undefined : firingSideOf(env, firer);
        if (side === undefined) return v;
        // Defensive First Fire at a stack moving on the face needs the LOS to its corner, declared at it or at the hex:
        // with none the fire is wasted, the hex itself in sight or not (A6.11).
        const on = env.state.phase === 'MPh' && !decl.at && !decl.snap ? movingClimbers(env, decl.target).filter((p) => p.side !== side) : [];
        if (on.length && (decl.face === undefined || on.some((p) => climbFace(p)?.corner === decl.face))) {
          const seen = movingFaceLos(env, from, on);
          return !seen.clear ? seen : v.clear && decl.face === undefined ? v : { ...seen, faceOnly: true as const };
        }
        if (decl.face !== undefined) return faceLos(env, from, decl.target, decl.face, side, v);
        if (v.clear || decl.at || decl.snap || env.state.phase !== 'MPh') return v;
        const hex = hexOfLoc(decl.target);
        const seen = Object.values(env.state.pieces)
          .filter((p) => isClimbing(p) && p.side !== side && p.loc.kind === 'hex' && p.loc.hex === hex)
          .sort(byId)
          .map((p) => climberLos(env, from, p))
          .filter((t) => t.clear)
          .sort((a, b) => a.hindrance - b.hindrance)[0];
        return seen ? { ...seen, faceOnly: true as const } : v;
      },
    });
    // A12.14 with B11.42: the LOS that costs a unit on the face its "?" is the one to its corner at its level, as fire at
    // it is traced; a unit of the stack standing in the hex is seen there.
    r.contribute({
      id: 'asl.climb.cz-seen',
      query: 'concealment.watcherSees',
      ref: 'ASLRB A12.14, B11.42',
      apply(v, { from, units }, env) {
        const there = units.map((u) => env.state.pieces[u]).filter((p): p is Piece => !!p && p.loc.kind === 'hex');
        const on = there.filter((p) => isClimbing(p));
        if (!on.length) return v;
        return (on.length < there.length && v) || on.some((p) => climberSeenFrom(env, from, p));
      },
    });
    // B11.42: fire reaches a Climbing unit only by a LOS to its corner, and never through the cliff hexside. Declared at a
    // corner it is on the units on the face there, declared at the hex on none of them; Defensive First Fire is at the
    // moving stack, and where the hex itself is out of sight, at the units on the face alone.
    r.contribute({
      id: 'asl.climb.seen',
      query: 'fire.targetsSeen',
      ref: 'ASLRB B11.42',
      apply(v, { attack }, env) {
        if (attack.mine || attack.ordnance?.indirect || !v.some((u) => isClimbing(env.state.pieces[u]))) return v;
        const froms = [...new Set(attack.parts.map((part) => locOf(env.state, pieceOf(env, part.firer))).filter((l): l is LocId => !!l))];
        const seenAt = (u: PieceId) => froms.every((from) => climberSeenFrom(env, from, env.state.pieces[u]!));
        if (!attack.moving && env.state.phase !== 'MPh') {
          if (attack.face === undefined) return v.filter((u) => !isClimbing(env.state.pieces[u]));
          // A firing Location that sees no unit at the corner has fired for nothing (A6.11); the others attack each unit
          // there all of them see.
          const there = v.filter((u) => climbFace(env.state.pieces[u]!)?.corner === attack.face);
          const sighted = froms.filter((from) => there.some((u) => climberSeenFrom(env, from, env.state.pieces[u]!)));
          return sighted.length ? there.filter((u) => sighted.every((from) => climberSeenFrom(env, from, env.state.pieces[u]!))) : [];
        }
        const decl = { target: attack.target, units: attack.parts.filter((x) => x.kind === 'inherent').map((x) => x.piece), sw: attack.parts.filter((x) => x.kind === 'sw').map((x) => x.piece), ...(attack.at ? { at: attack.at } : {}), ...(attack.snap ? { snap: attack.snap } : {}) };
        const unseenHex = froms.some((from) => env.query('fire.los', { from, decl }, env.query('los.trace', { from, to: attack.target }, SEEN)).faceOnly === true);
        return v.filter((u) => (isClimbing(env.state.pieces[u]) ? seenAt(u) : !unseenHex));
      },
    });
    // B11.43: each level of the face has its own stacking.
    r.contribute({
      id: 'asl.climb.stacking',
      query: 'stack.apart',
      ref: 'ASLRB B11.43',
      apply(v, { piece }, env) {
        const p = env.state.pieces[piece];
        const f = p ? climbFace(p) : null;
        return p && f ? `climb:${f.upper}:${climbLevel(p)}` : v;
      },
    });
    // B11.42: above the base level of its hex, immune to Indirect Fire but through the hexside opposite the cliff.
    r.contribute({
      id: 'asl.climb.indirect',
      query: 'ordnance.hitSpares',
      ref: 'ASLRB B11.42',
      apply(v, { sc, units, indirect }, env) {
        const spared = units.filter((u) => {
          const p = env.state.pieces[u];
          const f = p ? climbFace(p) : null;
          if (!p || !f) return false;
          // Direct Fire: the hit reaches it only if the weapon's Location sees it at its corner.
          if (!indirect) return !climberSeenFrom(env, sc.loc ?? sc.hex, p);
          return climbLevel(p) > levelOf(env, f.lower) && !entersOpposite(env, sc.hex, f);
        });
        return spared.length ? [...v, ...spared] : v;
      },
    });
    // B11.431: a unit on the face fires from its level there, not from the foot of the cliff: a target no higher than
    // that level has no Height Advantage over it.
    r.suppress<'fire.unitDrm'>({
      id: 'asl.climb.firer-level',
      query: 'fire.unitDrm',
      target: 'sk2.drm.height-advantage',
      ref: 'ASLRB B11.431',
      label: 'No Height Advantage: the firer is on the cliff face at that level',
      when: ({ attack }, env) => attack.parts.some((part) => { const p = env.state.pieces[part.firer]; return !!p && isClimbing(p) && climbLevel(p) >= heightOf(env, attack.target); }),
    });
    // B11.42: Hazardous Movement on the face, in every phase.
    r.contribute({
      id: 'asl.climb.hazardous',
      query: 'fire.unitDrm',
      ref: 'ASLRB B11.42',
      label: '-2 Hazardous Movement (Climbing)',
      // Once: an ordnance shot aimed at the unit took it on its To Hit DR (`asl.climb.th.hazardous`; case 21 as it Climbs).
      when: ({ attack, unit }, env) => isClimbing(env.state.pieces[unit]) && !(attack.ordnance && (attack.face !== undefined || attack.moving?.hazardous)),
      apply: (v) => v - 2,
    });
    // B11.42, ordnance at units on the face: a shot at their corner, by Direct Fire on the Infantry or Area Target Type.
    r.contribute({
      id: 'asl.climb.ordnance-face',
      query: 'ordnance.illegal',
      layer: 50,
      ref: 'ASLRB B11.42',
      apply(v, { shot, side, moving }, env) {
        if (v || shot.face === undefined) return v;
        // Defensive First Fire is at the moving stack: the corner it Climbs at may be named, no other.
        if ((moving || env.state.phase === 'MPh') && !movingClimbers(env, shot.target, moving).some((p) => climbFace(p)?.corner === shot.face)) return 'Defensive First Fire is at the moving stack: on a cliff face it is traced to the corner it Climbs at (ASLRB B11.42)';
        if (shot.targetType === 'VTT') return 'A shot at a corner of a cliff face is at the units Climbing there: not the Vehicle Target Type (ASLRB B11.42)';
        const w = env.state.pieces[shot.weapon];
        if (w && shotWeaponOf(env, w)?.type === 'MTR') return "A mortar's Indirect Fire is placed in the hex, not at a corner of its cliff face (ASLRB B11.42)";
        if (shot.ammo !== undefined && isSmokeAmmo(shot.ammo)) return 'SMOKE is placed in the hex, not at a corner of its cliff face';
        if (!faceTargets(env, shot.target, shot.face, side).length) return `No enemy unit is Climbing at that corner of ${hexOfLoc(shot.target)} (ASLRB B11.42)`;
        return null;
      },
    });
    // Its LOS is to that corner; Defensive First Fire by Direct Fire at a stack on the face whose hex centre is out of sight
    // is traced to the stack's corner, as Small Arms fire is.
    r.contribute({
      id: 'asl.climb.ordnance-los',
      query: 'ordnance.los',
      ref: 'ASLRB B11.42',
      apply(v, { from, shot, side, moving }, env) {
        const w = env.state.pieces[shot.weapon];
        const mortar = !!w && shotWeaponOf(env, w)?.type === 'MTR';
        // Defensive First Fire by Direct Fire at a stack moving on the face needs the LOS to its corner, as Small Arms fire does.
        const on = moving && !mortar ? movingClimbers(env, shot.target, moving) : [];
        if (on.length && (shot.face === undefined || on.some((p) => climbFace(p)?.corner === shot.face))) {
          const seen = movingFaceLos(env, from, on);
          return !seen.clear ? seen : v.clear && shot.face === undefined ? v : { ...seen, faceOnly: true as const };
        }
        if (shot.face !== undefined) return faceLos(env, from, shot.target, shot.face, side, v);
        if (v.clear || !moving || mortar) return v;
        const seen = moving
          .map((u) => env.state.pieces[u])
          .filter((p): p is Piece => isClimbing(p))
          .map((p) => climberLos(env, from, p))
          .filter((t) => t.clear)
          .sort((a, b) => a.hindrance - b.hindrance)[0];
        return seen ? { ...seen, faceOnly: true as const } : v;
      },
    });
    // Aimed at a corner it is at the units Climbing there alone; aimed at the hex by Direct Fire, at none on a face.
    r.contribute({
      id: 'asl.climb.ordnance-targets',
      query: 'ordnance.targets',
      ref: 'ASLRB B11.42',
      apply(v, { sc }, env) {
        if (sc.moving || env.state.phase === 'MPh') return v;
        if (sc.shot.face !== undefined) return v.filter((u) => climbFace(env.state.pieces[u]!)?.corner === sc.shot.face);
        return sc.def.type === 'MTR' ? v : v.filter((u) => !isClimbing(env.state.pieces[u]));
      },
    });
    // No favourable TEM on its To Hit DR either, and the -2 of Hazardous Movement there (case 21 has it for a stack Climbing
    // as it is fired on).
    for (const target of ['sk2.th.tem', 'sk2.th.heightAdvantage', 'asl.roadblock.th', 'asl.ent.th', 'ssr.fortified.th'])
      r.suppress<'ordnance.thDrm'>({ id: `asl.climb.th.no.${target}`, query: 'ordnance.thDrm', target, ref: 'ASLRB B11.42', label: 'Climbing: no favourable TEM', when: (sc, env) => shotAtFace(sc, env) });
    r.contribute({
      id: 'asl.climb.th.hazardous',
      query: 'ordnance.thDrm',
      ref: 'ASLRB B11.42',
      label: '-2 target using Hazardous Movement (Climbing)',
      // Not a second time on Defensive First Fire at the stack as it Climbs, which takes case 21 already.
      when: (sc) => sc.shot.face !== undefined && !sc.moving?.length,
      apply: (v) => v - 2,
    });
    r.suppress<'fire.drm'>({
      id: 'asl.climb.face.no-ch-tem',
      query: 'fire.drm',
      target: 'sk2.drm.ch-reversed-tem',
      ref: 'ASLRB B11.42',
      label: 'Climbing: no TEM to reverse',
      when: ({ attack }, env) => attack.face !== undefined || (attack.targets.length > 0 && attack.targets.every((u) => isClimbing(env.state.pieces[u]))),
    });
    // A Fire Lane (A9.22, A9.222): it attacks a unit on the face only at the level of the Location it exerts FP in, where
    // its manning Infantry sees the unit's corner; none is declared with fire at a stack on the face off the MG's level.
    r.contribute({
      id: 'asl.climb.lane-reaches',
      query: 'fireLane.reaches',
      ref: 'ASLRB B11.42, A9.222',
      apply: (v, { from, loc }, env) =>
        v.filter((u) => {
          const p = env.state.pieces[u];
          return !p || !isClimbing(p) || (climbLevel(p) === heightOf(env, loc) && climberSeenFrom(env, from, p));
        }),
    });
    r.contribute({
      id: 'asl.climb.lane-level',
      query: 'fire.laneIllegal',
      layer: 150,
      ref: 'ASLRB A9.22, B11.43',
      apply(v, { decl }, env) {
        if (v) return v;
        const ms = moveState(env);
        const on = (ms?.units ?? []).map((u) => env.state.pieces[u]).filter((p): p is Piece => isClimbing(p));
        if (!on.length || !ms?.hex || hexOfLoc(decl.target) !== ms.hex) return v;
        for (const mg of decl.fireLane ?? []) {
          const w = env.state.pieces[mg];
          const from = w ? locOf(env.state, w) : null;
          if (from && on.some((p) => climbLevel(p) !== heightOf(env, from))) return "A Fire Lane needs a target at the MG's own level: the stack is on the cliff face at another (ASLRB A9.22, B11.43)";
        }
        return v;
      },
    });
    // B11.42: never a favourable TEM, Height Advantage included. The attack's DRM took the hex's TEM for the hex: the
    // unit on the face gives it back, and has none of its own.
    r.contribute({
      id: 'asl.climb.no-tem',
      query: 'fire.unitDrm',
      ref: 'ASLRB B11.42',
      label: ({ attack }, env) => `no ${terrainOf(env, attack.target).name} TEM: Climbing`,
      when: ({ attack, unit }, env) => isClimbing(env.state.pieces[unit]) && hexTemTaken(env, attack) > 0,
      apply: (v, { attack }, env) => v - hexTemTaken(env, attack),
    });
    r.suppress<'fire.drm'>({ id: 'asl.climb.face.no-tem', query: 'fire.drm', target: 'sk1.drm.tem', ref: 'ASLRB B11.42', label: 'At a corner of the cliff face: no TEM of the hex', when: ({ attack }) => attack.face !== undefined });
    for (const target of CLIMB_NO_TEM) r.suppress<'fire.unitDrm'>({ id: `asl.climb.no.${target}`, query: 'fire.unitDrm', target, ref: 'ASLRB B11.42', label: 'Climbing: no favourable TEM', when: ({ unit }, env) => isClimbing(env.state.pieces[unit]) });
    // B11.434: always CX on the face, whatever takes a CX counter off elsewhere.
    r.on({
      id: 'asl.climb.cx',
      event: 'turn.phaseStarted',
      handler(ctx) {
        for (const p of Object.values(ctx.state.pieces).filter((x) => isClimbing(x) && x.tags[T.cx] !== true).sort(byId)) setTags(ctx, p.id, { [T.cx]: true });
      },
    });
    // B11.42: never pinned; broken or wounded on the face, eliminated.
    let busy = false;
    r.on({
      id: 'asl.climb.status',
      event: 'piece.tagged',
      handler(ctx) {
        if (busy) return;
        busy = true;
        try {
          for (const p of Object.values(ctx.state.pieces).filter((x) => isClimbing(x)).sort(byId)) {
            if (p.loc.kind !== 'hex') continue;
            if (isBroken(p) || wounded(p)) {
              for (const s of swHeldBy(ctx.state, p.id).sort(byId)) ctx.emit('piece.eliminated', { id: s.id });
              eliminate(ctx, p.id, `${isBroken(p) ? 'broken' : 'wounded'} while Climbing (ASLRB B11.42)`);
            } else if (isPinned(p)) setTags(ctx, p.id, { [T.pinned]: null });
          }
        } finally {
          busy = false;
        }
      },
    });
  },
};
