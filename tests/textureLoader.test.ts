import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import {
  BOOT_TEXTURE_PATHS,
  HD_TEXTURE_PATHS,
  TEXTURE_PATHS,
} from '../src/domain/constants';
import {
  computeEffectivePixelRatio,
  MAX_EFFECTIVE_DPR,
  MAX_RENDER_PIXELS,
} from '../src/engine/PaleBlueEngine';
import { CloudWeatherLayer } from '../src/layers/CloudWeatherLayer';
import { EarthSurfaceLayer } from '../src/layers/EarthSurfaceLayer';
import { TextureAssetManager } from '../src/services/textureLoader';

interface TrackedBitmap extends ImageBitmap {
  readonly urlHint: number;
  closed: boolean;
}

function createFakeBitmap(width: number, height: number, id: number): TrackedBitmap {
  const bmp: TrackedBitmap = {
    width,
    height,
    urlHint: id,
    closed: false,
    close(): void {
      bmp.closed = true;
    },
  };
  return bmp;
}

function createFrameQueue(): {
  readonly requestFrame: (cb: FrameRequestCallback) => number;
  readonly cancelFrame: (id: number) => void;
  readonly stepOneFrame: (timeMs?: number) => boolean;
  readonly pendingCount: () => number;
} {
  let nextId = 1;
  const callbacks = new Map<number, FrameRequestCallback>();

  return {
    requestFrame(cb: FrameRequestCallback): number {
      const id = nextId;
      nextId += 1;
      callbacks.set(id, cb);
      return id;
    },
    cancelFrame(id: number): void {
      callbacks.delete(id);
    },
    stepOneFrame(timeMs = 16.67): boolean {
      const firstEntry = callbacks.entries().next();
      if (firstEntry.done) {
        return false;
      }
      const [id, cb] = firstEntry.value;
      callbacks.delete(id);
      cb(timeMs);
      return true;
    },
    pendingCount(): number {
      return callbacks.size;
    },
  };
}

describe('Plan 1 WebP texture path contracts', () => {
  it('maps all 6 boot paths and 3 HD 4K paths to WebP assets and aliases TEXTURE_PATHS', () => {
    expect(TEXTURE_PATHS).toBe(BOOT_TEXTURE_PATHS);

    const bootUrls = Object.values(BOOT_TEXTURE_PATHS);
    expect(bootUrls).toHaveLength(6);
    for (const url of bootUrls) {
      expect(url.startsWith('/textures/')).toBe(true);
      expect(url.endsWith('.webp')).toBe(true);
    }

    const bootUrlSet = new Set<string>(bootUrls);
    const hdUrls = Object.values(HD_TEXTURE_PATHS);
    expect(hdUrls).toHaveLength(3);
    for (const url of hdUrls) {
      expect(url.startsWith('/textures/')).toBe(true);
      expect(url.endsWith('_4k.webp')).toBe(true);
      expect(bootUrlSet.has(url)).toBe(false);
    }
  });
});

describe('TextureAssetManager progressive loader', () => {
  it('decodes boot textures via createImageBitmap with flipY=false and proper color spaces', async () => {
    const receivedOptions: Array<ImageBitmapOptions | undefined> = [];
    let bitmapId = 0;

    const manager = new TextureAssetManager({
      fetchFn: async () => new Response(new Uint8Array([82, 73, 70, 70]), { status: 200 }),
      createImageBitmapFn: async (_source, options) => {
        receivedOptions.push(options);
        bitmapId += 1;
        return createFakeBitmap(2048, 1024, bitmapId);
      },
    });

    const progressFractions: number[] = [];
    const boot = await manager.loadBootTextures((fraction) => {
      progressFractions.push(fraction);
    });

    expect(receivedOptions).toHaveLength(6);
    expect(receivedOptions[0]).toEqual({
      imageOrientation: 'flipY',
      premultiplyAlpha: 'none',
      colorSpaceConversion: 'none',
    });
    expect(progressFractions).toHaveLength(6);
    expect(progressFractions[5]).toBe(1);

    expect(boot.earthDay.flipY).toBe(false);
    expect(boot.earthDay.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(boot.earthNight.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(boot.moonAlbedo.colorSpace).toBe(THREE.SRGBColorSpace);

    expect(boot.earthClouds.colorSpace).toBe(THREE.NoColorSpace);
    expect(boot.earthSpecular.colorSpace).toBe(THREE.NoColorSpace);
    expect(boot.earthNormal.colorSpace).toBe(THREE.NoColorSpace);

    expect(boot.earthDay.generateMipmaps).toBe(true);
    expect(boot.earthDay.minFilter).toBe(THREE.LinearMipmapLinearFilter);
    expect(boot.earthDay.magFilter).toBe(THREE.LinearFilter);
    expect(boot.earthDay.wrapS).toBe(THREE.RepeatWrapping);
    expect(boot.earthDay.wrapT).toBe(THREE.ClampToEdgeWrapping);

    manager.dispose();
  });

  it('falls back cleanly to TextureLoader with flipY=true when createImageBitmap rejects options', async () => {
    const fallbackUrls: string[] = [];

    const manager = new TextureAssetManager({
      fetchFn: async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      createImageBitmapFn: async () => {
        throw new TypeError('Unsupported ImageBitmapOptions');
      },
      fallbackLoadFn: async (url) => {
        fallbackUrls.push(url);
        return new THREE.Texture();
      },
    });

    const boot = await manager.loadBootTextures();
    expect(fallbackUrls).toHaveLength(6);
    expect(boot.earthDay.flipY).toBe(true);
    expect(boot.earthDay.colorSpace).toBe(THREE.SRGBColorSpace);
    expect(boot.earthClouds.colorSpace).toBe(THREE.NoColorSpace);

    manager.dispose();
  });

  it('staggers 4K HD uploads to 1 initTexture on tick N and uniform swap + preview disposal on tick N+1', async () => {
    const frames = createFrameQueue();
    const createdBitmaps: TrackedBitmap[] = [];
    let nextBitmapId = 1;

    const manager = new TextureAssetManager({
      fetchFn: async () => new Response(new Uint8Array([1, 2, 3, 4]), { status: 200 }),
      createImageBitmapFn: async () => {
        const bmp = createFakeBitmap(4096, 2048, nextBitmapId);
        nextBitmapId += 1;
        createdBitmaps.push(bmp);
        return bmp;
      },
      requestFrame: frames.requestFrame,
      cancelFrame: frames.cancelFrame,
    });

    const boot = await manager.loadBootTextures();
    const disposedBootKeys: string[] = [];
    boot.earthDay.addEventListener('dispose', () => disposedBootKeys.push('earthDay'));
    boot.earthNight.addEventListener('dispose', () => disposedBootKeys.push('earthNight'));
    boot.earthClouds.addEventListener('dispose', () => disposedBootKeys.push('earthClouds'));

    const uploadedTextures: THREE.Texture[] = [];
    const swappedEvents: string[] = [];

    const streamPromise = manager.streamHdTextures(
      {
        initTexture(tex) {
          uploadedTextures.push(tex);
        },
      },
      {
        onEarthDay: () => swappedEvents.push('earthDay'),
        onEarthNight: () => swappedEvents.push('earthNight'),
        onEarthClouds: () => swappedEvents.push('earthClouds'),
      }
    );

    await new Promise<void>((r) => setTimeout(r, 0));

    expect(uploadedTextures).toHaveLength(0);
    expect(swappedEvents).toHaveLength(0);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(1);
    expect(swappedEvents).toHaveLength(0);
    expect(disposedBootKeys).toHaveLength(0);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(1);
    expect(swappedEvents).toEqual(['earthDay']);
    expect(disposedBootKeys).toEqual(['earthDay']);
    expect(createdBitmaps[0]?.closed).toBe(true);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(2);
    expect(swappedEvents).toEqual(['earthDay']);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(2);
    expect(swappedEvents).toEqual(['earthDay', 'earthNight']);
    expect(disposedBootKeys).toEqual(['earthDay', 'earthNight']);
    expect(createdBitmaps[1]?.closed).toBe(true);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(3);
    expect(swappedEvents).toEqual(['earthDay', 'earthNight']);

    expect(frames.stepOneFrame()).toBe(true);
    expect(uploadedTextures).toHaveLength(3);
    expect(swappedEvents).toEqual(['earthDay', 'earthNight', 'earthClouds']);
    expect(disposedBootKeys).toEqual(['earthDay', 'earthNight', 'earthClouds']);
    expect(createdBitmaps[2]?.closed).toBe(true);

    await streamPromise;
    expect(frames.pendingCount()).toBe(0);

    manager.dispose();
    expect(createdBitmaps.every((b) => b.closed)).toBe(true);
  });

  it('aborts and disposes in-flight and uploaded-but-unswapped HD textures cleanly', async () => {
    const frames = createFrameQueue();
    const createdBitmaps: TrackedBitmap[] = [];
    let nextBitmapId = 1;

    const manager = new TextureAssetManager({
      fetchFn: async () => new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
      createImageBitmapFn: async () => {
        const bmp = createFakeBitmap(4096, 2048, nextBitmapId);
        nextBitmapId += 1;
        createdBitmaps.push(bmp);
        return bmp;
      },
      requestFrame: frames.requestFrame,
      cancelFrame: frames.cancelFrame,
    });

    await manager.loadBootTextures();

    const uploadedTextures: THREE.Texture[] = [];
    let swapCount = 0;
    const streamPromise = manager.streamHdTextures(
      {
        initTexture(tex) {
          uploadedTextures.push(tex);
        },
      },
      {
        onEarthDay: () => {
          swapCount += 1;
        },
      }
    );

    await new Promise<void>((r) => setTimeout(r, 0));

    frames.stepOneFrame();
    expect(uploadedTextures).toHaveLength(1);
    expect(swapCount).toBe(0);

    manager.dispose();
    await streamPromise;

    expect(frames.pendingCount()).toBe(0);
    expect(swapCount).toBe(0);
    expect(createdBitmaps.every((b) => b.closed)).toBe(true);
  });
});

describe('Layer texture swap hooks & computeEffectivePixelRatio', () => {
  it('replaces EarthSurfaceLayer and CloudWeatherLayer textures while preserving wrapping modes', () => {
    const earthLayer = new EarthSurfaceLayer({
      day: new THREE.Texture(),
      night: new THREE.Texture(),
      clouds: new THREE.Texture(),
      specular: new THREE.Texture(),
      normal: new THREE.Texture(),
    });
    const cloudLayer = new CloudWeatherLayer(new THREE.Texture());

    const hdDay = new THREE.Texture();
    const hdNight = new THREE.Texture();
    const hdClouds = new THREE.Texture();

    earthLayer.replaceTextures({ day: hdDay, night: hdNight, clouds: hdClouds });
    cloudLayer.replaceCloudTexture(hdClouds);

    expect(hdDay.wrapS).toBe(THREE.RepeatWrapping);
    expect(hdDay.wrapT).toBe(THREE.ClampToEdgeWrapping);
    expect(hdNight.wrapS).toBe(THREE.RepeatWrapping);
    expect(hdClouds.wrapS).toBe(THREE.RepeatWrapping);
    expect(hdClouds.wrapT).toBe(THREE.ClampToEdgeWrapping);

    earthLayer.dispose();
    cloudLayer.dispose();
  });

  it('caps effective DPR to pixel budget and 1.75 while flooring HiDPI displays at 1.0', () => {
    expect(computeEffectivePixelRatio(1280, 720, 3)).toBe(MAX_EFFECTIVE_DPR);

    const dpr1080 = computeEffectivePixelRatio(1920, 1080, 2);
    expect(Math.round(1920 * dpr1080 * (1080 * dpr1080))).toBe(MAX_RENDER_PIXELS);

    expect(computeEffectivePixelRatio(3840, 2160, 2)).toBe(1);
    expect(computeEffectivePixelRatio(1920, 1080, 1)).toBe(1);
    expect(computeEffectivePixelRatio(1920, 1080, 0.8)).toBeCloseTo(0.8, 5);
  });
});
