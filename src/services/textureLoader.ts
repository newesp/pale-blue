import * as THREE from 'three';
import { BOOT_TEXTURE_PATHS, HD_TEXTURE_PATHS } from '../domain/constants';

export type BootTextureKey = keyof typeof BOOT_TEXTURE_PATHS;
export type HdTextureKey = keyof typeof HD_TEXTURE_PATHS;

export interface BootTextureSet {
  readonly earthDay: THREE.Texture;
  readonly earthNight: THREE.Texture;
  readonly earthClouds: THREE.Texture;
  readonly earthSpecular: THREE.Texture;
  readonly earthNormal: THREE.Texture;
  readonly moonAlbedo: THREE.Texture;
}

export interface TextureUploadRenderer {
  initTexture(texture: THREE.Texture): void;
}

export interface HdTextureUpgradeCallbacks {
  readonly onEarthDay?: (texture: THREE.Texture) => void;
  readonly onEarthNight?: (texture: THREE.Texture) => void;
  readonly onEarthClouds?: (texture: THREE.Texture) => void;
  readonly onError?: (key: HdTextureKey, error: unknown) => void;
}

export interface TextureAssetManagerDeps {
  readonly fetchFn?: (input: string, init?: RequestInit) => Promise<Response>;
  readonly createImageBitmapFn?:
    | ((image: ImageBitmapSource, options?: ImageBitmapOptions) => Promise<ImageBitmap>)
    | null;
  readonly fallbackLoadFn?: (url: string) => Promise<THREE.Texture>;
  readonly requestFrame?: (callback: FrameRequestCallback) => number;
  readonly cancelFrame?: (handle: number) => void;
  readonly anisotropy?: number;
}

interface ManagedTextureRecord {
  readonly texture: THREE.Texture;
  readonly bitmap: ImageBitmap | null;
}

interface QueuedHdUpgrade {
  readonly key: HdTextureKey;
  readonly record: ManagedTextureRecord;
}

type PumpState =
  | { readonly kind: 'idle' }
  | { readonly kind: 'upload_next'; readonly rafId: number }
  | { readonly kind: 'swap_uploaded'; readonly rafId: number; readonly item: QueuedHdUpgrade };

const DEFAULT_ANISOTROPY = 8;

const BITMAP_DECODE_OPTIONS: ImageBitmapOptions = {
  imageOrientation: 'flipY',
  premultiplyAlpha: 'none',
  colorSpaceConversion: 'none',
};

const TEXTURE_COLOR_SPACES: Readonly<Record<BootTextureKey, THREE.ColorSpace>> = {
  earthDay: THREE.SRGBColorSpace,
  earthNight: THREE.SRGBColorSpace,
  earthClouds: THREE.NoColorSpace,
  earthSpecular: THREE.NoColorSpace,
  earthNormal: THREE.NoColorSpace,
  moonAlbedo: THREE.SRGBColorSpace,
};

const BOOT_PROGRESS_LABELS: Readonly<Record<BootTextureKey, string>> = {
  earthDay: '載入地表日面影像…',
  earthNight: '載入夜間城市燈火…',
  earthClouds: '載入全球雲層貼圖…',
  earthSpecular: '載入海洋反照遮罩…',
  earthNormal: '載入地表法線地形…',
  moonAlbedo: '載入月球表面貼圖…',
};

const BOOT_LOAD_ORDER: readonly BootTextureKey[] = [
  'earthDay',
  'earthNight',
  'earthClouds',
  'earthSpecular',
  'earthNormal',
  'moonAlbedo',
];

const HD_UPGRADE_ORDER: readonly HdTextureKey[] = ['earthDay', 'earthNight', 'earthClouds'];

function createAbortError(): Error {
  const err = new Error('貼圖載入已中止');
  err.name = 'AbortError';
  return err;
}

function configureTextureParameters(
  texture: THREE.Texture,
  colorSpace: THREE.ColorSpace,
  anisotropy: number
): THREE.Texture {
  texture.colorSpace = colorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.anisotropy = anisotropy;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

function disposeRecord(record: ManagedTextureRecord): void {
  record.texture.dispose();
  record.bitmap?.close();
}

function defaultFallbackLoad(url: string): Promise<THREE.Texture> {
  const loader = new THREE.TextureLoader();
  return new Promise((resolve, reject) => {
    loader.load(
      url,
      (tex) => resolve(tex),
      undefined,
      () => reject(new Error(`無法載入貼圖：${url}`))
    );
  });
}

function applyHdUpgradeCallback(
  key: HdTextureKey,
  texture: THREE.Texture,
  callbacks: HdTextureUpgradeCallbacks
): void {
  switch (key) {
    case 'earthDay':
      callbacks.onEarthDay?.(texture);
      return;
    case 'earthNight':
      callbacks.onEarthNight?.(texture);
      return;
    case 'earthClouds':
      callbacks.onEarthClouds?.(texture);
      return;
    default: {
      const _exhaustive: never = key;
      return _exhaustive;
    }
  }
}

export class TextureAssetManager {
  private readonly fetchFn: (input: string, init?: RequestInit) => Promise<Response>;
  private readonly createImageBitmapFn:
    | ((image: ImageBitmapSource, options?: ImageBitmapOptions) => Promise<ImageBitmap>)
    | null;
  private readonly fallbackLoadFn: (url: string) => Promise<THREE.Texture>;
  private readonly requestFrame: (callback: FrameRequestCallback) => number;
  private readonly cancelFrame: (handle: number) => void;
  private readonly anisotropy: number;

  private readonly activeRecords = new Map<BootTextureKey, ManagedTextureRecord>();
  private readonly pendingUpgrades: QueuedHdUpgrade[] = [];

  private bootAbortController: AbortController | null = null;
  private hdAbortController: AbortController | null = null;
  private pumpState: PumpState = { kind: 'idle' };
  private finishHdStreamResolver: (() => void) | null = null;
  private disposed = false;

  constructor(deps: TextureAssetManagerDeps = {}) {
    this.fetchFn = deps.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
    this.createImageBitmapFn =
      deps.createImageBitmapFn !== undefined
        ? deps.createImageBitmapFn
        : typeof globalThis.createImageBitmap === 'function'
          ? (image, options) => globalThis.createImageBitmap(image, options)
          : null;
    this.fallbackLoadFn = deps.fallbackLoadFn ?? defaultFallbackLoad;
    this.requestFrame =
      deps.requestFrame ?? ((cb) => globalThis.requestAnimationFrame(cb));
    this.cancelFrame =
      deps.cancelFrame ?? ((id) => globalThis.cancelAnimationFrame(id));
    this.anisotropy = deps.anisotropy ?? DEFAULT_ANISOTROPY;
  }

  async loadBootTextures(
    onProgress?: (fraction: number, label: string) => void
  ): Promise<BootTextureSet> {
    if (this.disposed) {
      throw createAbortError();
    }

    this.bootAbortController?.abort();
    const controller = new AbortController();
    this.bootAbortController = controller;

    const total = BOOT_LOAD_ORDER.length;
    let completed = 0;

    const tasks = BOOT_LOAD_ORDER.map(async (key) => {
      const url = BOOT_TEXTURE_PATHS[key];
      const colorSpace = TEXTURE_COLOR_SPACES[key];
      const record = await this.decodeTexture(url, colorSpace, controller.signal);
      completed += 1;
      onProgress?.(completed / total, BOOT_PROGRESS_LABELS[key]);
      return { key, record };
    });

    const results = await Promise.allSettled(tasks);
    if (this.bootAbortController === controller) {
      this.bootAbortController = null;
    }

    const loaded = new Map<BootTextureKey, ManagedTextureRecord>();
    let firstError: unknown = null;

    for (const res of results) {
      if (res.status === 'fulfilled') {
        loaded.set(res.value.key, res.value.record);
      } else if (firstError === null) {
        firstError = res.reason;
      }
    }

    if (firstError !== null || controller.signal.aborted || this.disposed) {
      for (const record of loaded.values()) {
        disposeRecord(record);
      }
      throw firstError ?? createAbortError();
    }

    for (const [key, record] of loaded) {
      const prev = this.activeRecords.get(key);
      if (prev) {
        disposeRecord(prev);
      }
      this.activeRecords.set(key, record);
    }

    const earthDay = loaded.get('earthDay');
    const earthNight = loaded.get('earthNight');
    const earthClouds = loaded.get('earthClouds');
    const earthSpecular = loaded.get('earthSpecular');
    const earthNormal = loaded.get('earthNormal');
    const moonAlbedo = loaded.get('moonAlbedo');

    if (
      !earthDay ||
      !earthNight ||
      !earthClouds ||
      !earthSpecular ||
      !earthNormal ||
      !moonAlbedo
    ) {
      for (const record of loaded.values()) {
        disposeRecord(record);
      }
      throw new Error('初始化行星貼圖集合不完整');
    }

    return {
      earthDay: earthDay.texture,
      earthNight: earthNight.texture,
      earthClouds: earthClouds.texture,
      earthSpecular: earthSpecular.texture,
      earthNormal: earthNormal.texture,
      moonAlbedo: moonAlbedo.texture,
    };
  }

  streamHdTextures(
    renderer: TextureUploadRenderer,
    callbacks: HdTextureUpgradeCallbacks
  ): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }

    this.abortHdStream();

    const controller = new AbortController();
    this.hdAbortController = controller;

    return new Promise<void>((resolve) => {
      let settled = false;
      let remainingDecodes = HD_UPGRADE_ORDER.length;

      const finishIfComplete = (): void => {
        if (settled) return;
        if (
          remainingDecodes === 0 &&
          this.pendingUpgrades.length === 0 &&
          this.pumpState.kind === 'idle'
        ) {
          settled = true;
          if (this.finishHdStreamResolver === forceFinish) {
            this.finishHdStreamResolver = null;
          }
          if (this.hdAbortController === controller) {
            this.hdAbortController = null;
          }
          resolve();
        }
      };

      const forceFinish = (): void => {
        if (settled) return;
        settled = true;
        this.finishHdStreamResolver = null;
        resolve();
      };

      this.finishHdStreamResolver = forceFinish;

      const scheduleUploadTick = (): void => {
        if (controller.signal.aborted || this.disposed) return;
        if (this.pumpState.kind !== 'idle' || this.pendingUpgrades.length === 0) {
          finishIfComplete();
          return;
        }

        const rafId = this.requestFrame(() => {
          if (controller.signal.aborted || this.disposed) return;
          const nextItem = this.pendingUpgrades.shift();
          if (!nextItem) {
            this.pumpState = { kind: 'idle' };
            finishIfComplete();
            return;
          }

          renderer.initTexture(nextItem.record.texture);

          const swapRafId = this.requestFrame(() => {
            if (controller.signal.aborted || this.disposed) return;

            applyHdUpgradeCallback(nextItem.key, nextItem.record.texture, callbacks);

            const superseded = this.activeRecords.get(nextItem.key);
            this.activeRecords.set(nextItem.key, nextItem.record);
            if (superseded && superseded.texture !== nextItem.record.texture) {
              disposeRecord(superseded);
            }

            this.pumpState = { kind: 'idle' };
            if (this.pendingUpgrades.length > 0) {
              scheduleUploadTick();
            } else {
              finishIfComplete();
            }
          });

          this.pumpState = {
            kind: 'swap_uploaded',
            rafId: swapRafId,
            item: nextItem,
          };
        });

        this.pumpState = { kind: 'upload_next', rafId };
      };

      for (const key of HD_UPGRADE_ORDER) {
        const url = HD_TEXTURE_PATHS[key];
        const colorSpace = TEXTURE_COLOR_SPACES[key];

        void this.decodeTexture(url, colorSpace, controller.signal)
          .then((record) => {
            remainingDecodes -= 1;
            if (controller.signal.aborted || this.disposed) {
              disposeRecord(record);
              return;
            }
            this.pendingUpgrades.push({ key, record });
            scheduleUploadTick();
          })
          .catch((err: unknown) => {
            remainingDecodes -= 1;
            if (!controller.signal.aborted && !this.disposed) {
              callbacks.onError?.(key, err);
              finishIfComplete();
            }
          });
      }
    });
  }

  abort(): void {
    this.bootAbortController?.abort();
    this.bootAbortController = null;
    this.abortHdStream();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.abort();

    for (const record of this.activeRecords.values()) {
      disposeRecord(record);
    }
    this.activeRecords.clear();
  }

  private abortHdStream(): void {
    this.hdAbortController?.abort();
    this.hdAbortController = null;

    if (this.pumpState.kind === 'upload_next') {
      this.cancelFrame(this.pumpState.rafId);
    } else if (this.pumpState.kind === 'swap_uploaded') {
      this.cancelFrame(this.pumpState.rafId);
      disposeRecord(this.pumpState.item.record);
    }
    this.pumpState = { kind: 'idle' };

    while (this.pendingUpgrades.length > 0) {
      const queued = this.pendingUpgrades.pop();
      if (queued) {
        disposeRecord(queued.record);
      }
    }

    const resolver = this.finishHdStreamResolver;
    this.finishHdStreamResolver = null;
    resolver?.();
  }

  private async decodeTexture(
    url: string,
    colorSpace: THREE.ColorSpace,
    signal: AbortSignal
  ): Promise<ManagedTextureRecord> {
    if (signal.aborted || this.disposed) {
      throw createAbortError();
    }

    if (this.createImageBitmapFn !== null) {
      const response = await this.fetchFn(url, { signal });
      if (!response.ok) {
        throw new Error(`無法載入貼圖 (${response.status})：${url}`);
      }
      const blob = await response.blob();
      if (signal.aborted || this.disposed) {
        throw createAbortError();
      }

      try {
        const bitmap = await this.createImageBitmapFn(blob, BITMAP_DECODE_OPTIONS);
        if (signal.aborted || this.disposed) {
          bitmap.close();
          throw createAbortError();
        }
        const texture = new THREE.Texture(bitmap);
        texture.flipY = false;
        configureTextureParameters(texture, colorSpace, this.anisotropy);
        return { texture, bitmap };
      } catch (err: unknown) {
        if (signal.aborted || this.disposed) {
          throw err;
        }
      }
    }

    const fallbackTexture = await this.fallbackLoadFn(url);
    if (signal.aborted || this.disposed) {
      fallbackTexture.dispose();
      throw createAbortError();
    }
    fallbackTexture.flipY = true;
    configureTextureParameters(fallbackTexture, colorSpace, this.anisotropy);
    return { texture: fallbackTexture, bitmap: null };
  }
}
