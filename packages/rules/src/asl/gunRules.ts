import type { RuleModule } from '@asl/engine';
import { gun, pieceOf, vehicleIfe } from '../sk1/status';

/*
 * Gun classification rules of ASLRB C2 where full ASL reads them otherwise than the Starter Kit.
 *
 * - C2.5 Conditional ROF: "The multiple ROF of a non-vehicular NT Gun [EXC: 76-82mm mortar] is lowered by one for its next
 *   shot in the current phase if it changes its CA for that shot." The Starter Kit lowers the ROF of any NT weapon but a
 *   mortar, a vehicle's NT MA included. Full ASL: a vehicle's MA keeps its ROF (it pays Case A alone), a mortar Gun outside
 *   76-82mm loses one (none in the counter set), a SW is no Gun. (The C2.5 EX: a 50L AT Gun with ROF 3 turning fires at
 *   ROF 2, and at 3 again for a next shot that needs no turn.) "If that Gun has no Multiple ROF to lower, it is instead
 *   covered with an Intensive Fire counter": the shared code does that for every non-vehicular Gun; no 360° Gun in the set
 *   lacks a ROF, so its NT limit changes nothing.
 * - C2.29 IFE: "IFE has a Normal Range of 16 hexes (and halved FP from 17 to 32 hexes)": Long Range fire to 32 hexes, which
 *   the Starter Kit does not give IFE (SK4 6.8). A vehicle's MA IFE is a vehicular-mounted Gun's (C2.1): the same.
 * - C2.241, C5.6: Intensive Fire has no range limit in the DFPh (the Starter Kit allows it only at an adjacent hex).
 */

export const gunRulesModule: RuleModule = {
  id: 'asl.gunRules',
  ref: 'ASLRB C2.5, C2.29, C2.241, C5.6',
  summary: 'Conditional ROF for non-vehicular NT Guns only; IFE Long Range to 32 hexes; DFPh Intensive Fire at any range.',
  requires: ['sk1.fire'],
  install(r) {
    r.contribute({
      id: 'asl.gun.rof.conditional',
      query: 'ordnance.rof',
      ref: 'ASLRB C2.5',
      layer: 1,
      when: (sc) => sc.spines > 0 && !(sc.shot.targetType === 'ATT' && sc.def.type !== 'MTR') && !sc.asLightMortar,
      apply(v, sc, env) {
        const def = sc.def;
        // The Starter Kit's own test (`sk2.ordnance.rof.base`), and C2.5's.
        const skLowers = def.mount === 'NT' && def.type !== 'MTR';
        const isGun = !!gun(env, pieceOf(env, sc.weapon)) && !def.light && !def.vehicle && !def.maMg;
        const aslLowers = isGun && def.mount === 'NT' && !(def.type === 'MTR' && def.caliber >= 76 && def.caliber <= 82);
        if (skLowers === aslLowers) return v;
        const raw = (def.rof ?? 0) - (sc.captured ? 1 : 0) - (sc.nonQualified ? 1 : 0);
        return Math.max(0, raw - (aslLowers ? 1 : 0));
      },
    });
    r.contribute({
      id: 'asl.ife.longRange',
      query: 'fire.swLongRange',
      ref: 'ASLRB C2.29',
      apply: (v, { sw }, env) => {
        const p = env.state.pieces[sw];
        return p && (gun(env, p)?.ife || vehicleIfe(env, p)) ? true : v;
      },
    });
    r.contribute({ id: 'asl.intensive.finalAnyRange', query: 'ordnance.finalIntensiveAdjacent', ref: 'ASLRB C2.241, C5.6', apply: () => false });
  },
};
