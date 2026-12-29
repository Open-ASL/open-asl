// @vitest-environment jsdom
import { finishSetups, sweepSetups } from '../src/game/setupStorage';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, afterEach } from 'vitest';
import { SK_S7 } from '@asl/content';
import type { MatchDoc } from '@asl/platform';
import { piecesToPlace, swHeldBy } from '@asl/rules';
import { openSetup, setupKey } from '../src/game/setupRecovery';
import { usePersistedGame } from '../src/match/usePersistedGame';
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const commit = vi.hoisted(() => vi.fn());
vi.mock('../src/firebase', () => ({
  db: {},
  errorOf: (error: Error) => error,
  activeRuntimeId: 'test',
}));
vi.mock('firebase/firestore', () => ({
  doc: vi.fn(),
  collection: vi.fn(),
  serverTimestamp: vi.fn(),
  getDocFromServer: async () => ({ data: () => undefined }),
  writeBatch: () => ({ set: vi.fn(), update: vi.fn(), commit }),
}));

let root: ReturnType<typeof createRoot>;
afterEach(() => {
  act(() => root?.unmount());
  localStorage.clear();
  commit.mockReset();
});

const authTime = 'Tue, 29 Dec 2026 12:00:00 GMT';

function start(bot?: string, login = authTime) {
  const match = {
    status: 'active',
    seed: 'recover',
    createdBy: 'host',
    actionCount: 0,
    summary: { turn: 1, phase: 'setup', attacker: 'am' },
    ...(bot ? { computer: { side: bot } } : {}),
  } as MatchDoc;
  let game: ReturnType<typeof usePersistedGame>;
  function Board() {
    game = usePersistedGame('table', match, SK_S7, [], { authTime: login });
    return null;
  }
  root = createRoot(document.createElement('div'));
  act(() => root.render(<Board />));
  const key = setupKey('host', 'table', 'ge', login);
  function place(seedDraft = true) {
    const { session } = game;
    const d = session.engine.currentDecision(session.state)!;
    expect(session.setupStorageKey).toBe(key);
    if (seedDraft)
      localStorage.setItem(key, JSON.stringify({ seq: session.state.seq, decisionId: d.id }));
    const setup = session.engine.legalActions(session.state, d.owner, ['setup.place'])[0]!;
    expect(session.act(setup)).toBeNull();
  }
  return { game: () => game, key, place };
}
it('hotseat isolates sides and keeps the previous draft until its write succeeds', async () => {
  let accept!: () => void;
  commit.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        accept = resolve;
      }),
  );
  const { game, key, place } = start();
  await act(async () => place());
  expect(game().session.setupStorageKey).toBe(setupKey('host', 'table', 'am', authTime));
  expect(localStorage.getItem(key)).toBeTruthy();
  await act(async () => accept());
  expect(localStorage.getItem(key)).toBeNull();
});
it('computer games only recover the human side', async () => {
  commit.mockResolvedValue(undefined);
  const { game, key, place } = start('am');
  await act(async () => place());
  expect(game().session.setupStorageKey).toBeUndefined();
  expect(localStorage.getItem(key)).toBeNull();
});
it('a refused setup write leaves the human draft for reopening', async () => {
  commit.mockRejectedValue(Error('failed'));
  const { game, key, place } = start('am');
  await act(async () => place());
  expect(game().lock).toBe('save-failed');
  expect(localStorage.getItem(key)).toBeTruthy();
});

it.each(['abandoned', 'complete', 'cancelled'] as const)(
  'cleans both local seats after %s without touching another account or match',
  (status) => {
    const seats = Object.fromEntries(
      ['ge', 'am'].map((side) => [side, { uid: 'host', displayName: 'Player' }]),
    );
    const own = ['ge', 'am'].map((side) => setupKey('host', 'table', side, authTime));
    const others = [
      setupKey('guest', 'table', 'ge', authTime),
      setupKey('host', 'other', 'ge', authTime),
      'asl.correspondence.v1.example',
    ];
    for (const key of [...own, ...others]) localStorage.setItem(key, 'private');
    finishSetups('host', 'table', { seats, status: 'active' }, authTime);
    for (const key of own) expect(localStorage.getItem(key)).toBe('private');
    finishSetups('host', 'table', { seats, status }, authTime);
    for (const key of own) expect(localStorage.getItem(key)).toBeNull();
    for (const key of others) expect(localStorage.getItem(key)).toBe('private');
  },
);

it('cleans orphaned and malformed records once, and gives legacy drafts one recovery period', () => {
  const key = (id: string) => setupKey('host', id, 'ge', authTime);
  const now = Date.now();
  const legacy = {
    seq: 1,
    scenarioId: 'sk-s7',
    decisionId: 'd1',
    pending: {},
    hidden: [],
    swAssign: {},
  };
  localStorage.setItem(key('old'), JSON.stringify({ ...legacy, modifiedAt: now - 7 * 86400000 }));
  localStorage.setItem(key('legacy'), JSON.stringify(legacy));
  localStorage.setItem(key('bad'), '{');
  localStorage.setItem(key('live'), JSON.stringify({ ...legacy, modifiedAt: now }));
  localStorage.setItem('asl.setup.v1.other', 'unrelated');
  sweepSetups();
  expect(localStorage.getItem(key('old'))).toBeNull();
  expect(localStorage.getItem(key('bad'))).toBeNull();
  expect(localStorage.getItem('asl.setup.v1.other')).toBe('unrelated');
  const migrated = localStorage.getItem(key('legacy'))!;
  expect(JSON.parse(migrated)).toMatchObject({ ...legacy, modifiedAt: expect.any(Number) });
  sweepSetups();
  expect(localStorage.getItem(key('legacy'))).toBe(migrated);
  expect(JSON.parse(localStorage.getItem(key('live'))!).modifiedAt).toBe(now);
});

it.each(['getItem', 'setItem', 'removeItem'] as const)(
  'confirms S7 even when %s throws',
  async (method) => {
    commit.mockResolvedValue(undefined);
    const { game, key, place } = start();
    const { engine, state } = game().session;
    const d = engine.currentDecision(state)!;
    const env = engine.env(state);
    const units = piecesToPlace(env, d);
    const weapons = units.flatMap((u) => swHeldBy(state, u.id));
    const draft = {
      pending: { [units.find((u) => u.defId === 'ge.468')!.id]: 'zM6' },
      swAssign: {},
      hidden: [],
    };
    const failure = vi.spyOn(Storage.prototype, method).mockImplementation(() => {
      throw new DOMException(
        'blocked',
        method === 'setItem' ? 'QuotaExceededError' : 'SecurityError',
      );
    });
    try {
      const local = openSetup(key, env, d, units, weapons, undefined, engine);
      expect(local.save(draft)).toBe(method === 'removeItem' ? 'saved' : 'unavailable');
      expect(local.current()).toBe(true);
      await act(async () => place(false));
      expect(commit).toHaveBeenCalledOnce();
      expect(game().session.setupStorageKey).toBe(setupKey('host', 'table', 'am', authTime));
      expect(failure).toHaveBeenCalled();
    } finally {
      failure.mockRestore();
    }
  },
);

it('recovers S7 across tabs sharing a login and isolates a later sign-in', () => {
  function open(login: string) {
    const { engine, state, setupStorageKey } = start(undefined, login).game().session;
    const env = engine.env(state);
    const decision = engine.currentDecision(state)!;
    const units = piecesToPlace(env, decision);
    const weapons = units.flatMap((u) => swHeldBy(state, u.id));
    const record = openSetup(setupStorageKey!, env, decision, units, weapons, undefined, engine);
    act(() => root.unmount());
    return { record, squad: units.find((u) => u.defId === 'ge.468')!.id };
  }
  const { record, squad } = open(authTime);
  const draft = { pending: { [squad]: 'zM6' }, swAssign: {}, hidden: [] };
  expect(record.save(draft)).toBe('saved');
  sessionStorage.clear();
  expect(open(authTime).record.draft).toMatchObject(draft);
  expect(open('Tue, 29 Dec 2026 12:01:00 GMT').record.draft).toBeNull();
  expect(open(authTime).record.draft).toMatchObject(draft);
});

it('disables persistence when authentication time is unavailable', () => {
  expect(start(undefined, '').game().session.setupStorageKey).toBe('');
});
