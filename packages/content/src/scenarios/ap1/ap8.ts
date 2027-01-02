import type { ScenarioDef } from '@asl/rules';
import { hexesWhere, hexesWithin } from '../areas';
import { NORTH_LEFT } from '../classic/common';
import { area, card, dry, enter, kindlingNA, unit } from './common';

export const AP8: ScenarioDef = {
  ...card(8, 'A Bloody Harvest', 'Kevin Meyer', 'Pabianice District, Poland', '7 September 1939', 9, 7),
  service: { theatre: 'eastern-front', armies: { al: 'polish' } },
  boards: [{ board: '43', position: '0,0' }],
  compass: NORTH_LEFT,
  firstSide: 'ge',
  sides: [
    { side: 'al', nationality: 'al', minorNation: 'polish', name: 'Polish', setupFirst: true, san: 5, elr: 3 },
    { side: 'ge', nationality: 'ge', name: 'German', san: 3, elr: 3 },
  ],
  forces: [
    {
      id: 'pl',
      side: 'al',
      group: '2nd Infantry Division, Army Lodz',
      units: [unit('al.457.po', 1, 'al.MMG'), unit('al.457.po', 8), unit('al.L81'), unit('al.L80')],
      setup: area(hexesWhere('43', { rows: ['A', 'Y'] }), 'Set up on or north of Y with at least three MMC south of V.', [
        {
          kind: 'minWithin',
          anchors: ['43X5'],
          range: 0,
          area: { label: 'south of V', hexes: hexesWhere('43', { rows: ['W', 'Y'] }) },
          mmc: 3,
        },
      ]),
    },
    {
      id: 'ge',
      side: 'ge',
      group: 'Leibstandarte',
      units: [unit('ge.468', 1, 'ge.MMG'), unit('ge.468', 3, 'ge.LMG'), unit('ge.468', 8), unit('ge.L92'), unit('ge.L81'), unit('ge.L80')],
      setup: enter(1, 'S', 'Enter from the south.'),
    },
  ],
  victoryText: 'At game end the Germans win if no Good Order Polish MMC remains within two hexes of 43N8.',
  victory: [
    { kind: 'noGoodOrderEnemyIn', side: 'ge', hexes: hexesWithin('43', '43N8', 2), hexesLabel: 'within 2 hexes of 43N8', mmcOnly: true },
  ],
  ssr: [
    dry,
    kindlingNA,
    { module: 'setup-rule', text: 'Use ordinary German counters and rules for the Leibstandarte.' },
    {
      module: 'assault-fire',
      params: { side: 'al', defs: ['al.457.po', 'al.458.po'] },
      text: 'Polish first-line and elite squads have Assault Fire.',
    },
    { module: 'fortifications', params: { side: 'al', trenches: 4 }, part: true },
  ],
  balance: [
    {
      side: 'al',
      text: 'Replace the Polish MMG with a HMG.',
      changes: [{ op: 'swapUnits', force: 'pl', from: 'al.MMG', to: 'al.HMG', count: 1 }],
    },
    { side: 'ge', text: 'Play eight turns.', changes: [{ op: 'setTurns', turns: 8, halfFinalTurn: false }] },
  ],
};
