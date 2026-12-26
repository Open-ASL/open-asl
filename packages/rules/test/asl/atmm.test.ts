import { describe, expect, it } from 'vitest';
import type { Engine, GameEvent, GameState, RuleModule } from '@asl/engine';
import { aslCoreModules, atmmCandidates, piecesModule, turnModule, type ScenarioDef } from '../../src';
import { sk1CoreModules } from '../../src/sk1';
import { sk2CoreModules } from '../../src/sk2';
import { sk3CoreModules } from '../../src/sk3';
import { act, makeEngine, type PieceSpec } from '../fixtures';

/*
 * Anti-Tank Magnetic Mines (ASLRB C13.7-C13.74): a German Infantry unit, from 1944, makes an ATMM Check dr after designating
 * and before resolving its CC attack on a vehicle: 1-3 (with +1 HS/crew, +2 SMC, +1 CX, +1 non-armored vehicle) gives that
 * attack -3; 4-5 nothing; an Original 6 pins it (CCV -1) and it still attacks. A SMC's check is the combined attack's and bars
 * its partner's; an Original CC DR 12 voids the -3. Board u is Open Ground (no Ambush); the Germans advanced into uO5, where a
 * stopped T-34 is. CCV: a 4-6-7 5, -1 pinned; DR below it eliminates, equal immobilizes.
 */

const SK: RuleModule[] = [piecesModule, turnModule, ...sk1CoreModules, ...sk2CoreModules, ...sk3CoreModules];
const ASL: RuleModule[] = [...SK, ...aslCoreModules];
const GE_RU = (date: string): Partial<ScenarioDef> => ({ firstSide: 'ge', date, sides: [{ side: 'ge', name: 'German', nationality: 'ge', elr: 3 }, { side: 'ru', name: 'Russian', nationality: 'ru', elr: 3 }] });

function game(pieces: PieceSpec[], dice: number[], opts: { date?: string; modules?: RuleModule[] } = {}) {
  const g = makeEngine({ board: 'u', scenario: GE_RU(opts.date ?? 'June 1944'), modules: opts.modules ?? ASL, startPhase: 'APh', pieces, dice, hexMarkers: { uO5: { cc: true } } });
  let s = act(g.engine, g.state, { type: 'endPhase' }).state;
  for (let i = 0; i < 10 && ['ccAnnounce', 'ccArrange', 'ccHex'].includes(g.engine.currentDecision(s)?.kind ?? ''); i++) {
    const legal = g.engine.legalActions(s, g.engine.currentDecision(s)!.owner);
    s = act(g.engine, s, legal.find((a) => a.type === 'cc.announced' || a.type === 'cc.arranged' || a.type === 'cc.chooseHex')!).state;
  }
  return { engine: g.engine, state: s };
}
const ev = <T,>(events: GameEvent[], type: string) => events.filter((e) => e.type === type).map((e) => e.payload as T);
const ge = (id: string, def = 'ge.467', tags: Record<string, string | number | boolean> = {}): PieceSpec => ({ id, def, side: 'ge', hex: 'uO5', tags: { advancedInto: 'uO5', ...tags } });
const t34: PieceSpec = { id: 't', def: 'ru.T34M43', side: 'ru', hex: 'uO5', tags: { vca: 0, ca: 0 } };
const declare = (engine: Engine, s: GameState, attacks: unknown[]) => act(engine, s, { type: 'cc.declare', attacks });
const validate = (engine: Engine, s: GameState, attacks: unknown[]) => {
  const d = engine.currentDecision(s)!;
  return engine.validate(s, { type: 'cc.declare', attacks, side: d.owner, decisionId: d.id } as never);
};
const playUntil = (engine: Engine, s0: GameState, pred: (s: GameState) => boolean) => {
  let s = s0;
  for (let i = 0; i < 400 && !pred(s); i++) {
    const d = engine.currentDecision(s)!;
    const l = engine.legalActions(s, d.owner);
    const a = ['defPass', 'move.end', 'endPhase', 'rally.done', 'rout.volBreakDone', 'advance.done', 'cc.arranged', 'cc.announced', 'cc.stay', 'escape.done'].map((t) => l.find((x) => x.type === t)).find(Boolean) ?? l.find((x) => x.type === 'cc.declare' && (x['attacks'] as unknown[]).length === 0) ?? l[0]!;
    s = act(engine, s, a).state;
  }
  return s;
};
interface Check { unit: string; dr: number; drm: number; final: number; result: string }
interface VsVehicle { ccv: number; drm: number; dr: number; result: string; drmExplain: { label: string }[] }

describe('C13.7 the ATMM Check before a CC attack on a vehicle', () => {
  it('dr 1-3 gives the attack -3: DR 7 -3 = 4, below CCV 5, eliminates the T-34', () => {
    const { engine, state } = game([ge('g'), t34], [2, 3, 4]);
    expect(engine.currentDecision(state)).toMatchObject({ kind: 'ccDeclare', owner: 'ge' });
    const r = declare(engine, state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(ev<Check>(r.events, 'asl.atmm.check')).toEqual([expect.objectContaining({ unit: 'g', dr: 2, drm: 0, final: 2, result: 'placed' })]);
    const cc = ev<VsVehicle>(r.events, 'sk3.cc.vsVehicle')[0]!;
    expect(cc).toMatchObject({ ccv: 5, drm: -3, result: 'eliminated' });
    expect(cc.drmExplain.map((d) => d.label)).toContain('-3 ATMM (ASLRB C13.7)');
  });

  it('dr 4-5: no ATMM, the attack goes on normally', () => {
    const { engine, state } = game([ge('g'), t34], [5, 3, 4]);
    const r = declare(engine, state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(ev<Check>(r.events, 'asl.atmm.check')[0]).toMatchObject({ result: 'none' });
    expect(ev<VsVehicle>(r.events, 'sk3.cc.vsVehicle')[0]).toMatchObject({ ccv: 5, drm: 0, result: 'none' });
  });

  it('an Original 6 pins the unit, whose CCV is one less in the attack it still makes', () => {
    const { engine, state } = game([ge('g'), t34], [6, 1, 2]);
    const r = declare(engine, state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(ev<Check>(r.events, 'asl.atmm.check')[0]).toMatchObject({ dr: 6, result: 'pinned' });
    expect(ev<{ id: string; tags: Record<string, unknown> }>(r.events, 'piece.tagged')).toContainEqual(expect.objectContaining({ id: 'g', tags: expect.objectContaining({ pinned: true }) }));
    // DR 3 < CCV 4: eliminated, with no -3.
    expect(ev<VsVehicle>(r.events, 'sk3.cc.vsVehicle')[0]).toMatchObject({ ccv: 4, drm: 0, result: 'eliminated' });
  });

  it('an Original CC DR 12 voids the ATMM DRM (C13.74)', () => {
    const { engine, state } = game([ge('g'), t34], [1, 6, 6]);
    const r = declare(engine, state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(ev<Check>(r.events, 'asl.atmm.check')[0]).toMatchObject({ result: 'placed' });
    const cc = ev<VsVehicle>(r.events, 'sk3.cc.vsVehicle')[0]!;
    expect(cc.drm).toBe(0);
    expect(cc.drmExplain.map((d) => d.label)).not.toContain('-3 ATMM (ASLRB C13.7)');
  });

  it('the check drm: +1 a HS, +2 a SMC, +1 CX; a SMC checking bars his partner from checking (C13.73)', () => {
    const { engine, state } = game([ge('h', 'ge.237', { cx: true }), ge('l', 'ge.L91', { stackedOn: 'h' }), t34], [3, 3, 3]);
    expect(validate(engine, state, [{ attackers: ['h', 'l'], targets: ['t'], atmm: ['h', 'l'] }])).toMatch(/C13\.73/);
    const r = declare(engine, state, [{ attackers: ['h', 'l'], targets: ['t'], atmm: ['l'] }]);
    // dr 3 +2 SMC = 5: no ATMM. The leader's DRM stays on the CC DR, never on the check (C13.71).
    expect(ev<Check>(r.events, 'asl.atmm.check')).toEqual([expect.objectContaining({ unit: 'l', drm: 2, final: 5, result: 'none' })]);
    const h = game([ge('h', 'ge.237', { cx: true }), t34], [1, 3, 3]);
    const rh = declare(h.engine, h.state, [{ attackers: ['h'], targets: ['t'], atmm: ['h'] }]);
    expect(ev<Check>(rh.events, 'asl.atmm.check')[0]).toMatchObject({ drm: 2, final: 3, result: 'placed' });
  });

  it('what is offered: each attack on a vehicle again with its ATMM Check, the MMC checking for a MMC-SMC pair', () => {
    const { engine, state } = game([ge('g'), ge('l', 'ge.L91', { stackedOn: 'g' }), t34], []);
    const opts = engine.legalActions(state, 'ge').map((a) => a['attacks'] as { atmm?: string[] }[]);
    expect(opts).toContainEqual([{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(opts).toContainEqual([{ attackers: ['g', 'l'], targets: ['t'], atmm: ['g'] }]);
    expect(opts).toContainEqual([{ attackers: ['l'], targets: ['t'], atmm: ['l'] }]);
    expect(atmmCandidates(engine.env(state), ['g', 'l'], 't')).toEqual(['g']);
  });

  it('refused before 1944, to a pinned unit, to a non-German, and in the Starter Kit', () => {
    const early = game([ge('g'), t34], [], { date: 'October 1943' });
    expect(validate(early.engine, early.state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }])).toMatch(/1944/);
    expect(early.engine.legalActions(early.state, 'ge').some((a) => JSON.stringify(a).includes('atmm'))).toBe(false);
    const pinned = game([ge('g', 'ge.467', { pinned: true }), ge('g2'), t34], []);
    expect(validate(pinned.engine, pinned.state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }])).toMatch(/unpinned/);
    const sk = game([ge('g'), t34], [], { modules: SK });
    expect(validate(sk.engine, sk.state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }])).toBe('No ATMM in this game');
    expect(sk.engine.legalActions(sk.state, 'ge').some((a) => JSON.stringify(a).includes('atmm'))).toBe(false);
  });
});

describe('Across turns: an ATMM pin played into the next Player Turn', () => {
  it('the unit pinned by its Original 6 is unpinned when the next Player Turn begins, and may make its ATMM Check again in the Melee', () => {
    const { engine, state } = game([ge('g'), t34, { id: 'far', def: 'ru.447', side: 'ru', hex: 'uA1' }], [6, 6, 5, ...new Array(300).fill(4)]);
    let s = declare(engine, state, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]).state;
    expect(s.pieces['g']!.tags['pinned']).toBe(true);
    // The T-34 survives: the Germans stay in Melee with it into the next Player Turn.
    s = playUntil(engine, s, (x) => x.attacker === 'ge' && x.phase === 'MPh' && x.turn === 2);
    expect(s.pieces['g']!.tags['pinned']).toBeUndefined();
    s = playUntil(engine, s, (x) => x.turn === 2 && engine.currentDecision(x)?.kind === 'ccDeclare' && engine.currentDecision(x)?.owner === 'ge');
    expect(engine.legalActions(s, 'ge').map((a) => a['attacks'])).toContainEqual([{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    const r = declare(engine, s, [{ attackers: ['g'], targets: ['t'], atmm: ['g'] }]);
    expect(ev<Check>(r.events, 'asl.atmm.check')[0]).toMatchObject({ unit: 'g', dr: 4, result: 'none' });
    for (const p of Object.values(r.state.pieces)) expect(Object.keys(p.tags).filter((k) => k.startsWith('asl.atmm'))).toEqual([]);
  });
});

describe('C13.7 with CC Reaction Fire (ASLRB D7.21)', () => {
  it('the squad in the moving T-34\'s Location: PAATC, ATMM Check, then the attack at -3; offered only in full ASL', () => {
    const g = makeEngine({ board: 'u', scenario: { ...GE_RU('June 1944'), firstSide: 'ru' }, modules: ASL, startPhase: 'MPh', pieces: [{ ...t34, hex: 'uO6' }, { id: 'sq', def: 'ge.467', side: 'ge', hex: 'uO5' }], dice: [3, 3, 2, 1, 2] });
    let s = act(g.engine, g.state, { type: 'vmove.start', vehicle: 't' }).state;
    while (g.engine.currentDecision(s)?.kind === 'firstFire') s = act(g.engine, s, { type: 'defPass' }).state;
    s = act(g.engine, s, { type: 'move.step', to: 'uO5' }).state;
    expect(g.engine.currentDecision(s)).toMatchObject({ kind: 'firstFire', owner: 'ge' });
    expect(g.engine.legalActions(s, 'ge')).toContainEqual(expect.objectContaining({ type: 'reactionFire', unit: 'sq', atmm: ['sq'] }));
    const r = act(g.engine, s, { type: 'reactionFire', unit: 'sq', atmm: ['sq'] });
    expect(ev<Check>(r.events, 'asl.atmm.check')[0]).toMatchObject({ unit: 'sq', dr: 2, result: 'placed' });
    // DR 3 +2 Non-Stopped -3 ATMM = 2 < CCV 5.
    expect(ev<VsVehicle>(r.events, 'sk3.cc.vsVehicle')[0]).toMatchObject({ ccv: 5, drm: -1, result: 'eliminated' });
    const sk = makeEngine({ board: 'u', scenario: { ...GE_RU('June 1944'), firstSide: 'ru' }, modules: SK, startPhase: 'MPh', pieces: [{ ...t34, hex: 'uO6' }, { id: 'sq', def: 'ge.467', side: 'ge', hex: 'uO5' }] });
    let k = act(sk.engine, sk.state, { type: 'vmove.start', vehicle: 't' }).state;
    while (sk.engine.currentDecision(k)?.kind === 'firstFire') k = act(sk.engine, k, { type: 'defPass' }).state;
    k = act(sk.engine, k, { type: 'move.step', to: 'uO5' }).state;
    expect(sk.engine.legalActions(k, 'ge').some((a) => a['atmm'] !== undefined)).toBe(false);
  });
});
