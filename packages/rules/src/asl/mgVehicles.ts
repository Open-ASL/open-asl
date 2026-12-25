import type { PieceId, RuleModule } from '@asl/engine';

/*
 * MG fire at vehicles in full ASL (ASLRB A9.6, A9.61, A9.611). What the Starter Kit's 4.1 already builds, shared: an Infantry
 * MG (or a vehicle's MA MG, D3.54) fires at an AFV alone, on the To Hit Table's Vehicle Target Type and the AP To Kill Table,
 * within its Normal Range, never with halved FP, black To Hit numbers unless captured; a To Kill DR below the Final Kill
 * Number eliminates, an equal one Stuns "(even if BU; D5.34)"; a normal IFT attack affects only a Vulnerable PRC, and a To
 * Kill attack attacks it Collaterally (A9.611).
 * Added in full ASL: "eliminates it (and burning if ≤ half of the Final Kill Number)" (A9.61): the wreck burns (the `burning`
 * tag, lasting; `asl/vehicleKills.ts` with every To Kill result, its Blaze `asl/wreckBlaze.ts`).
 * An unarmored vehicle (A9.6's ★ Vehicle line, with A7.309 Unlikely Kill) is `asl/trucks.ts`'s (A7.308, D6.7).
 */

export const WRECK_BURNING_TAG = 'burning';
export const WRECK_BURNING_EVENT = 'asl.wreck.burning';

export const aslMgVehiclesModule: RuleModule = {
  id: 'asl.mgVehicles',
  ref: 'ASLRB A9.61',
  summary: 'The burning wreck tag and event (a MG To Kill DR at most half the Final Kill Number burns, A9.61).',
  requires: ['sk1.status'],
  install(r) {
    // The burning wreck itself is decided with every other To Kill result's in `asl/vehicleKills.ts` (C7.6, C7.7).
    r.event<{ vehicle: PieceId; rule?: string; dr?: number; limit?: number; weapon?: PieceId; finalTk?: number }>({ type: WRECK_BURNING_EVENT, apply() {} });
  },
};
