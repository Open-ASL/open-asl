import type { QueryEnv, RuleModule } from '@asl/engine';
import { isSmokeAmmo } from '../sk2/ammo';
import { chartToHit, type ShotCtx, type ToHitNumber } from '../sk2/ordnance';
import { isMgOrdnance } from '../sk2/status';
import { firerNonStopped } from '../sk3/vehicleFire';

/*
 * The C3 To Hit Table and the C4 Gun and Ammo Basic TH# modifications (ASLRB C3.3, C4.1–C4.5), as full ASL reads them.
 *
 * The Starter Kit chart prints one row per Gun class, with the barrel, caliber and Point Blank Range (Case L on the
 * Infantry Target Type) already folded into its numbers, and stops at 24 hexes. Full ASL reads the C3 table by Target Type
 * and range band, red or black (the Area Target Type has red numbers only, for every nationality), and adds the C4
 * modifications to that Basic TH# to make the Modified TH# a Final DR must not exceed (C3.3, C4.5). A Gun's Target Types
 * and ammunition are still those its chart row allows (HE for the Infantry and Area Target Types, mortars on the Area
 * Target Type alone, C3.31–C3.33, C8): only the number changes. A LATW keeps its own To Hit Table (C13), and so does not
 * take C4.4.
 *
 * - Barrel length (C4.1–C4.13): "*" −1, L +1 beyond 12 hexes; LL +1 beyond 12, +2 beyond 24 (not MG or LATW).
 * - Small calibers (C4.2): ≤ 57mm (MG included) −1 for every 12 hexes or fraction beyond 12; ≤ 40mm a further −1 beyond
 *   12 (errata: any weapon ≤ 40mm).
 * - APCR/APDS (C4.3): −1 for every 12 hexes or fraction beyond 12; the German 28LL and 40LL even firing HE.
 * - SMOKE (C4.4): +2 at 12 hexes or less, on the C3 table. WP is fired as Smoke (C8.6) and takes it too.
 * The Starter Kit's To Hit DRM for Smoke (case 7) and APCR/APDS (case 11) are these modifications, so they give way.
 * An ATR or Infantry MG uses the black numbers unless captured (C3 chart note, C13.2).
 * Case L (C6.3) is a DRM on the Infantry Target Type too: −2 at one hex, −1 at two; not on the Area Target Type, within the
 * firer's hex, or for a firer in Motion/Non-Stopped.
 * The To Kill number beyond 24 hexes (C7.24, Case D) is `asl/toKillTable.ts`.
 */

/** The C3 range bands (the last one open-ended). */
const BANDS: [number, number][] = [[0, 6], [7, 12], [13, 18], [19, 24], [25, 30], [31, 36], [37, 42], [43, 48], [49, 54], [55, Infinity]];
/** Basic TH# by band: [black, red] on the Vehicle and Infantry Target Types, red only on the Area Target Type. */
const VEHICLE: [number, number][] = [[10, 10], [9, 8], [8, 7], [7, 6], [6, 5], [6, 4], [5, 3], [4, 2], [3, 1], [2, 0]];
const INFANTRY: [number, number][] = [[8, 8], [7, 6], [6, 5], [5, 4], [4, 3], [3, 2], [2, 1], [1, 0], [0, -1], [-1, -2]];
const AREA: number[] = [7, 7, 8, 8, 7, 7, 6, 6, 5, 5];

/** The C3 Basic TH# for a Target Type, range and colour (ASLRB C3.3). */
export function c3BasicTh(targetType: 'ITT' | 'VTT' | 'ATT', range: number, red: boolean): number {
  const i = BANDS.findIndex(([a, b]) => range >= a && range <= b);
  if (targetType === 'ATT') return AREA[i]!;
  const cell = (targetType === 'VTT' ? VEHICLE : INFANTRY)[i]!;
  return red ? cell[1] : cell[0];
}

/** How many 12-hex steps (or fractions) a range lies beyond 12 hexes: 0 up to 12, 1 at 13–24, 2 at 25–36… */
const stepsBeyond12 = (range: number) => (range <= 12 ? 0 : Math.ceil((range - 12) / 12));

/** The C4 modifications of the Basic TH# (ASLRB C4.1–C4.4), each with its rule. */
export function c4Mods(sc: Pick<ShotCtx, 'def' | 'ammo' | 'range'>): { id: string; label: string; value: number }[] {
  const { def, ammo, range } = sc;
  const out: { id: string; label: string; value: number }[] = [];
  const mg = def.type === 'MG';
  const latw = !!def.latw;
  if (range > 12 && !mg && !latw) {
    if (def.barrel === '*') out.push({ id: 'c4.short', label: '-1 short barrel (*) beyond 12 hexes (C4.11)', value: -1 });
    if (def.barrel === 'L') out.push({ id: 'c4.long', label: '+1 L barrel beyond 12 hexes (C4.12)', value: 1 });
    if (def.barrel === 'LL') out.push(range > 24 ? { id: 'c4.extraLong', label: '+2 LL barrel beyond 24 hexes (C4.13)', value: 2 } : { id: 'c4.extraLong', label: '+1 LL barrel beyond 12 hexes (C4.13)', value: 1 });
  }
  const steps = stepsBeyond12(range);
  // C4.3: APCR/APDS, and the German 28LL and 40LL whatever they fire.
  const apcrLike = ammo === 'APCR' || ammo === 'APDS' || (def.nationality === 'ge' && def.barrel === 'LL' && (def.caliber === 28 || def.caliber === 40));
  if (steps > 0 && apcrLike) out.push({ id: 'c4.apcr', label: `-${steps} ${ammo === 'APDS' ? 'APDS' : 'APCR'} beyond 12 hexes (C4.3)`, value: -steps });
  if (steps > 0 && def.caliber <= 57) out.push({ id: 'c4.le57', label: `-${steps} ≤ 57mm beyond 12 hexes (C4.2)`, value: -steps });
  if (steps > 0 && def.caliber <= 40) out.push({ id: 'c4.le40', label: '-1 ≤ 40mm beyond 12 hexes (C4.2)', value: -1 });
  if (range <= 12 && isSmokeAmmo(ammo) && !latw) out.push({ id: 'c4.smoke', label: '+2 Smoke at 12 hexes or less (C4.4)', value: 2 });
  return out;
}

/** The C3/C4 To Hit number of a shot the chart row allows at all (ASLRB C3.3, C4.5), or null. */
export function c3ToHit(env: QueryEnv, sc: ShotCtx, chart: ToHitNumber | null): ToHitNumber | null {
  const tt = sc.shot.targetType;
  if (tt === 'IFE' || tt === 'CAN' || sc.def.latw) return chart;
  // The row's Target Types and NA ranges decide whether the shot exists; beyond the chart's 24 hexes, its last band does.
  const allowed = sc.range <= 24 ? chart : chartToHit(env, sc, 24);
  if (!allowed) return null;
  // "ATR/MG counters use Black TH# unless captured" (C3 chart note; C13.2); otherwise the A25 colour (`ordnance.redTh`).
  const red = tt === 'ATT' || ((isMgOrdnance(sc.def) || sc.def.type === 'ATR') && !sc.captured ? false : allowed.red);
  const basic = c3BasicTh(tt, sc.range, red);
  const mods = c4Mods(sc);
  const th = basic + mods.reduce((a, m) => a + m.value, 0);
  // C3.7: on the Infantry Target Type a Critical Hit is a Final DR below half the Modified TH#; elsewhere an Original 2.
  const ch = sc.def.type === 'MG' ? 0 : tt === 'ITT' ? Math.ceil(th / 2) - 1 : 2;
  return { th, ch, red, basic, mods };
}

/** Case L on the Infantry Target Type (ASLRB C6.3): −2 at one hex, −1 at two, unless the firer is in Motion/Non-Stopped. */
const caseLItt = (sc: ShotCtx, env: QueryEnv): number =>
  sc.shot.targetType === 'ITT' && !sc.def.latw && (sc.range === 1 || sc.range === 2) && !firerNonStopped(sc, env) ? (sc.range === 1 ? -2 : -1) : 0;

export const toHitTableModule: RuleModule = {
  id: 'asl.toHitTable',
  ref: 'ASLRB C3.3, C4.1-C4.5, C6.3',
  summary: 'The C3 To Hit Table by Target Type and range with the C4 Gun and Ammo modifications as a Modified TH#; Case L on the Infantry Target Type.',
  requires: ['sk1.fire'],
  install(r) {
    r.contribute({ id: 'asl.th.c3', query: 'ordnance.thNumber', ref: 'ASLRB C3.3, C4.5', apply: (v, sc, env) => c3ToHit(env, sc, v) });
    // C4.3, C4.4: Smoke and APCR/APDS change the Basic TH#, not the To Hit DR (on the C3 table; a LATW keeps its own).
    for (const target of ['sk2.th.smoke', 'sk2.th.apcr-range']) {
      r.suppress<'ordnance.thDrm'>({ id: `asl.th.c4.no.${target}`, query: 'ordnance.thDrm', target, ref: 'ASLRB C4.3, C4.4', label: 'a C4 modification of the Basic TH#, not a DRM', when: (sc) => !sc.def.latw });
    }
    // The Starter Kit's +2/+1 for a Non-Stopped firer on the Infantry Target Type at 1-2 hexes only cancels the Case L its
    // chart folds in; the C3 table folds none and Case L is NA to a firer in Motion or Non-Stopped (C6.3, C5.35).
    r.suppress<'ordnance.thDrm'>({ id: 'asl.th.c3.noMotionItt', query: 'ordnance.thDrm', target: 'sk3.th.motionFire', ref: 'ASLRB C6.3', label: 'the C3 table holds no Case L to cancel', when: (sc) => !sc.def.latw });
    r.contribute({
      id: 'asl.th.caseL.itt',
      query: 'ordnance.thDrm',
      ref: 'ASLRB C6.3',
      label: (sc: ShotCtx) => `${sc.range === 1 ? '-2' : '-1'} Point Blank Range (${sc.range} hex${sc.range === 1 ? '' : 'es'})`,
      when: (sc, env) => caseLItt(sc, env) !== 0,
      apply: (v, sc, env) => v + caseLItt(sc, env),
    });
  },
};
