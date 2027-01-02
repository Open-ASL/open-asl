// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { scenarioById } from '@asl/content';
import { Briefing, sideCounterCount } from '../src/panels/Briefing';

describe('order of battle in the briefing', () => {
  it('totals identical counters within each setup group regardless of which squad carries each weapon', () => {
    const scenario = scenarioById('asl-classic-a')!;
    const host = document.createElement('div');
    host.innerHTML = renderToStaticMarkup(<Briefing scenario={scenario} />);
    const groups = [...host.querySelectorAll('.brief-ob.side-ge .brief-force')];
    const counts = groups.map((g) => [...g.querySelectorAll('.brief-chit b')].map((b) => Number(b.textContent!.slice(1))));
    expect(counts).toEqual([[3, 1, 1], [3, 2, 1], [3, 2, 1], [3, 1, 1, 1], [1, 1, 1]]);
    expect(counts.flat().reduce((a, b) => a + b, 0)).toBe(sideCounterCount(scenario, 'ge'));
  });
});

it('shows the six German trench counters once and excludes prisoners from Russian exit VP in T6', () => {
  const scenario = scenarioById('asl-classic-t6')!;
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<Briefing scenario={scenario} />);
  const trenches = [...host.querySelectorAll('.brief-chit[title="Trench"] b')];
  expect(trenches.map((b) => b.textContent)).toEqual(['×6']);
  expect(trenches[0]!.closest('.brief-ob.side-ge')).not.toBeNull();
  expect(sideCounterCount(scenario, 'ge')).toBe(17);
  expect(host.querySelectorAll('.brief-ssr li')).toHaveLength(3);
  expect(host.querySelector('.brief-enforced')?.textContent).toContain('excluding prisoners');
});

it('lists fortifications shared by multiple groups once and counts Wire separately from foxhole capacity', () => {
  const scenario = scenarioById('asl-classic-j')!;
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<Briefing scenario={scenario} />);
  const counts = (title: string) => [...host.querySelectorAll(`.brief-ob.side-ge .brief-chit[title="${title}"] b`)].map((b) => b.textContent);
  expect(counts('Wire')).toEqual(['×8']);
  expect(counts('Foxhole capacity')).toEqual(['8 sq']);
  expect(sideCounterCount(scenario, 'ge')).toBe(sideCounterCount({ forces: scenario.forces }, 'ge') + 8);
});
