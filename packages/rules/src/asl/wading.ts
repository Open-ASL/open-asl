import type { PieceId, QueryEnv, RuleModule } from '@asl/engine';
import { hexOfLoc } from '../common/location';
import { defOf, isPersonnelDef, statics } from '../common/pieces';
import { P as MP, type CasualtyFn, type FailMcFn, type UnitFn } from '../sk1/morale';
import { MOVE_ENTERED, type MoveEnteredFn } from '../sk1/movement';
import { terrainOf } from '../sk1/terrain';
import { applyVehicleEffect } from '../sk3/vehicleStatus';

function wading(env: QueryEnv, unit: PieceId) {
  const p = env.state.pieces[unit];
  return (
    !!p &&
    p.loc.kind === 'hex' &&
    terrainOf(env, p.loc.hex).id === 'ocean-shallow' &&
    isPersonnelDef(defOf(env, p))
  );
}

/** G13.42, G13.421, G13.4222. Gela has slight slope, no surf and no Waterproofed vehicles. */
export const shallowOceanModule: RuleModule = {
  id: 'asl.shallowOcean',
  ref: 'ASLRB G13.21, G13.42',
  summary: 'Wading and Swamping on a slightly sloped beach.',
  requires: ['sk1.movement'],
  install(r) {
    const shallow = (env: QueryEnv, loc: string) =>
      statics(env).map.hex(hexOfLoc(loc))?.terrain === 'ocean-shallow';
    r.contribute({
      id: 'asl.wading.he',
      query: 'fire.heFpInto',
      ref: 'ASLRB G13.421',
      label: '½ HE against Wading Infantry',
      when: ({ target, critical }, env) => !critical && shallow(env, target),
      apply: (v) => v / 2,
    });
    r.contribute({
      id: 'asl.wading.dc',
      query: 'fire.partFp',
      ref: 'ASLRB G13.421',
      label: '½ DC against Wading Infantry',
      layer: 160,
      when: ({ attack }, env) => !!(attack.dcThrown || attack.dcSet) && shallow(env, attack.target),
      apply: (v) => v / 2,
    });
    r.procedure<MoveEnteredFn>(MOVE_ENTERED, (next) => (ctx, ms) => {
      next?.(ctx, ms);
      if (!ms.vehicle || !ms.hex || terrainOf(ctx, ms.hex).id !== 'ocean-shallow') return;
      const map = statics(ctx).map;
      const hex = ms.hex;
      const range = Math.min(
        ...[...map.hexes()]
          .filter((h) => h.terrain === 'beach')
          .map((h) => map.distance(hex, h.id)),
      );
      const drm = 2 * range;
      const unit = ms.units[0]!;
      const roll = ctx.roll(`Swamping DR for ${unit} at ${hex} (+${drm}, ASLRB G13.4222)`);
      if (roll.total + drm >= 12)
        applyVehicleEffect(ctx, unit, 'immobilized', 'Swamping (ASLRB G13.4222)');
    });
    r.contribute({
      id: 'asl.wading.morale',
      query: 'morale.exempt',
      apply: (v, { unit }, env) => v || wading(env, unit),
    });
    r.contribute({
      id: 'asl.wading.leaderLoss',
      query: 'leaderLoss.exempt',
      apply: (v, { unit }, env) => v || wading(env, unit),
    });
    r.procedure<FailMcFn>(MP.failMc, (next) => (ctx, unit, by, reason) => {
      if (!wading(ctx, unit)) return next!(ctx, unit, by, reason);
      ctx.proc<CasualtyFn>(MP.casualtyReduce)(
        ctx,
        unit,
        'Casualty Reduction while Wading (ASLRB G13.421)',
      );
    });
    r.procedure<UnitFn>(MP.breakUnit, (next) => (ctx, unit, reason) => {
      if (!wading(ctx, unit)) return next!(ctx, unit, reason);
      ctx.proc<CasualtyFn>(MP.casualtyReduce)(
        ctx,
        unit,
        'Casualty Reduction while Wading (ASLRB G13.421)',
      );
    });
    r.contribute({
      id: 'asl.wading.noCc',
      query: 'cc.mayAttack',
      apply: (v, { unit }, env) => v && !wading(env, unit),
    });
    r.contribute({
      id: 'asl.wading.areaFire',
      query: 'fire.partFp',
      ref: 'ASLRB G13.421',
      layer: 200,
      label: '½ Wading (Area Fire)',
      when: ({ part }, env) => wading(env, part.firer),
      apply: (fp) => fp / 2,
    });
    r.contribute({
      id: 'asl.wading.ordnance',
      query: 'ordnance.illegal',
      apply(v, { shot }, env) {
        const loc = env.state.pieces[shot.weapon]?.loc;
        return (
          v ??
          (loc?.kind === 'held' && wading(env, loc.by)
            ? 'No ordnance while Wading (ASLRB G13.4211)'
            : null)
        );
      },
    });
    r.contribute({
      id: 'asl.wading.fire',
      query: 'fire.illegal',
      apply(v, { decl }, env) {
        if (v) return v;
        if (
          (decl.directors ?? []).some((id) => wading(env, id)) ||
          (decl.director && wading(env, decl.director))
        )
          return 'A Wading leader cannot direct fire (ASLRB G13.421)';
        for (const id of decl.sw) {
          const loc = env.state.pieces[id]?.loc;
          if (loc?.kind !== 'held' || !wading(env, loc.by)) continue;
          const weapon = defOf(env, env.state.pieces[id]!);
          if (weapon?.kind !== 'sw' || weapon.type !== 'LMG')
            return 'Only LMG may be fired as SW while Wading (ASLRB G13.4211)';
        }
        return null;
      },
    });
  },
};
