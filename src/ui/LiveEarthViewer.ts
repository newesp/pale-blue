import {
  LIVE_SATELLITE_REGISTRY,
  resolveLiveSatelliteImage,
  type LiveSatelliteId,
  type LiveSatelliteSpec,
  type ResolvedSatelliteImage,
} from '../services/liveSatelliteFeeds';

export interface LiveViewerSnapshot {
  readonly satellite: LiveSatelliteSpec;
  readonly observedAtUtc: string | null;
  readonly status: 'loading' | 'ready' | 'error';
  readonly errorMessage: string | null;
  readonly zoom: number;
}

const MIN_ZOOM = 0.85;
const MAX_ZOOM = 4.5;
const AUTO_REFRESH_MS = 10 * 60 * 1000;

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function loadImageElement(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = document.createElement('img');
    img.decoding = 'async';
    img.alt = 'Live Earth satellite imagery';
    img.draggable = false;
    img.addEventListener('load', () => resolve(img), { once: true });
    img.addEventListener('error', () => reject(new Error('衛星影像載入失敗')), { once: true });
    img.src = url;
  });
}

export class LiveEarthViewer {
  private readonly root: HTMLDivElement;
  private readonly stage: HTMLDivElement;
  private readonly mediaFrame: HTMLDivElement;
  private readonly statusBanner: HTMLDivElement;
  private readonly onSnapshot: (snapshot: LiveViewerSnapshot) => void;

  private active = false;
  private satelliteId: LiveSatelliteId = 'goes19';
  private status: 'loading' | 'ready' | 'error' = 'loading';
  private observedAtUtc: string | null = null;
  private errorMessage: string | null = null;

  private zoom = 1.0;
  private panX = 0;
  private panY = 0;
  private dragging = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  private abortController: AbortController | null = null;
  private refreshTimerId: number | null = null;
  private panRafId: number | null = null;

  constructor(container: HTMLElement, onSnapshot: (snapshot: LiveViewerSnapshot) => void) {
    this.onSnapshot = onSnapshot;

    this.root = document.createElement('div');
    this.root.className = 'live-earth-viewer hidden';

    this.stage = document.createElement('div');
    this.stage.className = 'live-earth-stage';

    this.mediaFrame = document.createElement('div');
    this.mediaFrame.className = 'live-earth-media';

    this.statusBanner = document.createElement('div');
    this.statusBanner.className = 'live-earth-status hidden';

    this.stage.append(this.mediaFrame, this.statusBanner);
    this.root.append(this.stage);
    container.append(this.root);

    this.stage.addEventListener('pointerdown', this.handlePointerDown);
    this.stage.addEventListener('wheel', this.handleWheel, { passive: false });
    this.stage.addEventListener('dblclick', this.handleDoubleClick);
    if (typeof window !== 'undefined') {
      window.addEventListener('pointermove', this.handlePointerMove, { passive: true });
      window.addEventListener('pointerup', this.handlePointerUp, { passive: true });
      window.addEventListener('pointercancel', this.handlePointerUp, { passive: true });
    }
  }

  show(): void {
    if (this.active) return;
    this.active = true;
    this.root.classList.remove('hidden');
    this.resetView();
    void this.loadCurrentSatellite();
    this.startAutoRefresh();
  }

  hide(): void {
    this.cancelPendingTransformFrame();
    if (!this.active) return;
    this.active = false;
    this.root.classList.add('hidden');
    this.stopAutoRefresh();
    this.abortController?.abort();
    this.abortController = null;
  }

  selectSatellite(id: LiveSatelliteId): void {
    if (this.satelliteId === id && this.status === 'ready') return;
    this.satelliteId = id;
    this.resetView();
    if (this.active) {
      void this.loadCurrentSatellite();
    } else {
      this.emitSnapshot();
    }
  }

  refresh(): void {
    if (!this.active) return;
    void this.loadCurrentSatellite();
  }

  setZoom(nextZoom: number): void {
    this.cancelPendingTransformFrame();
    this.zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    this.clampPan();
    this.applyTransform();
    this.emitSnapshot();
  }

  resetView(): void {
    this.cancelPendingTransformFrame();
    this.zoom = 1.0;
    this.panX = 0;
    this.panY = 0;
    this.applyTransform();
    this.emitSnapshot();
  }

  getSatelliteId(): LiveSatelliteId {
    return this.satelliteId;
  }

  dispose(): void {
    this.hide();
    this.cancelPendingTransformFrame();
    this.stage.removeEventListener('pointerdown', this.handlePointerDown);
    this.stage.removeEventListener('wheel', this.handleWheel);
    this.stage.removeEventListener('dblclick', this.handleDoubleClick);
    if (typeof window !== 'undefined') {
      window.removeEventListener('pointermove', this.handlePointerMove);
      window.removeEventListener('pointerup', this.handlePointerUp);
      window.removeEventListener('pointercancel', this.handlePointerUp);
    }
    this.root.remove();
  }

  private startAutoRefresh(): void {
    this.stopAutoRefresh();
    this.refreshTimerId = window.setInterval(() => {
      if (this.active) {
        void this.loadCurrentSatellite();
      }
    }, AUTO_REFRESH_MS);
  }

  private stopAutoRefresh(): void {
    if (this.refreshTimerId !== null) {
      window.clearInterval(this.refreshTimerId);
      this.refreshTimerId = null;
    }
  }

  private async loadCurrentSatellite(): Promise<void> {
    this.abortController?.abort();
    const controller = new AbortController();
    this.abortController = controller;

    const targetId = this.satelliteId;
    this.status = 'loading';
    this.errorMessage = null;
    this.showBanner(`正在載入 ${LIVE_SATELLITE_REGISTRY[targetId].label} 即時原圖…`, false);
    this.emitSnapshot();

    try {
      const resolved = await resolveLiveSatelliteImage(targetId, controller.signal);
      if (controller.signal.aborted || !this.active || this.satelliteId !== targetId) return;

      const observedPromise: Promise<string | null> =
        resolved.kind === 'single' && resolved.observedAtPromise !== undefined
          ? resolved.observedAtPromise
          : Promise.resolve(resolved.observedAtUtc);

      const [contentNode, observedAtUtc] = await Promise.all([
        this.buildMediaContent(resolved),
        observedPromise,
      ]);
      if (controller.signal.aborted || !this.active || this.satelliteId !== targetId) return;

      this.mediaFrame.replaceChildren(contentNode);
      this.observedAtUtc = observedAtUtc ?? resolved.observedAtUtc;
      this.status = 'ready';
      this.errorMessage = null;
      this.hideBanner();
      this.emitSnapshot();
    } catch (err: unknown) {
      if (controller.signal.aborted || !this.active) return;
      this.status = 'error';
      this.errorMessage = err instanceof Error ? err.message : '即時衛星影像載入失敗';
      this.showBanner(this.errorMessage, true);
      this.emitSnapshot();
    }
  }

  private async buildMediaContent(resolved: ResolvedSatelliteImage): Promise<HTMLElement> {
    if (resolved.kind === 'single') {
      const img = await loadImageElement(resolved.imageUrl);
      img.className = 'live-earth-single-img';
      return img;
    }

    const images = await Promise.all(resolved.tileUrls.map((url) => loadImageElement(url)));
    const grid = document.createElement('div');
    grid.className = 'live-earth-grid-2x2';
    for (const img of images) {
      img.className = 'live-earth-tile-img';
      grid.append(img);
    }
    return grid;
  }

  private showBanner(text: string, isError: boolean): void {
    this.statusBanner.textContent = text;
    this.statusBanner.classList.remove('hidden');
    this.statusBanner.classList.toggle('error', isError);
  }

  private hideBanner(): void {
    this.statusBanner.classList.add('hidden');
    this.statusBanner.classList.remove('error');
  }

  private clampPan(): void {
    const maxPan = Math.max(0, (this.zoom - 0.85) * 320);
    this.panX = clamp(this.panX, -maxPan, maxPan);
    this.panY = clamp(this.panY, -maxPan, maxPan);
  }

  private applyTransform(): void {
    this.mediaFrame.style.transform = `translate3d(${this.panX.toFixed(1)}px, ${this.panY.toFixed(1)}px, 0) scale(${this.zoom.toFixed(3)})`;
  }

  private scheduleApplyTransform(): void {
    if (this.panRafId !== null) return;
    this.panRafId = globalThis.requestAnimationFrame(() => {
      this.panRafId = null;
      this.applyTransform();
    });
  }

  private cancelPendingTransformFrame(): void {
    if (this.panRafId !== null) {
      globalThis.cancelAnimationFrame(this.panRafId);
      this.panRafId = null;
    }
  }

  private emitSnapshot(): void {
    this.onSnapshot({
      satellite: LIVE_SATELLITE_REGISTRY[this.satelliteId],
      observedAtUtc: this.observedAtUtc,
      status: this.status,
      errorMessage: this.errorMessage,
      zoom: this.zoom,
    });
  }

  private readonly handlePointerDown = (event: PointerEvent): void => {
    if (!this.active || event.button !== 0) return;
    this.dragging = true;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
  };

  private readonly handlePointerMove = (event: PointerEvent): void => {
    if (!this.dragging) return;
    this.panX += event.clientX - this.lastPointerX;
    this.panY += event.clientY - this.lastPointerY;
    this.lastPointerX = event.clientX;
    this.lastPointerY = event.clientY;
    this.clampPan();
    this.scheduleApplyTransform();
  };

  private readonly handlePointerUp = (): void => {
    this.dragging = false;
  };

  private readonly handleWheel = (event: WheelEvent): void => {
    if (!this.active) return;
    event.preventDefault();
    const factor = event.deltaY < 0 ? 1.12 : 0.89;
    this.setZoom(this.zoom * factor);
  };

  private readonly handleDoubleClick = (): void => {
    if (!this.active) return;
    this.resetView();
  };
}
