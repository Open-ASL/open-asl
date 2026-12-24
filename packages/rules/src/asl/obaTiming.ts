import type { GameEvent } from '@asl/engine';

/*
 * The Offboard Artillery presentation's beats (ASLRB C1): one kind per random reveal or board change of a Fire Mission,
 * each of a fixed length by animation speed (Full / Fast; Off plays none). As with the Sniper's beats (`sniperTiming.ts`), a
 * beat's length is its kind's alone, so nothing it hides (an Observer out of the viewer's sight, an extra chit drawn for an
 * un-Known enemy) changes its timing, and both seats see a Battery Access draw together. The server counts the same lengths
 * (`presentationMs`) to start a window's fixed wait once the screens have shown what came before it.
 */
export type ObaBeatKind =
  /** C1.2/C1.22: the Radio Contact or Maintenance DR, the radio crackling until the dice land. */
  | 'contact'
  /** C1.211: the Draw Pile is shuffled before a draw. */
  | 'accessShuffle'
  /** C1.21: one chit is lifted off the pile and turned over, slowly, for both players. */
  | 'accessDraw'
  /** The chit's verdict: Access (black), No Access (red), an extra chit mixed back. */
  | 'accessResult'
  /** The second permanently removed red chit: Battery Access lost for the scenario (C1.21). */
  | 'batteryLost'
  /** C1.3: the AR counter is set down. */
  | 'arPlace'
  /** An AR/SR/FFE taken off (a red chit, a Cancellation, a Correction moving it). */
  | 'counterOff'
  /** C1.3: the Accuracy dr. */
  | 'accuracy'
  /** C1.31: the Direction/Extent of Error DR lights the AR's hexside. */
  | 'errorDirection'
  /** C1.31: one hex of the drift along the Hex Grain (played once per hex of the Extent of Error). */
  | 'errorStep'
  /** C1.31/C1.32: the SR lands. */
  | 'srLand'
  /** C1.73: a Pre-Registered hex is shown, as an AR in it is used (C1.731, C1.732). */
  | 'preRegReveal'
  /** C1.333/C1.5: a FFE:1 appears (a SR Converted, a direct placement, a Corrected FFE moved). */
  | 'ffeLand'
  /** C1.5: the FFE's incoming whistle over its Blast Area. */
  | 'ffeIncoming'
  /** C1.5: the rounds landing, one Blast Area hex after another (`ffeImpact` apart; `ffeSettle` after the last). */
  | 'ffeImpact'
  /** C1.9: a Rocket OBA FFE's rounds, rippling over its Blast Area twice as fast as a Concentration's. */
  | 'rocketImpact'
  /** E12.11: a Barrage's rounds walking down its nine-hex line, from one Barrage counter to the other. */
  | 'barrageImpact'
  /** E12.732-E12.74: a Creeping Barrage's line stepping forward toward its Aiming Hex. */
  | 'creepAdvance'
  /** E12.76: a Creeping Barrage Lifts. */
  | 'creepLift'
  | 'ffeSettle'
  /** C1.5: each hex's DR and IFT result held up for reading. */
  | 'ffeResult'
  /** C1.71: SMOKE (or WP) blooms in each Blast Area hex. */
  | 'smokeBloom'
  /** C1.5: FFE:1 → FFE:2 → FFE:C. */
  | 'ffeFlip'
  /** E12.72: the Creeping Barrage's Timing dr. */
  | 'timing'
  /** C1.51: a unit entering (or becoming more vulnerable in) a Blast Area hex is attacked. */
  | 'ffeEnter'
  /** C1.81: the Bombardment's area, a board or two halfboards, is marked out. */
  | 'bombardArea'
  /** C1.81: the six dr, and the rows they spare fading out of the area. */
  | 'bombardSpared'
  /** C1.8: the whistle of the barrage over the area. */
  | 'bombardIncoming'
  /** C1.8: the impacts rolling across the attacked hexes (one fixed length, however large the area). */
  | 'bombardImpact'
  /** C1.82-C1.823: each attacked hex's results held up for reading. */
  | 'bombardResult'
  /** E1.931: a mortar's IR Usage dr. */
  | 'irUsage'
  /** E1.8, E1.931: the Gunflash of a mortar firing an IR (a fire attack's own Gunflash shows with that attack). */
  | 'gunflash'
  /** E1.932: an IR's To Hit DR malfunctions the mortar: no IR is placed. */
  | 'irMalf'
  /** E1.932, E1.923: the IR drops along its Random Direction path, blooms, and its light spreads six hexes. */
  | 'irFlare'
  /** E1.931: an IR Fire Mission completed, its black chits returned to the pile. */
  | 'irDone'
  /** E1.8, E1.923: Gunflashes and IR taken off (the end of a phase or of the Player Turn). */
  | 'nightCleared'
  /** E7.61: the Observation Plane sweeps from its edge hex to the planned Blast Area, and its Sighting TC DR. */
  | 'planeSight'
  /** E7.31: the Observation Plane is Recalled. */
  | 'planeRecall'
  /** E7.62: the Mistaken Attack falls on the plane's own side. */
  | 'planeMistake';

export type ObaSpeed = 'full' | 'fast';

/**
 * Each beat's length (ms) by animation speed. Full plays the Battery Access draw in the middle of the screen
 * ("Spotlight"), Fast in a tray under the battery card ("Tabletop").
 */
export const OBA_BEAT_MS: Record<ObaBeatKind, Record<ObaSpeed, number>> = {
  contact: { full: 2300, fast: 900 },
  accessShuffle: { full: 2000, fast: 500 },
  accessDraw: { full: 1800, fast: 950 },
  accessResult: { full: 2100, fast: 1100 },
  batteryLost: { full: 2700, fast: 1400 },
  arPlace: { full: 550, fast: 250 },
  counterOff: { full: 600, fast: 250 },
  accuracy: { full: 1100, fast: 500 },
  errorDirection: { full: 1100, fast: 450 },
  errorStep: { full: 330, fast: 130 },
  srLand: { full: 2100, fast: 600 },
  preRegReveal: { full: 1500, fast: 600 },
  ffeLand: { full: 800, fast: 350 },
  ffeIncoming: { full: 1650, fast: 300 },
  ffeImpact: { full: 170, fast: 60 },
  rocketImpact: { full: 85, fast: 30 },
  barrageImpact: { full: 140, fast: 50 },
  creepAdvance: { full: 1200, fast: 500 },
  creepLift: { full: 1400, fast: 600 },
  ffeSettle: { full: 1000, fast: 450 },
  ffeResult: { full: 1800, fast: 900 },
  smokeBloom: { full: 1400, fast: 500 },
  ffeFlip: { full: 800, fast: 350 },
  timing: { full: 1400, fast: 600 },
  ffeEnter: { full: 2200, fast: 900 },
  bombardArea: { full: 1600, fast: 600 },
  bombardSpared: { full: 2600, fast: 1000 },
  bombardIncoming: { full: 2000, fast: 500 },
  bombardImpact: { full: 4600, fast: 1500 },
  bombardResult: { full: 3200, fast: 1300 },
  irUsage: { full: 1100, fast: 450 },
  gunflash: { full: 500, fast: 200 },
  irMalf: { full: 1400, fast: 600 },
  irFlare: { full: 2600, fast: 1000 },
  irDone: { full: 900, fast: 400 },
  nightCleared: { full: 600, fast: 250 },
  planeSight: { full: 2800, fast: 1100 },
  planeRecall: { full: 1400, fast: 600 },
  planeMistake: { full: 1800, fast: 800 },
};

/** The length of a beat at a speed ('off': none). */
export const obaBeatMs = (kind: ObaBeatKind, level: ObaSpeed | 'off'): number => (level === 'off' ? 0 : OBA_BEAT_MS[kind][level]);

/** The rolls an OBA step (or a Bombardment, C1.8) makes: shown on the battery card or the map, never as dice toasts of their own. */
export const OBA_ROLL = /^(Radio Contact DR|Maintenance DR|Battery Access draw|Accuracy dr|Error DR|FFE DR|FFE entry DR|Bombardment[^(]*|Creeping Barrage Timing dr|IR Usage dr|IR To Hit DR|IR placement DR|Sighting TC DR) \(/;
export const isObaRoll = (label: string): boolean => OBA_ROLL.test(label);

/** The OBA beats an event starts (the client plays the same kinds, in this order). */
export function obaBeatKinds(e: Pick<GameEvent, 'type' | 'payload'>): ObaBeatKind[] {
  const p = (e.payload ?? {}) as Record<string, unknown>;
  switch (e.type) {
    case 'asl.oba.contact':
      return ['contact'];
    case 'asl.oba.drawn':
      return ['accessShuffle', 'accessDraw', p['lost'] ? 'batteryLost' : 'accessResult'];
    case 'asl.oba.ar':
      return ['arPlace'];
    case 'asl.oba.noLos':
    case 'asl.oba.removed':
      return ['counterOff'];
    case 'asl.oba.accuracy':
      return ['accuracy'];
    case 'asl.oba.error':
      // C1.31: the direction lit, then the round drifts one hex at a time along the Hex Grain.
      return ['errorDirection', ...Array.from({ length: Number(p['extent'] ?? 0) }, () => 'errorStep' as const)];
    case 'asl.oba.sr':
      return ['srLand'];
    case 'asl.oba.ffe':
      return ['ffeLand'];
    case 'asl.oba.preReg':
      return ['preRegReveal'];
    case 'asl.oba.ffeFire':
      // C1.71: SMOKE has no DR: the whistle, then it blooms over the Blast Area. WP: the rounds, the bloom, then each
      // hex's resolution DR and its NMC.
      if (p['type'] === 'smoke' || p['type'] === 'smokeBarrage') return ['ffeIncoming', 'smokeBloom'];
      if (p['type'] === 'wp' || p['type'] === 'wpBarrage') return ['ffeIncoming', ...Array.from({ length: (p['area'] as unknown[] | undefined)?.length ?? 0 }, () => 'ffeImpact' as const), 'ffeSettle', 'smokeBloom', 'ffeResult'];
      // C1.5: the whistle, a round on each Blast Area hex in turn, the dust settling, then each hex's DR and result.
      return ['ffeIncoming', ...Array.from({ length: (p['area'] as unknown[] | undefined)?.length ?? 0 }, () => (p['rocket'] ? ('rocketImpact' as const) : p['type'] === 'barrage' ? ('barrageImpact' as const) : ('ffeImpact' as const))), 'ffeSettle', 'ffeResult'];
    case 'asl.oba.ffeFlip':
      return ['ffeFlip'];
    case 'asl.oba.ffeEnter':
      return ['ffeEnter'];
    case 'asl.creeping.timing':
      return p['exchanged'] ? ['accessResult'] : ['accessShuffle', 'accessDraw', 'accessResult', ...(p['dr'] !== undefined ? (['timing'] as const) : [])];
    case 'asl.creeping.preGame':
      return ['creepAdvance'];
    case 'asl.creeping.lift':
      return ['creepLift'];
    case 'asl.bombard.area':
      return ['bombardArea'];
    case 'asl.bombard.spared':
      return ['bombardSpared'];
    case 'asl.bombard.fire':
      return ['bombardIncoming', 'bombardImpact'];
    case 'asl.bombard.done':
      return ['bombardResult'];
    // Night (ASLRB E1.8-E1.932): a mortar's IR attempt (Usage dr, its Gunflash, a malfunction or the IR itself), an IR
    // fired for an IR Fire Mission, the mission's end, and the night markers coming off.
    case 'asl.ir.usage':
      return ['irUsage'];
    case 'asl.night.gunflash':
      // A fire attack's Gunflash is shown with the attack's own beats; only an IR's mortar has a beat for it.
      return p['why'] === 'ir' || p['why'] === 'malf' ? ['gunflash'] : [];
    case 'asl.ir.malf':
      return ['irMalf'];
    case 'asl.ir.fired':
      return ['irFlare'];
    case 'asl.oba.irDone':
      return ['irDone'];
    case 'asl.night.cleared':
      return ['nightCleared'];
    // The Observation Plane (E7.31, E7.61, E7.62).
    case 'asl.plane.sight':
      return ['planeSight'];
    case 'asl.plane.recall':
      return ['planeRecall'];
    case 'asl.plane.mistake':
      return ['planeMistake'];
    default:
      return [];
  }
}
