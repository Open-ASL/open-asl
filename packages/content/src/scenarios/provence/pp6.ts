import type { ScenarioDef } from '@asl/rules';
import {
  br,
  ge,
  u,
  area,
  enter,
  force,
  card,
  sheet,
  cardMap,
  NORTH_LEFT,
  terrain,
  vines,
  rule,
  swap,
  hexesWithin,
  buildings,
  rows,
} from './common';

const boards = [
  sheet(41, '0,0', undefined, ['R', 'GG']),
  sheet(15, '0,1', undefined, ['R', 'GG']),
  sheet(2, '1,0', undefined, ['A', 'P']),
  sheet(3, '1,1', undefined, ['A', 'P']),
];
const initial = hexesWithin('41', '41Z7', 1);
const map = cardMap(boards, NORTH_LEFT);
const objectives = buildings(
  map,
  rows(41, 'X', 'GG').concat(['41V6', '41V7', '41V8', '41W5', '41W9']),
);
export const PP6: ScenarioDef = {
  ...card(
    6,
    'Under a Sky of Lead',
    21,
    7,
    boards,
    ge,
    br,
    4,
    4,
    3,
    6,
    'Northeast of Toulon',
    'Laurent Cunin and Steven Thomas',
  ),
  compass: NORTH_LEFT,
  forces: [
    force('outpost', br, '3rd Section, 10th Company', area(initial, 'In or adjacent to 41Z7.'), [
      u('br.248h', 3),
      u('br.L91'),
    ]),
    force('relief', br, '9th Company', enter(2, 'N', 'Turn 2 at 15R9.', ['15R9']), [
      u('br.457', 3, 'br.LMG'),
      u('br.457', 5),
      u('br.447', 1, 'am.MTR'),
      u('br.447'),
      u('br.L92'),
      u('br.L80', 2),
      u('br.L70'),
    ]),
    force('flak', ge, 'Light Flak Battalion 981', enter(1, 'E', 'Turn 1 through 2I1.', ['2I1']), [
      u('ge.467', 2, 'ge.LMG'),
      u('ge.467', 3),
      u('ge.447', 5),
      u('ge.228c', 2, 'ge.MMG'),
      u('ge.228c', 2),
      u('ge.L81'),
      u('ge.L80', 2),
      u('ge.L70'),
    ]),
  ],
  victoryText:
    'At game end the Free French must control more buildings south of the board 41 stream than the Germans.',
  victory: [
    {
      kind: 'controlBuildings',
      side: br,
      buildings: objectives,
      buildingsLabel: 'buildings south of the stream on board 41',
      atLeast: 1,
      moreThanEnemy: true,
    },
  ],
  ssr: [
    terrain(
      6,
      vines,
      'Use vineyards for grain and olive groves for orchards. The stream is dry. Open ground replaces 2E1 and woods cover 41BB10 and CC10.',
    ),
    rule('stream', { depth: 'dry' }),
    rule('heroic', { side: br, defs: ['br.L91'] }, 'The French 9-1 starts heroic and wounded.'),
    rule('set-up-wounded', { side: br, hexes: initial }),
    rule('occupied-control', {}, 'Buildings start neutral until occupied.'),
    rule(
      'oba',
      {
        batteries: [br, ge].map((side) => ({
          side,
          id: 'harass-' + side,
          caliber: 100,
          sporadic: { fromTurn: 3, targets: ['41FF3', '41BB2', '41BB7', '41X2', '41X7', '41S7'] },
        })),
      },
      'From turn 3 each attacker chooses a target for 100 mm harassing fire. Scatter is automatic. The mission expires at the end of that player turn.',
    ),
    rule('hand-to-hand', {}, 'Either side can declare hand-to-hand combat.'),
  ],
  balance: [
    {
      side: br,
      text: 'Give the relief company an MMG and BAZ 44.',
      changes: [
        { op: 'addSw', force: 'relief', to: 'br.457', sw: 'am.MMG', count: 1 },
        { op: 'addSw', force: 'relief', to: 'br.457', sw: 'am.BAZ44', count: 1 },
      ],
    },
    swap(ge, 'flak', 'ge.L81', 'ge.L92', 'Upgrade the 8-1 to a 9-2.'),
  ],
};
