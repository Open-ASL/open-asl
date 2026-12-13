import { describe, expect, it } from 'vitest';
import { defaultPlacement, piecesToPlace, placementHexes, statics } from '@asl/rules';
import { OOTP_1, OOTP1_E_ENTRY, OOTP1_GE_SETUP, OOTP1_AM_SETUP, OOTP1_AM_ENTRY, OOTP1_GE_EXIT} from '../src/scenarios/ootp/ootp1';
import { OOTP_2, OOTP2_AM_SETUP, OOTP2_GE_SETUP, OOTP2_VC_HEXES} from '../src/scenarios/ootp/ootp2';

/** These are pretty lame tests. */

describe('OOTP1 setup areas', () => {
    it('allows Germans to setup in two eastmost hexrows, and nowhere else. allows Americans to setup on boards n and o and nowhere else.', () => {
            const area = (side: string) => new Set((OOTP_1.forces.find((f) => f.side === side)!.setup as { hexes: string[] }).hexes);
            const ge = area('ge');
            const am = area('am');
            for (const h of ['xD4', 'tE4']) expect(ge.has(h), h).toBe(true);
            for (const h of ['nB5', 'oZ5', 'xB5', 'tB2']) expect(ge.has(h), h).toBe(false);
            for (const h of ['nI5', 'oCC3']) expect(am.has(h), h).toBe(true);
            for (const h of ['xC5', 'tA5',]) expect(am.has(h), h).toBe(false);
    })
})

describe('OOTP2 setup areas', () => {
    it('allows Germans to setup in specific road hexes. Allows Americans to setup on y and hexes 2 or less on x.', () => {
            const area = (side: string) => new Set((OOTP_2.forces.find((f) => f.side === side)!.setup as { hexes: string[] }).hexes);
            const ge = area('ge');
            const am = area('am');
            for (const h of ['xCC3', 'xCC4', 'xCC5', 'xCC6', 'xCC7', 'xBB7', 'xAA8']) expect(ge.has(h), h).toBe(true);
            for (const h of ['yK5', 'xS5']) expect(ge.has(h), h).toBe(false);
            for (const h of ['yK5', 'xS1']) expect(am.has(h), h).toBe(true);
            for (const h of ['xR5', 'xCC3']) expect(am.has(h), h).toBe(false);
    })
})