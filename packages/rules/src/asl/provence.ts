import type { Action, Ctx, Decision, Piece, QueryEnv, RuleBuilder, RuleModule } from '@asl/engine';
import { byId, defOf, hexOf, isPersonnelDef, otherSide, statics, swHeldBy } from '../common/pieces';
import { hexOfLoc, locOf, locationAt } from '../common/location';
import { GAME_BEGIN, type GameBeginFn } from '../common/turn';
import { exitRows, forcePieceIds } from '../sk1/scenario';
import { hasLos, isKnownTo } from '../sk1/known';
import { isGoodOrder, mmc, smc, setTags } from '../sk1/status';
import { crewCanAct, inMotion, vehicle, vehicleMgs } from '../sk3/status';
import { dropConcealment } from '../sk4/concealment';
import { concealmentTerrainAt } from './fortifications';
import { onBridge, streamDepth } from './depressions';
import { armorLeaderRecordIn } from './armorLeaders';
import { rubbleAt } from './rubble';
import { installActivation, chooseDeck } from './activationDeck';
import { fatigueBar } from './doubleTime';
import { installTunnel } from './tunnel';
import { installShuttle } from './shuttle';
import { offer, choiceKind, optionsOf, record, installOrders } from './scenarioOrders';

const forces = (env: QueryEnv, p: Piece) =>
  statics(env).scenario.forces[p.tags['force'] as number]?.id;
const rule = (env: QueryEnv, key: string) =>
  statics(env).scenario.ssr.find((s) => s.module === key)?.params;
const personnel = (env: QueryEnv, p: Piece) => isPersonnelDef(defOf(env, p));
const army = (env: QueryEnv, side: string) =>
  Object.values(env.state.pieces)
    .filter((p) => p.side === side && p.loc.kind === 'hex' && personnel(env, p))
    .sort(byId);

function rubble(ctx: Ctx, left: number) {
  const map = statics(ctx).map;
  const targets = [...map.hexes()].filter(
    (h) =>
      !rubbleAt(ctx, h.id) && (h.buildingId || map.neighbors(h.id).some((n) => rubbleAt(ctx, n))),
  );
  const focus = '20Y5';
  targets.sort(
    (a, b) => map.distance(a.id, focus) - map.distance(b.id, focus) || a.id.localeCompare(b.id),
  );
  offer(
    ctx,
    'br',
    'rubble',
    'Place stone rubble. ' + left + ' remaining.',
    targets.map((h) => h.id),
    { left },
  );
}
function exits(env: QueryEnv, at: string, hotel: string[]) {
  const map = statics(env).map,
    e = map.hex(at)?.elevation ?? 0,
    seen = new Set([at]);
  let frontier = [at];
  for (let i = 0; i < 3; i++) {
    const next: string[] = [];
    for (const h of frontier)
      for (const n of map.neighbors(h)) {
        if (seen.has(n) || map.distance(at, n) !== i + 1) continue;
        const t = map.hex(n)!;
        if ((t.elevation ?? 0) !== e || ['water', 'pond', 'river'].includes(t.terrain)) continue;
        seen.add(n);
        next.push(n);
      }
    frontier = next;
  }
  return [...seen].filter((n) => !hotel.includes(n) && concealmentTerrainAt(env, n)).sort();
}
function disable(ctx: Ctx, left: number) {
  const vehicles = Object.values(ctx.state.pieces)
    .filter((p) => p.defId === 'br.m5' && !p.tags['noAamg'])
    .sort(byId);
  offer(
    ctx,
    'br',
    'aamg',
    'Disable an M5 AAMG. ' + left + ' remaining.',
    vehicles.map((v) => ({ label: v.id, value: v.id })),
    { left },
  );
}
function orders(r: RuleBuilder) {
  installOrders(r);
  r.setup({
    id: 'asl.provence.orders',
    priority: 600,
    run(ctx) {
      const q = rule(ctx, 'initial-rubble');
      if (q) {
        record(ctx, 'pp.rubbleVictory', 'yes');
        rubble(ctx, Number(q['count']));
      }
      const t = rule(ctx, 'tunnel');
      if (t) {
        const hotel = t['entrances'] as string[];
        offer(
          ctx,
          'ge',
          'entrance',
          'Record the concealed hotel tunnel entrance.',
          hotel.filter((h) => exits(ctx, h, hotel).length),
        );
        const battery = (rule(ctx, 'oba')?.['batteries'] as { origins: string[] }[])[0]!;
        offer(ctx, 'br', 'observer', 'Record the level 3 offboard observer.', battery.origins);
      }
      const count = rule(ctx, 'transport-restrictions')?.['count'];
      if (count) disable(ctx, Number(count));
      const b = rule(ctx, 'bridge-charge');
      if (b) {
        const dc = 'ge.bridge.dc',
          loc = String(b['hex']);
        ctx.emit('piece.created', {
          piece: {
            id: dc,
            side: 'ge',
            defId: 'ge.DC',
            tags: { bridgeCharge: true, dcSet: true },
            loc: locationAt(loc),
          },
        });
        ctx.emit('asl.dc.setPlaced', {
          side: 'ge',
          ssr: true,
          records: [{ dc, loc, side: 'ge', setIn: null, x: 12, hidden: false }],
        });
      }
    },
  });
  r.action<Action & { value: string }>({
    type: choiceKind,
    decisionKinds: [choiceKind],
    legal: (_env, d) => optionsOf(d).map((x) => ({ type: choiceKind, value: x.value })),
    validate: (_env, a, d) =>
      optionsOf(d).some((x) => x.value === a.value) ? null : 'Choose a listed option.',
    resolve(ctx, { value }, d: Decision) {
      ctx.popDecision(d.id);
      const left = Number(d.data?.['left']) - 1;
      switch (d.data?.['order']) {
        case 'rubble':
          ctx.emit('asl.rubble', {
            hex: value,
            from: 0,
            kind: 'stone',
            by: 'setup',
            burning: false,
          });
          if (left) rubble(ctx, left);
          break;
        case 'entrance':
          record(ctx, 'tunnel.entrance', value, 'ge');
          offer(
            ctx,
            'ge',
            'exit',
            'Record the concealed tunnel exit.',
            exits(ctx, value, rule(ctx, 'tunnel')!['entrances'] as string[]),
          );
          break;
        case 'exit':
          record(ctx, 'tunnel.exit', value, 'ge');
          break;
        case 'observer':
          record(ctx, 'hotel.observer', value, 'br');
          break;
        case 'aamg': {
          const mg = vehicleMgs(ctx, value).aamg;
          if (mg) setTags(ctx, mg.id, { mgDisabled: true });
          setTags(ctx, value, { noAamg: true, maDisabled: true });
          if (left) disable(ctx, left);
          break;
        }
        default:
          chooseDeck(ctx, d, value);
      }
      if (!ctx.state.decisions.length && ctx.state.phase === 'setup')
        ctx.proc<GameBeginFn>(GAME_BEGIN)(ctx);
    },
  });
  r.autoResolver({
    id: 'asl.orders.timeout',
    decisionKind: choiceKind,
    resolve: (_env, d, reason) => {
      const first = optionsOf(d)[0];
      return reason === 'timeout' && first ? { type: choiceKind, value: first.value } : null;
    },
  });
}

// PP1. TI persists across the normal end of player turn cleanup.
function sentries(ctx: Ctx, attacked = false) {
  const q = rule(ctx, 'sentry-alert');
  if (!q || ctx.state.phase === 'setup' || ctx.state.ext['asl.garrison.alert']) return;
  const troops = army(ctx, 'ge');
  const map = statics(ctx).map;
  let alert = attacked || ctx.state.turn >= Number(q['release']);
  const strip: string[] = [];
  if (!alert) {
    const foes = Object.values(ctx.state.pieces).filter(
      (p) => p.side === 'br' && p.loc.kind === 'hex' && (personnel(ctx, p) || vehicle(ctx, p)),
    );
    for (const p of troops)
      for (const t of foes) {
        const from = locOf(ctx.state, p)!,
          to = locOf(ctx.state, t)!;
        if (!hasLos(ctx, from, to)) continue;
        if (
          p.tags['concealed'] &&
          map.distance(hexOfLoc(from), hexOfLoc(to)) <= 16 &&
          isGoodOrder(ctx, t)
        )
          strip.push(p.id);
        if (isKnownTo(ctx, t, p.side)) alert = true;
      }
  }
  if (alert) record(ctx, 'garrison.alert', 'yes');
  for (const p of troops)
    if (alert ? !!p.tags['sentry'] : !p.tags['ti'])
      setTags(ctx, p.id, { ti: alert ? null : true, sentry: alert ? null : true });
  if (strip.length) dropConcealment(ctx, [...new Set(strip)], 'German sentries in view');
}
function supply(ctx: Ctx) {
  const ruleDef = rule(ctx, 'ammo-shortage');
  if (!ruleDef?.['resupplyBoard']) return;
  const stops = new Set(
    Object.values(ctx.state.pieces)
      .filter(
        (p) =>
          p.side === 'ge' &&
          p.loc.kind === 'hex' &&
          vehicle(ctx, p) &&
          !vehicle(ctx, p)!.unarmored &&
          crewCanAct(p) &&
          !inMotion(p) &&
          isGoodOrder(ctx, p),
      )
      .map((p) => locOf(ctx.state, p)),
  );
  for (const u of army(ctx, 'ge')) {
    const at = locOf(ctx.state, u)!;
    if (!stops.has(at)) continue;
    const bonus = at.startsWith(String(ruleDef['resupplyBoard'])) && isGoodOrder(ctx, u);
    setTags(ctx, u.id, { resupplied: true, ...(bonus ? { fanatic: true } : {}) });
    if (bonus)
      for (const w of swHeldBy(ctx.state, u.id))
        if (w.tags['malf']) setTags(ctx, w.id, { malf: null });
  }
}
function withdraw(ctx: Ctx) {
  const q = rule(ctx, 'withdraw-contingent');
  if (!q || ctx.state.turn !== q['turn'] || ctx.state.attacker === statics(ctx).scenario.firstSide)
    return;
  const map = statics(ctx).map,
    edge = q['edge'] as string[];
  const troops = Object.values(ctx.state.pieces).filter(
    (p) =>
      p.side === 'br' &&
      defOf(ctx, p).nationality === 'am' &&
      personnel(ctx, p) &&
      !!hexOf(ctx.state, p),
  );
  const points = exitRows(ctx, 'br')
    .filter(
      (row) =>
        row.prisoner ||
        statics(ctx).counters[ctx.state.pieces[row.unit]?.defId ?? '']?.nationality === 'am',
    )
    .reduce((n, row) => n + row.vp, 0);
  if (
    points < Number(q['minimum']) ||
    troops.some((p) =>
      edge.every((h) => map.distance(h, hexOf(ctx.state, p)!) >= Number(q['distance'])),
    )
  ) {
    ctx.endGame({ winner: 'ge', reason: 'American withdrawal failed on turn 5' });
    return;
  }
  // The Free French also carry American-made mortars and machine guns.
  // Find the issuing contingent even if a weapon was dropped or transferred.
  const fi = statics(ctx).scenario.forces.findIndex((f) => f.id === q['force']);
  const force = statics(ctx).scenario.forces[fi]!;
  const issued = new Set(
    force.units.flatMap((u, ui) =>
      forcePieceIds(force.side, fi, ui, u.def, u.count).flatMap((id) =>
        (u.withSw ?? []).map((_, i) => id + '.sw' + (i + 1)),
      ),
    ),
  );
  const ids = new Set(troops.map((p) => p.id));
  for (const p of Object.values(ctx.state.pieces)) {
    if (
      ((p.loc.kind === 'held' || p.loc.kind === 'guarded') && ids.has(p.loc.by)) ||
      (issued.has(p.id) && (p.loc.kind === 'hex' || p.loc.kind === 'held'))
    )
      ids.add(p.id);
  }
  for (const id of [...ids].sort())
    ctx.emit('piece.moved', { id, loc: { kind: 'offboard', edge: 'exited' } });
  for (const [hex, m] of Object.entries(ctx.state.hexMarkers))
    if (m['melee'] && !ctx.query('cc.meleeHolds', { hex }, false))
      ctx.emit('hex.marker', { hex, key: 'melee', value: null });
}
export const aslProvenceModule: RuleModule = {
  id: 'asl.provence',
  ref: 'Provence Pack SSR',
  summary: 'Special setup, movement and victory rules for the Provence scenarios.',
  install(r) {
    orders(r);
    r.contribute({
      id: 'asl.pp.exhaustion',
      query: 'move.cannotStart',
      ref: 'PP3 SSR 4',
      apply(v, { units, doubleTime, dtUnits }, env) {
        if (v || !doubleTime) return v;
        return (dtUnits ?? units).map((u) => fatigueBar(env, u)).find(Boolean) ?? null;
      },
    });
    r.contribute({
      id: 'asl.pp.runway',
      query: 'fire.unitDrm',
      ref: 'PP9 SSR 2',
      label: '−1 on runway',
      when: ({ unit }, env) => {
        const p = env.state.pieces[unit];
        return (
          !!p &&
          p.loc.kind === 'hex' &&
          statics(env).map.hex(p.loc.hex)?.terrain === 'runway' &&
          (!vehicle(env, p) || !!vehicle(env, p)?.unarmored)
        );
      },
      apply: (v) => v - 1,
    });
    installActivation(r);
    installTunnel(r);
    installShuttle(r);
    r.event<{ state: string }>({
      type: 'asl.bridgeCharge',
      apply(d, p) {
        d.ext['asl.bridgeCharge'] = p.state;
      },
    });
    r.on<{ dc: string; reason: string }>({
      id: 'asl.bridge.clear',
      event: 'asl.dc.setRemoved',
      handler(ctx, { payload: p }) {
        if (p.dc === 'ge.bridge.dc' && p.reason.startsWith('cleared'))
          ctx.emit('asl.bridgeCharge', { state: 'cleared' });
      },
    });
    r.contribute({
      id: 'asl.bridge.cross',
      ref: 'PP2 SSR 2',
      query: 'vehicle.stepIllegal',
      apply(v, { to, loc, ms }, env) {
        if (
          !rule(env, 'stream')?.['bridgesOnly'] ||
          !streamDepth(env, to) ||
          onBridge(env, loc ?? to)
        )
          return v;
        const p = env.state.pieces[ms.units[0]!];
        return p && !vehicle(env, p)?.unarmored ? 'AFV can cross the stream only by bridge.' : v;
      },
    });
    r.contribute({
      id: 'asl.pp.recover',
      ref: 'PP1 SSR 7',
      query: 'recover.illegal',
      apply: (v, { unit }, env) =>
        env.state.pieces[unit]?.tags['sentry'] ? 'No recovery until alerted.' : v,
    });
    r.on<{ phase: string }>({
      id: 'asl.pp.start',
      event: 'turn.phaseStarted',
      handler(ctx, { payload: p }) {
        if (p.phase === 'RPh') sentries(ctx);
        const tired = rule(ctx, 'fatigued-entry');
        if (
          tired &&
          p.phase === 'MPh' &&
          ctx.state.attacker === tired['side'] &&
          ctx.state.turn >= Number(tired['fromTurn'])
        ) {
          for (const u of army(ctx, ctx.state.attacker))
            if (forces(ctx, u) === tired['force'] && isGoodOrder(ctx, u)) {
              const m = mmc(ctx, u) ?? smc(ctx, u);
              if (
                m &&
                ctx.roll('Double Time NTC ' + u.id).total <=
                  ctx.query('unit.morale', { unit: u.id }, m.morale)
              )
                setTags(ctx, u.id, { doubleTimePassed: ctx.state.turn });
            }
        }
      },
    });
    r.on<{ phase: string }>({
      id: 'asl.pp.end',
      event: 'turn.phaseEnded',
      handler(ctx, { payload: p }) {
        if (p.phase === 'CCPh') {
          supply(ctx);
          withdraw(ctx);
        }
      },
    });
    r.on({
      id: 'asl.pp.alert',
      event: 'decision.pushed',
      handler(ctx) {
        sentries(ctx);
      },
    });
    r.on<{ attack: { target: string } }>({
      id: 'asl.pp.underfire',
      event: 'sk1.fire.attack',
      handler(ctx, { payload: p }) {
        if (
          rule(ctx, 'sentry-alert') &&
          army(ctx, 'ge').some((u) => locOf(ctx.state, u) === p.attack.target)
        )
          sentries(ctx, true);
      },
    });
    for (const event of ['sk2.ordnance.shot', 'sk2.ordnance.canister'])
      r.on<{ target: string; weapon: string; dr: number[]; outcome?: string; noAmmo?: boolean }>({
        id: 'asl.pp.recall.' + event,
        event,
        handler(ctx, { payload: p }) {
          if (!rule(ctx, 'sentry-alert') || p.noAmmo) return;
          if (army(ctx, 'ge').some((u) => locOf(ctx.state, u) === p.target)) sentries(ctx, true);
          if (
            p.outcome !== 'noAmmo' &&
            p.dr[0] === p.dr[1] &&
            armorLeaderRecordIn(ctx, p.weapon)?.def === 'br.al81'
          )
            setTags(ctx, p.weapon, { recall: true });
        },
      });
    r.contribute({
      id: 'asl.pp.last',
      query: 'entry.mayEnterLater',
      ref: 'PP9',
      apply(v, { unit }, env) {
        const spec = rule(env, 'last-entry'),
          p = env.state.pieces[unit];
        return p &&
          spec &&
          spec['force'] === forces(env, p) &&
          env.state.turn >= Number(spec['turn'])
          ? false
          : v;
      },
    });
    r.contribute({
      id: 'asl.pp.partisan',
      query: 'control.gains',
      layer: 990,
      ref: 'PP1',
      apply: (v, { unit, scope }, env) =>
        v &&
        !(
          scope === 'building' &&
          rule(env, 'allied-contingents')?.['ignorePartisanControl'] &&
          env.state.pieces[unit]?.defId.startsWith('pa.')
        ),
    });
    r.contribute({
      id: 'asl.pp.woods',
      query: 'move.cost',
      ref: 'PP1, PP9',
      layer: 2,
      apply(v, { unit, to }, env) {
        const q = rule(env, 'allied-contingents');
        if (!q || !env.state.pieces[unit]?.defId.startsWith('pa.')) return v;
        const h = statics(env).map.hex(to);
        if (h?.terrain === 'woods' && (q['partisanWoods'] || q['partisanNight'])) return 1;
        if (q['partisanNight'] && (h?.terrain === 'brush' || h?.buildingId)) return 1;
        return v;
      },
    });
    r.contribute({
      id: 'asl.pp.leadership',
      query: 'unit.leadership',
      ref: 'A10.7',
      layer: 920,
      apply(v, { unit, for: target }, env) {
        const q = rule(env, 'allied-contingents');
        const leader = env.state.pieces[unit],
          u = target && env.state.pieces[target];
        if (!q || !leader || !u || leader.side !== q['side'] || u.side !== leader.side) return v;
        if (defOf(env, u).nationality !== defOf(env, leader).nationality) return v + 1;
        const groups = q['groups'] as string[][];
        return groups.some(
          (g) => g.includes(forces(env, u) ?? '') !== g.includes(forces(env, leader) ?? ''),
        )
          ? v + 1
          : v;
      },
    });
    r.contribute({
      id: 'asl.pp.fg',
      query: 'fire.illegal',
      ref: 'PP1, PP3',
      apply(v, { decl, side }, env) {
        const q = rule(env, 'allied-contingents');
        if (v || q?.['side'] !== side) return v;
        const groups = q['groups'] as string[][];
        const users = [
          ...decl.units,
          ...decl.sw.map((w) => {
            const p = env.state.pieces[w];
            return p?.loc.kind === 'held' ? p.loc.by : w;
          }),
        ];
        const contingent = new Set(
          users
            .map((id) => env.state.pieces[id])
            .filter((p): p is Piece => !!p)
            .map((p) =>
              p.defId.startsWith('pa.')
                ? 'partisan'
                : groups.findIndex((g) => g.includes(forces(env, p) ?? '')),
            ),
        );
        return contingent.size > 1 ? 'Allied contingents cannot form a fire group.' : v;
      },
    });
  },
};
