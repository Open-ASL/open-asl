import { useSyncExternalStore } from 'react';

/**
 * Whether the map keeps the zoom it has: on, the mouse wheel and a pinch no longer zoom it (a pinch still pans).
 * Off by default. The Hex size setting and the button that brings a lost map back still set the zoom.
 */
const key = 'asl.zoomLock';
const listeners = new Set<() => void>();
let enabled = false;
try {
  enabled = localStorage.getItem(key) === 'on';
} catch {
  // Storage unavailable: the setting lasts for the session.
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useZoomLock() {
  return useSyncExternalStore(subscribe, () => enabled, () => false);
}

export function setZoomLock(on: boolean) {
  enabled = on;
  try {
    localStorage.setItem(key, on ? 'on' : 'off');
  } catch {
    // Keep the in-memory setting.
  }
  for (const listener of listeners) listener();
}
