#!/usr/bin/env node
import { cp, mkdir, readdir, rm, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const DEFAULT_ROOT_DIR = path.resolve(SCRIPT_DIR, '..');

async function pathExists(targetPath) {
  try {
    await stat(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function countFiles(dirPath) {
  let total = 0;
  const entries = await readdir(dirPath, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      total += await countFiles(full);
    } else if (entry.isFile()) {
      total += 1;
    }
  }
  return total;
}

/**
 * Sync built Vite WebView output (`dist/viewport.html`, `dist/assets/`, `dist/textures/`)
 * into `mobile/assets/web-viewport/`. Clears stale files before copying and fails loudly
 * if `dist/viewport.html` is missing.
 */
export async function syncMobileWebAssets(options = {}) {
  const rootDir = options.rootDir ? path.resolve(options.rootDir) : DEFAULT_ROOT_DIR;
  const distDir = options.distDir ? path.resolve(options.distDir) : path.join(rootDir, 'dist');
  const targetDir = options.targetDir
    ? path.resolve(options.targetDir)
    : path.join(rootDir, 'mobile', 'assets', 'web-viewport');

  const viewportHtmlSrc = path.join(distDir, 'viewport.html');
  if (!(await pathExists(viewportHtmlSrc))) {
    throw new Error(
      `Missing built WebView entry at "${viewportHtmlSrc}". Run "npm run build" before syncing mobile web assets.`
    );
  }

  await rm(targetDir, { recursive: true, force: true });
  await mkdir(targetDir, { recursive: true });

  await cp(viewportHtmlSrc, path.join(targetDir, 'viewport.html'));

  const copiedDirs = [];
  for (const subDir of ['assets', 'textures']) {
    const srcSubDir = path.join(distDir, subDir);
    if (await pathExists(srcSubDir)) {
      await cp(srcSubDir, path.join(targetDir, subDir), { recursive: true });
      copiedDirs.push(subDir);
    }
  }

  const fileCount = await countFiles(targetDir);
  return {
    distDir,
    targetDir,
    copiedDirs,
    fileCount,
  };
}

const isCliEntry =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isCliEntry) {
  syncMobileWebAssets()
    .then((summary) => {
      const dirsLabel = summary.copiedDirs.length > 0 ? summary.copiedDirs.join(', ') : 'none';
      process.stdout.write(
        `Synced ${summary.fileCount} files to ${summary.targetDir} (viewport.html + dirs: ${dirsLabel}).\n`
      );
    })
    .catch((err) => {
      const message = err instanceof Error ? err.message : String(err);
      process.stderr.write(`[sync-mobile-web-assets] Error: ${message}\n`);
      process.exitCode = 1;
    });
}
