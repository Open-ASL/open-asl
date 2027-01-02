import type { ScenarioDef } from '@asl/rules';
import { wholeHexes } from '../classic/common';
import { hexesWhere } from '../areas';
import { area, card, dry, elite, integrity, kindlingNA, onMap, unit } from './common';

const boards: ScenarioDef['boards'] = [
  { board: '18', position: '0,0', rotation: 180 },
  { board: '43', position: '0,1' },
  { board: '42', position: '0,2' },
];
const south = onMap(boards, hexesWhere('42', {}));
const line = onMap(boards, hexesWhere('42', { numbered: [0, 6] }));
export const AP2: ScenarioDef = {
  ...card(2, 'Storm of Steel', 'Bill Sisler', 'Near Maloarkhangelsk, Russia', '5 July 1943', 7, 10.5),
  service: { theatre: 'eastern-front' },
  boards,
  firstSide: 'ge',
  sides: [
    { side: 'ru', nationality: 'ru', name: 'Russian', setupFirst: true, elr: 3, san: 4 },
    { side: 'ge', nationality: 'ge', name: 'German', elr: 4, san: 3 },
  ],
  forces: [
    {
      id: 'outposts',
      side: 'ru',
      group: 'Forward positions',
      units: [unit('ru.328h', 1, 'ru.ATR'), unit('ru.328h', 3, 'ru.DC'), unit('ru.328h', 2), unit('ru.L70'), unit('ru.hero')],
      setup: {
        ...area(
          onMap(boards, hexesWhere('43', { numbered: [7, 10] })),
          'Set up entrenched on board 43 in hexes numbered 7 or higher. MMC must be separated.',
          [{ kind: 'notAdjacentMmc' }],
        ),
        maxMmcPerHex: 1,
      },
    },
    {
      id: 'ru',
      side: 'ru',
      group: 'Main line of resistance',
      units: [
        unit('ru.458', 1, 'ru.HMG50'),
        unit('ru.458', 1, 'ru.HMG'),
        unit('ru.458', 2, 'ru.LMG'),
        unit('ru.447', 10),
        unit('ru.228c', 2, 'ru.AT57LL'),
        unit('ru.228c', 2, 'ru.AT45LL'),
        unit('ru.L91'),
        unit('ru.L81'),
        unit('ru.L80'),
      ],
      setup: area(south, 'Set up on board 42.'),
    },
    {
      id: 'ge',
      side: 'ge',
      group: 'Infanterie Division 216 and Panzerjäger Abteilung 654',
      units: [
        unit('ge.838.ae', 1, 'ge.FT'),
        unit('ge.838.ae', 3, 'ge.DC'),
        unit('ge.838.ae'),
        unit('ge.468', 1, 'ge.HMG'),
        unit('ge.468', 2, 'ge.MMG'),
        unit('ge.468'),
        unit('ge.467', 3, 'ge.LMG'),
        unit('ge.467', 7),
        unit('ge.L91', 2),
        unit('ge.L81'),
        unit('ge.L80', 2),
        unit('ge.biv', 4),
        unit('ge.pzjg', 4),
        unit('ge.stuh42l', 2),
        unit('ge.stgiiig', 2),
      ],
      setup: area(onMap(boards, hexesWhere('18', {})), 'Set up on board 18.'),
    },
  ],
  victoryText: 'Germany wins immediately with 75 combined CVP and exit VP. Exit south off board 42. Prisoners count once.',
  victory: [{ kind: 'exitVp', side: 'ge', edge: 'S', vp: 75, casualties: 'enemy', singlePrisoners: true, immediate: true }],
  ssr: [
    dry,
    kindlingNA,
    {
      module: 'fortifications',
      params: {
        side: 'ru',
        within: south,
        open: true,
        entrenchedForce: 'outposts',
        fixedMines: { hexes: onMap(boards, hexesWhere('43', { numbered: [2, 3] })), ap: 6, at: 1 },
        withinByKind: { ditch: line, mines: line },
        trenches: 10,
        ditch: 6,
        pillboxes: [{ capacity: 1, ca: 3, nca: 5 }],
        mines: { factors: 24, at: true, minAt: 2 },
      },
      text: 'Place the ditch and allotted mines in hexes numbered 6 or lower on board 42. Place exchanged AT factors at least two to a hex.',
    },
    {
      module: 'hidden-units',
      params: { side: 'ru', forces: ['outposts'], optional: true, inConcealmentTerrain: true },
      text: 'The outposts may hide in Concealment Terrain. G.2 and G.4 apply there to HIP loss.',
    },
    {
      module: 'special-status',
      params: { side: 'ge', defs: ['ge.838.ae', 'ge.338h.ae'], status: ['sapper'] },
      text: 'German 8-3-8 and 3-3-8 assault engineers are Sappers.',
    },
    { module: 'molotov', params: { side: 'ru' }, text: 'Russian Personnel have MOL capability.' },
    elite('ru', 'ru.AT57LL', 'ru.AT45LL'),
    {
      module: 'setup-rule',
      text: 'Every 43 hex numbered 2 or 3 contains a Known 6 AP and 1 AT minefield. B-IV vehicles may detonate to clear mines there with a −4 clearance DRM.',
    },
    {
      module: 'forward-defense',
      params: {
        side: 'ru',
        outposts: 'outposts',
        hipBoard: '43',
        forward: wholeHexes('43'),
        release: wholeHexes('42'),
        zones: { outposts: onMap(boards, hexesWhere('43', {})), ru: south },
      },
      text: 'Russian units stay on their setup boards except to rout until a Good Order German unit enters a whole hex of board 42. The outposts are Stealthy and get −1 on PAATC in whole board 43 hexes.',
    },
    integrity({ ru: 168, ge: 232 }),
  ],
  balance: [
    { side: 'ru', text: 'Add two A-T Ditch counters.', changes: [{ op: 'patchSsr', index: 2, params: { ditch: 8 } }] },
    { side: 'ge', text: 'Add a PzKpfw IIIN.', changes: [{ op: 'addUnits', force: 'ge', def: 'ge.pziiin', count: 1 }] },
  ],
};
