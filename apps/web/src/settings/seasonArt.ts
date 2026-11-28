import { useSyncExternalStore } from 'react';

const key = 'asl.seasonArt';
const listeners = new Set<() => void>();
let enabled = true;
try {
  enabled = localStorage.getItem(key) !== 'off';
} catch {
  // The board still supports session-only preferences when storage is unavailable.
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Whether the board art is redrawn for the season, the weather and the scenario's terrain rules. On by default. */
export function useSeasonArt() {
  return useSyncExternalStore(subscribe, () => enabled, () => true);
}

export function setSeasonArt(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Keep the in-memory setting.
  }
  for (const listener of listeners) listener();
}
