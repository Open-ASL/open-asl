import type { QueryEnv, RuleModule } from '@asl/engine';
import type { FireAttackCtx } from '../sk1/fire';
import { pieceOf } from '../sk1/status';
import { ammoColumn } from '../sk2/ammo';
import type { ShotCtx, ThOutcome } from '../sk2/ordnance';
import { shotWeaponOf } from '../sk2/status';
import { shotHullDown } from './hullDown';

/*
 * Critical Hits, Improbable Hits and Heavy Payload as full ASL reads them (ASLRB C3.6, C3.7, C3.9, C.7).
 *
 * - C3.7, Infantry Target Type: a CH on a Final TH DR below half the Modified TH# (the number `toHitNumber` gives in full
 *   ASL), or on an Original 2 followed by a subsequent dr of 1 or ≤ half the Modified TH#.
 * - C3.7, Area/Vehicle Target Type and a LATW's table: a CH on an Original 2, but if only the lowest Final DR possible
 *   for that shot hits (the Original 2's Final DR equals the Modified TH#), only on a subsequent dr of 1; a 2-6 is a
 *   normal hull hit (a normal turret hit vs a HD vehicle). Not for Deliberate Immobilization (C5.72), nor a MG's To Kill
 *   (no CH possibility). The lowest Final DR possible is the shot's own DRM on the Original 2 (Q&A C3.7 & F11.7).
 * - C3.6: when even the lowest Final DR possible misses, an Original 2 still hits on a subsequent dr: 1 a CH, 2 a
 *   turret/upper-superstructure hit, 3 a hull hit (a miss vs a HD target: `asl.hullDown`), 4-6 a miss. Both are normal hits
 *   vs non-vehicular targets. An Improbable Hit never achieves Multiple Hits (C3.8).
 * - C.7: a CH whose doubled full FP exceeds 36 is resolved on the 36 column (the chart's) with a -1 DRM for each whole
 *   multiple of eight FP beyond 36 (C.7 EX: a 120mm Gun's HE CH -1, a 150mm -3). OBA and bombs of 250mm or more are the
 *   OBA rules'.
 */

/** Whether `sc` is aimed at a vehicle Hull Down to its firer (so a "normal hull hit" there is a turret hit, C3.7). */
const hdTarget = (env: QueryEnv, sc: ShotCtx) => sc.shot.targetType === 'VTT' && !!shotHullDown(env, sc, sc.targetVehicle);

/** Full ASL's reading of a To Hit DR with an Original 2 (C3.6, C3.7); any other DR is read as the Starter Kit reads it. */
export function originalTwoOutcome(env: QueryEnv, sc: ShotCtx, v: ThOutcome, { original, final, th, ch, dr }: { original: number; final: number; th: number; ch: number; dr?: number }): ThOutcome {
  if (original !== 2) return v;
  const tt = sc.shot.targetType;
  const vtt = tt === 'VTT';
  const noCh = sc.def.type === 'MG' || !!sc.shot.deliberateImmobilization;
  // C3.6 Improbable Hits.
  if (final > th) {
    if (dr === undefined) return { hit: false, ch: false, needsDr: true };
    if (dr === 1) return { hit: true, ch: !noCh, improbable: true };
    if (dr === 2) return { hit: true, ch: false, improbable: true, ...(vtt ? { location: 'turret' as const } : {}) };
    if (dr === 3) return { hit: true, ch: false, improbable: true, ...(vtt ? { location: 'hull' as const } : {}) };
    return { hit: false, ch: false, improbable: true };
  }
  if (tt === 'ITT' && !sc.def.latw) {
    if (v.ch) return v;
    if (dr === undefined) return { hit: true, ch: false, needsDr: true };
    return { hit: true, ch: dr === 1 || dr <= th / 2 };
  }
  // Area/Vehicle Target Type, LATW table: an Original 2 is a CH unless only the lowest Final DR hits.
  if (noCh || ch <= 0 || final < th) return v;
  if (dr === undefined) return { hit: true, ch: false, needsDr: true };
  if (dr === 1) return { hit: true, ch: true };
  return { hit: true, ch: false, ...(vtt ? { location: hdTarget(env, sc) ? ('turret' as const) : ('hull' as const) } : {}) };
}

/** C.7: the bonus DRM of a Gun's Critical Hit whose doubled full FP exceeds 36 (0 when it does not). */
export function heavyPayloadDrm(env: QueryEnv, attack: FireAttackCtx): { drm: number; fp: number } | null {
  const o = attack.ordnance;
  const part = attack.parts[0];
  if (!o?.ch || !part || attack.parts.length !== 1) return null;
  const w = env.state.pieces[part.piece];
  const def = w ? shotWeaponOf(env, pieceOf(env, w.id)) : null;
  if (!def) return null;
  const kind = o.ammo ?? 'HE';
  // The full FP (C3.71): the Infantry Target Type's column, or twice the Area Target Type's halved one.
  const full = ammoColumn(env, def, kind, 'ITT', false) ?? 2 * (ammoColumn(env, def, kind, 'ATT', false) ?? 0);
  const fp = full * 2;
  const drm = fp > 36 ? Math.floor((fp - 36) / 8) : 0;
  return drm > 0 ? { drm: -drm, fp } : null;
}

export const criticalHitsModule: RuleModule = {
  id: 'asl.criticalHits',
  ref: 'ASLRB C3.6, C3.7, C3.9, C.7',
  summary: 'Critical Hits on the Infantry Target Type by half the Modified TH#, the subsequent dr after an Original 2, Improbable Hits, Heavy Payload.',
  requires: ['sk1.fire', 'asl.hullDown'],
  install(r) {
    r.contribute({ id: 'asl.th.originalTwo', query: 'ordnance.thOutcome', ref: 'ASLRB C3.6, C3.7', apply: (v, c, env) => originalTwoOutcome(env, c.sc, v, c) });
    r.contribute({
      id: 'asl.ift.heavyPayload',
      query: 'fire.drm',
      ref: 'ASLRB C.7',
      label: ({ attack }, env) => `${heavyPayloadDrm(env, attack)!.drm} Heavy Payload: a Critical Hit of ${heavyPayloadDrm(env, attack)!.fp} FP on the 36 column (C.7)`,
      when: ({ attack }, env) => !!heavyPayloadDrm(env, attack),
      apply: (v, { attack }, env) => v + heavyPayloadDrm(env, attack)!.drm,
    });
  },
};
