import type { ScenarioDef, ScenarioForce, ScenarioBalance } from '@asl/rules';
import { provenceBoards } from './terrain';
import { cardMap } from '../classic/common';
import { hexesWhere } from '../areas';

export { unit as u, area, enter, onMap } from '../ap1/common';
export { NORTH_LEFT, cardMap } from '../classic/common';
export { hexesWhere, hexesWithin, buildingsWhere } from '../areas';

type Boards = ScenarioDef['boards'];
type Rule = ScenarioDef['ssr'][number];
export const br = 'br',
  ge = 'ge';
export function sheet(
  board: number,
  position = '0,0',
  rotation?: 180,
  columns?: [string, string],
): Boards[number] {
  return {
    board: String(board),
    position,
    ...(rotation ? { rotation } : {}),
    ...(columns ? { columns } : {}),
  };
}
export function card(
  n: number,
  title: string,
  day: number,
  turns: number,
  boards: Boards,
  firstSide: string,
  setup: string,
  elr: number,
  san: number,
  de: number,
  ds: number,
  place = 'Toulon',
  designer = 'Laurent Cunin',
) {
  const side = (id: string, name: string, elr: number, san: number) => ({
    side: id,
    name,
    nationality: id,
    elr,
    san,
    ...(setup === id ? { setupFirst: true } : {}),
  });
  return {
    id: 'asl-pp' + n,
    product: 'asl-provence',
    // A25.45 uses the army, since Free French units use British counters.
    service: {
      theatre: 'nw-europe' as const,
      campaign: 'southern-france' as const,
      armies: { br: 'free-french' as const },
    },
    number: 'PP' + n,
    title: 'PP' + n + ' ' + title,
    date: day + ' August 1944',
    month: 8,
    place: place + ', France',
    designer,
    ruleset: 'full-asl' as const,
    ec: 'dry' as const,
    weather: { wind: { from: 'W', force: 'calm' } } as const,
    firstSide,
    turns: Math.ceil(turns),
    halfFinalTurn: !Number.isInteger(turns),
    sides: [
      {
        ...side(br, n === 3 ? 'Allies' : 'Free French', elr, san),
        nationalities: ['br', 'am', 'fr', ...([1, 2, 3, 9].includes(n) ? ['pa'] : [])],
      },
      side(ge, 'German', de, ds),
    ],
    boards: boards.map((b) =>
      provenceBoards['pp' + n]?.[b.board] ? { ...b, art: { base: 'pp' + n } } : b,
    ),
  };
}
export function force(
  id: string,
  side: string,
  group: string,
  setup: ScenarioForce['setup'],
  units: ScenarioForce['units'],
  concealment = 0,
  armorLeaders?: string[],
): ScenarioForce {
  return {
    id,
    side,
    group,
    setup,
    units,
    ...(concealment ? { concealment } : {}),
    ...(armorLeaders ? { armorLeaders } : {}),
  };
}
export const rule = (module: string, params: Record<string, unknown>, text?: string): Rule => ({
  module,
  params,
  ...(text ? { text } : { part: true }),
});
export const terrain = (n: number, changes: Record<string, string>, text: string) =>
  rule(
    'redraw-terrain',
    { provence: 'pp' + n, terrain: changes },
    'Dry conditions and calm wind. ' + text,
  );
export const stone = { 'building-wood': 'building-stone' };
export const vines = { grain: 'vineyard', orchard: 'olive' };
export const engineers = rule(
  'special-status',
  { side: br, defs: ['br.648.ae', 'br.338h.ae'], status: ['sapper', 'assaultEngineer'] },
  'The Free French assault engineers are also sappers.',
);
export function swap(
  side: string,
  force: string,
  from: string,
  to: string,
  text: string,
  count = 1,
): ScenarioBalance {
  return { side, text, changes: [{ op: 'swapUnits', force, from, to, count }] };
}
export const rows = (b: number, start: string, end: string) =>
  hexesWhere(String(b), { rows: [start, end] });
export const buildings = (m: ReturnType<typeof cardMap>, hexes: string[]) => [
  ...new Set(hexes.flatMap((id) => m.hex(id)?.buildingId ?? [])),
];
