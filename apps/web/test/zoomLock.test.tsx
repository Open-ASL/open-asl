// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { Statics } from '@asl/rules';
import { makeEngine } from '../../../packages/rules/test/fixtures';

/** Every display object the board made, so a test can find the one a zoom scales (the map). */
const pixi = vi.hoisted(() => ({ live: [] as { x: number; y: number; scale: { x: number; y: number } }[], apps: [] as { canvas: unknown }[] }));

vi.mock('pixi.js', () => {
  // A stand-in Pixi whose display objects keep their position and scale; every other method is a chainable no-op.
  const node = (): any => {
    const o: Record<string, any> = {
      children: [] as unknown[],
      x: 0,
      y: 0,
      alpha: 1,
      visible: true,
      width: 0,
      height: 0,
      then: undefined, // never thenable, so `await` resolves with it as-is
      anchor: { set() {} },
      pivot: { set() {} },
      style: {},
      context: { instructions: [] as unknown[] },
    };
    o['position'] = {
      set(x: number, y = x) {
        o['x'] = x;
        o['y'] = y;
      },
    };
    o['scale'] = {
      x: 1,
      y: 1,
      set(x: number, y = x) {
        this.x = x;
        this.y = y;
      },
    };
    pixi.live.push(o as (typeof pixi.live)[number]);
    const p: any = new Proxy(o, {
      get: (t, k) => {
        if (k in t) return t[k as string];
        if (typeof k === 'symbol') return undefined;
        return (...args: unknown[]) => {
          if (k === 'addChild') t['children'].push(...args);
          return p;
        };
      },
    });
    return p;
  };
  class Application {
    canvas = Object.assign(document.createElement('canvas'), { setPointerCapture() {} });
    stage = node();
    screen = { width: 800, height: 600 };
    renderer = { on() {} };
    ticker = { deltaMS: 16, maxFPS: 0, started: true, add() {}, start() {}, stop() {} };
    constructor() {
      pixi.apps.push(this);
    }
    async init() {}
    destroy() {}
  }
  const plain = class {
    constructor() {
      return node();
    }
  };
  return { UPDATE_PRIORITY: { UTILITY: -50 }, Application, Assets: { load: vi.fn(async () => node()), unload: async () => {} }, Container: plain, Graphics: plain, Sprite: plain, NineSliceSprite: plain, Text: plain, Texture: plain, Rectangle: plain };
});

const { BoardView } = await import('../src/board/BoardView');
const { resetArtLoads } = await import('../src/board/boardArt');
const { SettingsPanel } = await import('../src/settings/SettingsPanel');
const { setZoomLock, useZoomLock } = await import('../src/settings/zoomLock');

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { engine, state } = makeEngine({
  pieces: [
    { id: 'a1', def: 'am.747', side: 'am', hex: 'yN5' },
    { id: 'g1', def: 'ge.467', side: 'ge', hex: 'yP5' },
  ],
});
const statics = engine.statics as Statics;
const placements = [{ board: 'y', x: 0, y: 0 }];

let host: HTMLDivElement | null = null;
let root: Root | null = null;
afterEach(() => {
  act(() => root?.unmount());
  root = null;
  host?.remove();
  host = null;
  pixi.live.length = pixi.apps.length = 0;
  act(() => setZoomLock(false));
  localStorage.clear();
  resetArtLoads();
});

function render(element: ReturnType<typeof createElement>) {
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
  act(() => root!.render(element));
}

/** The setting as a mounted component reads it. */
function shown(): () => boolean {
  let value = false;
  const Probe = () => {
    value = useZoomLock();
    return null;
  };
  const probe = document.createElement('div');
  document.body.append(probe);
  const r = createRoot(probe);
  act(() => r.render(createElement(Probe)));
  return () => value;
}

describe('the Lock zoom level setting', () => {
  it('is off until switched on, and is remembered', () => {
    const locked = shown();
    expect(locked()).toBe(false);
    act(() => setZoomLock(true));
    expect(locked()).toBe(true);
    expect(localStorage.getItem('asl.zoomLock')).toBe('on');
    act(() => setZoomLock(false));
    expect(locked()).toBe(false);
    expect(localStorage.getItem('asl.zoomLock')).toBe('off');
  });

  it('is a switch in the Board settings of the Visuals tab', () => {
    const locked = shown();
    render(
      createElement(SettingsPanel, {
        fx: 'full',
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
      }),
    );
    act(() => document.querySelector<HTMLButtonElement>('#settings-tab-Visuals')!.click());
    const box = document.querySelector<HTMLInputElement>('#settings-panel-Visuals #zoom-lock')!;
    expect(document.querySelector('label[for="zoom-lock"]')?.textContent).toBe('Lock zoom level');
    expect(box.checked).toBe(false);
    act(() => box.click());
    expect(locked()).toBe(true);
    expect(box.checked).toBe(true);
    act(() => box.click());
    expect(locked()).toBe(false);
    expect(box.checked).toBe(false);
  });
});

describe('the map with the zoom locked', () => {
  /** Mounts the board and gives its canvas. */
  async function board() {
    render(<BoardView state={state} statics={statics} placements={placements} overlay={{}} onHexClick={() => {}} />);
    for (let i = 0; i < 6; i++) await act(async () => await new Promise((r) => setTimeout(r, 0)));
    return pixi.apps.at(-1)!.canvas as HTMLCanvasElement;
  }
  /** One notch of the mouse wheel over the middle of the pane (up zooms in); gives the event back. */
  function wheel(canvas: HTMLCanvasElement, deltaY: number) {
    const e = new WheelEvent('wheel', { deltaY, clientX: 400, clientY: 300, bubbles: true, cancelable: true });
    act(() => void canvas.dispatchEvent(e));
    return e;
  }
  /** The map: the one display object a wheel notch scales. Leaves the map one notch zoomed in. */
  function mapOf(canvas: HTMLCanvasElement) {
    const before = pixi.live.map((o) => o.scale.x);
    wheel(canvas, -100);
    const scaled = pixi.live.filter((o, i) => o.scale.x !== before[i]);
    expect(scaled).toHaveLength(1);
    expect(scaled[0]!.scale.x / before[pixi.live.indexOf(scaled[0]!)]!).toBeCloseTo(1.12, 6);
    return scaled[0]!;
  }
  const finger = (canvas: HTMLCanvasElement, type: string, pointerId: number, clientX: number, clientY: number) =>
    act(() => void canvas.dispatchEvent(Object.assign(new MouseEvent(type, { bubbles: true, button: 0, clientX, clientY }), { pointerId, pointerType: 'touch' })));
  /** Two fingers go down 200 px apart, then one moves 100 px out: they end 300 px apart, their midpoint 50 px right. */
  function pinchOut(canvas: HTMLCanvasElement) {
    finger(canvas, 'pointerdown', 1, 300, 300);
    finger(canvas, 'pointerdown', 2, 500, 300);
    finger(canvas, 'pointermove', 2, 600, 300);
    finger(canvas, 'pointerup', 2, 600, 300);
    finger(canvas, 'pointerup', 1, 300, 300);
  }

  it('the mouse wheel zooms the map until the lock is on, and again once it is off', async () => {
    const canvas = await board();
    const map = mapOf(canvas);
    const zoom = map.scale.x;
    const at = { x: map.x, y: map.y };

    act(() => setZoomLock(true));
    // Swallowed all the same, so the page neither scrolls nor zooms in its place.
    expect(wheel(canvas, -100).defaultPrevented).toBe(true);
    expect(wheel(canvas, 100).defaultPrevented).toBe(true);
    expect(wheel(canvas, 100).defaultPrevented).toBe(true);
    expect(map.scale.x).toBe(zoom);
    expect({ x: map.x, y: map.y }).toEqual(at);
    // A trackpad pinch is a ctrl+wheel stream: locked with the rest.
    act(() => void canvas.dispatchEvent(new WheelEvent('wheel', { deltaY: -12, ctrlKey: true, clientX: 400, clientY: 300, bubbles: true, cancelable: true })));
    expect(map.scale.x).toBe(zoom);

    act(() => setZoomLock(false));
    expect(wheel(canvas, 100).defaultPrevented).toBe(true);
    expect(map.scale.x).toBeCloseTo(zoom / 1.12, 6);
  });

  it('a pinch zooms the map until the lock is on; locked, it still drags the map', async () => {
    const canvas = await board();
    const map = mapOf(canvas);
    const zoom = map.scale.x;
    pinchOut(canvas);
    expect(map.scale.x).toBeCloseTo(zoom * 1.5, 6);

    act(() => setZoomLock(true));
    const locked = map.scale.x;
    const x = map.x;
    const y = map.y;
    pinchOut(canvas);
    expect(map.scale.x).toBe(locked);
    expect(map.x).toBeCloseTo(x + 50, 6);
    expect(map.y).toBeCloseTo(y, 6);

    act(() => setZoomLock(false));
    pinchOut(canvas);
    expect(map.scale.x).toBeCloseTo(locked * 1.5, 6);
  });
});
