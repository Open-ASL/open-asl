import { describe, expect, it } from 'vitest';
import type { LoggedEvent } from '@asl/engine';
import { aslCoreModules, piecesModule, sk1CoreModules, sk2CoreModules, sk3CoreModules, turnModule } from '@asl/rules';
import { GE_VS_BR, makeEngine } from '../../../packages/rules/test/fixtures';
import { describeEvents } from '../src/game/describe';

/* The log lines for Guns as targets in full ASL (ASLRB C11.2-C11.6). */
const ASL = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules, ...aslCoreModules];
const { engine, state } = makeEngine({
  board: 'z',
  scenario: GE_VS_BR,
  modules: ASL,
  pieces: [
    { id: 'bc1', def: 'br.228c', side: 'br', hex: 'zK7' },
    { id: 'bg1', def: 'br.AT57L', side: 'br', heldBy: 'bc1', tags: { ca: 0 } },
  ],
});
const lines = (events: { type: string; payload: unknown }[], viewer: string | null = null) =>
  describeEvents(engine.env(state), events.map((e, i) => ({ seq: i + 1, ...e }) as LoggedEvent), viewer as never).map((l) => l.text).join('\n');

describe('log lines for Guns as targets', () => {
  it('a Direct Hit, by KIA, K and CH', () => {
    expect(lines([{ type: 'asl.gun.directHit', payload: { gun: 'bg1', unit: 'bc1', result: 'elim', cause: 'KIA', by: 'ordnance', dr: 4 } }])).toMatch(/Direct Hit: .*57.* takes the KIA at DR 4, eliminated with its manning Infantry \(ASLRB C11\.4, C11\.6\)/);
    expect(lines([{ type: 'asl.gun.directHit', payload: { gun: 'bg1', unit: 'bc1', result: 'malf', cause: 'K', by: 'ordnance', dr: 6 } }])).toMatch(/takes the K at DR 6, malfunctioned and its manning Infantry Casualty Reduced/);
    expect(lines([{ type: 'asl.gun.directHit', payload: { gun: 'bg1', unit: 'bc1', result: 'elim', cause: 'CH', by: 'ordnance' } }])).toMatch(/Critical Hit: .* destroyed with its manning Infantry/);
  });
  it('a miss by a target\'s own To Hit number, a concealed one named only by its extra', () => {
    expect(lines([{ type: 'asl.gun.thMissed', payload: { missed: [{ id: 'bc1', extra: 3 }], final: 6, th: 8 } }])).toMatch(/Missed by their own To Hit number \(8 for the shot\): .*\(\+3\)/);
    expect(lines([{ type: 'asl.gun.thMissed', payload: { missed: [{ extra: 3 }], final: 6, th: 8 } }])).toMatch(/the concealed units \(\+3 Target Size and Emplacement/);
  });
  it('the Gun Destruction dr and a lost Emplacement', () => {
    expect(lines([{ type: 'asl.gun.randomDestruction', payload: { gun: 'bg1', dr: 1, column: 20, result: 'KIA' } }])).toMatch(/Gun Destruction dr 1: KIA, eliminated \(ASLRB A9\.74, C11\.6\)/);
    expect(lines([{ type: 'asl.gun.emplacementLost', payload: { gun: 'bg1', unit: 'bc1', reason: 'wa' } }])).toMatch(/loses its Emplacement: .* gave up Wall Advantage \(ASLRB C11\.3, B9\.322\)/);
  });
});
