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
  NORTH_LEFT,
} from './common';
import { BUILDING_LEVELS } from '../../buildingLevels';
const boards = [sheet(20, '0,0', 180), sheet(22, '0,1'), sheet(18, '0,2')];
const map = cardMap(boards, NORTH_LEFT);
const objectives = boards.flatMap((b) =>
  Object.entries(BUILDING_LEVELS[b.board]!)
    .filter(([, v]) => v.kind === 'multi')
    .map(([id]) => id),
);
const north = map.edge('N').filter((h) => !h.startsWith('20'));
const flak = rows(18, 'Q', 'GG');
export const PP5: ScenarioDef = {
  ...card(5, 'Today We Take Hyeres', 21, 7, boards, br, ge, 4, 2, 2, 5, 'Hyères'),
  compass: NORTH_LEFT,
  forces: [
    force(
      'guns',
      ge,
      'Flak Platoon 918',
      {
        ...area(onMap(boards, flak), 'Board 18 on or south of Q, including the seam.'),
        maxMmcPerHex: 1,
      },
      [u('ge.228c', 3, 'ge.AA88L')],
    ),
    force(
      'irregular',
      ge,
      '13th Company',
      {
        ...area(
          onMap(boards, [...flak, ...rows(22, 'Q', 'GG')]),
          'On or south of Q on boards 18 and 22.',
        ),
        maxMmcPerHex: 1,
      },
      [u('ge.468', 2, 'ge.HMG'), u('ge.467', 1, 'ge.PSK'), u('ge.467'), u('ge.L81')],
      12,
    ),
    force(
      'town',
      ge,
      '4th Battalion',
      { ...area(onMap(boards, rows(20, 'A', 'Q')), 'On or south of 20Q.'), maxMmcPerHex: 1 },
      [
        u('ge.467', 1, 'ge.HMG'),
        u('ge.467', 1, 'ge.MMG'),
        u('ge.447', 3, 'ge.LMG'),
        u('ge.447', 1, 'ge.PSK'),
        u('ge.447', 8),
        u('ge.228c', 2, 'ge.MTR81s'),
        u('ge.228c', 3, 'ge.AA20L6'),
        u('ge.L81', 2),
        u('ge.L70', 2),
      ],
      18,
    ),
    force(
      'rifles',
      br,
      '21st March Battalion',
      area(
        onMap(boards, rows(20, 'R', 'GG')).filter(
          (h) => !map.hex(h)!.features.some((f) => f.startsWith('road:')),
        ),
        'Non-road hexes on or north of 20R.',
      ),
      [
        u('br.458', 8, 'br.LMGf'),
        u('br.458', 4, 'am.MMG'),
        u('br.458', 4, 'am.MTR'),
        u('br.457', 2, 'br.PIAT'),
        u('br.457', 6),
        u('br.L92'),
        u('br.L81', 2),
        u('br.L80', 4),
      ],
    ),
    force(
      'vehicles',
      br,
      'Armored group',
      enter(1, 'N', 'North edge of boards 18 and 22 on turn 1.', north),
      [u('br.M5A1', 4), u('br.M10GMC', 4), u('br.M3A1SC', 4), u('br.228c', 4)],
      0,
      ['br.al91', 'br.al81'],
    ),
  ],
  victoryText:
    'Germany wins immediately by inflicting 65 CVP or exiting 30 VP west. Each captured German gun adds three to the exit target and each immobilized, recalled or eliminated French AFV subtracts one. Otherwise Germany needs two multi-story buildings at game end.',
  victory: [
    { kind: 'exitVp', edge: 'W', vp: 30, side: ge, immediate: true, gunAndAfvAdjustment: true },
    { kind: 'eliminateCvp', cvp: 65, side: ge, immediate: true },
    {
      kind: 'controlBuildings',
      side: ge,
      buildings: objectives,
      atLeast: 2,
      buildingsLabel: 'multi-story buildings',
    },
  ],
  ssr: [
    terrain(
      5,
      stone,
      'Buildings are stone and roads are paved. Additional woods cover parts of board 18.',
    ),
    rule(
      'hidden-units',
      { side: ge, quota: 2 },
      'One German MMC per setup hex. Up to two squad equivalents may hide with their leaders and weapons.',
    ),
    rule(
      'starting-passengers',
      { side: br, passengers: { 'br.M3A1SC': 'br.228c' }, additional: true },
      'Each scout car carries a 2-2-8 infantry crew.',
    ),
    rule(
      'transport-restrictions',
      { side: br, noAbandon: true, except: ['br.M3A1SC'] },
      'Only scout car crews may voluntarily abandon their vehicles.',
    ),
    rule('mortar-wp', { side: br }, 'Use the 1945 WP allowance for French 60 mm mortars.'),
    rule(
      'aa-fire-lane',
      { side: ge },
      'German AA guns can lay fire lanes with IFE without cowering, provided they did not change covered arc to fire.',
    ),
    rule(
      'preserve-weapons',
      { side: ge, until: 3 },
      'No voluntary German weapon destruction or malfunction before turn 3.',
    ),
  ],
  balance: [
    {
      side: ge,
      text: 'Fortify up to two building locations without tunnels.',
      changes: [
        {
          op: 'addSsr',
          module: 'fortified-buildings',
          params: { side: ge, count: 2, within: 'setup' },
        },
      ],
    },
    {
      side: br,
      text: 'Give 4-5-8s a smoke exponent of four.',
      changes: [{ op: 'addSsr', module: 'smoke-exponent', params: { def: 'br.458', add: 2 } }],
    },
  ],
};
