import type { ScenarioDef } from '@asl/rules';
import {
  br,
  ge,
  card,
  force,
  u,
  sheet,
  enter,
  area,
  NORTH_LEFT,
  rule,
  terrain,
  engineers,
  cardMap,
  swap,
  hexesWhere,
} from './common';
import { parseHex } from '../areas';

const boards = [sheet(2, '0,0', undefined, ['A', 'V'])];
const map = cardMap(boards, NORTH_LEFT);
const all = [...map.hexes()].map((h) => h.id);
const summit = hexesWhere('2', { rows: ['A', 'V'], elevation: 3 });
const entry = [
  ...new Set([...map.edge('N'), ...map.edge('E').filter((h) => parseHex(h)!.col <= 17)]),
];
const reserves = [
  ...new Set([
    ...map.edge('W').filter((h) => parseHex(h)!.col >= 7),
    ...map.edge('S').filter((h) => parseHex(h)!.n >= 6),
  ]),
];
const mines = all.filter((h) => !entry.includes(h) && (map.hex(h)!.elevation ?? 0) < 2);
export const PP8: ScenarioDef = {
  ...card(
    8,
    'A Little Bit Closer to Heaven',
    22,
    5.5,
    boards,
    br,
    ge,
    4,
    3,
    3,
    5,
    'Northeast of Toulon',
  ),
  compass: NORTH_LEFT,
  forces: [
    force(
      'hill',
      ge,
      'Grenadier Regiment 918',
      area(all, 'Anywhere on the playing area.'),
      [
        u('ge.467', 1, 'ge.MMG'),
        u('ge.467', 2, 'ge.LMG'),
        u('ge.447', 1, 'ge.MTR'),
        u('ge.447', 1, 'ge.PSK'),
        u('ge.447'),
        u('ge.L81'),
        u('ge.L70'),
        u('ge.228c', 1, 'ge.AT50L'),
      ],
      12,
    ),
    force(
      'reserve',
      ge,
      'Grenadier Regiment 917',
      enter(3, 'W,S', 'Turn 3 from G10 through V6.', reserves),
      [
        u('ge.467', 2, 'ge.MMG'),
        u('ge.467', 4, 'ge.LMG'),
        u('ge.467', 2, 'ge.PSK'),
        u('ge.447', 1, 'ge.MTR'),
        u('ge.447', 3),
        u('ge.L91'),
        u('ge.L81'),
        u('ge.L70'),
      ],
    ),
    force('rifles', br, '7th Company', enter(1, 'N,E', 'Turn 1 from A10 through Q1.', entry), [
      u('br.458', 4, 'br.LMG'),
      u('br.458', 1, 'am.MMG'),
      u('br.458', 1, 'am.MTR'),
      u('br.458', 6),
      u('br.L91'),
      u('br.L81'),
      u('br.L80'),
    ]),
    force(
      'tanks',
      br,
      'Light tank platoon',
      enter(2, 'N,E', 'Turn 2 from A10 through Q1.', entry),
      [u('br.M5A1', 4)],
      0,
      ['br.al102'],
    ),
    force(
      'support',
      br,
      '11th Support Company',
      enter(2, 'N,E', 'Turn 2 from A10 through Q1.', entry),
      [
        u('br.648.ae', 2, 'am.MMG'),
        u('br.648.ae', 2, 'br.LMG'),
        u('br.648.ae', 1, 'br.FT'),
        u('br.648.ae', 1, 'br.DC'),
        u('br.L92'),
        u('br.L80'),
      ],
    ),
  ],
  victoryText: 'At game end the Free French must control every level 3 hex.',
  victory: [
    {
      kind: 'controlHexes',
      side: br,
      hexes: summit,
      atLeast: summit.length,
      hexesLabel: 'level 3 hexes',
    },
  ],
  ssr: [
    terrain(8, {}, ''),
    rule(
      'fortifications',
      { side: ge, trenches: 12, mines: { factors: 48 }, withinByKind: { mines } },
      'Place 12 trenches and 48 AP mine factors. No mines above level 1 or on the French entry perimeter. No AT conversion.',
    ),
    rule(
      'open-dummies',
      { side: ge },
      'German concealment counters may start outside concealment terrain.',
    ),
    engineers,
    rule(
      'armor-command',
      { side: br, def: 'br.M5A1', leader: 'br.al102', as: 'br.al91' },
      'While the 10-2 tank commander is exposed, other M5A1s with LOS to him receive 9-1 armor leadership.',
    ),
  ],
  balance: [
    swap(ge, 'hill', 'ge.L70', 'ge.L91', 'Replace the initial 7-0 with a 9-1.'),
    {
      side: br,
      text: 'Limit AP mines to 36 factors.',
      changes: [{ op: 'patchSsr', index: 1, params: { mines: { factors: 36 } } }],
    },
  ],
};
