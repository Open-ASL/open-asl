import type { Ctx, PieceId, QueryEnv, SideId } from '@asl/engine';
import { statics, unitsAt } from '../common/pieces';
import { FP, iftColumn, type ApplyResultFn, type FireAttackCtx, type FireMode } from '../sk1/fire';
import { P, type FlushFn } from '../sk1/morale';
import { DC_TK } from '../sk3/infantryVsAfv';
import { isAbandoned, vehicle } from '../sk3/status';
import { applyVehicleEffect, crewTakesResult } from '../sk3/vehicleStatus';
import { minefieldAt } from './fortifications';
import { ffeMines } from './mines';

/** German Vehicle Note 93 as amended by AP2 SSR 5. A B-IV has its own driver. Its only voluntary target is a minefield. */
export function clearanceVehicles(env: QueryEnv, side: SideId) {
  if (!['PFPh', 'AFPh', 'DFPh'].includes(env.state.phase) || (env.state.phase === 'DFPh') === (side === env.state.attacker)) return [];
  return Object.values(env.state.pieces).filter((p) => {
    if (p.side !== side || p.defId !== 'ge.biv' || p.loc.kind !== 'hex' || p.tags['wreck'] || isAbandoned(p)) return false;
    const field = minefieldAt(env, p.loc.hex);
    return !!field?.mines?.known && !field.mines.found && statics(env).map.hex(p.loc.hex)?.board === '43';
  });
}

/** Note 93 and E10.5. One Effects DR at ground level in each affected Location. The clearance DRM never affects personnel. */
export function demolitionBlast(ctx: Ctx, id: PieceId, mode: FireMode, automatic = false) {
  const source = ctx.state.pieces[id]!;
  if (source.loc.kind !== 'hex') return;
  const from = source.loc.hex;
  const { map, tables } = statics(ctx);
  const drm = automatic || mode === 'advancing' ? 0 : 2;
  ctx.emit('piece.eliminated', { id, reason: automatic ? 'Ammunition explosion' : 'B-IV detonation' });
  for (const target of [from, ...map.neighbors(from)]) {
    const here = target === from;
    const occupants = unitsAt(ctx, target).filter((p) => p.id !== id);
    if (!here && !occupants.length) continue;
    const roll = ctx.roll('Demolition effects in ' + target);
    const dice = roll.dice as [number, number];
    if (here && !automatic && roll.total >= 11) break;
    const fp = here ? 36 : 16;
    const column = iftColumn(ctx, fp)!;
    const targets = occupants.filter((p) => !vehicle(ctx, p) || vehicle(ctx, p)?.unarmored).map((p) => p.id);
    const attack: FireAttackCtx = { side: source.side, mode, target, targets, parts: [], hindrance: 0, dc: id };
    ctx.emit('sk1.fire.attack', {
      attack: { mode, target, parts: [id] },
      from: [from],
      fp,
      column,
      dr: dice,
      drm,
      cowered: false,
      fpExplain: [{ id: 'asl.demolitionVehicle', label: 'German Vehicle Note 93' }],
      explain: drm ? [{ id: 'asl.demolitionVehicle.phase', label: '+2 outside AFPh' }] : [],
    });
    if (here && minefieldAt(ctx, target)) {
      const result = tables.ift(column, Math.max(2, roll.total + drm - (automatic ? 0 : 4))).kind;
      if (result === 'KIA' || result === 'K') ffeMines(ctx, target, result);
    }
    if (targets.length) {
      ctx.proc<ApplyResultFn>(FP.applyResult)(ctx, attack, column, roll.total + drm, {});
      ctx.proc<FlushFn>(P.flushLeaderLoss)(ctx);
    }
    for (const p of occupants) {
      const d = vehicle(ctx, p);
      if (!d || d.unarmored) continue;
      if (!here) {
        // C7.346 Poorly Positioned. The crew is exposed to the effects in this hex.
        crewTakesResult(ctx, p.id, tables.ift(column, roll.total + drm), 'Demolition charge', true);
        continue;
      }
      const location = d.af.hull.rear <= d.af.turret.rear ? 'hull' : 'turret';
      const af = d.af[location].rear;
      const tk = DC_TK + 1;
      const finalTk = tk - af;
      const dr = roll.total + drm;
      const result =
        roll.total === 12 ? 'dud' : dr < finalTk ? 'kill' : dr <= finalTk + 1 ? (location === 'hull' ? 'immobilized' : 'shock') : 'none';
      ctx.emit('sk3.toKill', {
        weapon: id,
        target: p.id,
        ammo: 'DC',
        ch: false,
        location,
        facing: 'rear',
        af,
        tk: DC_TK,
        modifiedTk: tk,
        finalTk,
        dr: dice,
        result,
      });
      if (result === 'kill') applyVehicleEffect(ctx, p.id, 'wreck', 'Demolition charge');
      else if (result === 'immobilized' || result === 'shock') applyVehicleEffect(ctx, p.id, result, 'Demolition charge');
    }
  }
}
