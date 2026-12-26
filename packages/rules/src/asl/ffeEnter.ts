import type { Ctx, HexId, PieceId, QueryEnv, RuleBuilder } from '@asl/engine';
import type { LocId } from '../common/location';

/*
 * The seams through which the Close Combat Phase's moves reach a FFE (ASLRB C1.51: "A HE/WP FFE:1/2/C also attacks each
 * unit/stack that enters a hex of the Blast Area during the MPh/RtPh/APh/CCPh"): a Withdrawal from CC (A11.2), a Street
 * Fighter's return (A11.8) and its CC Reaction Fire into and out of the road hex (D7.211). A no-op unless Offboard
 * Artillery is in play, whose module wraps it (`asl/obaFfe.ts`).
 */

declare module '@asl/engine' {
  interface QueryCatalog {
    /** Whether a hex lies in a FFE's Blast Area: `any` FFE counter (SMOKE too), or a `he` one (C1.5, C1.72). */
    'oba.ffeAt': { ctx: { hex: HexId; kind: 'any' | 'he' }; value: boolean };
  }
}

export const FFE_ENTER = 'asl.ffe.enter';
/** `units` have moved from `from` into `to` in the CCPh (or for Reaction Fire): the FFEs there attack those entering. */
export type FfeEnterFn = (ctx: Ctx, units: PieceId[], from: LocId, to: LocId, how: 'withdraw' | 'street') => void;

/** The pass-through each caller's module installs, so the procedure exists whether or not OBA is in play. */
export function installFfeEnter(r: RuleBuilder) {
  r.procedure<FfeEnterFn>(FFE_ENTER, (next) => (ctx, units, from, to, how) => next?.(ctx, units, from, to, how));
}

export const FFE_AT_QUERY = 'oba.ffeAt' as const;
/** Whether `hex` lies in the Blast Area of a FFE on the map (`asl/obaFfe.ts`; never when OBA is not in play). */
export const ffeAtHex = (env: QueryEnv, hex: HexId, kind: 'any' | 'he'): boolean => env.query(FFE_AT_QUERY, { hex, kind }, false);
