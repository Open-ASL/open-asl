import type { ScenarioDef, RangeHindranceParams } from '@asl/rules';
import { buildingAt, buildingHexesOf, hexesWhere, hexesWithin } from '../areas';
import { buildMap } from '../../maps';


export const OOTP2_BOARDS: ScenarioDef['boards'] = [
  { board: 'x', position: '0,0', rotation: 180, columns: ['Q', 'GG'] },
  { board: 'y', position: '0,1', columns: ['A', 'Q'] },
];


export const OOTP2_AM_SETUP: string[] = [...hexesWhere('y', { rows: ['A', 'Q']}), ...hexesWhere('x', { rows: ['Q', 'GG'], numbered: [0, 1]} )];
export const OOTP2_GE_SETUP: string[] = ['xCC3', 'xCC4', 'xCC5', 'xCC6', 'xCC7', 'xBB7', 'xAA8'];
export const OOTP2_VC_HEXES: string[] = ['yH3', 'yI2','yI4', 'yI5', 'yI6', 'yJ1', 'yJ3', 'yK2', 'yK4', 'yK6', 'yK8', 'yL3', 'yL7', 'yM4', 'yM6', 'yN5', 'yN6', 'yO6', 'yP1', 'yP5', 'yP6', 'yQ6'];
export const OOTP2_RANGE_BANDS: RangeHindranceParams["bands"] = [ {over: 5, drm: 1}, {over: 11, drm: 2}, ]


export const OOTP_2: ScenarioDef = {
  id: 'ootp2',
  title: 'Ten Minute Break',
  /** The rulebook it plays under; left out, the Starter Kit rules. */
  /** ruleset?: ScenarioRuleset; */
  /** The product the scenario card comes from (a ProductDef id in @asl/content), e.g. 'sk1'. */
  product: 'ootp',
  /** The card's scenario number as printed, e.g. 'S1' or 'A23'. */
  number: 'OotP2',
  /**
   * 'coming-soon' catalogues a scenario whose content the engine cannot play yet (another
   * Starter Kit's counters, boards or rules); `needs` says what, for the lobby. Such a scenario
   * carries its card's facts (title, dateline, designer, sides) but no forces or victory data.
   */
  status: 'playable',
  /** Kept from players until ready: out of the lobby and atlas, refused by the production server (the emulator plays it). */
  /** devOnly: false, */
  /** needs?: string[]; */
  /** `columns` limits the playable hexrows of a board, e.g. ['A', 'V']. */
  /** `rows`: the playable hex numbers when the card cuts a board across ("hexes A-Q numbered ≤ 6"). */
  boards: OOTP2_BOARDS,
  /**
   * Which board-relative side (row 1 = N, column A = W) each scenario direction names, when the
   * card's north arrow is not the boards' own north. Edges in forces / VC use scenario directions.
   */
  compass: { N: 'W', E: 'N', S: 'E', W: 'S' },
  turns: 6,
  halfFinalTurn: false,
  month: 12,
  firstSide: 'am',
  sides: [
    { side: 'am', name: 'American', nationality: 'am', elr: 4 },
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true }
  ],
  forces: [
    { 
      group: 'Elements of Troop C, 18th Cavalry Reconnaissance Squadron, 14th Cavalry Group', 
      side: 'am', 
      id: 'amatstart',
      units: [
        { def: 'am.667', count: 4 },
        { def: 'am.347h', count: 2, withSw: ['am.HMG50']},
        { def: 'am.347h', count: 1, withSw: ['am.MMG']},
        { def: 'am.347h', count: 1 },
        { def: 'am.L91', count: 1 }, 
        { def: 'am.L80', count: 1 },
     ],
      setup: { kind: 'area', description: 'Anywhere on board y and/or on hexes numbered less than or equal to 2 on board x.', hexes: OOTP2_AM_SETUP },
    },
    {
      group: 'Elements of 3rd Fallschirmjager Division',
      side: 'ge',
      units: [
        { def: 'ge.548', count: 10},
        { def: 'ge.548', count: 4, withSw: ['ge.LMG'] },
        { def: 'ge.L81', count: 1 },
        { def: 'ge.L80', count: 1 },
        { def: 'ge.L70', count: 1 },
      ],
      setup: { kind: 'area', description: 'On road hexes on/between hexes xCC3 and xAA8.', hexes: OOTP2_GE_SETUP },
    },
    {
      group: 'Reinforcing elements of 3rd Fallschirmjager Division',
      side: 'ge',
      units: [
        { def: 'ge.548', count: 3},
        { def: 'ge.548', count: 1, withSw: ['ge.MMG'] },
        { def: 'ge.L70', count: 1}
      ],
        setup: { kind: 'enter', turn: 1, edge: 'E', description: 'Enter on Turn 1 along the east edge.'}
    }
  ],
  victory: [ 
    { kind: 'controlHexes', side: 'ge', hexes: OOTP2_VC_HEXES, atLeast: 10, immediate: false, atEndOfTurn: 6, hexesLabel: 'Hexes Controlled'},
    { kind: 'cvpBelow', side: 'ge', cvp: 18 }
  ],
    /**
   * Scenario special rules: module ids (+params) added to the ruleset. The module 'text' is a
   * rule the engine does not enforce, shown to the players as written.
   */
  /**
   * The card's special rules in order, each applied by its module. `part`: a further effect of the rule listed
   * before it (S17 SSR 2: Assault Fire, then no Cower), with no text of its own and no number on the card.
   */
  ssr: [
     { module: 'assault-no-ffmo', params: { side: 'ge'}, text: 'Due to their snow smocks, German infantry may Assault Move in open ground without suffering FFMO.', },
     { module: 'range-hindrance', params: { bands: OOTP2_RANGE_BANDS, label: 'As the engagement occurred in pre-dawn darknes with illumination from searchlights reflecting off low cloud cover, there is a +1 hindrance DRM applied to all fire attacks at six hex range, with an additional +1 DRM at twelve hex range. This DRM does not negate FFMO.', rule: 'SSR2', negatesFfmo: false, }}
  ],
     /** Balance options (one per side); applied before the game starts with `applyBalance`. */
  balance: [
    { side: 'ge', text: 'Germans win if they control at least 8 victory locations.', changes: [ { op: 'setVictoryAtLeast', index: 0, atLeast: 8 }]},
    { side: 'am', text: 'Americans add a 9-1 leader to their at start force', changes: [ { op: 'addUnits', force: 'amatstart', def: 'am.L91', count: 1 }]}
  ],
  designer: 'horsefield',
  credit: 'Scenario concept thanks to Charles B. MacDonald.',
  victoryText: 'The Germans win at game end if they control at least ten stone building hexes on board y on or between hexrows H and Q.',
  /** Where and when the action takes place, as the card's dateline gives them, e.g. "Vierville, France" and "7 June 1944". */
  place: 'Krewinkel, Belgium',
  date: 'December 16th, 1944',
  /** Theatre, campaign, battle and armies, for the service decorations. Every scenario players can play has one. */
  service: { theatre: 'nw-europe', campaign: 'northern-france'},
  /** The card's historical introduction and aftermath. Paragraphs are separated by blank lines. */
  history: "The cavalry troopers garrisoning Krewinkel were awoken early on the morning of December 16th by German artillery. As the shellfire passed over them to the west, their commander, Lt. Ferrens observed Germans approaching in column of march, chatting, whistling and even singing.  He organized his troops and their plentiful automatic weapons scrounged from the cavalry's many vehicles to prepare a proper greeting for the Germans. ",
  aftermath: "Dozens of Germans fell to the initial volley of fire, but many more were coming, and they managed to grab positions in some of the village's buildings.  A fierce firefight erupted in the village, with the Americans gaining the advantage. When the Germans began to withdraw, one of the Germans shouted in English 'Take a ten-minute break, we'll be back!' Lieutenant Ferrens yelled after them “And we'll be waiting for you!”",
  /** photo?: { src: string; caption?: string; credit?: string }; */
  /** Other notes from the card that are not rules: board configuration remarks and the like. */
  notes: ['This scenario is in beta test. No particular balance is claimed. Thank you for testing it!', 'Any game reports are much appreciated. I can be reached through direct message on the OASL discord channel.'],
}

import type { ScenarioDef, RangeHindranceParams } from '@asl/rules';
import { buildingAt, buildingHexesOf, hexesWhere, hexesWithin } from '../areas';
import { buildMap } from '../../maps';


export const OOTP2_BOARDS: ScenarioDef['boards'] = [
  { board: 'x', position: '0,0', rotation: 180, columns: ['Q', 'GG'] },
  { board: 'y', position: '0,1', columns: ['A', 'Q'] },
];


export const OOTP2_AM_SETUP: string[] = [...hexesWhere('y', { rows: ['A', 'Q']}), ...hexesWhere('x', { rows: ['Q', 'GG'], numbered: [0, 1]} )];
export const OOTP2_GE_SETUP: string[] = ['xCC3', 'xCC4', 'xCC5', 'xCC6', 'xCC7', 'xBB7', 'xAA8'];
export const OOTP2_VC_HEXES: string[] = ['yH3', 'yI4', 'yI5', 'yI6', 'yJ3', 'yK4', 'yK6', 'yK8', 'yL3', 'yL7', 'yM4', 'yM6', 'yN5', 'yN6', 'yO6', 'yP1', 'yP5', 'yP6', 'yQ6'];
export const OOTP2_RANGE_BANDS: RangeHindranceParams["bands"] = [ {over: 5, drm: 1}, {over: 11, drm: 2}, ]


export const OOTP_2: ScenarioDef = {
  id: 'ootp2',
  title: 'Ten Minute Break',
  /** The rulebook it plays under; left out, the Starter Kit rules. */
  /** ruleset?: ScenarioRuleset; */
  /** The product the scenario card comes from (a ProductDef id in @asl/content), e.g. 'sk1'. */
  product: 'ootp',
  /** The card's scenario number as printed, e.g. 'S1' or 'A23'. */
  number: 'OotP2',
  /**
   * 'coming-soon' catalogues a scenario whose content the engine cannot play yet (another
   * Starter Kit's counters, boards or rules); `needs` says what, for the lobby. Such a scenario
   * carries its card's facts (title, dateline, designer, sides) but no forces or victory data.
   */
  status: 'playable',
  /** Kept from players until ready: out of the lobby and atlas, refused by the production server (the emulator plays it). */
  /** devOnly: false, */
  /** needs?: string[]; */
  /** `columns` limits the playable hexrows of a board, e.g. ['A', 'V']. */
  /** `rows`: the playable hex numbers when the card cuts a board across ("hexes A-Q numbered ≤ 6"). */
  boards: OOTP2_BOARDS,
  /**
   * Which board-relative side (row 1 = N, column A = W) each scenario direction names, when the
   * card's north arrow is not the boards' own north. Edges in forces / VC use scenario directions.
   */
  compass: { N: 'W', E: 'N', S: 'E', W: 'S' },
  turns: 6,
  halfFinalTurn: false,
  month: 12,
  firstSide: 'am',
  sides: [
    { side: 'am', name: 'American', nationality: 'am', elr: 4 },
    { side: 'ge', name: 'German', nationality: 'ge', elr: 3, setupFirst: true }
  ],
  forces: [
    { 
      group: 'Elements of Troop C, 18th Cavalry Reconnaissance Squadron, 14th Cavalry Group', 
      side: 'am', 
      id: 'amatstart',
      units: [
        { def: 'am.667', count: 4 },
        { def: 'am.347h', count: 2, withSw: ['am.HMG50']},
        { def: 'am.347h', count: 1, withSw: ['am.MMG']},
        { def: 'am.347h', count: 1 },
        { def: 'am.L80', count: 2 }, 
        /**{ def: 'am.L80', count: 1 },*/
     ],
      setup: { kind: 'area', description: 'Anywhere on board y and/or on hexes numbered less than or equal to 2 on board x.', hexes: OOTP2_AM_SETUP },
    },
    {
      group: 'Elements of 3rd Fallschirmjager Division',
      side: 'ge',
      units: [
        { def: 'ge.548', count: 10},
        { def: 'ge.548', count: 4, withSw: ['ge.LMG'] },
        { def: 'ge.L81', count: 1 },
        { def: 'ge.L80', count: 1 },
        { def: 'ge.L70', count: 1 },
      ],
      setup: { kind: 'area', description: 'On road hexes on/between hexes xCC3 and xAA8.', hexes: OOTP2_GE_SETUP },
    },
    {
      group: 'Reinforcing elements of 3rd Fallschirmjager Division',
      side: 'ge',
      units: [
        { def: 'ge.548', count: 3},
        { def: 'ge.548', count: 1, withSw: ['ge.MMG'] },
        { def: 'ge.L70', count: 1}
      ],
        setup: { kind: 'enter', turn: 1, edge: 'E', description: 'Enter on Turn 1 along the east edge.'}
    }
  ],
  victory: [ 
    { kind: 'controlHexes', side: 'ge', hexes: OOTP2_VC_HEXES, atLeast: 10, immediate: false, atEndOfTurn: 6, hexesLabel: 'Hexes Controlled'},
    { kind: 'cvpBelow', side: 'ge', cvp: 18 }
  ],
    /**
   * Scenario special rules: module ids (+params) added to the ruleset. The module 'text' is a
   * rule the engine does not enforce, shown to the players as written.
   */
  /**
   * The card's special rules in order, each applied by its module. `part`: a further effect of the rule listed
   * before it (S17 SSR 2: Assault Fire, then no Cower), with no text of its own and no number on the card.
   */
  ssr: [
     { module: 'assault-no-ffmo', params: { side: 'ge'}, text: 'Due to their snow smocks, German infantry may Assault Move in open ground without suffering FFMO.', },
     { module: 'range-hindrance', params: { bands: OOTP2_RANGE_BANDS, label: 'As the engagement occurred in pre-dawn darknes with illumination from searchlights reflecting off low cloud cover, there is a +1 hindrance DRM applied to all fire attacks at six hex range, with an additional +1 DRM at twelve hex range. This DRM does not negate FFMO.', rule: 'SSR2', negatesFfmo: false, }}
  ],
     /** Balance options (one per side); applied before the game starts with `applyBalance`. */
  balance: [
    { side: 'ge', text: 'Germans win if they control at least 8 victory locations.', changes: [ { op: 'setVictoryAtLeast', index: 0, atLeast: 8 }]},
    { side: 'am', text: 'Americans add a 9-1 leader to their at start force', changes: [ { op: 'addUnits', force: 'amatstart', def: 'am.L91', count: 1 }]}
  ],
  designer: 'horsefield',
  credit: 'Scenario concept thanks to Charles B. MacDonald.',
  victoryText: 'The Germans win at game end if they control at least ten building hexes on board y on or between hexrows H and Q.',
  /** Where and when the action takes place, as the card's dateline gives them, e.g. "Vierville, France" and "7 June 1944". */
  place: 'Krewinkel, Belgium',
  date: 'December 16th, 1944',
  /** Theatre, campaign, battle and armies, for the service decorations. Every scenario players can play has one. */
  service: { theatre: 'nw-europe', campaign: 'northern-france'},
  /** The card's historical introduction and aftermath. Paragraphs are separated by blank lines. */
  history: "The cavalry troopers garrisoning Krewinkel were awoken early on the morning of December 16th by German artillery. As the shellfire passed over them to the west, their commander, Lt. Ferrens observed Germans approaching in column of march, chatting, whistling and even singing.  He organized his troops and their plentiful automatic weapons scrounged from the cavalry's many vehicles to prepare a proper greeting for the Germans. ",
  aftermath: "Dozens of Germans fell to the initial volley of fire, but many more were coming, and they managed to grab positions in some of the village's buildings.  A fierce firefight erupted in the village, with the Americans gaining the advantage. When the Germans began to withdraw, one of the Germans shouted in English 'Take a ten-minute break, we'll be back!' Lieutenant Ferrens yelled after them “And we'll be waiting for you!”",
  /** photo?: { src: string; caption?: string; credit?: string }; */
  /** Other notes from the card that are not rules: board configuration remarks and the like. */
  notes: ['This scenario is in beta test. No particular balance is claimed. Thank you for testing it!', 'Any game reports are much appreciated. I can be reached through direct message on the OASL discord channel.'],
}

