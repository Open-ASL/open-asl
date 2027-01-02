import type { Piece, QueryEnv, RuleBuilder } from '@asl/engine';
import { byId, defOf, hexOf, isPersonnelDef, statics, swHeldBy } from '../common/pieces';
import { controlState, type ExitRow } from '../sk1/scenario';
import { knownEnemyUnits } from '../sk1/known';
import { mmc, setTags } from '../sk1/status';
import { isRecalled, isWreck, vehicle } from '../sk3/status';
import { passengerPpOf, passengersOf, ppCapacity } from './passengers';
import type { AboardSetupAction } from './setupAboard';

function motorPool(env: QueryEnv) {
  return statics(env).scenario.ssr.find((s) => s.module === 'vehicle-shuttle')?.params as
    { home: string; returns: string[]; force: string; side: string } | undefined;
}
function taxi(env: QueryEnv, p: Piece) {
  const spec = motorPool(env);
  return !!spec && statics(env).scenario.forces[p.tags['force'] as number]?.id === spec.force;
}
function infantry(env: QueryEnv, p: Piece) {
  return taxi(env, p) && isPersonnelDef(defOf(env, p));
}

export function installShuttle(r: RuleBuilder) {
  r.contribute({
    id: 'asl.shuttle.reserve',
    query: 'setup.reserve',
    ref: 'PP10 SSR 4',
    apply(v, { side, force }, env) {
      const rule = motorPool(env);
      if (!rule || rule.side !== side || statics(env).scenario.forces[force]?.id !== rule.force)
        return v;
      return {
        edges: ['W'],
        hexes: [rule.home],
        turn: env.state.turn + 1,
        mmc: 100,
        smc: 100,
        sw: 100,
        label: 'motor pool',
      };
    },
  });
  r.contribute({
    id: 'asl.shuttle.deploy',
    query: 'setup.deployQuota',
    ref: 'PP10 SSR 4',
    layer: 900,
    apply(v, { unit }, env) {
      const p = env.state.pieces[unit];
      return v && p && taxi(env, p) && p.loc.kind === 'offboard' && !v.refused
        ? { ...v, max: v.max + 2 }
        : v;
    },
  });
  r.contribute({
    id: 'asl.shuttle.load',
    query: 'setup.defaults',
    ref: 'PP10 SSR 4',
    layer: 950,
    apply(v, { side, todo, placements }, env) {
      if (motorPool(env)?.side !== side) return v;
      const units = todo.map((id) => env.state.pieces[id]!).filter((p) => taxi(env, p));
      if (!units.length) return v;
      const pool = units.filter((p) => !!vehicle(env, p)).sort(byId);
      const picked = new Map(pool.map((p) => [p.id, [] as Piece[]]));
      const out = { ...placements };
      const aboard: Record<string, { vehicle: string }> = {};
      // Best fit, heavy weapons first. Keep every other group in reserve.
      for (const p of units
        .filter((p) => infantry(env, p))
        .sort((a, b) => passengerPpOf(env, [b]) - passengerPpOf(env, [a]) || byId(a, b))) {
        const fit = pool
          .map((t) => ({
            id: t.id,
            left: ppCapacity(env, t.id) - passengerPpOf(env, [...picked.get(t.id)!, p]),
          }))
          .filter((t) => t.left >= 0)
          .sort((a, b) => a.left - b.left)[0];
        if (!fit) {
          delete out[p.id];
          continue;
        }
        picked.get(fit.id)!.push(p);
        aboard[p.id] = { vehicle: fit.id };
        out[p.id] = out[fit.id]!;
      }
      for (const [id, load] of picked) if (!load.length) delete out[id];
      return { ...v, placements: out, aboard };
    },
  });
  r.contribute({
    id: 'asl.shuttle.only',
    query: 'setup.illegal',
    ref: 'PP10 SSR 4',
    apply(v, { side, action }, env) {
      if (v || motorPool(env)?.side !== side) return v;
      const aboard = (action as AboardSetupAction).aboard ?? {};
      for (const id of Object.keys(action.placements)) {
        const p = env.state.pieces[id]!;
        if (infantry(env, p) && (!aboard[id] || aboard[id]?.rider))
          return 'Reinforcing infantry must enter as passengers.';
      }
      return v;
    },
  });
  r.contribute({
    id: 'asl.shuttle.guns',
    query: 'gun.setupIllegal',
    ref: 'PP10 SSR 2',
    layer: 990,
    apply(v, { loc, gun }, env) {
      if (
        motorPool(env) &&
        env.state.pieces[gun]?.side === 'ge' &&
        statics(env).map.hex(loc.split(':')[0]!)?.buildingId
      )
        return 'No German gun setup inside buildings.';
      return v;
    },
  });
  r.contribute({
    id: 'asl.shuttle.exit',
    query: 'exit.fromIllegal',
    ref: 'PP10 SSR 4',
    apply(v, { unit, hex }, env) {
      const q = motorPool(env),
        p = env.state.pieces[unit];
      if (!q || !p || p.side !== q.side) return v;
      if (!vehicle(env, p)) return 'Only vehicles use a shuttle exit.';
      if (q.returns.includes(hex) && controlState(env).hexes[hex] === 'ge')
        return 'The enemy controls this exit.';
      return v;
    },
  });
  r.on<ExitRow>({
    id: 'asl.shuttle.return',
    event: 'sk1.exited',
    handler(ctx, { payload: row }) {
      const p = ctx.state.pieces[row.unit],
        q = motorPool(ctx);
      if (!q || !p || !taxi(ctx, p) || !vehicle(ctx, p)) return;
      for (const u of Object.values(ctx.state.pieces).sort(byId)) {
        if (u.loc.kind !== 'aboard' || u.loc.by !== p.id) continue;
        for (const w of swHeldBy(ctx.state, u.id))
          ctx.emit('piece.eliminated', { id: w.id, reason: 'Carried away with a shuttle' });
        ctx.emit('piece.eliminated', { id: u.id, reason: 'Left the battlefield aboard a shuttle' });
      }
      if (isRecalled(p)) return;
      ctx.emit('piece.moved', { id: p.id, loc: { kind: 'offboard', edge: 'W' } });
      setTags(ctx, p.id, {
        entryTurn: ctx.state.turn + (row.from === q.home ? 1 : 2),
        entryHexes: q.home,
        entryEdge: 'W',
        motion: null,
        moved: null,
      });
    },
  });
  r.contribute({
    id: 'asl.shuttle.empty',
    query: 'vehicle.stepIllegal',
    ref: 'PP10 SSR 4',
    layer: 920,
    apply(v, { ms, to }, env) {
      if (v || !ms.hex || !motorPool(env)) return v;
      const t = env.state.pieces[ms.units[0]!];
      if (!t || !taxi(env, t) || passengersOf(env, t.id).length) return v;
      const map = statics(env).map;
      for (const e of knownEnemyUnits(env, t.side)) {
        const h = hexOf(env.state, e)!;
        if (map.distance(to, h) < map.distance(ms.hex, h))
          return 'An empty truck cannot approach a known enemy.';
      }
      return v;
    },
  });
  r.on({
    id: 'asl.shuttle.recall',
    event: 'decision.pushed',
    handler(ctx) {
      const q = motorPool(ctx);
      if (!q || ctx.state.phase === 'setup') return;
      const all = Object.values(ctx.state.pieces);
      if (all.some((p) => infantry(ctx, p) && p.loc.kind !== 'eliminated' && !hexOf(ctx.state, p)))
        return;
      for (const p of all)
        if (
          p.loc.kind === 'hex' &&
          p.side === q.side &&
          vehicle(ctx, p) &&
          !isWreck(p) &&
          !isRecalled(p) &&
          !passengersOf(ctx, p.id).length
        )
          setTags(ctx, p.id, { recall: true });
    },
  });
}
