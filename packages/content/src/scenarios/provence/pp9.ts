import type { ScenarioDef } from '@asl/rules';
import {
  br,
  ge,
  u,
  card,
  force,
  area,
  enter,
  cardMap,
  sheet,
  rule,
  terrain,
  stone,
  hexesWhere,
  buildings,
  swap,
} from './common';
import { parseHex } from '../areas';
const boards = [sheet(21)];
const map = cardMap(boards);
const runway = hexesWhere('21', { terrain: 'graveyard' });
const near = (r: number) =>
  [...map.hexes()].filter((h) => runway.some((k) => map.distance(h.id, k) <= r)).map((h) => h.id);
const objectives = buildings(map, near(3));
const german = [
  ...new Set([
    ...map.edge('E'),
    ...map.edge('W').filter((h) => parseHex(h)!.n <= 9),
    ...map.edge('S').filter((h) => parseHex(h)!.col >= 18),
  ]),
];
export const PP9: ScenarioDef = {
  ...card(9, 'Night Hodgepodge', 23, 8, boards, ge, br, 4, 0, 2, 0),
  forces: [
    force(
      'patrol',
      br,
      'Shock battalion patrol',
      area(hexesWhere('21', {}), 'Place the 9-2, a squad and LMG together, hidden.'),
      [u('br.648', 1, 'br.LMGf'), u('br.L92')],
    ),
    force(
      'deck',
      br,
      'Scattered commandos',
      { ...enter(1, 'N', 'Assign the remaining units to the selected suit.'), provisional: 'ssr' },
      [u('br.648', 3, 'br.LMGf'), u('br.648', 10), u('br.L81'), u('br.L80', 2), u('br.L70')],
    ),
    force(
      'ffi',
      br,
      'Reinhardt group',
      { ...enter(1, 'N,E,S,W', 'From turn 1 on a single chosen edge.'), orLater: true },
      [u('pa.127h', 3), u('pa.L81')],
    ),
    force(
      'germans',
      ge,
      'MKA 28 and supporting Flak',
      {
        ...enter(
          1,
          'E,W,S',
          'Turns 1 and 2 on the east, west through number 9, or south from R eastward.',
          german,
        ),
        orLater: true,
      },
      [
        u('ge.447', 4, 'ge.LMG'),
        u('ge.447', 8),
        u('ge.L91'),
        u('ge.L81', 2),
        u('ge.L70', 2),
        u('ge.lkw2cm', 2),
      ],
    ),
  ],
  victoryText:
    'The Free French need every building within three hexes of the esplanade and no unbroken German MMC within two hexes of it at game end.',
  victory: [
    {
      kind: 'all',
      side: br,
      of: [
        {
          kind: 'controlBuildings',
          side: br,
          buildings: objectives,
          atLeast: objectives.length,
          buildingsLabel: 'within three hexes of the esplanade',
        },
        {
          kind: 'noGoodOrderEnemyIn',
          side: br,
          mmcOnly: true,
          unbroken: true,
          hexes: near(2),
          hexesLabel: 'hexes within two hexes of the esplanade',
        },
      ],
    },
  ],
  ssr: [
    terrain(
      9,
      { ...stone, graveyard: 'runway' },
      'Stone buildings surround the esplanade. Treat the cemetery as runway and keep its walls.',
    ),
    rule(
      'night',
      {
        baseNvr: 3,
        cloud: 'none',
        moon: 'none',
        attacker: ge,
        majority: { ge: 'normal', br: 'normal' },
        starshellDrm: { ge: 2, br: 3, pa: 2 },
      },
      'Clear moonless night, initial NVR 3. Normal majority types. Germans attack. Add two to starshell checks, three for the Free French.',
    ),
    rule('hidden-units', { side: br, forces: ['patrol'] }),
    rule(
      'activation-deck',
      { side: br, patrol: 'patrol', force: 'deck', cards: 52 },
      'Choose a suit and assign one squad or two half-squads to each rank with leaders and weapons as desired. Alternate placing one marker per building, French first. Known-unit LOS or adjacency draws a card. Matching groups enter hidden and need freedom of movement.',
    ),
    rule('entry-stretch', {
      side: br,
      forces: ['ffi'],
      options: ['N', 'E', 'S', 'W'].map((label) => ({ label, hexes: map.edge(label) })),
      when: 'entry',
    }),
    rule('last-entry', { force: 'germans', turn: 2 }),
    rule(
      'ammo-shortage',
      { side: br, nationality: br },
      'The Free French have ammunition shortage.',
    ),
    rule(
      'allied-contingents',
      { side: br, groups: [['ffi']], partisanNight: true },
      'Partisans treat French leaders as allies. They pay one MF in woods, brush and ground-floor buildings, with no night surcharge or straying. A free ally in the same location permits a movement freedom roll.',
    ),
    rule('no-quarter', { side: ge }, 'The Germans have declared No Quarter.'),
  ],
  balance: [
    swap(br, 'germans', 'ge.447', 'ge.436', 'Replace three German 4-4-7s with 4-3-6s.', 3),
    {
      side: ge,
      text: 'Remove the Free French 8-1.',
      changes: [{ op: 'removeUnits', force: 'deck', def: 'br.L81', count: 1 }],
    },
  ],
};
