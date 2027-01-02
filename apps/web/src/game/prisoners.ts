import type { Decision, HexId, Piece, PieceId, QueryEnv, SideId } from '@asl/engine';
import {
  CAPTURE_CHOICE_DECISION,
  GUARD_CHOICE_DECISION,
  REARM_CHOICE_DECISION,
  type GuardChoice,
  type RearmChoice,
  ESCAPE_DECISION,
  SURRENDER_DECISION,
  UNARMED_HS,
  UNARMED_SQUAD,
  guardOf,
  guardRoom,
  hexOfLoc,
  isPrisoner,
  locOf,
  massacreTargets,
  noQuarterBy,
  edgeName,
  friendlyEdges,
  friendlyEdgesAt,
  pieceLabel,
  prisonersOf,
  prisonersState,
  stackReceivers,
  statics,
  surrenderRemaining,
  fitting,
  freeIllegal,
  swHeldBy,
  usNumber,
  type SurrenderDecisionData,
} from '@asl/rules';
import { t } from '../i18n';
import { twinLabel } from './twins';

/**
 * Prisoners on the board (ASLRB A20): the captor's surrender decision as map marks, the wheel entries of Guards and
 * Massacre, the StackPeek lines of prisoners and Unarmed units, the No Quarter badges. Pure functions of the game state.
 */

const short = (env: QueryEnv, p: Piece | undefined) => (p ? pieceLabel(env, p).replace(/^\S+ /, '') : '?');
/** Pieces named as the log names them, with their nationality, alike ones counted: "2 Russian Unarmed squads, Russian Unarmed HS". */
export function countedNames(env: QueryEnv, ps: Piece[]): string {
  const n = new Map<string, number>();
  for (const p of ps) n.set(pieceLabel(env, p), (n.get(pieceLabel(env, p)) ?? 0) + 1);
  return [...n].map(([label, k]) => (k === 1 ? label : `${k} ${/ HS$/.test(label) ? label : `${label}s`}`)).join(', ');
}

export interface SurrenderReceiver extends PrisonerEntry {
  hex: HexId;
  guard: string;
  action: { type: 'surrender.accept'; to: PieceId; units: PieceId[] };
}
export interface SurrenderView {
  loc: string;
  hex: HexId;
  units: PieceId[];
  receivers: SurrenderReceiver[];
  alternatives: PrisonerEntry[];
}

/** Orders and the action wheel offer the same guards, including those in the surrendering stack's own hex. */
export function surrenderView(env: QueryEnv, d: Decision | null | undefined): SurrenderView | null {
  if (!d || d.kind !== SURRENDER_DECISION) return null;
  const data = d.data as unknown as SurrenderDecisionData;
  const units = surrenderRemaining(env, data);
  const guards = stackReceivers(env, data);
  const receivers: SurrenderReceiver[] = [];
  for (const g of guards) {
    const fit = fitting(env, g, units);
    if (!fit.length) continue;
    const hex = hexOfLoc(locOf(env.state, g)!);
    const peers = guards.filter((p) => p.loc.kind === 'hex' && p.loc.hex === hex);
    const guard = twinLabel(g, peers, (p) => short(env, p), (p) => swHeldBy(env.state, p.id).map((w) => short(env, w)));
    receivers.push({
      hex, guard,
      label: t('screen.prisoner.take', { unit: guard }),
      icon: '⛓',
      action: { type: 'surrender.accept', to: g.id, units: fit },
      hint: t('game.prisoners.takes', { guard, units: fit.map((u) => short(env, env.state.pieces[u])).join(', ') }),
    });
  }
  const alternatives: PrisonerEntry[] = [];
  for (const u of units) {
    if (freeIllegal(env, data, u)) continue;
    alternatives.push({
      label: t('game.prisoners.free', { unit: short(env, env.state.pieces[u]) }),
      icon: '⇢',
      action: { type: 'surrender.free', unit: u },
      hint: t('game.prisoners.freeHint'),
    });
  }
  // A20.21: refusal applies to the entire stack, so it disappears once a guard takes any part of it.
  if (!data.accepted) {
    const label = t('game.prisoners.refuse');
    const hint = t('game.prisoners.refuseHint', { enemy: enemyName(env, d.owner) });
    alternatives.push({
      label, icon: '✖', danger: true,
      action: { type: 'surrender.refuse' },
      hint,
      confirm: { title: t('game.prisoners.refuseTitle'), label, lines: [hint] },
    });
  }
  return { loc: data.at, hex: hexOfLoc(data.at), units, receivers, alternatives };
}

/** Only a single, unambiguous guard can take the stack directly. Otherwise the player chooses on the wheel. */
export function surrenderClick(view: SurrenderView, hex: HexId): SurrenderReceiver['action'] | null {
  const here = view.receivers.filter((r) => r.hex === hex);
  return hex !== view.hex && here.length === 1 ? here[0]!.action : null;
}

export function surrenderHover(view: SurrenderView, hex: HexId): { text: string; barred: boolean } | null {
  const here = view.receivers.filter((r) => r.hex === hex);
  if (!here.length || hex === view.hex) return null;
  const text = here.length === 1 ? t('game.prisoners.clickAccept', { guard: here[0]!.guard }) : t('game.prisoners.chooseGuard');
  return { text, barred: false };
}

/** An entry of a stack's action wheel, with the action it runs; `confirm` asks first in the in-app Modal. */
export interface PrisonerEntry {
  label: string;
  icon: string;
  action: Record<string, unknown> & { type: string };
  hint: string;
  danger?: boolean;
  confirm?: { title: string; label: string; lines: string[] };
}

const enemyName = (env: QueryEnv, side: SideId) => statics(env).scenario.sides.find((s) => s.side !== side)?.name ?? t('game.prisoners.enemy');
const sideName = (env: QueryEnv, side: SideId) => statics(env).scenario.sides.find((s) => s.side === side)?.name ?? side;

/**
 * The prisoner entries of the wheel on the stack in `hex` for `owner` now (the reason a greyed one is refused comes from
 * the engine: `check`).
 */
export function prisonerEntries(env: QueryEnv, d: Decision | null | undefined, owner: SideId | null, hex: HexId): PrisonerEntry[] {
  if (!d || !owner || d.owner !== owner) return [];
  if (d.kind === SURRENDER_DECISION) {
    const v = surrenderView(env, d)!;
    return [...v.receivers.filter((r) => r.hex === hex), ...(v.hex === hex ? v.alternatives : [])];
  }
  const out: PrisonerEntry[] = [];
  const here = Object.values(env.state.pieces).filter((p) => p.loc.kind === 'hex' && p.loc.hex === hex).sort((a, b) => (a.id < b.id ? -1 : 1));
  // The captor's choice of Guard (A20.5) and the owner's choice of counter (A20.551), on the stack concerned.
  if (d.kind === GUARD_CHOICE_DECISION) {
    const g = d.data as unknown as GuardChoice;
    const cur = env.state.pieces[g.units[0]!]?.loc;
    for (const to of g.candidates) {
      const guard = env.state.pieces[to];
      if (!guard || guard.loc.kind !== 'hex' || guard.loc.hex !== hex) continue;
      const now = cur?.kind === 'guarded' && cur.by === to;
      const params = { guard: short(env, guard), room: Math.max(0, guardRoom(env, guard)) };
      out.push({ label: now ? t('game.prisoners.guardAsNow', params) : t('game.prisoners.guard', params), icon: '⛓', action: { type: 'prisoners.chooseGuard', to }, hint: t('game.prisoners.guardHint', { guard: short(env, guard), units: g.units.map((u) => short(env, env.state.pieces[u])).join(', ') }) });
    }
    return out;
  }
  if (d.kind === REARM_CHOICE_DECISION) {
    const r = d.data as unknown as RearmChoice;
    const p = env.state.pieces[r.unit];
    if (p?.loc.kind === 'hex' && p.loc.hex === hex)
      for (const def of r.options) {
        const c = statics(env).counters[def];
        // Counters can have identical front factors but different broken-side Morale (A20.551).
        const name = c ? pieceLabel(env, { ...p, defId: def }).replace(/^\S+ /, '') : def;
        const as = c && (c.kind === 'hs' || c.kind === 'squad') ? `${name} (${t('game.counterNotes.brokenMorale', { morale: c.brokenMorale })})` : name;
        out.push({ label: p.defId === def ? t('game.prisoners.rearmAsNow', { as }) : t('game.prisoners.rearm', { as }), icon: '⚒', action: { type: 'prisoners.rearmAs', unit: r.unit, def }, hint: t('game.prisoners.rearmHint') });
      }
    return out;
  }
  if (d.kind !== 'phase') return out;
  const phase = env.state.phase;
  if (phase === 'RPh' || phase === 'APh') {
    for (const g of here.filter((p) => p.side === owner && prisonersOf(env, p.id).length)) {
      const ps = prisonersOf(env, g.id);
      const ids = ps.map((p) => p.id);
      const names = ps.map((p) => short(env, p)).join(', ');
      for (const to of here.filter((p) => p.side === owner && p.id !== g.id && (statics(env).counters[p.defId]?.kind ?? '') !== 'sw')) {
        out.push({ label: t('game.prisoners.transfer', { prisoners: names, to: short(env, to) }), icon: '⇄', action: { type: 'prisoners.transfer', units: ids, to: to.id }, hint: t('game.prisoners.transferHint') });
      }
      out.push({ label: t('game.prisoners.abandon', { prisoners: names }), icon: '⇣', action: { type: 'prisoners.abandon', units: ids }, hint: t('game.prisoners.abandonHint') });
      const hs = ps.filter((p) => p.defId === UNARMED_HS);
      if (hs.length >= 2) out.push({ label: t('game.prisoners.combine'), icon: '⊕', action: { type: 'prisoners.exchange', units: [hs[0]!.id, hs[1]!.id] }, hint: t('game.prisoners.automatic') });
      for (const sq of ps.filter((p) => p.defId === UNARMED_SQUAD)) out.push({ label: t('game.prisoners.split', { squad: short(env, sq) }), icon: '⊖', action: { type: 'prisoners.exchange', units: [sq.id] }, hint: t('game.prisoners.automatic') });
      out.push({ label: t('game.prisoners.deploy', { guard: short(env, g) }), icon: '⑂', action: { type: 'prisoners.guardDeploy', guard: g.id }, hint: t('game.prisoners.deployHint') });
    }
  }
  // A20.53: a Guard escorts its prisoners off its side's Friendly Board Edge in the MPh or APh, not eliminated for the VC;
  // greyed elsewhere with the engine's reason (not on that edge, not moving yet, its MF spent).
  if (phase === 'MPh' || phase === 'APh') {
    for (const g of here.filter((p) => p.side === owner && prisonersOf(env, p.id).length)) {
      const edges = friendlyEdgesAt(env, owner, hex);
      const edge = (edges.length ? edges : friendlyEdges(env, owner)).map(edgeName).join(' or ');
      out.push({
        label: `Escort prisoners off${edge ? ` (${edge} edge)` : ''}${here.filter((p) => p.side === owner && prisonersOf(env, p.id).length).length > 1 ? `: ${short(env, g)}` : ''}`,
        icon: '⇥',
        action: { type: 'escort.off', unit: g.id },
        hint: `${short(env, g)} leaves the map with ${countedNames(env, prisonersOf(env, g.id))}: not eliminated for the Victory Conditions, and they stay captured, their CVP doubled at the end (A20.53, A26.221, A20.1)`,
      });
    }
  }
  if (phase === 'PFPh' || phase === 'DFPh' || phase === 'AFPh') {
    for (const p of here.filter((u) => u.side === owner && !isPrisoner(u) && (statics(env).counters[u.defId]?.kind === 'squad' || statics(env).counters[u.defId]?.kind === 'hs' || statics(env).counters[u.defId]?.kind === 'leader'))) {
      const targets = massacreTargets(env, p.id);
      if (!targets.length) continue;
      const enemy = sideName(env, env.state.pieces[targets[0]!]!.side);
      const unit = short(env, p);
      const prisoners = targets.map((x) => short(env, env.state.pieces[x])).join(', ');
      out.push({
        label: t('game.prisoners.massacre', { unit, prisoners }),
        icon: '☠',
        danger: true,
        action: { type: 'prisoners.massacre', unit: p.id, targets },
        hint: t('game.prisoners.massacreHint', { unit, enemy }),
        confirm: {
          title: t('game.prisoners.massacreTitle'),
          label: t('screen.prisoner.massacre'),
          lines: [t('game.prisoners.massacreEliminates', { unit, prisoners }), t('game.prisoners.massacreElr', { enemy }), t('game.prisoners.massacreNoQuarter', { enemy })],
        },
      });
    }
  }
  return out;
}

/** The StackPeek lines of a prisoner or Unarmed unit. */
export function prisonerLines(env: QueryEnv, p: Piece): string[] {
  const out: string[] = [];
  const g = guardOf(env, p);
  const owner = sideName(env, p.side);
  if (g) out.push(t('game.prisoners.guarded', { side: owner, guard: pieceLabel(env, g) }));
  else if (p.tags['prisoner'] === true) out.push(t('game.prisoners.abandoned', { side: owner }));
  if ((statics(env).counters[p.defId] as { unarmed?: true } | undefined)?.unarmed) out.push(t('game.prisoners.unarmed'));
  const was = p.tags['wasDef'] as string | undefined;
  const wd = was ? statics(env).counters[was] : undefined;
  if (wd && 'fp' in wd) out.push(t('game.prisoners.was', { unit: pieceLabel(env, { ...p, defId: was!, loc: { kind: 'eliminated' } }).replace(/^\S+ /, '') }));
  if (p.tags['escaping'] === true) out.push(t('game.prisoners.escaping'));
  return out;
}

/** The StackPeek line of a Guard. */
export function guardLine(env: QueryEnv, p: Piece): string | null {
  const ps = prisonersOf(env, p.id);
  if (!ps.length) return null;
  const us = ps.reduce((n, x) => n + usNumber(env, x), 0);
  const params = { prisoners: ps.map((x) => short(env, x)).join(', '), us, capacity: 5 * usNumber(env, p) };
  return us > usNumber(env, p) ? t('game.prisoners.guardLineOver', params) : t('game.prisoners.guardLine', params);
}

/** The No Quarter badges of the HUD: the VASL "No Quarter Declared" counter for each side that has invoked it (A20.3, A20.4). */
export function noQuarterBadges(env: QueryEnv): { side: SideId; marker: string; tip: string }[] {
  const st = prisonersState(env);
  return env.state.sides
    .filter((side) => noQuarterBy(env, side))
    .map((side) => ({
      side,
      marker: `NoQuarter-${statics(env).scenario.sides.find((s) => s.side === side)?.nationality ?? side}`,
      tip: t(st.massacre?.includes(side) ? 'game.prisoners.noQuarterMassacre' : 'game.prisoners.noQuarter', { side: sideName(env, side), enemy: enemyName(env, side) }),
    }));
}

export const PRISONER_DECISIONS = [SURRENDER_DECISION, CAPTURE_CHOICE_DECISION, ESCAPE_DECISION, GUARD_CHOICE_DECISION, REARM_CHOICE_DECISION];

/** The hexes a choice of Guard or counter is made on (lit on the map), with their badge. */
export function choiceMarks(env: QueryEnv, d: Decision | null | undefined, owner: SideId | null): { hex: HexId; text: string }[] {
  if (!d || !owner || d.owner !== owner) return [];
  if (d.kind === GUARD_CHOICE_DECISION) {
    const g = d.data as unknown as GuardChoice;
    return [...new Set(g.candidates.map((c) => env.state.pieces[c]).filter((p): p is Piece => !!p && p.loc.kind === 'hex').map((p) => (p.loc as { hex: HexId }).hex))].map((hex) => ({ hex, text: t('game.prisoners.chooseGuardMark') }));
  }
  if (d.kind === REARM_CHOICE_DECISION) {
    const p = env.state.pieces[(d.data as unknown as RearmChoice).unit];
    return p?.loc.kind === 'hex' ? [{ hex: p.loc.hex as HexId, text: t('game.prisoners.rearmMark') }] : [];
  }
  return [];
}
