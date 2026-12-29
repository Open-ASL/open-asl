// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { signOut } from '../src/auth/AuthProvider';
import { setupKey } from '../src/game/setupStorage';

const { auth, logout } = vi.hoisted(() => ({
  auth: { currentUser: { uid: 'player' } as { uid: string } | null },
  logout: vi.fn(),
}));
vi.mock('../src/firebase', () => ({ auth }));
vi.mock('firebase/auth', () => ({ signOut: logout }));

afterEach(() => {
  vi.restoreAllMocks();
  logout.mockReset();
  auth.currentUser = { uid: 'player' };
  localStorage.clear();
});

it('clears only the departing account’s setup drafts after Firebase signs out', async () => {
  const own = [
    setupKey('player', 'one', 'ge', 'current'),
    setupKey('player', 'one', 'am', 'current'),
    setupKey('player', 'two', 'ge', 'earlier'),
  ];
  const keep = [setupKey('player2', 'one', 'ge', 'current'), 'asl.setup.v1.other', 'preferences'];
  for (const key of [...own, ...keep]) localStorage.setItem(key, 'value');
  logout.mockImplementationOnce(async () => {
    expect(localStorage.getItem(own[0]!)).toBe('value');
    auth.currentUser = null;
  });
  await signOut();
  expect(logout).toHaveBeenCalledWith(auth);
  for (const key of own) expect(localStorage.getItem(key)).toBeNull();
  for (const key of keep) expect(localStorage.getItem(key)).toBe('value');
});

it('retains drafts if sign-out fails', async () => {
  const key = setupKey('player', 'one', 'ge', 'current');
  localStorage.setItem(key, 'draft');
  logout.mockRejectedValueOnce(new Error('failed'));
  await expect(signOut()).rejects.toThrow('failed');
  expect(localStorage.getItem(key)).toBe('draft');
});

it('allows sign-out when the browser blocks storage enumeration', async () => {
  localStorage.setItem('preferences', 'value');
  vi.spyOn(Storage.prototype, 'key').mockImplementation(() => { throw new Error('blocked'); });
  await expect(signOut()).resolves.toBeUndefined();
  expect(logout).toHaveBeenCalledWith(auth);
});
