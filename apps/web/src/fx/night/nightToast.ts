import type { QueryEnv } from '@asl/engine';
import { hexNamer, pieceLabel, sideNameOf, type ObaPos } from '@asl/rules';
import { t } from '../../i18n';
import { batteryName } from '../oba/obaLabels';

/** A night or Observation Plane beat as words: for its effects-Off toast, and for the note the beat itself shows. */
export interface NightWords {
  label: string;
  word: string;
  line?: string;
  good: boolean;
}

/** The weapon or battery an IR beat is about, as the player reads it (a piece this screen cannot see: "a mortar"). */
export function irSource(env: QueryEnv, p: Record<string, unknown>): string {
  if (typeof p['battery'] === 'string') return batteryName(env, p['battery']);
  const w = typeof p['weapon'] === 'string' ? env.state.pieces[p['weapon']] : undefined;
  return w ? pieceLabel(env, w) : t('fx.night.ir.mortar');
}

const posLabel = (env: QueryEnv, at: ObaPos | undefined) => (at?.hex ? hexNamer(env)(at.hex) : t('fx.night.ir.offMap'));

/**
 * The words of a night beat (ASLRB E1.8-E1.932) or an Observation Plane beat (E7.31, E7.61, E7.62); null for those with
 * nothing to tell beyond what the map shows (a Gunflash placed or taken off).
 */
export function nightToast(env: QueryEnv, x: { kind: string; payload: Record<string, unknown> }): NightWords | null {
  const p = x.payload;
  const label = hexNamer(env);
  switch (x.kind) {
    case 'irUsage':
      return { label: irSource(env, p), word: p['ok'] ? t('fx.night.ir.usageOk') : t('fx.night.ir.usageFail'), line: t('fx.night.ir.usageLine', { dr: Number(p['dr']), need: Number(p['need'] ?? 4) }), good: !!p['ok'] };
    case 'irMalf': {
      const d = (p['dice'] as number[] | undefined) ?? [];
      return { label: irSource(env, p), word: t('fx.night.ir.malf'), line: t('fx.night.ir.malfLine', { dr: d.join('+'), b: Number(p['b']) }), good: false };
    }
    case 'irFlare': {
      const d = (p['dice'] as number[] | undefined) ?? [];
      const moved = Number(p['extent'] ?? 0);
      return {
        label: irSource(env, p),
        word: t('fx.night.ir.placed', { hex: posLabel(env, p['at'] as ObaPos | undefined) }),
        line: t(moved ? 'fx.night.ir.placedLine' : 'fx.night.ir.placedLineStay', { white: d[0] ?? 0, coloured: d[1] ?? 0, count: moved, from: label(String(p['initial'] ?? '')), method: Number(p['method'] ?? 3), halved: p['halved'] ? t('fx.night.ir.halved') : '' }),
        good: true,
      };
    }
    case 'irDone':
      return { label: batteryName(env, String(p['battery'])), word: t('fx.night.ir.missionDone'), line: t('fx.night.ir.missionDoneLine', { n: Number(p['chits'] ?? 0) }), good: true };
    case 'planeSight': {
      const d = (p['dice'] as number[] | undefined) ?? [];
      const drm = Number(p['drm'] ?? 0);
      const word = p['passed'] ? t('fx.night.plane.sighted', { hex: label(String(p['hex'])) }) : t('fx.night.plane.notSighted');
      const extra = p['mistake'] ? t('fx.night.plane.mistakeTail') : p['recall'] ? t('fx.night.plane.recallTail') : '';
      return { label: t('fx.night.plane.label', { battery: batteryName(env, String(p['battery'])) }), word, line: t('fx.night.plane.tcLine', { dr: d.join('+'), drm: drm ? ` ${drm > 0 ? '+' : ''}${drm}` : '', final: Number(p['final']), need: Number(p['need'] ?? 8) }) + extra, good: !!p['passed'] };
    }
    case 'planeRecall':
      return { label: t('fx.night.plane.label', { battery: batteryName(env, String(p['battery'])) }), word: t('fx.night.plane.recalled'), good: false };
    case 'planeMistake': {
      const u = typeof p['unit'] === 'string' ? env.state.pieces[p['unit']] : undefined;
      return { label: t('fx.night.plane.label', { battery: batteryName(env, String(p['battery'])) }), word: t('fx.night.plane.mistake', { side: sideNameOf(env, String(p['side'])) }), line: t('fx.night.plane.mistakeLine', { unit: u ? pieceLabel(env, u) : t('fx.night.plane.aUnit'), hex: label(String(p['hex'])) }), good: false };
    }
    default:
      return null;
  }
}
