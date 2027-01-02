import { describe, expect, it } from 'vitest';
import { rmgSpine, type VehicleDef } from '@asl/rules';
import { COUNTERS } from '../src';

/*
 * The counter backs' "RMG: 4:00 from MA" (Type 95 HA-GO) and "RMG: 8:00 from MA" (Type 89B CHI-RO), as the import reads
 * them: the turret Rear MG's Covered Arc is centred two hexspines clockwise, or counterclockwise, of the TCA (SK4
 * Japanese Vehicle Notes). Every other turret RMG fires through the rear of the turret (ASLRB D1.82).
 */
describe('turret Rear MG positions from the counter backs', () => {
  const v = (id: string) => COUNTERS[id] as VehicleDef;
  it('HA-GO 4:00, CHI-RO 8:00; the Shinhoto CHI-HA and the KV-2 at the rear', () => {
    expect(v('ja.ty95hago').mg).toMatchObject({ rmg: 2, rmgClock: 4 });
    expect(v('ja.ty89Bchiro').mg).toMatchObject({ rmg: 2, rmgClock: 8 });
    for (const id of ['ja.ty97Bchiha', 'ru.KV2']) expect(v(id).mg.rmgClock).toBeUndefined();
    expect([rmgSpine(v('ja.ty95hago'), 0), rmgSpine(v('ja.ty89Bchiro'), 0), rmgSpine(v('ja.ty97Bchiha'), 0)]).toEqual([2, 4, 3]);
  });

  it('uses turret arcs for printed rear MGs and hull facings for the T-35 aft sub-turret (H Russian Notes 21, 24)', () => {
    const rmgs = Object.values(COUNTERS).filter((d): d is VehicleDef => d.kind === 'vehicle' && d.mg.rmg !== undefined);
    expect(rmgs.length).toBeGreaterThan(0);
    expect(v('ru.T35')).toMatchObject({ mg: { rmg: 2 }, rmgMount: 'hull' });
    for (const d of rmgs) expect([d.id, d.rmgMount]).toEqual([d.id, d.id === 'ru.T35' ? 'hull' : 'turret']);
  });

  it('"MG:VCA only" on an AFV whose only MG is its AAMG restricts that AAMG (ASLRB D1.83; German Vehicle Note P)', () => {
    expect(v('ge.stgiiig')).toMatchObject({ mg: { aamg: 2 }, aamgVcaOnly: true });
    expect(v('ge.stgiiig').cmgVcaOnly).toBeUndefined();
    expect(v('ge.spw251mg').aamgNotVca).toBe(true);
  });
});
