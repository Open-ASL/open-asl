// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/** The Settings switch for the season and SSR board redraw: on by default, remembered, and off shows the boards as printed. */

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  localStorage.clear();
  vi.resetModules();
  host = document.createElement('div');
  document.body.appendChild(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  localStorage.clear();
});

const panelProps = {
  fx: 'full' as const,
  onFx: () => {},
  weatherFx: true,
  onWeatherFx: () => {},
  callStrip: true,
  onCallStrip: () => {},
  stackCard: true,
  onStackCard: () => {},
  followAction: true,
  onFollowAction: () => {},
  onClose: () => {},
};

async function openBoardSettings() {
  const { SettingsPanel } = await import('../src/settings/SettingsPanel');
  act(() => root.render(createElement(SettingsPanel, panelProps)));
  act(() => document.querySelector<HTMLButtonElement>('#settings-tab-Visuals')!.click());
  return document.querySelector<HTMLInputElement>('#season-art')!;
}

describe('season and SSR terrain setting', () => {
  it('is on by default', async () => {
    const box = await openBoardSettings();
    expect(box).not.toBeNull();
    expect(box.checked).toBe(true);
    expect(document.querySelector('label[for="season-art"]')?.textContent).toBe('Season and SSR terrain on the map');
  });

  it('turns off from the panel and is remembered across reloads', async () => {
    const box = await openBoardSettings();
    act(() => box.click());
    expect(box.checked).toBe(false);
    expect(localStorage.getItem('asl.seasonArt')).toBe('off');
    // A fresh load of the app reads it back.
    vi.resetModules();
    const { useSeasonArt } = await import('../src/settings/seasonArt');
    let seen: boolean | null = null;
    const Probe = () => {
      seen = useSeasonArt();
      return null;
    };
    act(() => root.render(createElement(Probe)));
    expect(seen).toBe(false);
  });

  it('turns back on', async () => {
    localStorage.setItem('asl.seasonArt', 'off');
    const box = await openBoardSettings();
    expect(box.checked).toBe(false);
    act(() => box.click());
    expect(box.checked).toBe(true);
    expect(localStorage.getItem('asl.seasonArt')).toBe('on');
  });
});
