import type { ScenarioDef, ScenarioForce } from '@asl/rules';
import { cardMap } from '../classic/common';

/** The eight free cards in https://mmpgamers.com/support/asl/ap1.zip. */
export function card(
  n: number,
  name: string,
  designer: string,
  place: string,
  date: string,
  month: number,
  turns: number,
  ec: ScenarioDef['ec'] = 'dry',
) {
  return {
    id: 'asl-ap' + n,
    product: 'asl-ap1',
    ruleset: 'full-asl' as const,
    number: 'AP' + n,
    title: 'AP' + n + ' ' + name,
    designer,
    place,
    date,
    month,
    turns: Math.ceil(turns),
    halfFinalTurn: !Number.isInteger(turns),
    ec,
    weather: { wind: { from: 'W', force: 'calm' } } as const,
  };
}

export function unit(def: string, count = 1, ...withSw: string[]) {
  return { def, count, ...(withSw.length ? { withSw } : {}) };
}

export function area(hexes: string[], description: string, constraints?: Extract<ScenarioForce['setup'], { kind: 'area' }>['constraints']) {
  return { kind: 'area' as const, hexes, description, ...(constraints ? { constraints } : {}) };
}
export function enter(turn: number, edge: string, description: string, hexes?: string[]) {
  return { kind: 'enter' as const, turn, edge, description, ...(hexes ? { hexes } : {}) };
}

/** Keep the canonical name at a seam, including when the playable area cuts a board. */
export function onMap(boards: ScenarioDef['boards'], hexes?: string[]) {
  const map = cardMap(boards);
  return hexes ? [...new Set(hexes.flatMap((h) => map.hex(h)?.id ?? []))] : [...map.hexes()].map((h) => h.id);
}

export const kindlingNA = { module: 'kindling-na', part: true } as const;
export const dry = { module: 'weather-rule', text: 'Dry EC. No initial wind or Kindling.' };
export const integrity = (bpv: Record<string, number>, inBracket?: Record<string, string[]>) =>
  ({ module: 'battlefield-integrity', params: { bpv, ...(inBracket ? { inBracket } : {}) }, part: true }) as const;
export const elite = (side: string, ...defs: string[]) => ({
  module: 'elite-formation',
  params: { side, defs },
  text: 'Elite formation for ammunition depletion (C8.2).',
});
