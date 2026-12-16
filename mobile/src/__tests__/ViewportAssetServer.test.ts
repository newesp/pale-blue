import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  DevViewportAssetServer,
  ProdViewportAssetServer,
  createViewportAssetServer,
  extractHostFromExpoHostUri,
  resolveDevViewportUrl,
  type StaticServerLaunchConfig,
} from '../assets/ViewportAssetServer';

describe('ViewportAssetServer dev URL resolution', () => {
  it('prefers explicit EXPO_PUBLIC_VIEWPORT_URL override and normalizes bare origins', () => {
    expect(
      resolveDevViewportUrl({
        envUrl: 'http://192.168.1.99:5173',
        hostUri: '10.0.0.5:8081',
      })
    ).toBe('http://192.168.1.99:5173/viewport.html');

    expect(
      resolveDevViewportUrl({
        envUrl: 'http://192.168.1.99:5173/custom/viewport.html',
      })
    ).toBe('http://192.168.1.99:5173/custom/viewport.html');
  });

  it('derives LAN host IP from Expo hostUri', () => {
    expect(extractHostFromExpoHostUri('192.168.0.42:8081')).toBe('192.168.0.42');
    expect(extractHostFromExpoHostUri('exp://192.168.0.42:8081')).toBe('192.168.0.42');
    expect(
      resolveDevViewportUrl({
        hostUri: '192.168.0.42:8081',
        platformOs: 'ios',
      })
    ).toBe('http://192.168.0.42:5173/viewport.html');
  });

  it('falls back to 10.0.2.2 on Android and localhost on iOS when hostUri is absent', () => {
    expect(resolveDevViewportUrl({ platformOs: 'android' })).toBe(
      'http://10.0.2.2:5173/viewport.html'
    );
    expect(resolveDevViewportUrl({ platformOs: 'ios' })).toBe(
      'http://localhost:5173/viewport.html'
    );
  });

  it('returns DevViewportAssetServer when isDev is true', async () => {
    const server = createViewportAssetServer({
      isDev: true,
      hostUri: '192.168.1.10:8081',
      envUrl: '',
    });
    expect(server).toBeInstanceOf(DevViewportAssetServer);
    const { entryUrl } = await server.start();
    expect(entryUrl).toBe('http://192.168.1.10:5173/viewport.html');
    await expect(server.stop()).resolves.toBeUndefined();
  });
});

describe('ProdViewportAssetServer', () => {
  it('binds strictly to 127.0.0.1 ephemeral port and is idempotent on start/stop', async () => {
    const launchedConfigs: StaticServerLaunchConfig[] = [];
    const startMock = vi.fn(async () => 'http://127.0.0.1:43210');
    const stopMock = vi.fn(async () => undefined);

    const server = new ProdViewportAssetServer({
      resolveFileDir: () => '/app/web-viewport',
      serverFactory: (config) => {
        launchedConfigs.push(config);
        return { start: startMock, stop: stopMock };
      },
    });

    const first = await server.start();
    const second = await server.start();
    expect(first.entryUrl).toBe('http://127.0.0.1:43210/viewport.html');
    expect(second.entryUrl).toBe(first.entryUrl);
    expect(startMock).toHaveBeenCalledTimes(1);
    expect(launchedConfigs).toEqual([
      {
        fileDir: '/app/web-viewport',
        hostname: '127.0.0.1',
        port: 0,
      },
    ]);

    await server.stop();
    await server.stop();
    expect(stopMock).toHaveBeenCalledTimes(1);
  });

  it('rejects non-loopback origin and stops the server handle', async () => {
    const stopMock = vi.fn(async () => undefined);
    const server = new ProdViewportAssetServer({
      resolveFileDir: () => '/app/web-viewport',
      serverFactory: () => ({
        start: async () => 'http://0.0.0.0:8080',
        stop: stopMock,
      }),
    });

    await expect(server.start()).rejects.toThrow('Refusing non-loopback');
    expect(stopMock).toHaveBeenCalledTimes(1);
  });
});

describe('sync-mobile-web-assets.mjs', () => {
  it('fails loudly when dist/viewport.html is missing and syncs cleanly when present', async () => {
    const tempRoot = await mkdtemp(path.join(os.tmpdir(), 'pale-blue-sync-'));
    try {
      const distDir = path.join(tempRoot, 'dist');
      const targetDir = path.join(tempRoot, 'mobile', 'assets', 'web-viewport');
      await mkdir(distDir, { recursive: true });

      const syncModulePath = path.resolve(
        __dirname,
        '../../../scripts/sync-mobile-web-assets.mjs'
      );
      const { syncMobileWebAssets } = (await import(
        /* @vite-ignore */ `file://${syncModulePath.replace(/\\/g, '/')}`
      )) as {
        syncMobileWebAssets: (opts: {
          distDir: string;
          targetDir: string;
        }) => Promise<{ fileCount: number; copiedDirs: string[] }>;
      };

      await expect(syncMobileWebAssets({ distDir, targetDir })).rejects.toThrow(
        'Missing built WebView entry'
      );

      // Seed stale file in targetDir and built files in distDir
      await mkdir(targetDir, { recursive: true });
      await writeFile(path.join(targetDir, 'stale.txt'), 'old', 'utf8');
      await writeFile(path.join(distDir, 'viewport.html'), '<html></html>', 'utf8');
      await mkdir(path.join(distDir, 'assets'), { recursive: true });
      await writeFile(path.join(distDir, 'assets', 'viewport.js'), 'console.log(1);', 'utf8');
      await mkdir(path.join(distDir, 'textures'), { recursive: true });
      await writeFile(path.join(distDir, 'textures', 'earth_day_2k.webp'), 'webp', 'utf8');

      const summary = await syncMobileWebAssets({ distDir, targetDir });
      expect(summary.fileCount).toBe(3);
      expect(summary.copiedDirs).toEqual(['assets', 'textures']);

      const copiedHtml = await readFile(path.join(targetDir, 'viewport.html'), 'utf8');
      expect(copiedHtml).toBe('<html></html>');
      await expect(stat(path.join(targetDir, 'stale.txt'))).rejects.toThrow();
    } finally {
      await rm(tempRoot, { recursive: true, force: true });
    }
  });
});
