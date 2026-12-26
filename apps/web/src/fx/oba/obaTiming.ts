import type { SfxName } from '../../audio/sfx';

import { OBA_BEAT_MS, type ObaBeatKind, type ObaSpeed } from '@asl/rules';

/*
 * The Offboard Artillery presentation's beats (ASLRB C1): their kinds and lengths are the rules' (`obaTiming.ts` there),
 * so the server's presentation clock counts the same beats both screens play.
 */
export { OBA_BEAT_MS, type ObaBeatKind, type ObaSpeed };

/** The beats of night and the Observation Plane (ASLRB E1.8-E1.932, E7.6), drawn by the night layer, not on a battery card. */
export const NIGHT_KINDS: ReadonlySet<string> = new Set<ObaBeatKind>(['irUsage', 'gunflash', 'irMalf', 'irFlare', 'irDone', 'nightCleared', 'planeSight', 'planeRecall', 'planeMistake']);

/** Where each sound of a beat starts (ms from the beat's start), by speed. Played on both seats. */
export const OBA_BEAT_SOUNDS: Partial<Record<ObaBeatKind, Partial<Record<ObaSpeed, { name: SfxName; at: number }[]>>>> = {
  contact: { full: [{ name: 'oba.radio', at: 0 }, { name: 'oba.radio', at: 1500 }], fast: [{ name: 'oba.radio', at: 0 }] },
  accessShuffle: { full: [{ name: 'oba.chitShuffle', at: 650 }], fast: [{ name: 'oba.chitShuffle', at: 0 }] },
  accessDraw: { full: [{ name: 'oba.chitDraw', at: 0 }, { name: 'oba.chitDraw', at: 1650 }], fast: [{ name: 'oba.chitDraw', at: 0 }, { name: 'oba.chitDraw', at: 850 }] },
  srLand: { full: [{ name: 'oba.incoming', at: 0 }, { name: 'oba.impact', at: 1550 }], fast: [{ name: 'oba.impact', at: 0 }] },
  ffeIncoming: { full: [{ name: 'oba.incoming', at: 0 }] },
  smokeBloom: { full: [{ name: 'oba.impact', at: 0 }], fast: [{ name: 'oba.impact', at: 0 }] },
  ffeEnter: { full: [{ name: 'oba.impact', at: 700 }], fast: [{ name: 'oba.impact', at: 250 }] },
  // A Creeping Barrage (E12.72-E12.76): the Timing dr rolled, the guns firing a pre-Game Turn, its Lift falling quiet.
  timing: { full: [{ name: 'dice.roll', at: 200 }], fast: [{ name: 'dice.roll', at: 0 }] },
  creepAdvance: { full: [{ name: 'oba.incoming', at: 0 }], fast: [{ name: 'oba.incoming', at: 0 }] },
  // A Bombardment (C1.8): the six dr rolled, the shells whistling in from offboard before the barrage lands.
  bombardSpared: { full: [{ name: 'dice.roll', at: 200 }], fast: [{ name: 'dice.roll', at: 0 }] },
  bombardIncoming: { full: [{ name: 'oba.incoming', at: 0 }, { name: 'oba.incoming', at: 520 }, { name: 'oba.incoming', at: 1040 }], fast: [{ name: 'oba.incoming', at: 0 }] },
  // Night (E1.931-E1.932): the Usage dr, the mortar's report, the IR's placement DR and the flare's pop as it lights.
  irUsage: { full: [{ name: 'dice.roll', at: 0 }], fast: [{ name: 'dice.roll', at: 0 }] },
  gunflash: { full: [{ name: 'fire.mortar', at: 0 }], fast: [{ name: 'fire.mortar', at: 0 }] },
  irMalf: { full: [{ name: 'dice.roll', at: 0 }], fast: [{ name: 'dice.roll', at: 0 }] },
  irFlare: { full: [{ name: 'dice.roll', at: 0 }, { name: 'move.smoke', at: 1300 }], fast: [{ name: 'move.smoke', at: 300 }] },
  // The Observation Plane (E7.61): its radio as it comes over the edge, the Sighting TC DR as it reaches the target.
  planeSight: { full: [{ name: 'oba.radio', at: 0 }, { name: 'dice.roll', at: 1500 }], fast: [{ name: 'dice.roll', at: 400 }] },
};

// ---------------------------------------------------------------- easing for time-driven frames

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
/** Progress of a stretch of `dur` ms starting at `at`, 0..1. */
export const seg = (t: number, at: number, dur: number) => (dur <= 0 ? (t >= at ? 1 : 0) : clamp01((t - at) / dur));
export const easeOut = (x: number) => 1 - (1 - x) ** 3;
export const easeIn = (x: number) => x * x * x;
export const easeInOut = (x: number) => (x < 0.5 ? 4 * x * x * x : 1 - (-2 * x + 2) ** 3 / 2);
export const easeOutBack = (x: number) => 1 + 2.4 * (x - 1) ** 3 + 1.4 * (x - 1) ** 2;
/** A flip that slows as the chit stands on its edge (the suspense of the reveal), then turns quickly to face up. */
export const flipEase = (x: number) => {
  if (x < 0.42) return 0.47 * easeOut(x / 0.42);
  if (x < 0.7) return 0.47 + 0.06 * ((x - 0.42) / 0.28);
  return 0.53 + 0.47 * easeOut((x - 0.7) / 0.3);
};
export const lerp = (a: number, b: number, x: number) => a + (b - a) * x;
/** A small, repeatable wobble (no Math.random: a frame must look the same each time it is drawn). */
export const wobble = (t: number, seed: number, amp: number) => amp * (Math.sin(t * 0.047 + seed * 12.9898) * 0.6 + Math.sin(t * 0.113 + seed * 78.233) * 0.4);
/** A repeatable pseudo-random number in [0, 1) for a seed. */
export const hash01 = (seed: number) => {
  const x = Math.sin(seed * 127.1 + 311.7) * 43758.5453;
  return x - Math.floor(x);
};
