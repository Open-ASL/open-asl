import type { Ctx, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { byId, defOf, isPersonnelDef, swHeldBy } from '../common/pieces';
import { tagLifecycle } from '../common/tagLifecycle';
import { PHASE_DONE, type PhaseDoneFn } from '../common/turn';
import { OFFBOARD_SETUP_DECISION } from '../sk1/scenario';
import { setTags } from '../sk1/status';
import { vehicle } from '../sk3/status';
import { cycleLoadIllegal } from './cycles';
import { setupAboardIllegal, type AboardSetupAction } from './setupAboard';

/**
 * AP7 SSR 2–3. Both players commit their offboard setup, then make a half-allowance move behind a screen.
 * The two approaches are out of reach of one another. Run the ordinary MPh once for each player, with the
 * other player's units hidden until both moves are complete. The first-side dr is part of the normal game start.
 */
const STEP = 'asl.approach';
type Stage = 'placing' | 'moving' | 'complete';
const stage = (env: QueryEnv) => env.state.ext[STEP] as Stage | undefined;

function approach(ctx: Ctx, side: SideId) {
  ctx.emit(STEP, { stage: 'moving', side });
  ctx.emit('turn.phaseStarted', { phase: 'MPh', turn: 1, attacker: side });
}
export const preGameEntryModule: RuleModule = {
  id: 'ssr.screenedEntry',
  ref: 'AP7 SSR 2–3',
  summary: 'Screened entry by mounted forces before Turn 1.',
  requires: ['sk1.scenario', 'sk1.movement'],
  install(r) {
    r.event<{ stage: Stage; side?: SideId }>({
      type: STEP,
      apply(d, p) {
        d.ext[STEP] = p.stage;
        if (p.side) d.attacker = p.side;
        if (p.stage === 'complete') d.phase = 'setup';
      },
    });
    r.setup({
      id: 'asl.approach.setup',
      priority: 40,
      run(ctx) {
        ctx.emit(STEP, { stage: 'placing' });
        for (const side of [...ctx.state.sides].reverse())
          ctx.pushDecision({
            kind: OFFBOARD_SETUP_DECISION,
            owner: side,
            deadlineClass: 'setup',
            data: {},
          });
      },
    });
    // Use the normal D6.3 setup controls. A proposed load is editable before
    // confirmation. Never silently reassign riders or their weapons afterwards.
    r.contribute({
      id: 'asl.approach.mount',
      query: 'setup.defaults',
      layer: 900,
      apply(v, { todo, placements }, env) {
        if (stage(env) !== 'placing') return v;
        const group = todo.map((id) => env.state.pieces[id]!).sort(byId);
        const troops = group
          .filter((p) => isPersonnelDef(defOf(env, p)))
          .sort((a, b) => swHeldBy(env.state, b.id).length - swHeldBy(env.state, a.id).length);
        const cycles = group
          .filter((p) => vehicle(env, p)?.motorcycle)
          .sort(
            (a, b) =>
              Number(!!vehicle(env, b)?.motorcycle?.sidecar) -
              Number(!!vehicle(env, a)?.motorcycle?.sidecar),
          );
        const carriers = group.filter(
          (p) => vehicle(env, p)?.movementType === 'halftrack' && (vehicle(env, p)?.pp ?? 0) >= 10,
        );
        const aboard: NonNullable<AboardSetupAction['aboard']> = {};
        const placed = { ...placements, ...(v.placements as Record<PieceId, string> | undefined) };
        const riders = cycles.map(() => [] as typeof troops);
        for (const u of troops) {
          const i = cycles.findIndex((c, j) => !cycleLoadIllegal(env, c.id, [...riders[j]!, u]));
          // A2.9 deployment can produce two HS before setup. They cannot
          // ride a squad motorcycle, but may share one half-track. Check
          // each proposed load including the SW and all previous passengers.
          const mount =
            i >= 0
              ? cycles[i]
              : carriers.find((vehicle) => {
                  const hex = placed[vehicle.id];
                  if (!hex) return false;
                  const load = {
                    ...v,
                    type: 'setup.offboard',
                    placements: { ...placed, [u.id]: hex },
                    aboard: { ...aboard, [u.id]: { vehicle: vehicle.id } },
                  } as AboardSetupAction;
                  return !setupAboardIllegal(env, u.side, load);
                });
          if (!mount || !placed[mount.id]) continue;
          if (i >= 0) riders[i]!.push(u);
          aboard[u.id] = { vehicle: mount.id, ...(i >= 0 ? { rider: true as const } : {}) };
          placed[u.id] = placed[mount.id]!;
        }
        return { ...v, placements: placed, aboard };
      },
    });
    r.contribute({
      id: 'asl.approach.prc',
      query: 'setup.illegal',
      apply(v, { todo, action }, env) {
        if (v || stage(env) !== 'placing') return v;
        const { aboard } = action as AboardSetupAction;
        const missing = todo.find(
          (id) => isPersonnelDef(defOf(env, env.state.pieces[id]!)) && !aboard?.[id],
        );
        return missing ? `${missing} must enter as a Passenger or Rider (AP7 SSR 2)` : null;
      },
    });
    r.afterAction({
      id: 'asl.approach.begin',
      run(ctx) {
        if (stage(ctx) === 'placing' && !ctx.state.decisions.length && !ctx.state.result)
          approach(ctx, ctx.state.sides[0]!);
      },
    });
    r.contribute({
      id: 'asl.approach.screen',
      query: 'piece.visibleTo',
      layer: 999,
      apply: (v, { piece, viewer }, env) =>
        v && (stage(env) === 'complete' || env.state.pieces[piece]?.side === viewer),
    });
    r.contribute({
      id: 'asl.approach.noFire',
      query: 'move.firstFireAvailable',
      layer: 999,
      apply: (v, _c, env) => (stage(env) === 'moving' ? false : v),
    });
    r.procedure<PhaseDoneFn>(PHASE_DONE, (next) => (ctx, d) => {
      if (stage(ctx) !== 'moving') return next?.(ctx, d);
      const attacker = ctx.state.attacker;
      ctx.emit('turn.phaseEnded', { phase: 'MPh', attacker, turn: 1 });
      for (const p of Object.values(ctx.state.pieces)
        .filter((p) => p.side === attacker)
        .sort(byId)) {
        if (p.loc.kind === 'offboard' && p.loc.hex && p.tags['entryTurn'] === 1) {
          const reason = 'Did not enter during the preliminary MPh (AP7 SSR 3)';
          const riders = Object.values(ctx.state.pieces)
            .filter((q) => q.loc.kind === 'aboard' && q.loc.by === p.id)
            .sort(byId);
          for (const rider of riders) {
            for (const sw of swHeldBy(ctx.state, rider.id))
              ctx.emit('piece.eliminated', { id: sw.id, reason });
            ctx.emit('piece.eliminated', { id: rider.id, reason });
          }
          ctx.emit('piece.eliminated', { id: p.id, reason });
          continue;
        }
        const clear = Object.keys(p.tags).filter((k) => tagLifecycle(k) === 'playerTurn');
        if (clear.length) setTags(ctx, p.id, Object.fromEntries(clear.map((k) => [k, null])));
      }
      if (attacker === ctx.state.sides[0]) return approach(ctx, ctx.state.sides[1]!);
      ctx.emit(STEP, { stage: 'complete' });
      ctx.proc<(c: Ctx) => void>('sk1.scenario.begin')(ctx);
    });
  },
};
