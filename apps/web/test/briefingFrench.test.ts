import { afterEach, describe, expect, it, vi } from 'vitest';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetModules();
});

describe.each(['fr', 'fr-integral'])('victory conditions in %s', (language) => {
  it('localizes the side, timing, map labels and conditions of the full ASL cards', async () => {
    vi.stubGlobal('localStorage', { getItem: (key: string) => key === 'asl.language' ? language : null });
    const { describeVictory } = await import('../src/panels/Briefing');
    const { PLAYABLE_SCENARIOS, scenarioById } = await import('@asl/content');
    const g = scenarioById('asl-classic-g')!;
    expect(describeVictory(g.victory[0]!, g)).toBe('Les Allemands gagnent immédiatement quand ils font sortir au moins 10 véhicules par le bord ouest en un ou deux convois.');
    const winter = scenarioById('asl-classic-t6')!;
    expect(describeVictory(winter.victory[0]!, winter)).toContain(
      language === 'fr' ? '20 VP par le bord sud entre AA1 et GG1 (prisonniers exclus)' : '20 points de victoire par le bord sud entre AA1 et GG1 (prisonniers exclus)',
    );
    for (const sc of PLAYABLE_SCENARIOS.filter((s) => /^asl-(classic-|ap\d|pp\d)/.test(s.id))) {
      for (const v of sc.victory) {
        const text = describeVictory(v, sc);
        expect(text, sc.id).toMatch(/^Les .+ gagnent /);
        expect(text, sc.id).not.toMatch(/\b(?:they|their|the|from|within|buildings?|hexes|board|Germans?|Americans?|Russians?|Allies|Axis)\b/);
        if (language === 'fr-integral') expect(text, sc.id).not.toMatch(/\b(?:VP|CVP|MMC|AFV|MA|Good Order|squads?|leaders?|hex)\b/);
      }
    }
  });
});
