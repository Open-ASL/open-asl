import type { Ctx, Decision, Piece, QueryEnv, RuleBuilder } from '@asl/engine';
import { type GameBeginFn } from '../common/turn';
import { hexOfLoc, locationAt, locationsOf, locOf } from '../common/location';
import { byId, defOf, isPersonnelDef, otherSide, statics, swHeldBy } from '../common/pieces';
import { hasLos, isKnownTo } from '../sk1/known';
import { splitSquad } from '../sk1/setupDeploy';
import { mmc, setTags, smc } from '../sk1/status';
import { withinSight } from './night';
import { offer, record } from './scenarioOrders';

interface Pack {
  suit: number;
  groups: string[][];
  remaining: number[];
  drawn: { card: number; loc: string }[];
}
const enabled = (env: QueryEnv) =>
  statics(env).scenario.ssr.some((x) => x.module === 'activation-deck');
const ranks = 'A 2 3 4 5 6 7 8 9 10 J Q K'.split(' ');
const suits = ['Clubs', 'Diamonds', 'Hearts', 'Spades'];
function deck(env: QueryEnv): Pack {
  return JSON.parse(env.state.ext['asl.deck.secret'] as string) as Pack;
}
function counters(env: QueryEnv): string[] {
  return JSON.parse((env.state.ext['asl.deck.markers'] as string) ?? '[]') as string[];
}
function save(ctx: Ctx, d: Pack) {
  record(ctx, 'deck.secret', JSON.stringify(d), 'br');
}
function reserve(env: QueryEnv) {
  const force = statics(env).scenario.forces.findIndex((f) => f.id === 'deck');
  return Object.values(env.state.pieces)
    .filter((p) => p.tags['force'] === force)
    .sort(byId);
}
function marker(ctx: Ctx, placed: string[]) {
  record(ctx, 'deck.markers', JSON.stringify(placed));
  if (placed.length === 52) return;
  const map = statics(ctx).map,
    used = new Set(placed.map((h) => map.hex(hexOfLoc(h))?.buildingId));
  const locations = [...map.hexes()]
    .filter((h) => h.buildingId && !used.has(h.buildingId))
    .flatMap((h) => locationsOf(ctx, h.id).filter((x) => !locationAt(x).sub));
  offer(
    ctx,
    placed.length % 2 ? 'ge' : 'br',
    'marker',
    'Choose an unused building for marker ' + (placed.length + 1) + ' of 52.',
    locations,
  );
}
function attachments(ctx: Ctx, d: Pack, index: number) {
  const pieces = reserve(ctx)
    .flatMap((p) => (smc(ctx, p) ? [p] : swHeldBy(ctx.state, p.id)))
    .sort(byId);
  const p = pieces[index];
  if (!p) {
    marker(ctx, []);
    return;
  }
  const rankOrder = ranks.map((_, i) => (i + index) % 13);
  offer(
    ctx,
    'br',
    'assign',
    'Assign ' + p.defId + ' to a rank in ' + suits[d.suit] + '.',
    rankOrder.map((i) => ({
      value: String(i),
      label: ranks[i] + ' (' + d.groups[i]!.map((u) => ctx.state.pieces[u]!.defId).join(', ') + ')',
    })),
    { piece: p.id, index },
  );
}
export function chooseDeck(ctx: Ctx, decision: Decision, value: string) {
  const data = decision.data!;
  if (data['order'] === 'suit') {
    const groups = reserve(ctx)
      .filter((p) => mmc(ctx, p))
      .map((p) => [p.id]);
    const d = {
      suit: suits.indexOf(value),
      groups,
      remaining: Array.from({ length: 52 }, (_, i) => i),
      drawn: [],
    };
    save(ctx, d);
    offer(ctx, 'br', 'split', 'Choose ranks to deploy into half-squads.', [
      'Keep remaining squads',
      ...ranks,
    ]);
  } else if (data['order'] === 'split') {
    const d = deck(ctx);
    if (value === 'Keep remaining squads') attachments(ctx, d, 0);
    else {
      const group = d.groups[ranks.indexOf(value)]!,
        id = group[0]!,
        hs = id + '.deployed';
      splitSquad(ctx, id, hs);
      group.push(hs);
      save(ctx, d);
      offer(ctx, 'br', 'split', 'Deploy another squad or continue.', [
        'Keep remaining squads',
        ...ranks.filter((_, i) => d.groups[i]!.length === 1),
      ]);
    }
  } else if (data['order'] === 'assign') {
    const d = deck(ctx),
      id = String(data['piece']),
      p = ctx.state.pieces[id]!,
      g = d.groups[Number(value)]!;
    if (p.loc.kind === 'held') ctx.emit('piece.moved', { id, loc: { kind: 'held', by: g[0]! } });
    else g.push(id);
    save(ctx, d);
    attachments(ctx, d, Number(data['index']) + 1);
  } else if (data['order'] === 'marker') marker(ctx, [...counters(ctx), value]);
}

// Draw uniformly without replacement. No public roll, future deck order or
// indication on the marker itself of whether a HIP unit was created.
function draw(ctx: Ctx, remaining: number[]) {
  const limit = Math.floor(216 / remaining.length) * remaining.length;
  for (;;) {
    const n = ctx
      .roll('PP9 activation card', 3, { secret: 'br' })
      .dice.reduce((a, b) => a * 6 + b - 1, 0);
    if (n < limit) return remaining.splice(n % remaining.length, 1)[0]!;
  }
}
function activate(ctx: Ctx) {
  if (!ctx.state.ext['asl.deck.markers'] || ctx.state.phase === 'setup') return;
  const locations = counters(ctx);
  if (!locations.length) return;
  const map = statics(ctx).map;
  const units = Object.values(ctx.state.pieces).filter(
    (p) =>
      p.loc.kind === 'hex' &&
      (isPersonnelDef(defOf(ctx, p)) || defOf(ctx, p).kind === 'vehicle') &&
      !p.tags['wreck'],
  );
  const found = (p: Piece, loc: string) => {
    const from = locOf(ctx.state, p)!;
    const range = map.distance(hexOfLoc(from), hexOfLoc(loc));
    if (range <= 1 && hasLos(ctx, from, loc)) return true;
    return (
      isKnownTo(ctx, p, otherSide(ctx.state, p.side)) &&
      withinSight(ctx, from, loc) &&
      hasLos(ctx, from, loc)
    );
  };
  const opened = locations.filter((loc) => units.some((p) => found(p, loc)));
  if (!opened.length) return;
  const d = deck(ctx);
  record(ctx, 'deck.markers', JSON.stringify(locations.filter((h) => !opened.includes(h))));
  const arrivals = opened.map((loc) => {
    const card = draw(ctx, d.remaining);
    d.drawn.push({ card, loc });
    return { loc, card };
  });
  // Placing a group can itself activate adjacent markers. Commit this batch
  // before emitting movement so that nested draws see the reduced deck.
  save(ctx, d);
  for (const { loc, card } of arrivals) {
    if (Math.floor(card / 13) !== d.suit) continue;
    for (const id of d.groups[card % 13]!) {
      setTags(ctx, id, {
        hip: true,
        noMove: true,
        entryTurn: null,
        entryEdge: null,
        entryRoll: null,
      });
      for (const w of swHeldBy(ctx.state, id)) setTags(ctx, w.id, { hip: true });
      ctx.emit('piece.moved', { id, loc: locationAt(loc) });
    }
  }
}
export function installActivation(r: RuleBuilder) {
  // Revealing the remaining roster would identify the results of the
  // French draws. Held support weapons follow their holder's visibility.
  r.contribute({
    id: 'asl.deck.reserve',
    query: 'piece.visibleTo',
    ref: 'PP9 SSR 3-4',
    apply(v, { piece, viewer }, env) {
      const p = env.state.pieces[piece];
      if (!v || !p || viewer === p.side || p.loc.kind !== 'offboard') return v;
      return statics(env).scenario.forces[Number(p.tags['force'])]?.id !== 'deck' || !enabled(env);
    },
  });
  r.procedure<GameBeginFn>('sk1.scenario.begin', (next) => (ctx) => {
    if (enabled(ctx) && !ctx.state.ext['asl.deck.secret']) {
      offer(ctx, 'br', 'suit', 'Choose the secret suit of the commandos.', suits);
      return;
    }
    next?.(ctx);
  });
  r.contribute({
    id: 'asl.deck.patrol',
    query: 'setup.illegal',
    ref: 'PP9 SSR 3',
    apply(v, { side, action }, env) {
      if (!enabled(env) || side !== 'br' || action.type !== 'setup.place') return v;
      return new Set(Object.values(action.placements)).size !== 1
        ? 'The hidden patrol sets up as a single stack.'
        : v;
    },
  });
  r.contribute({
    id: 'asl.deck.patrolDefault',
    query: 'setup.defaults',
    ref: 'PP9 SSR 3',
    apply(v, { side, placements }, env) {
      if (!enabled(env) || side !== 'br' || env.state.phase !== 'setup') return v;
      const loc = Object.values(placements)[0];
      return {
        ...v,
        placements: Object.fromEntries(Object.keys(placements).map((id) => [id, loc])),
      };
    },
  });
  for (const event of ['piece.moved', 'turn.phaseStarted', 'asl.night.state', 'asl.cz.lost'])
    r.on({ id: 'asl.deck.draw.' + event, event, handler: activate });
}
