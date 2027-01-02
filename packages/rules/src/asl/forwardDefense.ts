import type { HexId, PieceId, QueryEnv, RuleModule, SideId } from '@asl/engine';
import { hexOfLoc } from '../common/location';
import { statics } from '../common/pieces';
import { isGoodOrder } from '../sk1/status';
import { counterTerrainIllegal } from './fortifications';
import { STEALTHY } from './stealth';

interface Defense {
  side: SideId;
  outposts: string;
  forward: HexId[];
  release: HexId[];
  zones: Record<string, HexId[]>;
}
const RELEASED = 'asl.forwardDefense.released';
const defense = (env: QueryEnv) => statics(env).scenario.ssr.find((s) => s.module === 'forward-defense')!.params as unknown as Defense;
function group(env: QueryEnv, unit: PieceId) {
  const p = env.state.pieces[unit];
  return p?.side === defense(env).side ? statics(env).scenario.forces[Number(p.tags['force'])]?.id : undefined;
}
function restricted(env: QueryEnv, units: PieceId[], to: HexId) {
  if (env.state.ext[RELEASED]) return null;
  const rule = defense(env);
  for (const unit of units) {
    const force = group(env, unit);
    if (force && rule.zones[force] && !rule.zones[force].includes(hexOfLoc(to)))
      return 'This force must remain on its setup board until released (AP2 SSR 4)';
  }
  return null;
}

/** The original board restriction is permanent until the first qualifying entry, even if the attacker later withdraws.
 * Rout uses its own path checks and is exempt. */
export const forwardDefenseModule: RuleModule = {
  id: 'ssr.forwardDefense',
  ref: 'AP2 SSR 3–4',
  summary: 'Outposts and the main line hold their boards until an enemy penetration.',
  requires: ['sk1.scenario', 'asl.fortifications'],
  install(r) {
    r.event({
      type: RELEASED,
      apply(d) {
        d.ext[RELEASED] = true;
      },
    });
    r.on<{ id: PieceId }>({
      id: 'asl.forwardDefense.entry',
      event: 'piece.moved',
      handler(ctx, ev) {
        const u = ctx.state.pieces[ev.payload.id];
        if (!u || u.loc.kind !== 'hex') return;
        const rule = defense(ctx);
        if (u.side === rule.side) {
          if (group(ctx, u.id) === rule.outposts && u.tags[STEALTHY] !== true)
            ctx.emit('piece.tagged', { id: u.id, tags: { [STEALTHY]: true } });
        } else if (!ctx.state.ext[RELEASED] && ctx.state.phase !== 'setup' && rule.release.includes(u.loc.hex) && isGoodOrder(ctx, u)) {
          ctx.emit(RELEASED, { unit: u.id, hex: u.loc.hex });
        }
      },
    });
    r.contribute({
      id: 'asl.forwardDefense.terrain',
      query: 'setup.hexIllegal',
      apply: (v, { unit, hex }, env) =>
        v ??
        (group(env, unit) === defense(env).outposts
          ? counterTerrainIllegal(env, { kind: 'foxhole', hex, hidden: true, capacity: 1 })
          : null),
    });
    r.contribute({
      id: 'asl.forwardDefense.move',
      query: 'move.stepIllegal',
      apply: (v, { ms, to }, env) => v ?? restricted(env, ms.units, to),
    });
    r.contribute({
      id: 'asl.forwardDefense.bypass',
      query: 'bypass.zoneIllegal',
      apply: (v, { units, to }, env) => v ?? restricted(env, units, to),
    });
    r.contribute({
      id: 'asl.forwardDefense.advance',
      query: 'advance.illegal',
      apply: (v, { units, to }, env) => v ?? restricted(env, units, to),
    });
    r.contribute({
      id: 'asl.forwardDefense.paatc',
      query: 'paatc.drm',
      label: '−1 forward defense',
      ref: 'AP2 SSR 4',
      when: ({ unit }, env) => {
        const u = env.state.pieces[unit];
        return u?.loc.kind === 'hex' && group(env, unit) === defense(env).outposts && defense(env).forward.includes(u.loc.hex);
      },
      apply: (v) => v - 1,
    });
  },
};
