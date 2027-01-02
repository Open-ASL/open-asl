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
  rows,
  onMap,
  hexesWhere,
  hexesWithin,
  buildings,
} from './common';
import { provenceBoards } from './terrain';

const boards = [sheet(19), sheet(17, '0,1', 180)];
const rear = onMap(boards, hexesWhere('19', { rows: ['A', 'R'], numbered: [7, 10] }));
const initial = onMap(boards, rows(17, 'P', 'GG').concat(rear));
const staging = area(onMap(boards, rows(17, 'A', 'I')), 'Board 17 from row I eastward.');
const ambush = onMap(
  boards,
  hexesWhere('17', { rows: ['A', 'N'], terrain: 'woods' }).concat(
    provenceBoards
      .pp1!['17']!.woods!.split(' ')
      .filter((k) => !k.startsWith('O'))
      .map((k) => '17' + k),
  ),
);
const map = cardMap(boards);
const targets = buildings(
  map,
  hexesWithin('17', '17R4', 3).filter(
    (h) =>
      ![
        ...provenceBoards.pp1!['17']!.woods!.split(' '),
        ...provenceBoards.pp1!['17']!.clear!.split(' '),
      ].includes(h.slice(2)),
  ),
);
export const PP1: ScenarioDef = {
  ...card(1, 'Cut the Road to Marseille', 19, 6, boards, br, ge, 3, 2, 3, 4),
  forces: [
    force(
      'defenders',
      ge,
      'Grenadier Regiment 934',
      {
        ...area(
          initial,
          'On or west of 17P or 19R. On board 19 use numbers 7–10. Cover each objective building and post two or more MMC on board 19.',
        ),
        maxMmcPerHex: 1,
        constraints: [
          ...targets.map((id) => ({
            kind: 'minWithin' as const,
            anchors: [id],
            range: 0,
            area: {
              hexes: [...map.hexes()].filter((h) => h.buildingId === id).map((h) => h.id),
              label: 'in building ' + id,
            },
            mmc: 1,
          })),
          {
            kind: 'minWithin',
            anchors: [rear[0]!],
            range: 0,
            area: { hexes: rear, label: 'on board 19' },
            mmc: 2,
          },
        ],
      },
      [
        u('ge.467', 6),
        u('ge.447', 6),
        u('ge.228c', 3),
        u('ge.L91'),
        u('ge.L80'),
        u('ge.L70'),
        u('ge.HMG', 4),
        u('ge.MMG', 2),
        u('ge.MTR81s', 3),
      ],
      24,
    ),
    force('light', br, 'Ponticelli’s light tanks', staging, [u('br.M5A1', 5)], 0, ['br.al81']),
    force('spahis', br, '1st Reconnaissance Platoon', staging, [
      u('br.457', 1, 'am.MMG'),
      u('br.457', 1, 'am.MTR'),
      u('br.447', 1, 'am.BAZ44'),
      u('br.447'),
      u('br.L81'),
      u('br.L70'),
      u('br.127c', 3),
    ]),
    force('halftracks', br, '2nd Reconnaissance Platoon', staging, [
      u('br.457', 1, 'am.BAZ44'),
      u('br.457'),
      u('br.447', 2),
      u('br.L81'),
      u('br.m5', 4),
    ]),
    force(
      'ayral',
      br,
      'Commando Ayral',
      area(ambush, 'Woods east of row O on board 17.'),
      [u('br.648'), u('br.L92'), u('pa.337')],
      7,
    ),
    force(
      'reinforcement',
      br,
      '1st Light Tank Platoon',
      {
        ...enter(4, 'E', 'Turn 4 at 19GG5 with half MP already spent, rounded up.', ['19GG5']),
        mpSpent: 'half',
      },
      [u('br.M5A1', 3)],
      0,
      ['br.al92'],
    ),
  ],
  victoryText:
    'Germany wins immediately after eliminating five Free French AFV, or at game end by retaining control of four buildings within three hexes of 17R4.',
  victory: [
    { kind: 'eliminateCvp', side: ge, cvp: 5, afvCount: true, immediate: true },
    {
      kind: 'controlBuildings',
      side: ge,
      atLeast: 4,
      buildings: targets,
      buildingsLabel: 'within three hexes of 17R4',
    },
  ],
  ssr: [
    terrain(
      1,
      { ...stone, grain: 'open', orchard: 'olive' },
      'Use the printed woods and clearing overlays. Olive groves replace orchards, grain is open ground and all buildings are stone.',
    ),
    rule(
      'garrison',
      { side: ge, buildings: targets, sector: rear, minimum: 2 },
      'One MMC per hex. Each objective building must have an MMC. All German weapons start unpossessed and guns are not emplaced.',
    ),
    rule(
      'no-quarter-na',
      { side: br },
      'Free French may not invoke No Quarter or voluntarily abandon their AFV. Disable the AAMG of two M5 halftracks during setup.',
    ),
    rule('transport-restrictions', { side: br, noAbandon: true, disable: 'br.m5', count: 2 }),
    rule(
      'armor-assignment',
      { leader: 'br.al81', vehicle: 'br.M5A1', recallOnDoubles: true },
      'Recall the tank carrying the 8-1 when its main armament rolls doubles to hit or in a canister attack with ammunition available.',
    ),
    rule(
      'allied-contingents',
      { side: br, groups: [['ayral']], partisanWoods: true, ignorePartisanControl: true },
      'Ayral and the Spahis are allied contingents. Partisans are a separate contingent, pay one MF in woods, cannot combine fire with allies and cannot control buildings.',
    ),
    rule(
      'fanatic',
      { side: br, defs: ['br.648', 'br.338h'], leaderNationality: br },
      'Ayral’s British MMC are fanatic with a Good Order British leader.',
    ),
    rule(
      'sentry-alert',
      { side: ge, release: 3 },
      'German personnel start TI. A known enemy in LOS, an attack on any German or the start of turn 3 ends the restriction. No recovery while TI. Good Order enemy LOS within 16 hexes strips concealment.',
    ),
  ],
  balance: [
    {
      side: ge,
      text: 'Reduce the AFV loss threshold to four.',
      changes: [{ op: 'setVictoryVp', index: 0, vp: 4 }],
    },
    {
      side: br,
      text: 'Raise the AFV loss threshold to six.',
      changes: [{ op: 'setVictoryVp', index: 0, vp: 6 }],
    },
  ],
};
