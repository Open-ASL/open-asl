import { describe, expect, it } from 'vitest';
import { parseVehicleInfo } from '../src/vehicles';

describe('The Crew Survival number on the counter (ASLRB D5.6, D5.7)', () => {
  it('reads "CS 5" as CS 5, "rCS 5" as a red CS# (Brew Up, D5.7), "cs 3" as one for Passengers/Riders only (D5.6)', () => {
    expect(parseVehicleInfo('CS 5,sD6')).toMatchObject({ cs: 5 });
    expect(parseVehicleInfo('CS 5,sD6').csRed).toBeUndefined();
    expect(parseVehicleInfo('rCS 6,sM8')).toMatchObject({ cs: 6, csRed: true });
    expect(parseVehicleInfo('cs 3')).toMatchObject({ cs: 3, csPassengersOnly: true });
  });
});
