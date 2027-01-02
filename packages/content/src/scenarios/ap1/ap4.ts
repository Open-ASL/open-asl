import type { ScenarioDef } from '@asl/rules';
import { hexesWhere } from '../areas';
import { NORTH_RIGHT } from '../classic/common';
import { area, card, elite, enter, unit } from './common';

export const AP4: ScenarioDef = {
  ...card(4, 'L’Abbaye Blanche', 'Bill Sisler', 'L’Abbaye Blanche, France', '7 August 1944', 8, 5.5, 'moderate'),
  service: { theatre: 'nw-europe' },
  boards: [{ board: '42', art: { base: 'ap4' }, position: '0,0', columns: ['R', 'GG'] }],
  compass: NORTH_RIGHT,
  firstSide: 'ge',
  sides: [
    { side: 'am', nationality: 'am', name: 'American', setupFirst: true, elr: 4, san: 3 },
    { side: 'ge', nationality: 'ge', name: 'German', elr: 5, san: 2 },
  ],
  forces: [
    {
      id: 'am',
      side: 'am',
      group: '823rd Tank Destroyer Battalion',
      units: [
        unit('am.666', 1, 'am.BAZ44'),
        unit('am.346h', 1, 'am.MMG'),
        unit('am.126c', 2, 'am.MMG'),
        unit('am.227c', 2, 'am.AT76L'),
        unit('am.L91'),
        unit('am.L81'),
        unit('am.L70'),
      ],
      setup: area(hexesWhere('42', { rows: ['R', 'Z'] }), 'Set up on or south of Z. HIP is optional.'),
    },
    {
      id: 'ge',
      side: 'ge',
      group: 'German SS Panzergrenadiers',
      units: [
        unit('ge.658.s', 1, 'ge.MMG'),
        unit('ge.658.s', 3, 'ge.LMG'),
        unit('ge.658.s', 1, 'ge.PSK'),
        unit('ge.658.s', 1, 'ge.DC'),
        unit('ge.658.s', 4),
        unit('ge.L91'),
        unit('ge.L81'),
        unit('ge.L70', 2),
        unit('ge.spw2519', 2),
      ],
      setup: enter(1, 'N', 'Enter from the north on Turn 1.'),
    },
  ],
  victoryText:
    'At game end Germany needs 16 VP exited south plus one per German CVP lost. Ignore AFV and their crews, exclude exited prisoners and count prisoner CVP once.',
  victory: [
    {
      kind: 'exitVp',
      side: 'ge',
      edge: 'S',
      vp: 16,
      excludePrisoners: true,
      singlePrisoners: true,
      casualties: 'own',
      excludeDefs: ['ge.spw2519', 'ge.127c', 'ge.128c'],
    },
  ],
  ssr: [
    { module: 'weather-rule', text: 'Moderate EC and calm wind at start.' },
    {
      module: 'redraw-terrain',
      params: { board: '42', overlays: 'abbaye', bocage: true, terrain: { pond: 'orchard' }, elevation: 0 },
      text: 'All walls and hedges are Bocage. Orchard overlays cover the ponds near BB2 and Z2.',
    },
    {
      module: 'fortifications',
      params: { side: 'am', mines: { factors: 24 }, within: hexesWhere('42', { rows: ['T', 'Z'] }) },
      text: 'Place AP mines from T through Z. No AT exchange.',
    },
    { module: 'hidden-units', params: { side: 'am' }, text: 'American units may use HIP.' },
    {
      module: 'setup-rule',
      params: { leaderFire: { side: 'am', fp: 1, range: 4 } },
      text: 'American leaders have 1 FP at range 4 and CCV 2. They can combine only with SMC outside close combat and cannot both fire and direct in one phase.',
    },
    elite('ge', 'ge.spw2519'),
  ],
  balance: [
    {
      side: 'am',
      text: 'Increase the AP mines to 30 factors.',
      changes: [{ op: 'patchSsr', index: 2, params: { mines: { factors: 30 } } }],
    },
    { side: 'ge', text: 'Upgrade the 9-1 to a 9-2.', changes: [{ op: 'swapUnits', force: 'ge', from: 'ge.L91', to: 'ge.L92', count: 1 }] },
  ],
};
