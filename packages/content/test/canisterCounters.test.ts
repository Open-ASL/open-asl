import { describe, expect, it } from 'vitest';
import type { CounterDef } from '@asl/rules';
import { sk1Counters, sk2Counters, sk3Counters, sk4Counters, withCanister } from '../src';

const ammoOf = (d: CounterDef | undefined): string[] => (d?.kind === 'gun' ? (d.specialAmmo ?? []) : d?.kind === 'vehicle' ? (d.ma?.specialAmmo ?? []) : []).map((a) => a.kind);

describe('Canister is full ASL ammunition (ASLRB C8.4)', () => {
  it('the Starter Kit counter sets carry none; the full ASL set has the counters\' Canister', () => {
    for (const set of [sk1Counters(), sk2Counters(), sk3Counters(), sk4Counters()]) for (const d of Object.values(set)) expect(ammoOf(d)).not.toContain('CANISTER');
    const full = withCanister(sk3Counters());
    expect(ammoOf(full['am.M8AC'])).toContain('CANISTER');
    expect(ammoOf(full['am.M5A1'])).toContain('CANISTER');
    // The rest of the counter is untouched: the M8's Smoke Dispenser and its other ammunition.
    expect(ammoOf(full['am.M8AC']).filter((k) => k !== 'CANISTER')).toEqual(ammoOf(sk3Counters()['am.M8AC']));
  });
});
