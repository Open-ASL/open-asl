import type { ScenarioDef } from '@asl/rules';
import { hexesWhere } from '../areas';
import { cardMap, wholeHexes } from '../classic/common';
import { area, card, dry, enter, integrity, kindlingNA, onMap, unit } from './common';

import { oceanShape } from './gela';

const boards: ScenarioDef['boards'] = [
  { board: '43', art: { base: 'ap6' }, position: '0,0', rotation: 180 },
  { board: '10', art: { base: 'ap6' }, position: '0,1' },
  { board: '33', art: { base: 'ap6' }, position: '0,2', rotation: 180 },
  { board: 'OC', position: '0,3', shape: oceanShape },
];
const map = cardMap(boards);
const targets = wholeHexes('43');
const opening = targets.filter((h) => Number(h.match(/\d+$/)![0]) <= 4);
const west = map.edge('W').filter((h) => ['10', '33'].includes(map.hex(h)!.board));
// G14.62. At least two exterior sides and twelve hexes from the Hinterland.
const hinterland = hexesWhere('33', { numbered: [4, 4] });
const origins = [...map.hexes()].filter(h => h.board === 'OC' && map.neighbors(h.id).length <= 4 &&
  hinterland.every(t => map.distance(h.id, t) >= 12)).map(h => h.id);
const coastal = onMap(boards, hexesWhere('33', { numbered: [8, 10] }));
const beach = onMap(boards, hexesWhere('33', { numbered: [3, 3] }));
export const AP6: ScenarioDef = {
  ...card(6, 'Savannah Rain', 'Bill Sisler', 'Gela, Sicily', '11 July 1943', 7, 8),
  service: { theatre: 'mediterranean' },
  boards,
  firstSide: 'it',
  initialControl: [{ side: 'am', hexes: onMap(boards, hexesWhere('43', { numbered: [0, 5] })) }],
  sides: [
    { side: 'am', nationality: 'am', name: 'American', setupFirst: true, elr: 5, san: 4 },
    { side: 'it', nationality: 'it', name: 'Axis', elr: 3, san: 3 },
  ],
  forces: [
    {
      id: 'am',
      side: 'am',
      group: '1st Ranger Battalion',
      units: [
        unit('am.667', 2, 'am.MMG'),
        unit('am.667', 1, 'am.MTR'),
        unit('am.667', 3, 'am.BAZ43'),
        unit('am.667', 3),
        unit('am.747.ae', 1, 'am.FT'),
        unit('am.747.ae', 1, 'am.DC'),
        unit('am.747.ae', 2),
        unit('am.347h', 2),
        unit('am.227c', 3, 'it.AR75s_n8'),
        unit('am.L91', 2),
        unit('am.L81'),
        unit('am.L80'),
        unit('am.sfcp', 1, 'am.sfcpRadio'),
      ],
      setup: area(
        onMap(
          boards,
          ['10', '33'].flatMap((b) => hexesWhere(b, {})),
        ),
        'Set up on boards 10 and 33.',
      ),
    },
    {
      id: 'artillery',
      side: 'am',
      group: 'American artillery',
      units: [unit('am.227c', 1, 'am.AR105'), unit('am.ton212')],
      setup: enter(4, 'W', 'Enter from the west on board 10 or 33.', west),
    },
    {
      id: 'armor',
      side: 'am',
      group: 'American armor',
      units: [unit('am.M4', 2)],
      setup: enter(6, 'W', 'Enter from the west on board 10 or 33.', west),
    },
    {
      id: 'it',
      side: 'it',
      group: 'Livorno Division',
      units: [
        unit('it.447', 2, 'it.HMG'),
        unit('it.447', 1, 'it.MMG'),
        unit('it.447', 4, 'it.LMG'),
        unit('it.447', 2, 'it.MTR'),
        unit('it.447'),
        unit('it.346', 20),
        unit('it.136h', 2),
        unit('it.L91'),
        unit('it.L81'),
        unit('it.L80'),
        unit('it.L70', 2),
      ],
      setup: area(onMap(boards, hexesWhere('43', { numbered: [6, 10] })), 'Set up on board 43 in hexes numbered 6 or higher.'),
    },
    {
      id: 'ge',
      side: 'it',
      group: 'Schwere Panzer Abteilung 504 and Hermann Göring Division',
      armorLeaders: ['ge.al91'],
      units: [unit('ge.pzvie', 4), unit('ge.pziiin', 2)],
      setup: enter(3, 'N', 'Enter along the north edge.'),
    },
  ],
  victoryText:
    'The Axis must outscore the Americans at game end. Each controlled building Location is worth one. Add the CVP value of eligible Axis units in board 33 hexes numbered 8 or higher with LOS to a beach hex.',
  victory: [
    {
      kind: 'vpTally',
      side: 'it',
      vp: 1,
      sources: [
        { kind: 'buildingLocations', side: 'it', vp: 1, label: 'Axis building Locations' },
        { kind: 'buildingLocations', side: 'am', vp: -1, label: 'American building Locations' },
        { kind: 'beachObservers', hexes: coastal, beach, label: 'Axis units overlooking the beach' },
      ],
    },
  ],
  ssr: [
    dry,
    kindlingNA,
    { module: 'shallow-ocean', part: true },
    {
      module: 'redraw-terrain',
      params: { overlays: 'gela', terrain: { woods: 'brush', orchard: 'olive', grain: 'open', 'building-wood': 'building-stone' } },
      text: 'Woods are brush. Orchards are olive groves. Remove grain and treat all buildings as stone. X8, X14, X17 and X18 add buildings on board 10. Be4–6 and OC1–3 leave slightly sloped hard sand in row 3 of board 33, with shallow ocean seaward.',
    },
    {
      module: 'oba',
      params: {
        batteries: [
          {
            id: 'savannah',
            side: 'am',
            caliber: 150,
            ammo: 'normal',
            radio: 'am.sfcpRadio',
            naval: { targets, opening, origins, observer: 'am.sfcp' },
            wp: true,
            smoke: false,
          },
        ],
      },
      text: 'The cruiser Savannah provides 150+mm naval support on whole hexes of board 43 with HE and WP. The shore party secretly records an opening FFE:2 in a hex numbered 4 or lower before Axis setup.',
    },
    {
      module: 'setup-rule',
      params: { poleCharges: ['am.667', 'am.347h'] },
      text: 'Ranger 6-6-7 and 3-4-7 units may use ATMM as pole charges for a −1 DRM in close combat.',
    },
    integrity({ am: 215, it: 184 }),
  ],
  balance: [
    {
      side: 'am',
      text: 'Add a 6-6-7 and an MMG.',
      changes: [
        { op: 'addUnits', force: 'am', def: 'am.667', count: 1 },
        { op: 'addUnits', force: 'am', def: 'am.MMG', count: 1 },
      ],
    },
    { side: 'it', text: 'Bring the German armor on a turn early.', changes: [{ op: 'setEntryTurn', force: 'ge', turn: 2 }] },
  ],
};
