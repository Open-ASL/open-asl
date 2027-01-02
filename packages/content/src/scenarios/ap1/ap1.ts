import type { ScenarioDef } from '@asl/rules';
import { multiHexBuildingsWhere } from '../areas';
import { NORTH_LEFT } from '../classic/common';
import { area, card, enter, integrity, kindlingNA, onMap, unit } from './common';

const boards: ScenarioDef['boards'] = [
  { board: '4', position: '0,0', rotation: 180 },
  { board: '38', position: '1,0', rotation: 180, columns: ['R', 'GG'] },
  { board: '10', position: '0,1' },
  { board: '42', position: '1,1', columns: ['A', 'P'] },
  { board: '17', position: '0,2', rotation: 180 },
  { board: '43', position: '1,2', columns: ['A', 'P'] },
];
export const AP1: ScenarioDef = {
  ...card(1, 'The Ring', 'Pat Jonke', 'Niesky, Germany', '20 April 1945', 4, 12, 'wet'),
  service: { theatre: 'eastern-front' },
  boards,
  compass: NORTH_LEFT,
  firstSide: 'ru',
  sides: [
    { side: 'ge', nationality: 'ge', name: 'German', setupFirst: true, elr: 3, san: 4 },
    { side: 'ru', nationality: 'ru', name: 'Russian', elr: 3, san: 2 },
  ],
  forces: [
    {
      id: 'ge',
      side: 'ge',
      group: 'Brandenburg Division',
      concealment: 16,
      units: [
        unit('ge.548.ae', 3, 'ge.PSK'),
        unit('ge.548.ae', 3),
        unit('ge.468', 2, 'ge.HMG'),
        unit('ge.468', 2, 'ge.MMG'),
        unit('ge.468', 4, 'ge.LMG'),
        unit('ge.468', 4),
        unit('ge.248h'),
        unit('ge.228c', 1, 'ge.AT75L'),
        unit('ge.L102'),
        unit('ge.L91', 2),
        unit('ge.L81'),
        unit('ge.L80'),
        unit('ge.pzvg'),
        unit('ge.pzaiii'),
        unit('ge.pzaii', 2),
        unit('ge.sdkfz11'),
        unit('ge.opel', 3),
      ],
      setup: area(onMap(boards), 'Set up anywhere.'),
    },
    {
      id: 'A',
      side: 'ru',
      group: 'Group A',
      units: [
        unit('ru.458', 1, 'ru.HMG50'),
        unit('ru.458', 1, 'ru.HMG'),
        unit('ru.458', 2, 'ru.MMG'),
        unit('ru.458', 12),
        unit('ru.447', 3, 'ru.LMG'),
        unit('ru.447', 2, 'ru.MTR'),
        unit('ru.447', 7),
        unit('ru.L91'),
        unit('ru.L81'),
        unit('ru.L80', 1, 'ru.Radio'),
        unit('ru.L70'),
      ],
      setup: enter(1, 'E', 'Enter on the designated edge and turn.'),
    },
    {
      id: 'B',
      side: 'ru',
      group: 'Group B',
      units: [unit('ru.628', 3, 'ru.LMG'), unit('ru.628', 5), unit('ru.527', 4), unit('ru.L92'), unit('ru.L80'), unit('x.horse3', 12)],
      setup: enter(4, 'N', 'Enter on a separate edge.'),
    },
    {
      id: 'C',
      side: 'ru',
      group: 'Group C',
      units: [unit('ru.SU122', 3)],
      setup: { ...enter(7, 'S', 'Enter on a different edge from B and D.'), mpSpent: 'half' },
    },
    {
      id: 'D',
      side: 'ru',
      group: 'Group D',
      units: [unit('ru.T3485', 6)],
      setup: { ...enter(10, 'W', 'Enter on a different edge from B and C.'), mpSpent: 'half' },
    },
  ],
  recallEdges: { ge: ['W'] },
  exits: [{ side: 'ge', edge: 'W', fromTurn: 8 }],
  victoryText:
    'Russia needs 70 CVP at game end, including 5 per multi-hex building held on board 10. Deduct German VP exited west from Turn 8, excluding prisoners and recalled AFV. Ammo vehicles count double.',
  victory: [
    {
      kind: 'eliminateCvp',
      side: 'ru',
      cvp: 70,
      buildingsBonus: { ids: multiHexBuildingsWhere('10', {}), vp: 5 },
      doubleDefs: ['ge.opel'],
      deductExits: true,
    },
  ],
  ssr: [
    { module: 'weather-rule', text: 'Wet EC and calm wind at start.' },
    kindlingNA,
    {
      module: 'redraw-terrain',
      params: { terrain: { 'building-wood': 'building-stone' } },
      text: 'Stone buildings throughout. Rowhouses become ordinary two-story houses. The multi-story building at 10Z6 has stairs in Z6 and Z7.',
    },
    {
      module: 'secret-entry-turns',
      params: {
        side: 'ru',
        forces: ['A', 'B', 'C', 'D'],
        turns: [1, 4, 7, 10],
        edges: { A: 'E', B: 'N', C: 'S', D: 'W' },
        different: [
          ['B', 'A'],
          ['B', 'C', 'D'],
        ],
        rule: 'SSR 2',
      },
      text: 'Assign the four turns and edges before German setup. B uses its own edge. C and D must use different edges. AFV have half MP on entry.',
    },
    {
      module: 'ammo-vehicles',
      params: { side: 'ge', truck: 'ge.opel', loads: ['ge.pzaiii', 'ge.pzaii', 'ge.pzaii'] },
      text: 'The three Opel trucks carry ammunition for the self-propelled guns (E10).',
    },
    { module: 'bore-sighting-na', text: 'No Bore Sighting.' },
    {
      module: 'hidden-units',
      params: { side: 'ge', quota: 2 },
      text: 'Up to two German squad equivalents may use HIP with stacked SMC and SW.',
    },
    { module: 'fortifications', params: { side: 'ge', foxholes: 6 }, part: true },
    { module: 'molotov', params: { side: 'ru', forces: ['B'] }, text: 'Group B has MOL capability.' },
    {
      module: 'oba',
      params: {
        batteries: [{ id: 'ru-80', side: 'ru', caliber: 80, ammo: 'plentiful', battalionMortar: true, smoke: true, radio: 'ru.Radio' }],
      },
      text: 'An 80+mm battalion mortar module with plentiful ammunition and Smoke supports Group A.',
    },
    { module: 'no-quarter', params: { side: 'ru' }, part: true },
    { module: 'no-quarter', params: { side: 'ge' }, part: true },
    integrity({ ge: 247 }, { ru: ['A', 'B'] }),
  ],
  balance: [
    {
      side: 'ge',
      text: 'Replace the PaK 40 with a PaK 43/41.',
      changes: [{ op: 'swapUnits', force: 'ge', from: 'ge.AT75L', to: 'ge.AT88LL', count: 1 }],
    },
    { side: 'ru', text: 'Reduce the target to 65 CVP.', changes: [{ op: 'patchVictory', index: 0, params: { cvp: 65 } }] },
  ],
};
