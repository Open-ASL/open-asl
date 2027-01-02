import type { Action, Ctx, Piece, QueryEnv, RuleBuilder } from '@asl/engine';
import { PHASE_DECISION, askPhaseOwner } from '../common/turn';
import { hexOfLoc, locationAt, locationsOf, locOf } from '../common/location';
import { byId, defOf, isPersonnelDef, statics, swHeldBy } from '../common/pieces';
import { hasLos, knownEnemyUnits } from '../sk1/known';
import { activeRout, markRouted, pendingRouts, reAsk } from '../sk1/rout';
import { moveState } from '../sk1/movement';
import {
  T,
  fireMarker,
  isBroken,
  isCx,
  isGoodOrder,
  isPinned,
  mmc,
  ppOf,
  setTags,
  smc,
  squadEquivalents,
} from '../sk1/status';
import { gainConcealment, dropConcealment } from '../sk4/concealment';
import { isCz, revealBeneathCz } from './concealment';
import { encircledLoc } from './encirclement';
import { fortCounters, revealFortification } from './fortifications';
import { CAPTURED_EVENT, type CapturedEvent } from './prisoners';
import { choiceKind } from './scenarioOrders';

const ends = (env: QueryEnv) =>
  ['entrance', 'exit'].map((k) => env.state.ext['asl.tunnel.' + k] as string).filter(Boolean);
function destination(env: QueryEnv, p: Piece) {
  const at = locOf(env.state, p);
  if (
    !at ||
    p.side !== 'ge' ||
    !ends(env).includes(at) ||
    (!mmc(env, p) && !smc(env, p) && !isCz(p))
  )
    return;
  const to = ends(env).find((h) => h !== at)!;
  if (
    swHeldBy(env.state, p.id).some((w) => defOf(env, w).kind === 'gun') ||
    swHeldBy(env.state, p.id).reduce((n, w) => n + ppOf(env, w), 0) >
      (mmc(env, p) ? 3 : 1) - Number(isCx(p))
  )
    return;
  if (env.state.phase === 'RtPh') {
    if (activeRout(env) || !pendingRouts(env).some((u) => u.unit === p.id && !u.done && !u.cannot))
      return;
    const map = statics(env).map;
    for (const e of knownEnemyUnits(env, p.side)) {
      const h = hexOfLoc(locOf(env.state, e)!);
      if (map.distance(to, h) < map.distance(at, h) || (!isBroken(e) && map.distance(to, h) <= 1))
        return;
    }
  } else {
    if (
      env.state.phase !== 'MPh' ||
      env.state.attacker !== p.side ||
      moveState(env) ||
      !isGoodOrder(env, p) ||
      isPinned(p) ||
      p.tags[T.moved] ||
      fireMarker(p)
    )
      return;
    if (env.query('move.cannotStart', { units: [p.id], doubleTime: false, assault: false }, null))
      return;
    const inTunnel = Object.values(env.state.pieces).filter((u) => u.tags['inTunnel']);
    if (squadEquivalents(env, [...inTunnel, p]) > 3) return;
  }
  return to;
}

function intelligence(env: QueryEnv, kind: number) {
  const hexes = new Set<string>();
  if (kind === 3) {
    for (const f of fortCounters(env)) if (f.side === 'ge' && !f.revealed) hexes.add(f.hex);
    if (!env.state.ext['asl.tunnel.discovered']) for (const h of ends(env)) hexes.add(h);
  } else
    for (const p of Object.values(env.state.pieces))
      if (
        p.side === 'ge' &&
        p.loc.kind === 'hex' &&
        (kind === 4 ? p.tags['hip'] : !p.tags['hip'] && (p.tags['concealed'] || isCz(p)))
      )
        hexes.add(p.loc.hex);
  return [...hexes];
}
function reveal(ctx: Ctx, hex: string, kind: number) {
  if (kind === 3) {
    const map = statics(ctx).map,
      forts = fortCounters(ctx).filter((f) => f.side === 'ge');
    const system = new Set(forts.filter((f) => f.hex === hex));
    for (const f of system)
      for (const n of forts)
        if (n.kind === f.kind && map.distance(f.hex, n.hex) === 1) system.add(n);
    for (const f of system) revealFortification(ctx, f.id, 'search');
    if (ends(ctx).includes(hex)) ctx.emit('asl.tunnel.discovered', { ends: ends(ctx) });
  } else {
    const group = Object.values(ctx.state.pieces).filter(
      (p) => p.side === 'ge' && p.loc.kind === 'hex' && p.loc.hex === hex,
    );
    if (kind === 5)
      dropConcealment(
        ctx,
        group.filter((p) => !p.tags['hip']).map((p) => p.id),
        'Interrogation',
      );
    else for (const p of group) if (p.tags['hip']) revealBeneathCz(ctx, p);
  }
}
export function interrogate(ctx: Ctx, at: string, results: number[]) {
  const map = statics(ctx).map,
    h = hexOfLoc(at);
  while (results.length) {
    let kind = results.shift()!;
    for (; kind <= 5; kind++) {
      const pool = intelligence(ctx, kind).filter(
        (x) => map.distance(h, x) <= 8 || locationsOf(ctx, h).some((loc) => hasLos(ctx, loc, x)),
      );
      const nearest = Math.min(...pool.map((x) => map.distance(h, x)));
      const choices = pool.filter((x) => map.distance(h, x) === nearest);
      if (!choices.length) continue;
      // Capture can happen in the middle of a rout, CC or surrender.
      // Interrupt and resume that action before it asks its next question.
      const answer =
        choices.length > 1
          ? ((ctx.answer() ??
              ctx.suspend({
                kind: choiceKind,
                owner: 'ge',
                deadlineClass: 'interrupt',
                data: {
                  order: 'interrogate',
                  prompt: 'Choose one of the equally near positions to disclose.',
                  options: choices.map((value) => ({ value, label: value })),
                },
              })) as Action & { value: string })
          : undefined;
      reveal(ctx, answer?.value ?? choices[0]!, kind);
      break;
    }
  }
}

export function installTunnel(r: RuleBuilder) {
  r.event<{ ends: string[] }>({
    type: 'asl.tunnel.discovered',
    apply(d, p) {
      d.ext['asl.tunnel.discovered'] = p.ends;
    },
  });
  r.on<CapturedEvent>({
    id: 'asl.intelligence',
    event: CAPTURED_EVENT,
    handler(ctx, { payload: p }) {
      const prisoner = ctx.state.pieces[p.unit],
        guard = ctx.state.pieces[p.guard];
      if (
        !prisoner ||
        !guard ||
        guard.side !== 'br' ||
        prisoner.tags['interrogated'] ||
        !ends(ctx).length
      )
        return;
      const d = statics(ctx).counters[p.from]!;
      const quality = 'quality' in d ? d.quality : null;
      const drm =
        -Number(d.kind === 'squad') -
        Number(quality === 'G' || quality === 'C') +
        Number(quality === 'E') +
        Number(d.kind === 'leader') +
        Number(!!prisoner.tags['heroic']) +
        Number(ctx.query('unit.inexperienced', { unit: p.guard }, false));
      setTags(ctx, p.unit, { interrogated: true });
      const result = ctx.roll('Interrogation (E2.1)').total + drm;
      interrogate(ctx, p.at, result <= 2 ? [3, 4, 5] : [result]);
    },
  });
  r.action<Action & { unit: string }>({
    type: 'tunnel.enter',
    decisionKinds: [PHASE_DECISION],
    legal(env, d) {
      if (d.owner !== 'ge' || !ends(env).length) return [];
      return Object.values(env.state.pieces)
        .filter((p) => destination(env, p))
        .sort(byId)
        .map((p) => ({ type: 'tunnel.enter', unit: p.id }));
    },
    validate: (env, a, d) =>
      d.owner === 'ge' && env.state.pieces[a.unit] && destination(env, env.state.pieces[a.unit]!)
        ? null
        : 'This unit cannot enter the tunnel.',
    resolve(ctx, a, d) {
      const p = ctx.state.pieces[a.unit]!,
        dest = destination(ctx, p)!;
      if (ctx.state.phase === 'RtPh') {
        dropConcealment(ctx, [p.id], 'Tunnel rout');
        ctx.emit('piece.moved', { id: p.id, loc: locationAt(dest) });
        markRouted(ctx, p.id);
        reAsk(ctx);
      } else {
        const encircled = encircledLoc(ctx, locOf(ctx.state, p)!, p.side);
        setTags(ctx, p.id, {
          inTunnel: dest,
          moved: true,
          ...(encircled ? { tunnelPinned: true } : {}),
        });
        ctx.emit('piece.moved', { id: p.id, loc: { kind: 'offboard', edge: 'exited' } });
        ctx.popDecision(d.id);
        askPhaseOwner(ctx, p.side);
      }
    },
  });
  r.on<{ phase: string }>({
    id: 'asl.tunnel.surface',
    event: 'turn.phaseStarted',
    handler(ctx, { payload: p }) {
      if (p.phase !== 'APh' || ctx.state.attacker !== 'ge' || !ends(ctx).length) return;
      for (const u of Object.values(ctx.state.pieces).sort(byId)) {
        const at = u.tags['inTunnel'];
        if (typeof at !== 'string') continue;
        const hostile = Object.values(ctx.state.pieces).some(
          (e) => e.side !== u.side && isPersonnelDef(defOf(ctx, e)) && locOf(ctx.state, e) === at,
        );
        ctx.emit('piece.moved', { id: u.id, loc: locationAt(at) });
        setTags(ctx, u.id, {
          inTunnel: null,
          advanced: true,
          ...(hostile ? { [T.advancedInto]: at } : {}),
          ...(u.tags['tunnelPinned'] ? { pinned: true, cx: true, tunnelPinned: null } : {}),
        });
        gainConcealment(ctx, [u.id], 'Tunnel exit');
      }
    },
  });
}
