import type { ScenarioDef, VictoryCondition } from '@asl/rules';
import { buildingsWhere, hexesWhere } from '../areas';
import { NORTH_RIGHT } from '../classic/common';
import { area, card, elite, enter, integrity, onMap, unit } from './common';

const boards: ScenarioDef['boards'] = [
  { board: '43', art: { base: 'ap3' }, position: '0,0' },
  { board: '42', art: { base: 'ap3' }, position: '0,1' },
];
const objectives = (atLeast: number): VictoryCondition[] => [
  { kind: 'exitVp', side: 'ge', edge: 'S', vp: 70, excludePrisoners: true },
  {
    kind: 'controlBuildings',
    side: 'ge',
    buildings: buildingsWhere('42', { rows: ['A', 'K'] }),
    buildingsLabel: 'on or south of 42K',
    atLeast,
  },
];

export const AP3: ScenarioDef = {
  ...card(3, 'A Breezeless Day', 'Brian Youse', 'Gros Rederching, France', '2 January 1945', 1, 8.5, 'wet'),
  service: { theatre: 'nw-europe', campaign: 'ardennes-alsace' },
  boards,
  compass: NORTH_RIGHT,
  firstSide: 'ge',
  sides: [
    { side: 'am', nationality: 'am', name: 'American', elr: 3, san: 4, setupFirst: true },
    { side: 'ge', nationality: 'ge', name: 'German', elr: 3, san: 3 },
  ],
  forces: [
    {
      id: 'am',
      side: 'am',
      group: '44th Infantry Division, 776th Tank Destroyer and 749th Tank Battalions',
      units: [
        unit('am.666', 1, 'am.HMG50'),
        unit('am.666', 1, 'am.HMG'),
        unit('am.666', 2, 'am.MMG'),
        unit('am.666', 3, 'am.BAZ45'),
        unit('am.666', 3),
        unit('am.L92'),
        unit('am.L80', 1, 'am.Radio'),
        unit('am.L70'),
        unit('am.M36GMC', 3),
        unit('am.M4A375W', 2),
      ],
      setup: area(
        onMap(
          boards,
          boards.flatMap((b) => hexesWhere(b.board, { rows: ['A', 'Y'] })),
        ),
        'Set up on or south of Y on either board.',
      ),
    },
    {
      id: 'ge',
      side: 'ge',
      group: 'SS-Panzergrenadier Regiment 37, SS-Panzerjäger Abteilung 653 and Flammkompanie 353',
      units: [
        unit('ge.447.s', 2, 'ge.MMG'),
        unit('ge.447.s', 4, 'ge.LMG'),
        unit('ge.447.s', 1, 'ge.PSK'),
        unit('ge.447.s', 2, 'ge.DC'),
        unit('ge.447.s', 9),
        unit('ge.L91'),
        unit('ge.L81'),
        unit('ge.L80', 2),
        unit('ge.jgpzvi', 2),
        unit('ge.jgpz38fl'),
        unit('ge.stuh42', 2),
        unit('ge.stgiiig', 4),
        unit('ge.spw2511', 6),
      ],
      setup: enter(1, 'N', 'Enter on Turn 1 from the north on either board.'),
    },
  ],
  victoryText:
    'Germany wins immediately with 70 non-prisoner VP exited to the south and current Control of at least 10 buildings on or south of row K on board 42.',
  victory: [{ kind: 'all', side: 'ge', immediate: true, of: objectives(10) }],
  ssr: [
    { module: 'weather-rule', text: 'Wet EC and calm wind at start.' },
    {
      module: 'redraw-terrain',
      params: { board: '43', terrain: { grain: 'open' }, elevation: 1 },
      text: 'On board 43 the grain outlines are the crest lines of level 1 open hills.',
    },
    {
      module: 'oba',
      params: { batteries: [{ id: 'am-60', side: 'am', caliber: 60, ammo: 'normal', battalionMortar: true, radio: 'am.Radio' }] },
      text: 'The Americans have one 60+mm battalion mortar module (U.S. Ordnance Note 1).',
    },
    {
      module: 'gyrostabilizers',
      params: { side: 'am', defs: ['am.M4A375W'], availability: 4 },
      text: 'Roll for each Sherman under H1.42.',
    },
    {
      module: 'special-status',
      params: { side: 'ge', defs: ['ge.447.s', 'ge.237h.s'], status: ['assaultFire', 'elrExempt'] },
      text: 'Use SS 4-4-7 and 2-3-7 counters with Assault Fire and underlined morale.',
    },
    elite('ge', 'ge.jgpzvi', 'ge.jgpz38fl', 'ge.stuh42', 'ge.stgiiig', 'ge.spw2511'),
    { module: 'fortifications', params: { side: 'am', foxholes: 6, mines: { at: true, atOnly: true, factors: 18 } }, part: true },
    integrity({ am: 110, ge: 126 }, { ge: ['ge'] }),
  ],
  balance: [
    { side: 'am', text: 'Add an M36 GMC.', changes: [{ op: 'addUnits', force: 'am', def: 'am.M36GMC', count: 1 }] },
    {
      side: 'ge',
      text: 'Reduce the building requirement to five.',
      changes: [{ op: 'patchVictory', index: 0, params: { of: objectives(5) } }],
    },
  ],
};
