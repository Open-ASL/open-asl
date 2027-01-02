import type { Action, Ctx, Piece, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, statics } from '../common/pieces';
import { PHASE_DECISION } from '../common/turn';
import { setTags, T } from '../sk1/status';
import { inMotion, isCe, isImmobile, isWreck, T3, vehicle } from '../sk3/status';
import { accessibleHexes } from './search';
import { demolitionBlast } from './demolitionVehicle';
import { WRECK_BURNING_EVENT } from './mgVehicles';

/** E10.1–3. One loaded counter per truck, carrying ammunition for a particular MA. */
interface AmmoVehicles {
  side: SideId;
  truck: string;
  loads: string[];
}
const load = 'ammoFor',
  supply = 'replenishFrom',
  elapsed = 'replenishTurns';
const trucks = (env: QueryEnv, gun: Piece) => {
  if (!isCe(gun) || isWreck(gun) || gun.loc.kind !== 'hex') return [];
  const hex = gun.loc.hex;
  const reachable = new Set([hex, ...accessibleHexes(env, hex)]);
  return Object.values(env.state.pieces)
    .filter(
      (v) =>
        v.side === gun.side &&
        (!isWreck(v) || v.tags['ammoDump']) &&
        !v.tags['ammoHandling'] &&
        v.loc.kind === 'hex' &&
        reachable.has(v.loc.hex) &&
        (v.tags[load] ?? v.tags['ammoDump']) === gun.defId,
    )
    .sort(byId);
};
function source(env: QueryEnv, id: PieceId) {
  const p = env.state.pieces[id];
  if (!p || p.tags[T3.lowAmmo] || env.state.phase === 'MPh' || !vehicle(env, p)?.ma?.lowAmmo) return;
  return trucks(env, p)[0];
}
function options(env: QueryEnv, side: SideId) {
  if (env.state.phase !== 'RPh' || env.state.attacker !== statics(env).scenario.firstSide) return [];
  const pieces = Object.values(env.state.pieces);
  return pieces
    .filter((p) => p.side === side && p.tags[T3.lowAmmo] && !p.tags[supply])
    .flatMap((p) =>
      trucks(env, p)
        .filter((v) => pieces.filter((g) => g.tags[supply] === v.id).length < 2)
        .map((v) => ({ type: 'ammo.replenish', gun: p.id, truck: v.id })),
    );
}
// E10.4. An immobilized truck stays in place as the reference for its stationary dump, even after flipping.
const handling = 'ammoHandling',
  handlingTurns = 'ammoHandlingTurns';
function transferTargets(env: QueryEnv, truck: Piece) {
  if (truck.loc.kind !== 'hex' || !truck.tags[load] || isWreck(truck) || !isImmobile(truck)) return [];
  const hex = truck.loc.hex;
  const reachable = new Set([hex, ...accessibleHexes(env, hex)]);
  const pieces = Object.values(env.state.pieces);
  return [
    'dump',
    ...pieces
      .filter(
        (v) =>
          v.side === truck.side &&
          v.loc.kind === 'hex' &&
          reachable.has(v.loc.hex) &&
          !isWreck(v) &&
          !inMotion(v) &&
          !v.tags[load] &&
          !v.tags[handling] &&
          (vehicle(env, v)?.pp ?? 0) >= 20 &&
          !pieces.some((p) => p.loc.kind === 'aboard' && p.loc.by === v.id),
      )
      .sort(byId)
      .map((p) => p.id),
  ];
}
function transferOptions(env: QueryEnv, side: SideId) {
  if (env.state.phase !== 'RPh' || env.state.attacker !== statics(env).scenario.firstSide) return [];
  const pieces = Object.values(env.state.pieces);
  return pieces
    .filter((p) => p.side === side && p.tags[load] && !p.tags[handling] && !pieces.some((g) => g.tags[supply] === p.id))
    .sort(byId)
    .flatMap((p) =>
      transferTargets(env, p)
        .filter((to) => !pieces.some((t) => t.tags[handling] === to && to !== 'dump'))
        .map((to) => ({ type: 'ammo.offload', truck: p.id, to })),
    );
}
function endTransfer(ctx: Ctx, truck: Piece, complete: boolean) {
  const to = String(truck.tags[handling]);
  const cargo = truck.tags[load]!;
  setTags(ctx, truck.id, {
    [handling]: null,
    [handlingTurns]: null,
    ti: null,
    ...(complete ? { [load]: null, ...(to === 'dump' ? { ammoDump: cargo } : {}) } : {}),
  });
  if (to !== 'dump' && ctx.state.pieces[to]) setTags(ctx, to, { ti: null, ...(complete ? { [load]: cargo } : {}) });
}
function stop(ctx: Ctx, gun: Piece) {
  const truck = gun.tags[supply] as string;
  setTags(ctx, gun.id, { [supply]: null, [elapsed]: null, ti: null });
  if (ctx.state.pieces[truck] && !Object.values(ctx.state.pieces).some((p) => p.tags[supply] === truck)) setTags(ctx, truck, { ti: null });
}
export const ammoVehiclesModule: RuleModule = {
  id: 'asl.ammoVehicles',
  ref: 'ASLRB E10',
  summary: 'Ammunition vehicles for self-propelled guns.',
  requires: ['asl.lowAmmo', 'asl.labor'],
  install(r) {
    r.setup({
      id: 'asl.ammoVehicles.load',
      priority: 12,
      run(ctx) {
        const par = statics(ctx).scenario.ssr.find((s) => s.module === 'ammo-vehicles')!.params as unknown as AmmoVehicles;
        const vehicles = Object.values(ctx.state.pieces)
          .filter((p) => p.side === par.side && p.defId === par.truck)
          .sort(byId);
        for (const [i, id] of par.loads.entries()) setTags(ctx, vehicles[i]!.id, { [load]: id });
      },
    });
    r.contribute({
      id: 'asl.ammoVehicles.pp',
      query: 'vehicle.ppCapacity',
      layer: 999,
      apply: (v, { vehicle: id }, env) => (env.state.pieces[id]?.tags[load] ? 0 : v),
    });
    r.contribute({
      id: 'asl.ammoVehicles.b',
      query: 'ordnance.breakdown',
      ref: 'E10.2',
      layer: 200,
      when: (sc, env) => sc.mode !== 'bounding' && !!source(env, sc.weapon),
      apply: (v, sc) => v + 12 - (sc.def.b ?? 12),
    });
    r.contribute({
      id: 'asl.ammoVehicles.normal',
      query: 'ordnance.lowAmmo',
      ref: 'E10.2',
      layer: 200,
      when: (sc, env) => sc.mode !== 'bounding' && !!source(env, sc.weapon),
      apply: () => null,
    });
    for (const event of ['sk2.ordnance.shot', 'sk2.ordnance.noLos'])
      r.on<{ weapon: PieceId }>({
        id: 'asl.ammoVehicles.prep.' + event,
        event,
        handler(ctx, e) {
          if (ctx.state.phase !== 'PFPh') return;
          const truck = source(ctx, e.payload.weapon);
          if (truck) setTags(ctx, truck.id, { [T.fire]: 'prep' });
        },
      });
    r.contribute({
      id: 'asl.ammoVehicles.tiMove',
      query: 'vehicle.cannotStart',
      layer: 900,
      apply: (v, { vehicle: id }, env) => v ?? (env.state.pieces[id]?.tags['ti'] ? 'A TI vehicle may not move (E10.3–4)' : null),
    });
    r.action<Action & { truck: PieceId; to: string }>({
      type: 'ammo.offload',
      decisionKinds: [PHASE_DECISION],
      legal: (env, d) => transferOptions(env, d.owner),
      validate: (env, a, d) =>
        transferOptions(env, d.owner).some((o) => o.truck === a.truck && o.to === a.to) ? null : 'No eligible ammunition transfer (E10.4)',
      resolve(ctx, a) {
        setTags(ctx, a.truck, { [handling]: a.to, [handlingTurns]: 0, ti: true });
        if (a.to !== 'dump') setTags(ctx, a.to, { ti: true });
      },
    });
    r.action<Action & { gun: PieceId; truck: PieceId }>({
      type: 'ammo.replenish',
      decisionKinds: [PHASE_DECISION],
      legal: (env, d) => options(env, d.owner),
      validate: (env, a, d) =>
        options(env, d.owner).some((o) => o.gun === a.gun && o.truck === a.truck)
          ? null
          : 'No accessible ammunition supply for this unit (E10.3)',
      resolve(ctx, a) {
        setTags(ctx, a.gun, { [supply]: a.truck, [elapsed]: 0, ti: true });
        setTags(ctx, a.truck, { ti: true });
      },
    });
    r.on<{ vehicle: PieceId }>({
      id: 'asl.ammoVehicles.burn',
      event: WRECK_BURNING_EVENT,
      handler(ctx, e) {
        const truck = ctx.state.pieces[e.payload.vehicle];
        if (truck?.tags[load]) demolitionBlast(ctx, truck.id, 'final', true);
      },
    });
    r.on<{ vehicle: PieceId }>({
      id: 'asl.ammoVehicles.cc',
      event: 'sk3.cc.vsVehicle',
      handler(ctx, e) {
        for (const t of Object.values(ctx.state.pieces).sort(byId))
          if (t.tags[handling] && (t.id === e.payload.vehicle || t.tags[handling] === e.payload.vehicle)) endTransfer(ctx, t, false);
        for (const g of Object.values(ctx.state.pieces).sort(byId))
          if (g.tags[supply] && (g.tags[supply] === e.payload.vehicle || g.id === e.payload.vehicle)) stop(ctx, g);
      },
    });
    for (const event of ['turn.phaseStarted', 'turn.phaseEnded'])
      r.on<{ phase: string }>({
        id: 'asl.ammoVehicles.transfer.' + event,
        event,
        handler(ctx, e) {
          const start = event === 'turn.phaseStarted';
          if (e.payload.phase !== (start ? 'RPh' : 'CCPh')) return;
          for (const t of Object.values(ctx.state.pieces).sort(byId)) {
            const to = t.tags[handling] as string | undefined;
            if (!to) continue;
            if (!transferTargets(ctx, t).includes(to)) {
              endTransfer(ctx, t, false);
              continue;
            }
            if (start) {
              setTags(ctx, t.id, { ti: true });
              if (to !== 'dump') setTags(ctx, to, { ti: true });
            } else if (ctx.state.attacker !== statics(ctx).scenario.firstSide) {
              const n = Number(t.tags[handlingTurns]) + 1;
              if (n === 4) endTransfer(ctx, t, true);
              else setTags(ctx, t.id, { [handlingTurns]: n });
            }
          }
        },
      });
    r.on<{ phase: string }>({
      id: 'asl.ammoVehicles.ti',
      event: 'turn.phaseStarted',
      handler(ctx, e) {
        if (e.payload.phase !== 'RPh') return;
        for (const g of Object.values(ctx.state.pieces).sort(byId)) {
          const id = g.tags[supply] as string | undefined;
          if (!id) continue;
          if (!trucks(ctx, g).some((v) => v.id === id)) {
            stop(ctx, g);
            continue;
          }
          setTags(ctx, g.id, { ti: true });
          setTags(ctx, id, { ti: true });
        }
      },
    });
    r.on<{ phase: string }>({
      id: 'asl.ammoVehicles.complete',
      event: 'turn.phaseEnded',
      handler(ctx, e) {
        if (e.payload.phase !== 'CCPh') return;
        for (const g of Object.values(ctx.state.pieces).sort(byId)) {
          const id = g.tags[supply] as string | undefined;
          if (!id) continue;
          if (!trucks(ctx, g).some((v) => v.id === id)) {
            stop(ctx, g);
            continue;
          }
          if (ctx.state.attacker === statics(ctx).scenario.firstSide) continue;
          const turns = Number(g.tags[elapsed]) + 1;
          const required = Math.min(3, Math.max(1, (vehicle(ctx, g)?.ma?.b ?? 11) - 8));
          if (turns < required) setTags(ctx, g.id, { [elapsed]: turns });
          else {
            stop(ctx, g);
            setTags(ctx, g.id, { [T3.lowAmmo]: null, ammoOut: null });
            if (ctx.roll('Ammunition supply (E10.3)').total === 12) setTags(ctx, id, { [load]: null, ammoDump: null });
          }
        }
      },
    });
  },
};
