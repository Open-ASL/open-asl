import type { Piece, PieceId, QueryEnv } from '@asl/engine';
import { byId } from '../common/pieces';
import { locOf } from '../common/location';
import { fireMarker, isBroken, isGoodOrder, isPinned, mmc, smc } from '../sk1/status';
import { T3 } from '../sk3/status';
import { isTi } from './labor';

/*
 * The crew that (un)hooks, (un)limbers or pushes a Gun (ASLRB C10.111): "A crew must be in Good Order and unpinned in order
 * to (un)hook/(un)limber/push a Gun it possesses. A HS (even if inherent in a squad) equals a crew for such purposes, but it
 * takes five SMC to equal a crew for such purposes."
 *
 * A MMC is a crew by itself. A SMC possessing the Gun (A4.43) is one with four more SMC of its side: in its Location, or
 * (unhooking, C10.12) aboard the towing vehicle with it. Each of the five meets the crew's own conditions: Good Order,
 * unpinned, not TI (A4.8 "other labor tasks"), not having fired this phase. Which four is the owner's choice when more are
 * there (`smcCrewGroups`), so the actions name them (`smc`).
 */

/** SMC needed to equal a crew (C10.111). */
export const SMC_CREW = 5;

/** Where the five must be: the possessor's Location, or aboard `vehicle` / on foot in its Location (unhooking). */
const together = (env: QueryEnv, a: Piece, b: Piece, vehicle?: PieceId): boolean => {
  if (vehicle) {
    const v = env.state.pieces[vehicle];
    const at = (p: Piece) => (p.loc.kind === 'aboard' && p.loc.by === vehicle) || (p.loc.kind === 'hex' && !!v && locOf(env.state, p) === locOf(env.state, v));
    return at(a) && at(b);
  }
  return a.loc.kind === b.loc.kind && locOf(env.state, a) === locOf(env.state, b) && (a.loc.kind !== 'aboard' || (b.loc.kind === 'aboard' && a.loc.by === b.loc.by));
};

/** `vehicle`: the vehicle they may be aboard (unhooking); `allowTi`: TI from pushing this MPh does not bar them (C10.31). */
export type CrewOpts = { vehicle?: PieceId; allowTi?: boolean };

/** Why `p` cannot be one of a five-SMC crew now, or null. */
export function smcMemberIllegal(env: QueryEnv, p: Piece, opts: CrewOpts = {}): string | null {
  if (!smc(env, p)) return `${p.id} is not a SMC`;
  if (isBroken(p) || !isGoodOrder(env, p) || isPinned(p)) return `${p.id} must be unpinned and in Good Order (ASLRB C10.111)`;
  if (isTi(p) && !opts.allowTi) return `${p.id} is TI this Player Turn (ASLRB A4.8)`;
  if (fireMarker(p) !== undefined || p.tags[T3.bff] !== undefined) return `${p.id} has fired this phase`;
  return null;
}

/** The SMC of `lead`'s side that could join `lead` as a five-SMC crew (`vehicle`: unhooking from it), sorted. */
export function smcCrewCandidates(env: QueryEnv, lead: Piece, opts: CrewOpts = {}): Piece[] {
  return Object.values(env.state.pieces)
    .filter((p) => p.id !== lead.id && p.side === lead.side && p.loc.kind !== 'eliminated' && !!smc(env, p) && together(env, lead, p, opts.vehicle) && !smcMemberIllegal(env, p, opts))
    .sort(byId);
}

/** Every choice of four companions for `lead` (C10.111), each sorted; none when fewer than four are there. */
export function smcCrewGroups(env: QueryEnv, lead: Piece, opts: CrewOpts = {}): PieceId[][] {
  const c = smcCrewCandidates(env, lead, opts).map((p) => p.id);
  const out: PieceId[][] = [];
  const pick = (from: number, acc: PieceId[]) => {
    if (acc.length === SMC_CREW - 1) return void out.push(acc);
    for (let i = from; i < c.length; i++) pick(i + 1, [...acc, c[i]!]);
  };
  pick(0, []);
  return out;
}

/**
 * Why `lead` with `others` is not a crew for a Gun task (C10.111), or null. A MMC needs no one (and takes no SMC); a SMC
 * needs exactly four more SMC meeting the crew's conditions. `vehicle`: the unhooking vehicle they may be aboard.
 */
export function crewGroupIllegal(env: QueryEnv, lead: Piece, others: PieceId[] | undefined, opts: CrewOpts = {}): string | null {
  if (mmc(env, lead)) return others?.length ? 'A MMC (a crew, a HS, or a squad with its inherent HS) needs no SMC to work its Gun (ASLRB C10.111)' : null;
  if (!smc(env, lead)) return 'A MMC (a crew, a HS, or a squad with its inherent HS) or five SMC work a Gun (ASLRB C10.111)';
  const named = [...new Set(others ?? [])];
  if (named.length !== SMC_CREW - 1 || named.length !== (others ?? []).length || named.includes(lead.id))
    return `It takes five SMC to equal a crew (ASLRB C10.111): name four more SMC of ${lead.id}'s Location`;
  for (const id of named) {
    const p = env.state.pieces[id];
    if (!p || p.side !== lead.side || !smc(env, p)) return `${id} is not a SMC of yours`;
    if (!together(env, lead, p, opts.vehicle)) return `${id} must be with ${lead.id} (ASLRB C10.111)`;
    const bad = smcMemberIllegal(env, p, opts);
    if (bad) return bad;
  }
  return null;
}

/** C10.111 for a pushing stack: a MMC, or five SMC, among `units`. */
export const pushCrewIllegal = (env: QueryEnv, units: PieceId[]): string | null =>
  units.some((u) => env.state.pieces[u] && mmc(env, env.state.pieces[u]!)) || units.filter((u) => env.state.pieces[u] && smc(env, env.state.pieces[u]!)).length >= SMC_CREW
    ? null
    : 'A Gun is pushed by a MMC (a crew, a HS, or a squad with its inherent HS) or by five SMC (ASLRB C10.3, C10.111)';
