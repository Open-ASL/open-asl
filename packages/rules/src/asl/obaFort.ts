import type { Ctx, HexId } from '@asl/engine';
import { statics } from '../common/pieces';
import { fortCounters, minefieldAt, pillboxAt, pillboxGray, removeFortification, wireAt } from './fortifications';
import { ffeMines } from './mines';
import { eliminatePillbox } from './pillboxes';
import { roadblockObstacles } from './roadblocks';
import type { ObaMissionType } from './obaMission';

/*
 * What a FFE's resolution does to the Fortifications of a hex (ASLRB C1.5: "minefield/Fortification/weapon elimination"),
 * on the hex's Original DR and the column it was resolved on, in the PFPh/DFPh resolution only (C1.51: an entering attack
 * affects "no terrain, Fortifications or other units in the hex"):
 * - B26.52: "A Wire counter within the Blast Area of any HE Concentration FFE ... may be removed ... There are no modifiers
 *   of any kind for purposes of Wire removal; the Wire counter is removed only if a KIA result is obtained with the Original
 *   DR."
 * - B28.62: "All A-P and A-T Mines in a hex are eliminated by any HE Concentration FFE ... provided an Original KIA was
 *   obtained. If an Original K result is obtained with such an attack, the strength of an A-P/A-T minefield is reduced by one
 *   column/factor" (`ffeMines`, which keeps it the owner's secret).
 * - B30.92: "A pillbox is also eliminated by an Indirect-Fire CH from any Gun, or OBA, of ≥ 70mm [EXC: of ≥ 100mm, vs a
 *   'gray' pillbox]": any HE FFE (Harassing Fire too: it is HE, C1.72) whose Original DR in the hex is a 2 (C1.53).
 * - B29.5: "A roadblock can also be removed by any HE attack ... that results in a Final KIA against the roadblock ...
 *   Indirect Fire vs a Location containing a roadblock hexside is resolved vs the roadblock using only its +2 TEM".
 * Harassing Fire is no HE Concentration (C1.72), so it removes no Wire or mines; SMOKE and WP make no HE attack.
 */

/** The Fortification effects of a FFE's DR on `hex` (its Original `dr` on IFT `column`). */
export function ffeHexEffects(ctx: Ctx, o: { hex: HexId; type: ObaMissionType; caliber: number; dr: number; column: number }) {
  // A Barrage is HE (E12.5) but no HE Concentration (Q&A to E12.5): no Wire or mines.
  if (o.type !== 'he' && o.type !== 'harass' && o.type !== 'barrage') return;
  const ift = statics(ctx).tables.ift;
  const original = ift(o.column, o.dr).kind;
  if (o.type === 'he') {
    const wire = wireAt(ctx, o.hex);
    if (wire && original === 'KIA') removeFortification(ctx, wire.id, `an Original KIA of a HE Concentration FFE (ASLRB B26.52)`);
    if (minefieldAt(ctx, o.hex) && (original === 'KIA' || original === 'K')) ffeMines(ctx, o.hex, original);
  }
  const pb = pillboxAt(ctx, o.hex);
  if (pb?.pillbox && o.dr === 2 && o.caliber >= (pillboxGray(pb.pillbox) ? 100 : 70)) eliminatePillbox(ctx, pb, `a ${o.caliber}mm OBA Critical Hit (ASLRB B30.92)`);
  for (const rb of roadblockObstacles(ctx)) {
    if (rb.a !== o.hex && rb.b !== o.hex) continue;
    if (!fortCounters(ctx).some((c) => c.id === rb.id)) continue;
    if (ift(o.column, o.dr + rb.tem).kind === 'KIA') removeFortification(ctx, rb.id, `a FFE's IFT DR ${o.dr} +${rb.tem}, KIA (ASLRB B29.5)`);
  }
}
