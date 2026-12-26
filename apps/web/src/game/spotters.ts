import type { HexId, Piece, PieceId, QueryEnv, SideId } from '@asl/engine';
import { hexOf, humanize, isMortar, mortarDesignationIllegal, pieceLabel, spotterCandidates, spotterRecordOf, spotterReadyIllegal, statics, type FireMode } from '@asl/rules';
import { t } from '../i18n';
import { fan } from './demolition';
import type { ShotOption } from './ordnance';

/** A mortar's "Designate Spotter" wheel entry (full ASL, ASLRB C9.3): its candidates, or greyed with the reason. */
export interface SpotterEntry {
  mortar: PieceId;
  label: string;
  hint: string;
  disabled: boolean;
  /** The units that may be designated, each in its own hex (a handle on each when there are several). */
  candidates: { unit: PieceId; hex: HexId }[];
}

/** A Spotter candidate's map handle. */
export interface SpotterHandle {
  id: string;
  unit: PieceId;
  hex: HexId;
  angle: number;
  tag: string;
  hint: string;
}

const short = (env: QueryEnv, id: PieceId) => pieceLabel(env, env.state.pieces[id]!).replace(/^\S+ /, '');

/**
 * The "Designate Spotter" entries for `side`'s mortars in `stack` (full ASL only): one per mortar, offered with its
 * candidates, or greyed with the engine's reason (it already has one, a lost Spotter not yet replaceable, not the time).
 * Shown only where a designation could be made this phase (the PFPh, DFPh, MPh or Defensive First Fire).
 */
export function spotterEntries(env: QueryEnv, stack: Piece[], side: SideId | null, phase: string): SpotterEntry[] {
  if (!side || statics(env).scenario.ruleset !== 'full-asl' || !['PFPh', 'DFPh', 'MPh'].includes(phase)) return [];
  const held = (p: Piece) => (p.loc.kind === 'held' ? env.state.pieces[p.loc.by] : undefined);
  const mortars = Object.values(env.state.pieces)
    .filter((p) => p.side === side && isMortar(env, p) && p.loc.kind === 'held' && stack.some((u) => u.id === held(p)?.id))
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  return mortars.map((m) => {
    const name = short(env, m.id);
    const rec = spotterRecordOf(env, m.id);
    const why = mortarDesignationIllegal(env, side, m.id);
    const candidates = why ? [] : spotterCandidates(env, side, m.id).map((u) => ({ unit: u, hex: hexOf(env.state, env.state.pieces[u]!)! }));
    const label = rec ? t('game.spotters.entrySpotted', { mortar: name, spotter: short(env, rec.spotter) }) : candidates.length === 1 ? t('game.spotters.entryOne', { mortar: name, spotter: short(env, candidates[0]!.unit) }) : t('game.spotters.entry', { mortar: name });
    const hint = why ? humanize(env, why) : candidates.length ? t('game.spotters.hint') : t('game.spotters.none');
    return { mortar: m.id, label, hint, disabled: !!why || !candidates.length, candidates };
  });
}

/** One handle on each candidate's counter, fanned when several share a hex. */
export function spotterHandles(env: QueryEnv, entry: SpotterEntry): SpotterHandle[] {
  const angles = fan(entry.candidates);
  return entry.candidates.map((c, i) => ({ id: `spot-${c.unit}`, unit: c.unit, hex: c.hex, angle: angles[i]!, tag: t('game.spotters.tag', { unit: short(env, c.unit) }), hint: t('game.spotters.tagHint', { unit: short(env, c.unit), mortar: short(env, entry.mortar) }) }));
}

/**
 * The shots again, Spotted by the mortar's designated Spotter (ASLRB C9.3, C9.31): its LOS, +2 To Hit, one less Multiple ROF.
 * Greyed with the reason when the Spotter may not spot now; nothing for a weapon without a Spotter (and in the Starter Kit).
 */
export function spottedShotOptions(env: QueryEnv, gunId: PieceId, mode: FireMode, options: ShotOption[]): ShotOption[] {
  const rec = spotterRecordOf(env, gunId);
  if (!rec) return options;
  const why = spotterReadyIllegal(env, gunId, rec.spotter, mode);
  const spotter = short(env, rec.spotter);
  return options.flatMap((o) => (o.type !== 'ATT' ? [o] : [o, { ...o, spotter: rec.spotter, label: t('game.spotters.spottedBy', { shot: o.label, spotter }), hint: !o.available ? o.hint : why ? humanize(env, why) : t('game.spotters.spottedHint', { hint: o.hint, spotter }), available: o.available && !why }]));
}

/** Why `leader` may not direct a Spotted option (the Spotter itself, or a leader in its Location), or null. */

