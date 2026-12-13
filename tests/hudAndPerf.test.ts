import * as THREE from 'three';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrbitalCameraController } from '../src/camera/OrbitalCameraController';
import { computeEphemeris } from '../src/domain/ephemeris';
import { PRESET_REGISTRY } from '../src/domain/presets';
import type { CameraTelemetry, SimulationState } from '../src/domain/types';
import { resolveLiveSatelliteImage } from '../src/services/liveSatelliteFeeds';
import { HudController, type HudCallbacks } from '../src/ui/HudController';
import { LiveEarthViewer, type LiveViewerSnapshot } from '../src/ui/LiveEarthViewer';

class FakeClassList {
  private readonly classes = new Set<string>();
  public toggleWrites = 0;

  setFromClassName(raw: string): void {
    this.classes.clear();
    for (const token of raw.split(/\s+/)) {
      if (token.length > 0) {
        this.classes.add(token);
      }
    }
  }

  toClassName(): string {
    return Array.from(this.classes).join(' ');
  }

  contains(token: string): boolean {
    return this.classes.has(token);
  }

  add(...tokens: string[]): void {
    for (const token of tokens) {
      if (token.length > 0) {
        this.classes.add(token);
      }
    }
    this.toggleWrites += 1;
  }

  remove(...tokens: string[]): void {
    for (const token of tokens) {
      this.classes.delete(token);
    }
    this.toggleWrites += 1;
  }

  toggle(token: string, force?: boolean): boolean {
    this.toggleWrites += 1;
    const next = force !== undefined ? force : !this.classes.has(token);
    if (next) {
      this.classes.add(token);
    } else {
      this.classes.delete(token);
    }
    return next;
  }
}

class FakeStyleDeclaration {
  private widthValue = '';
  private transformValue = '';
  public widthWrites = 0;
  public transformWrites = 0;

  get width(): string {
    return this.widthValue;
  }

  set width(next: string) {
    this.widthWrites += 1;
    this.widthValue = next;
  }

  get transform(): string {
    return this.transformValue;
  }

  set transform(next: string) {
    this.transformWrites += 1;
    this.transformValue = next;
  }
}

class InstrumentedElement extends EventTarget {
  readonly tagName: string;
  readonly classList = new FakeClassList();
  readonly style = new FakeStyleDeclaration();
  readonly children: InstrumentedElement[] = [];
  parentNode: InstrumentedElement | null = null;

  type = '';
  min = '';
  max = '';
  step = '';
  decoding = '';
  alt = '';
  draggable = false;

  private textValue = '';
  private inputValue = '';
  private srcValue = '';
  private readonly attributes = new Map<string, string>();
  private readonly onSrcAssigned?: (el: InstrumentedElement, url: string) => void;

  textContentWrites = 0;
  valueWrites = 0;

  constructor(
    tagName: string,
    onSrcAssigned?: (el: InstrumentedElement, url: string) => void
  ) {
    super();
    this.tagName = tagName.toUpperCase();
    this.onSrcAssigned = onSrcAssigned;
  }

  get className(): string {
    return this.classList.toClassName();
  }

  set className(raw: string) {
    this.classList.setFromClassName(raw);
  }

  get textContent(): string {
    return this.textValue;
  }

  set textContent(next: string | null) {
    this.textContentWrites += 1;
    this.textValue = next ?? '';
  }

  get value(): string {
    return this.inputValue;
  }

  set value(next: string) {
    this.valueWrites += 1;
    this.inputValue = next;
  }

  get src(): string {
    return this.srcValue;
  }

  set src(next: string) {
    this.srcValue = next;
    this.onSrcAssigned?.(this, next);
  }

  setAttribute(name: string, val: string): void {
    this.attributes.set(name, val);
  }

  getAttribute(name: string): string | null {
    return this.attributes.get(name) ?? null;
  }

  append(...nodes: InstrumentedElement[]): void {
    for (const node of nodes) {
      if (node.parentNode) {
        node.remove();
      }
      node.parentNode = this;
      this.children.push(node);
    }
  }

  replaceChildren(...nodes: InstrumentedElement[]): void {
    for (const child of this.children) {
      child.parentNode = null;
    }
    this.children.length = 0;
    this.append(...nodes);
  }

  remove(): void {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) {
      this.parentNode.children.splice(idx, 1);
    }
    this.parentNode = null;
  }
}

class TestPointerEvent extends Event {
  readonly button: number;
  readonly pointerId: number;
  readonly clientX: number;
  readonly clientY: number;

  constructor(
    type: string,
    init: { button?: number; pointerId?: number; clientX?: number; clientY?: number } = {}
  ) {
    super(type);
    this.button = init.button ?? 0;
    this.pointerId = init.pointerId ?? 1;
    this.clientX = init.clientX ?? 0;
    this.clientY = init.clientY ?? 0;
  }
}

interface InstrumentedDomHarness {
  readonly createdElements: InstrumentedElement[];
  readonly winTarget: EventTarget;
  readonly stepOneRaf: (timestampMs?: number) => boolean;
  readonly pendingRafCount: () => number;
}

function installInstrumentedDom(
  onImgSrc?: (img: InstrumentedElement, url: string) => void
): InstrumentedDomHarness {
  const createdElements: InstrumentedElement[] = [];
  let nextRafId = 1;
  const rafQueue = new Map<number, FrameRequestCallback>();

  const requestFrame = (cb: FrameRequestCallback): number => {
    const id = nextRafId;
    nextRafId += 1;
    rafQueue.set(id, cb);
    return id;
  };

  const cancelFrame = (id: number): void => {
    rafQueue.delete(id);
  };

  class FakeWindow extends EventTarget {
    setInterval = globalThis.setInterval.bind(globalThis);
    clearInterval = globalThis.clearInterval.bind(globalThis);
    setTimeout = globalThis.setTimeout.bind(globalThis);
    clearTimeout = globalThis.clearTimeout.bind(globalThis);
    requestAnimationFrame = requestFrame;
    cancelAnimationFrame = cancelFrame;
  }

  const winTarget = new FakeWindow();
  vi.stubGlobal('window', winTarget);
  vi.stubGlobal('requestAnimationFrame', requestFrame);
  vi.stubGlobal('cancelAnimationFrame', cancelFrame);
  vi.stubGlobal('HTMLInputElement', InstrumentedElement);
  vi.stubGlobal('HTMLTextAreaElement', class {});
  vi.stubGlobal('HTMLSelectElement', class {});
  vi.stubGlobal('document', {
    createElement(tag: string): InstrumentedElement {
      const el = new InstrumentedElement(
        tag,
        tag.toLowerCase() === 'img' ? onImgSrc : undefined
      );
      createdElements.push(el);
      return el;
    },
  });

  return {
    createdElements,
    winTarget,
    stepOneRaf(timestampMs = 16.67): boolean {
      const next = rafQueue.entries().next();
      if (next.done) return false;
      const [id, cb] = next.value;
      rafQueue.delete(id);
      cb(timestampMs);
      return true;
    },
    pendingRafCount(): number {
      return rafQueue.size;
    },
  };
}

function createNoopHudCallbacks(): HudCallbacks {
  return {
    onSelectPreset: () => {},
    onAltitudeChange: () => {},
    onUtcMinutesChange: () => {},
    onToggleCruise: () => {},
    onToggleLiveMode: () => {},
    onSelectLiveSatellite: () => {},
    onLiveZoomChange: () => {},
    onRefreshLive: () => {},
    onCycleTimeScale: () => {},
    onToggleHud: () => {},
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('HudController dirty-checking and 12.5 Hz cruise throttling', () => {
  it('mutates DOM textContent <= 20 times per element across 120 consecutive 60Hz cruise frames while flushing discrete changes immediately', () => {
    const harness = installInstrumentedDom();
    const root = document.createElement('div');
    let nowMs = 0;

    const hud = new HudController(root, createNoopHudCallbacks(), () => nowMs);

    for (const el of harness.createdElements) {
      el.textContentWrites = 0;
      el.valueWrites = 0;
      el.classList.toggleWrites = 0;
    }

    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.01, 50000);
    const controller = new OrbitalCameraController(camera, null, PRESET_REGISTRY.leo);
    const state: SimulationState = {
      altitudeKm: PRESET_REGISTRY.leo.altitudeKm,
      utcMinutes: PRESET_REGISTRY.leo.utcMinutes,
      dayOfYear: PRESET_REGISTRY.leo.dayOfYear,
      timeScale: 20,
      cruiseEnabled: true,
      activePreset: 'leo',
      hudVisible: true,
      liveMode: false,
    };

    const dtSec = 1 / 60;
    let lastTelemetry: CameraTelemetry | null = null;
    for (let frame = 0; frame < 120; frame += 1) {
      nowMs = frame * (1000 / 60);
      state.utcMinutes = (state.utcMinutes + (dtSec * state.timeScale) / 60) % 1440;
      const ephemeris = computeEphemeris(state.utcMinutes, state.dayOfYear);
      const telemetry = controller.update(dtSec, state, ephemeris);
      state.altitudeKm = telemetry.altitudeKm;
      hud.updateTelemetry(telemetry, state);
      lastTelemetry = telemetry;
    }

    for (const el of harness.createdElements) {
      expect(el.textContentWrites).toBeLessThanOrEqual(20);
      expect(el.valueWrites).toBeLessThanOrEqual(20);
    }

    expect(lastTelemetry).not.toBeNull();
    if (lastTelemetry) {
      nowMs += 120;
      hud.updateTelemetry(lastTelemetry, state);

      for (const el of harness.createdElements) {
        el.textContentWrites = 0;
        el.valueWrites = 0;
        el.classList.toggleWrites = 0;
      }

      nowMs += 120;
      hud.updateTelemetry(lastTelemetry, state);
      const repeatWrites = harness.createdElements.reduce(
        (sum, el) => sum + el.textContentWrites + el.valueWrites + el.classList.toggleWrites,
        0
      );
      expect(repeatWrites).toBe(0);

      nowMs += 5;
      state.cruiseEnabled = false;
      state.activePreset = 'geo';
      state.timeScale = 120;
      hud.updateTelemetry(lastTelemetry, state);

      const cruiseBtn = harness.createdElements.find((el) =>
        el.textContent.startsWith('軌道巡航：')
      );
      const scaleBtn = harness.createdElements.find((el) => el.textContent.startsWith('流速 '));
      const geoBtn = harness.createdElements.find(
        (el) => el.textContent === PRESET_REGISTRY.geo.label
      );

      expect(cruiseBtn?.textContent).toBe('軌道巡航：停 [Space]');
      expect(cruiseBtn?.classList.contains('active')).toBe(false);
      expect(scaleBtn?.textContent).toBe('流速 120x');
      expect(geoBtn?.classList.contains('active')).toBe(true);
    }

    controller.dispose();
    hud.dispose();
  });
});

function createDeferred<T>(): {
  readonly promise: Promise<T>;
  resolve(value: T): void;
} {
  let resolver: (value: T) => void = () => {};
  const promise = new Promise<T>((res) => {
    resolver = res;
  });
  return {
    promise,
    resolve(value: T): void {
      resolver(value);
    },
  };
}

describe('LiveSatelliteFeeds & LiveEarthViewer parallel GOES load and rAF pan coalescing', () => {
  it('returns GOES image URL immediately without blocking on HEAD Last-Modified and loads image in parallel', async () => {
    const firstHead = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn((_url: string, init?: RequestInit) => {
        expect(init?.method).toBe('HEAD');
        return firstHead.promise;
      })
    );

    const pendingImages: InstrumentedElement[] = [];
    const harness = installInstrumentedDom((img) => {
      pendingImages.push(img);
    });

    const feedResolved = await resolveLiveSatelliteImage('goes19');
    expect(feedResolved.kind).toBe('single');
    if (feedResolved.kind === 'single') {
      expect(feedResolved.imageUrl).toContain('GOES19/ABI/FD/GEOCOLOR/1808x1808.jpg?t=');
      expect(feedResolved.observedAtUtc).toBeNull();
      expect(feedResolved.observedAtPromise).toBeDefined();
    }

    firstHead.resolve(
      new Response(null, {
        status: 200,
        headers: { 'Last-Modified': 'Sat, 12 Dec 2026 15:30:00 GMT' },
      })
    );
    if (feedResolved.kind === 'single') {
      expect(await feedResolved.observedAtPromise).toBe('2026-12-12 15:30 UTC');
    }

    const viewerHead = createDeferred<Response>();
    vi.stubGlobal(
      'fetch',
      vi.fn(() => viewerHead.promise)
    );

    const snapshots: LiveViewerSnapshot[] = [];
    const container = document.createElement('div');
    const viewer = new LiveEarthViewer(container, (snap) => {
      snapshots.push(snap);
    });

    viewer.show();
    await Promise.resolve();
    await Promise.resolve();

    expect(pendingImages.length).toBe(1);
    expect(pendingImages[0]?.src).toContain('GOES19/ABI/FD/GEOCOLOR/1808x1808.jpg?t=');

    pendingImages[0]?.dispatchEvent(new Event('load'));
    viewerHead.resolve(
      new Response(null, {
        status: 200,
        headers: { 'Last-Modified': 'Sat, 12 Dec 2026 15:40:00 GMT' },
      })
    );

    await vi.waitFor(() => {
      const latest = snapshots[snapshots.length - 1];
      expect(latest?.status).toBe('ready');
      expect(latest?.observedAtUtc).toBe('2026-12-12 15:40 UTC');
    });

    const stageEl = harness.createdElements.find((el) =>
      el.className.includes('live-earth-stage')
    );
    const mediaEl = harness.createdElements.find((el) =>
      el.className.includes('live-earth-media')
    );
    expect(stageEl).toBeDefined();
    expect(mediaEl).toBeDefined();

    viewer.setZoom(2.0);
    if (mediaEl && stageEl) {
      mediaEl.style.transformWrites = 0;

      stageEl.dispatchEvent(
        new TestPointerEvent('pointerdown', { button: 0, clientX: 100, clientY: 100 })
      );
      for (let i = 1; i <= 8; i += 1) {
        harness.winTarget.dispatchEvent(
          new TestPointerEvent('pointermove', { clientX: 100 + i * 5, clientY: 100 + i * 3 })
        );
      }

      expect(mediaEl.style.transformWrites).toBe(0);
      expect(harness.pendingRafCount()).toBe(1);

      harness.stepOneRaf();
      expect(mediaEl.style.transformWrites).toBe(1);
      expect(mediaEl.style.transform).toContain('translate3d(40.0px, 24.0px, 0)');

      harness.winTarget.dispatchEvent(
        new TestPointerEvent('pointermove', { clientX: 160, clientY: 140 })
      );
      expect(harness.pendingRafCount()).toBe(1);
      viewer.hide();
      expect(harness.pendingRafCount()).toBe(0);
    }

    viewer.dispose();
  });
});
