import type { QueryEnv, RuleModule } from '@asl/engine';
import { hexOfLoc } from '../common/location';
import type { FireDeclaration } from '../sk1/fire';
import type { ShotCtx } from '../sk2/ordnance';
import { bypassCorners, bypassTargets, heightAdvantageInBypass } from './bypass';

/*
 * Vertex aiming for ordnance (ASLRB C.5, A4.34, A6.12).
 *
 * - The LOS of an ordnance shot (`'ordnance.los'`) follows the atypical LOS rules of A6.12 as any other fire's does
 *   (`'fire.los'`): at a stack in Bypass it is traced to the corner the shot names (`OrdnanceShot.at`), or to the hex
 *   centre only across a hexside the stack bypassed (A4.34); at a unit that entered at the road rate, to the centre or the
 *   road point (A4.132). Spotted Fire traces it from the Spotter (C9.3). Canister keeps its own vertex (C8.4).
 * - A corner may be named only at a stack in Bypass, and only a corner of a hexside it went along (A4.34), with any Target
 *   Type but Canister's; a vehicle is never in Bypass here (vehicle Bypass is Chapter D, D2.3).
 * - C.5A, C.5B, C.5C: range, the Covered Arc and the target Location stay the target hex's. Nothing here changes them:
 *   the shot still names its target hex, so its range, its Covered Arc check (the whole hex inside the CA), Acquisition,
 *   ROF and Gun Duel bookkeeping read that hex.
 * - Case Q (C6.8): units in Bypass get no woods or building TEM vs Direct Fire (B13.3, B23.31), nor a fortified building's;
 *   Case J4 FFMO applies in the open part of the hex when the LOS has no Hindrance (A4.34), as for Infantry fire
 *   (`asl.bypass.no-tem`, `asl.bypass.ffmo`). The Area Target Type (Indirect Fire) keeps them: its TEM goes to the Effects DR,
 *   with the woods Air Burst (B13.3). A stack only partly in Bypass keeps the TEM: one To Hit DR serves every unit.
 */

/** Every moving target of a Defensive First Fire shot is in Bypass of the target hex, and the shot is Direct Fire. */
export function shotAllInBypass(env: QueryEnv, sc: ShotCtx): boolean {
  if (sc.shot.targetType === 'ATT' || sc.shot.targetType === 'CAN' || !sc.moving?.length) return false;
  const b = bypassTargets(env, sc.target);
  const units = sc.moving.filter((u) => env.state.pieces[u]?.loc.kind === 'hex');
  return units.length > 0 && units.every((u) => b.has(u));
}

/** Case J4 FFMO in the open part of the hex (A4.34): Defensive First Fire, no Hindrance, not pinned, not hazardous. */
const ffmoInBypass = (env: QueryEnv, sc: ShotCtx): boolean =>
  shotAllInBypass(env, sc) &&
  !!sc.movingInfo &&
  !sc.movingInfo.pinned &&
  !sc.movingInfo.vehicle &&
  !sc.movingInfo.hazardous &&
  !sc.movingInfo.noFfnamFfmo &&
  sc.hindrance === 0 &&
  sc.range > 0 &&
  !heightAdvantageInBypass(env, { target: sc.target, parts: [{ firer: sc.firer, piece: sc.weapon }], moving: sc.movingInfo, targets: sc.moving ?? [] } as never);

export const aslVertexAimModule: RuleModule = {
  id: 'asl.vertexAim',
  ref: 'ASLRB C.5, A4.34, A6.12, B13.3, B23.31',
  summary: 'Ordnance LOS to a corner of a stack in Bypass: the A4.34 corner and centre rules, no obstacle TEM in Case Q, FFMO in the open part.',
  requires: ['asl.bypass', 'sk1.fire'],
  install(r) {
    r.contribute({
      id: 'asl.vertexAim.los',
      query: 'ordnance.los',
      ref: 'ASLRB C.5, A4.34, A4.132, A6.12',
      apply(v, { from, shot }, env) {
        if (shot.targetType === 'CAN') return v;
        const decl: Pick<FireDeclaration, 'target' | 'at'> = { target: shot.target, ...(shot.at ? { at: { [hexOfLoc(from)]: shot.at } } : {}) };
        return env.query('fire.los', { from, decl }, v);
      },
    });
    r.contribute({
      id: 'asl.vertexAim.at',
      query: 'ordnance.atIllegal',
      ref: 'ASLRB C.5, A4.34, C8.4',
      apply(_v, { shot }, env) {
        if (shot.targetType === 'CAN') return 'Canister is fired at its own vertex (ASLRB C8.4), not traced to a Bypass corner';
        const corners = bypassCorners(env, shot.target).map((c) => c.join('|'));
        if (corners.length === 0 || shot.targetType === 'VTT') return 'Only fire at a stack in Bypass is traced to a corner (ASLRB A4.34, C.5)';
        if (!shot.at || !corners.includes([...shot.at].sort().join('|'))) return 'The LOS may be traced only to a corner of a hexside the stack bypassed (ASLRB A4.34)';
        return null;
      },
    });
    for (const target of ['sk2.th.tem', 'ssr.fortified.th']) {
      r.suppress<'ordnance.thDrm'>({ id: `asl.vertexAim.no.${target}`, query: 'ordnance.thDrm', target, ref: 'ASLRB B23.31, B13.3, C6.8', label: 'in Bypass: no obstacle TEM', when: (sc, env) => shotAllInBypass(env, sc) });
    }
    r.contribute({
      id: 'asl.bypass.th.ffmo',
      query: 'ordnance.thDrm',
      ref: 'ASLRB A4.34, C6.14',
      label: '-1 FFMO: in Bypass, in the open',
      when: (sc, env) => ffmoInBypass(env, sc),
      apply: (v) => v - 1,
    });
  },
};
