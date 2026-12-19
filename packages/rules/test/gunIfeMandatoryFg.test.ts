import { describe, expect, it } from 'vitest';
import type { Engine, GameState } from '@asl/engine';
import { aslCoreModules, fireMarker, inCoveredArc, nearestSpine, sk2CoreModules, statics } from '../src';
import { GE_VS_BR, act, makeEngine } from './fixtures';

function spineFor(engine: Engine, state: GameState, gunHex: string, target: string): number {
  const map = statics(engine.env(state)).map;
  if (inCoveredArc(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)) return 0;
  return nearestSpine(map.hex(gunHex)!.cube, 0, map.hex(target)!.cube)!;
}

describe('Mandatory Fire Group vs Gun IFE (SK4 6.8; ASLRB A7.55, C2.29)', () => {
  it('allows a same-hex squad to fire at a target after a Gun in that hex fired IFE at it', () => {
    const base = makeEngine({ pieces: [] });
    const ca = spineFor(base.engine, base.state, 'yK5', 'yN5');
    const { engine, state } = makeEngine({
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra: sk2CoreModules,
      dice: [5, 5, 5, 5],
      startPhase: 'PFPh',
      pieces: [
        { id: 'c1', def: 'br.228c', side: 'br', hex: 'yK5' },
        { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
        { id: 's1', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yN5' },
      ],
    });
    const t1 = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(fireMarker(t1.state.pieces['g40']!)).toBe('prep');
    const t2 = act(engine, t1.state, { type: 'fire', decl: { units: ['s1'], sw: [], target: 'yN5' } });
    expect(fireMarker(t2.state.pieces['s1']!)).toBe('prep');
  });

  it('allows a Gun to fire IFE at a target after a same-hex squad already fired at it', () => {
    const base = makeEngine({ pieces: [] });
    const ca = spineFor(base.engine, base.state, 'yK5', 'yN5');
    const { engine, state } = makeEngine({
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra: sk2CoreModules,
      dice: [5, 5, 5, 5],
      startPhase: 'PFPh',
      pieces: [
        { id: 'c1', def: 'br.228c', side: 'br', hex: 'yK5' },
        { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
        { id: 's1', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yN5' },
      ],
    });
    const t1 = act(engine, state, { type: 'fire', decl: { units: ['s1'], sw: [], target: 'yN5' } });
    expect(fireMarker(t1.state.pieces['s1']!)).toBe('prep');
    const t2 = act(engine, t1.state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(fireMarker(t2.state.pieces['g40']!)).toBe('prep');
  });

  it('still enforces Mandatory FG between two squads in the same hex after a Gun fired IFE', () => {
    const base = makeEngine({ pieces: [] });
    const ca = spineFor(base.engine, base.state, 'yK5', 'yN5');
    const { engine, state } = makeEngine({
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra: sk2CoreModules,
      dice: [5, 5, 5, 5],
      startPhase: 'PFPh',
      pieces: [
        { id: 'c1', def: 'br.228c', side: 'br', hex: 'yK5' },
        { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
        { id: 's1', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 's2', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yN5' },
      ],
    });
    const t1 = act(engine, state, { type: 'fire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    const t2 = act(engine, t1.state, { type: 'fire', decl: { units: ['s1'], sw: [], target: 'yN5' } });
    expect(fireMarker(t2.state.pieces['s1']!)).toBe('prep');
    const illegal = engine.env(t2.state).query(
      'fire.illegal',
      { decl: { units: ['s2'], sw: [], target: 'yN5' }, mode: 'prep', side: 'br' },
      null,
    );
    expect(illegal).toMatch(/must form one Fire Group/);
  });

  it('allows Defensive First Fire from a same-hex squad after a Gun fires IFE on the same MF expenditure', () => {
    const base = makeEngine({ pieces: [] });
    const ca = spineFor(base.engine, base.state, 'yK5', 'yN5');
    const { engine, state } = makeEngine({
      scenario: GE_VS_BR,
      extra: sk2CoreModules,
      terrain: { yN5: { terrain: 'woods' } },
      dice: [6, 5, 6, 5, 6, 5],
      startPhase: 'MPh',
      pieces: [
        { id: 'c1', def: 'br.228c', side: 'br', hex: 'yK5' },
        { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
        { id: 's1', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yO5' },
      ],
    });
    let t = act(engine, state, { type: 'move.start', units: ['e1'] });
    t = act(engine, t.state, { type: 'move.step', to: 'yN5' });
    t = act(engine, t.state, { type: 'defFire.ordnance', shot: { weapon: 'g40', target: 'yN5', targetType: 'IFE' } });
    expect(fireMarker(t.state.pieces['g40']!)).toBe('first');
    t = act(engine, t.state, { type: 'defFire', decl: { units: ['s1'], sw: [], target: 'yN5' } });
    expect(fireMarker(t.state.pieces['s1']!)).toBe('first');
  });

  it('allows full-ASL Gun IFE Spraying Fire after a same-hex squad already fired at one of the sprayed hexes', () => {
    const base = makeEngine({ pieces: [] });
    const ca = spineFor(base.engine, base.state, 'yK5', 'yN5');
    const { engine, state } = makeEngine({
      scenario: { ...GE_VS_BR, firstSide: 'br' },
      extra: aslCoreModules,
      dice: [5, 5, 5, 5],
      startPhase: 'PFPh',
      pieces: [
        { id: 'c1', def: 'br.228c', side: 'br', hex: 'yK5' },
        { id: 'g40', def: 'br.AA40L', side: 'br', heldBy: 'c1', tags: { ca } },
        { id: 's1', def: 'br.457', side: 'br', hex: 'yK5' },
        { id: 'e1', def: 'ge.467', side: 'ge', hex: 'yN5' },
        { id: 'e2', def: 'ge.467', side: 'ge', hex: 'yN6' },
      ],
    });
    const t1 = act(engine, state, { type: 'fire', decl: { units: ['s1'], sw: [], target: 'yN5' } });
    const illegal = engine.env(t1.state).query(
      'fire.illegal',
      { decl: { units: [], sw: ['g40'], target: 'yN5', spray: 'yN6' }, mode: 'prep', side: 'br' },
      null,
    );
    expect(illegal).toBeNull();
  });
});
