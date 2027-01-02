import {
  MOVE_BEFORE_STEP,
  MOVE_BEFORE_RESUME,
  MOVE_ENTERED,
  moveState,
  moveLoc,
  moveInternals,
  type MoveHoldFn,
  type MoveStepHoldFn,
  type MoveEnteredFn,
} from '../sk1/movement';
import { rowhouseVertices } from '../common/rowhouse';
import { isRubbled } from './rubble';
import { rowhouseBar } from '../common/rowhouse';
import type { RuleModule } from '@asl/engine';
import { hexOfLoc, levelOfLoc, locId, locationsOf, type LocId } from '../common/location';
import { defOf, isVehicleDef, statics } from '../common/pieces';

/**
 * Full ASL Locations (ASLRB A2.8): a building hex with upper levels has a Location per level (B23.21–23).
 * The Starter Kit plays at ground level only, so these contributions are what gives a full ASL hex more
 * than one Location; everything that asks "which Locations" or "which adjacent Locations" goes through
 * `'hex.locations'` and `'loc.adjacent'`.
 *
 * Upper levels exist only on maps that carry level data (`MapHex.building`, filled by the importer, or the
 * Location tests' synthetic buildings).
 */
export const aslLocationsModule: RuleModule = {
  id: 'asl.locations',
  ref: 'ASLRB A2.8, A.8, B23.25',
  summary:
    'Upper building levels are Locations of their own; ADJACENT Locations follow levels and stairwells.',
  requires: ['common.pieces'],
  install(r) {
    // B23.71. The first MF is in the original hex. The normal expenditure
    // pipeline runs Residual FP, OBA and First Fire at the chosen vertex.
    r.procedure<MoveStepHoldFn>(MOVE_BEFORE_STEP, (next) => (ctx, step) => {
      const ms = moveState(ctx);
      if (ms?.hex && !ms.vehicle && !ms.bypass && !step.bypass) {
        const corners = rowhouseVertices(ctx, moveLoc(ms)!, step.to);
        if (corners.length) {
          const vertex = step.rowhouseVertex ?? corners[0]!.vertex;
          moveInternals.spendInPlace(ctx, ms, 1, {
            rowhouse: { vertex, step },
            roadOnly: false,
            viaRoad: false,
          });
          moveInternals.afterMfExpenditure(ctx);
          return true;
        }
      }
      return next?.(ctx, step) ?? false;
    });
    r.procedure<MoveHoldFn>(MOVE_BEFORE_RESUME, (next) => (ctx) => {
      const ms = moveState(ctx);
      if (!ms?.rowhouse) return next?.(ctx) ?? false;
      const { rowhouse, ...rest } = ms;
      ctx.emit('sk1.move.state', { state: rest });
      if (!rest.units.length || rest.halted || rest.ending) return false;
      moveInternals.step(ctx, rowhouse.step, 1);
      return true;
    });
    // B23.711. Driving through the bar without rubbling the building
    // opens it on the ground floor alone. Vehicular Bypass never does.
    r.procedure<MoveEnteredFn>(MOVE_ENTERED, (next) => (ctx, ms) => {
      next?.(ctx, ms);
      if (
        !ms.vehicle ||
        ms.bypass ||
        !ms.from ||
        !ms.hex ||
        !rowhouseBar(ctx, ms.from, ms.hex) ||
        isRubbled(ctx, ms.hex)
      )
        return;
      const p = ctx.state.pieces[ms.units[0]!];
      if (p?.loc.kind !== 'hex' || p.loc.hex !== ms.hex) return;
      const d = defOf(ctx, p);
      if (isVehicleDef(d) && !d.unarmored)
        ctx.emit('asl.breach', { breach: { loc: ms.hex, toward: ms.from, by: 'afv' } });
    });
    // A7.212: a Known enemy unit in its Location confines a unit's fire there "unless the only known enemy unit in its
    // Location is an unarmed, unarmored vehicle" (SK4 3.2.2.1 has no exception). "Known": `confiningEnemies` counts only
    // the enemy units the firer's side knows (A12.11: a unit beneath a "?" is not Known; a hidden one is not seen).
    r.contribute({
      id: 'asl.locations.unarmed-unarmored',
      query: 'fire.confinesFire',
      ref: 'ASLRB A7.212',
      apply(v, { unit }, env) {
        const p = env.state.pieces[unit];
        const d = p ? defOf(env, p) : null;
        if (!v || !d || d.kind !== 'vehicle') return v;
        const armed =
          !!d.ma || Object.values(d.mg ?? {}).some((x) => typeof x === 'number' && x > 0);
        return !(d.unarmored && !armed);
      },
    });
    r.contribute({
      id: 'asl.locations.upper-levels',
      query: 'hex.locations',
      ref: 'ASLRB A2.8, B23.21–23',
      apply(v, { hex }, env) {
        const upper = statics(env).map.hex(hex)?.building?.upper ?? 0;
        if (!upper) return v;
        const levels = Array.from({ length: upper }, (_, i) => locId(hex, i + 1));
        return [...v, ...levels.filter((l) => !v.includes(l))];
      },
    });
    // A.8: Locations are ADJACENT only if a unit could move between them in the APh. Within a building
    // (B23.25) that means the same level of an adjacent hex of the same building, or the level directly
    // above or below through a stairwell (printed, or a Two Story House's inherent one). From an upper
    // level the ground Locations of the neighbouring hexes are not ADJACENT.
    r.contribute({
      id: 'asl.locations.adjacent',
      query: 'loc.adjacent',
      ref: 'ASLRB A.8, B23.25',
      apply(v, { loc }, env) {
        const map = statics(env).map;
        const hex = hexOfLoc(loc);
        const level = levelOfLoc(loc);
        const h = map.hex(hex);
        const out: LocId[] = level === 0 ? [...v] : [];
        if (level > 0) {
          for (const n of map.neighbors(hex)) {
            const nh = map.hex(n);
            const there = locId(n, level);
            if (
              nh?.buildingId &&
              nh.buildingId === h?.buildingId &&
              locationsOf(env, n).includes(there) &&
              !rowhouseBar(env, loc, there)
            )
              out.push(there);
          }
        }
        if (h?.building?.stairwell) {
          if (level > 0) out.push(locId(hex, level - 1));
          if (locationsOf(env, hex).includes(locId(hex, level + 1)))
            out.push(locId(hex, level + 1));
        }
        return out;
      },
    });
    r.contribute({
      id: 'asl.locations.rowhouse',
      query: 'move.cost',
      ref: 'ASLRB B23.71',
      label: 'Rowhouse bypass (B23.71)',
      when: ({ from, to, unit }, env) => {
        if (!from || !rowhouseBar(env, from, to)) return false;
        const p = env.state.pieces[unit];
        return !!p && !isVehicleDef(defOf(env, p));
      },
      apply: (v) => v + 1,
    });
  },
};
