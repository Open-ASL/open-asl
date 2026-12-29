import type { MatchDoc } from '@asl/platform';
import { localDraft, type DraftStore } from './localDraft';

const prefix = 'asl.setup.v1.';
const lifetime = 7 * 24 * 60 * 60 * 1000;
// Firebase authTime stays stable across token refreshes and tabs sharing a login.
// Never fall back to a key shared by every login when the timestamp is missing.
export const setupKey = (uid: string, match: string, side: string, authTime: string) =>
  authTime ? prefix + JSON.stringify([uid, match, side, authTime]) : '';

function setupScope(key: string) {
  if (!key.startsWith(prefix)) return;
  try {
    const parts: unknown = JSON.parse(key.slice(prefix.length));
    if (
      Array.isArray(parts) &&
      parts.length === 4 &&
      parts.every((x) => typeof x === 'string' && x) &&
      setupKey(parts[0], parts[1], parts[2], parts[3]) === key
    )
      return { uid: parts[0] as string, side: parts[2] as string };
  } catch {
    // Leave unrelated keys alone, even when they share the prefix.
  }
}

export function setupSide(key: string) {
  return setupScope(key)?.side;
}

// Sign-out ends the login across tabs. Remove this account's drafts from
// every match and login, leaving other accounts on the same browser alone.
export function clearUserSetups(uid: string) {
  try {
    const store = localStorage;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (key && setupScope(key)?.uid === uid) localDraft(key, store).write(null);
    }
  } catch {
    // Storage may be blocked even when Firebase sign-out succeeds.
  }
}

const assignments = (value: unknown): value is Record<string, string> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.values(value).every((v) => typeof v === 'string' && v.length > 0);

// Only structural checks are possible at startup. The board validates the actual
// counters, placements and optional choices against the current decision.
export function readSetup(key: string, raw: string | null, now = Date.now()) {
  if (!raw) return;
  try {
    const s = JSON.parse(raw);
    if (
      !Number.isSafeInteger(s.seq) ||
      s.seq < 0 ||
      typeof s.scenarioId !== 'string' ||
      !s.scenarioId ||
      typeof s.decisionId !== 'string' ||
      !s.decisionId ||
      !assignments(s.pending) ||
      !assignments(s.swAssign) ||
      !Array.isArray(s.hidden) ||
      !s.hidden.every((id: unknown) => typeof id === 'string' && Object.hasOwn(s.pending, id)) ||
      (s.choices !== undefined &&
        (!s.choices || typeof s.choices !== 'object' || Array.isArray(s.choices))) ||
      (s.scope !== undefined && s.scope !== key) ||
      (s.modifiedAt !== undefined &&
        (!Number.isSafeInteger(s.modifiedAt) ||
          s.modifiedAt > now ||
          now - s.modifiedAt >= lifetime))
    )
      return;
    return s;
  } catch {
    return;
  }
}

// One pass per page load, never on renders or placement changes. Old drafts
// have no trustworthy age, so give them one recovery period from migration.
export function sweepSetups(store?: Storage) {
  try {
    store ??= localStorage;
    for (let i = store.length - 1; i >= 0; i--) {
      const key = store.key(i);
      if (!key || !setupSide(key)) continue;
      const record = localDraft(key, store);
      const saved = readSetup(key, record.raw);
      if (!saved) record.write(null);
      else if (saved.modifiedAt === undefined)
        record.write({ ...saved, scope: key, modifiedAt: Date.now() });
    }
  } catch {
    // A blocked Storage getter or enumeration must never block startup.
  }
}

export function finishSetups(
  uid: string,
  id: string,
  match: Pick<MatchDoc, 'seats' | 'status'>,
  authTime: string,
  store?: DraftStore,
) {
  if (!['abandoned', 'cancelled', 'complete'].includes(match.status)) return;
  for (const [side, seat] of Object.entries(match.seats)) {
    const key = setupKey(uid, id, side, authTime);
    if (key && seat?.uid === uid) localDraft(key, store).write(null);
  }
}
