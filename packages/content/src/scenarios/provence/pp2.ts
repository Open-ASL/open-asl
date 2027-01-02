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
  vines,
  rows,
  onMap,
  hexesWhere,
  NORTH_LEFT,
  buildings,
  swap,
} from './common';
import { parseHex } from '../areas';
const boards = [
  sheet(13, '0,0', 180, ['A', 'P']),
  sheet(15, '0,1', 180, ['A', 'P']),
  sheet(12, '1,0', undefined, ['A', 'P']),
  sheet(3, '1,1', 180, ['R', 'GG']),
];
const map = cardMap(boards, NORTH_LEFT);
const village = onMap(boards, rows(3, 'R', 'GG'));
const main = onMap(boards, hexesWhere('3', { rows: ['Y', 'GG'], elevation: 0 }));
const bridge = [...map.hexes()].filter((h) => map.distance(h.id, '12E9') <= 2).map((h) => h.id);
const west = onMap(
  boards,
  rows(15, 'A', 'P').concat(
    rows(13, 'A', 'P').filter((id) => {
      const { col, n } = parseHex(id)!;
      return n < [3, 3, 3, 3, 4, 4, 5, 5, 6, 5, 6, 6, 6, 6, 6, 4][col - 1]!;
    }),
  ),
);
const entry = map.edge('E').filter((id) => id.startsWith('12') && parseHex(id)!.col >= 9);
const heavy = onMap(boards, hexesWhere('15', { rows: ['A', 'L'], elevation: 0 }));
export const PP2: ScenarioDef = {
  ...card(2, 'Supply Detail', 20, 7.5, boards, ge, ge, 4, 3, 3, 4, 'Dardennes–Les Moulins'),
  compass: NORTH_LEFT,
  forces: [
    force('village', br, '2nd and 3rd Sections', area(main, 'Level 0 on or north of 3Y.'), [
      u('br.457', 1, 'am.MMG'),
      u('br.457', 2, 'am.BAZ44'),
      u('br.457'),
      u('br.447', 4),
      u('br.228c', 1, 'am.MTR'),
      u('br.L91'),
      u('br.L80'),
      u('br.L70'),
    ]),
    force(
      'west',
      br,
      '1st Section',
      area(west, 'West of the stream on boards 13 and 15.'),
      [u('br.458', 2, 'br.LMG'), u('br.457', 2), u('br.L81')],
      6,
    ),
    force('ffi', br, 'Bartolli group', area(bridge, 'Within two hexes of the bridge at 12E9.'), [
      u('pa.337', 1, 'br.LMGf'),
      u('pa.337', 2),
      u('pa.L91'),
    ]),
    force('support', br, 'Heavy weapons company', area(heavy, 'Level 0 on or south of 15L.'), [
      u('br.228c', 2, 'am.HMG50'),
      u('br.228c', 2, 'am.MTR81s'),
    ]),
    force('artillery', br, '5th Battery', area(['15N4', '15N5'], '15N4 or 15N5.'), [
      u('br.228c', 1, 'am.AR105'),
    ]),
    force(
      'garrison',
      ge,
      'Grenadier Regiment 918',
      area(onMap(boards, rows(3, 'R', 'X')), 'On or south of 3X.'),
      [
        u('ge.467', 2, 'ge.LMG'),
        u('ge.247h', 1, 'ge.MTR'),
        u('ge.447', 2),
        u('ge.L81'),
        u('ge.L70'),
      ],
      12,
    ),
    force('post', ge, '1st Pioneer Company', area(['3CC2'], 'In the building on 3CC2.'), [
      u('ge.548.ae', 1, 'ge.MMG'),
      u('ge.548.ae'),
      u('ge.L92'),
    ]),
    force(
      'supply',
      ge,
      '2nd Pioneer Company',
      {
        ...enter(1, 'E', 'Enter any portion from turn 1 between 12I1 and 12P0.', entry),
        orLater: true,
      },
      [
        u('ge.548.ae', 2, 'ge.LMG'),
        u('ge.548.ae', 2, 'ge.DC'),
        u('ge.548.ae', 2),
        u('ge.L81'),
        u('ge.L80'),
        u('fr.h39', 3),
      ],
    ),
  ],
  victoryText:
    'At game end Germany needs 2½ unbroken squad equivalents on board 3 and control of six buildings there. Clearing the bridge charge raises the requirement to eight. Destroying the bridge reduces it to four.',
  victory: [
    {
      kind: 'all',
      side: ge,
      of: [
        {
          kind: 'squadEquivalentsIn',
          side: ge,
          hexes: village,
          atLeast: 2.5,
          hexesLabel: 'on board 3',
        },
        {
          kind: 'controlBuildings',
          side: ge,
          buildings: buildings(map, village).concat('3CC2'),
          atLeast: 6,
          buildingsLabel: 'board 3',
          bridgeGoal: { hex: '12E9', cleared: 8, destroyed: 4 },
        },
      ],
    },
  ],
  ssr: [
    terrain(
      2,
      { ...vines, brush: 'olive' },
      'All roads are paved, including the road from 12I2 to B5. Use vineyards, olive groves, the pond at 12N9, the stream extension at 13C3 and a level 1 site for the building at 3CC2.',
    ),
    rule(
      'stream',
      { depth: 'deep', bridgesOnly: true },
      'Gullies become deep streams. All streams are deep and AFV may cross only by bridge.',
    ),
    rule(
      'atmm-allies',
      { side: br, nationality: br },
      'Free French may check for ATMM with an extra +1, a −2 attack modifier on success and a desperation penalty using the colored attack die.',
    ),
    rule(
      'ammo-shortage',
      { side: ge, forces: ['post', 'garrison'], resupplyBoard: '3' },
      'The garrison and command post have ammunition shortage until ending a player turn with a stopped Good Order AFV. Good Order Germans resupplied on board 3 repair their weapons and become fanatic.',
    ),
    rule(
      'refitted-tanks',
      {},
      'The German assault engineers have three radio-equipped H39s with no captured-use penalty.',
    ),
    rule(
      'bridge-charge',
      { hex: '12E9', side: ge },
      'The bridge has a German Set DC. Recover the detonator before use. Clearance secures the bridge. No additional charges may be set.',
    ),
    rule('fortifications', {
      side: br,
      foxholes: 5,
      foxholeAreas: [
        { hexes: west, count: 3 },
        { hexes: heavy, count: 2 },
      ],
      within: [...new Set([...west, ...heavy])],
    }),
  ],
  balance: [
    {
      side: ge,
      text: 'Remove one .50-caliber HMG.',
      changes: [{ op: 'removeSw', force: 'support', sw: 'am.HMG50', count: 1 }],
    },
    swap(br, 'village', 'br.L91', 'br.L92', 'Replace the village 9-1 with a 9-2.'),
  ],
};
