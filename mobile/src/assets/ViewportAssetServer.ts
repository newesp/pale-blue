export interface ViewportAssetServer {
  start(): Promise<{ readonly entryUrl: string }>;
  stop(): Promise<void>;
}

export interface DevViewportUrlOptions {
  readonly envUrl?: string | undefined;
  readonly hostUri?: string | undefined;
  readonly platformOs?: string | undefined;
  readonly vitePort?: number | undefined;
}

export interface LoopbackServerHandle {
  start(): Promise<string>;
  stop(): Promise<void>;
}

export interface StaticServerLaunchConfig {
  readonly fileDir: string;
  readonly hostname: '127.0.0.1';
  readonly port: number;
}

export type StaticServerFactory = (
  config: StaticServerLaunchConfig
) => Promise<LoopbackServerHandle> | LoopbackServerHandle;

export interface ProdViewportAssetServerOptions {
  readonly assetSubdir?: string | undefined;
  readonly resolveFileDir?: () => Promise<string> | string;
  readonly serverFactory?: StaticServerFactory | undefined;
}

export interface CreateViewportAssetServerOptions {
  readonly isDev?: boolean | undefined;
  readonly envUrl?: string | undefined;
  readonly hostUri?: string | undefined;
  readonly platformOs?: string | undefined;
  readonly vitePort?: number | undefined;
  readonly prodOptions?: ProdViewportAssetServerOptions | undefined;
}

const DEFAULT_VITE_PORT = 5173;
const ENTRY_FILE = 'viewport.html';
const DEFAULT_ASSET_SUBDIR = 'web-viewport';

export function extractHostFromExpoHostUri(hostUri: string): string | null {
  const trimmed = hostUri.trim();
  if (trimmed.length === 0) return null;

  // Expo hostUri may be "192.168.1.42:8081" or include a scheme like "exp://192.168.1.42:8081".
  const withScheme = trimmed.includes('://') ? trimmed : `http://${trimmed}`;
  try {
    const parsed = new URL(withScheme);
    return parsed.hostname.length > 0 ? parsed.hostname : null;
  } catch {
    return null;
  }
}

function normalizeEntryUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  const parsed = new URL(trimmed);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported viewport URL protocol: ${parsed.protocol}`);
  }
  if (parsed.pathname === '' || parsed.pathname === '/') {
    parsed.pathname = `/${ENTRY_FILE}`;
  }
  return parsed.toString();
}

export function resolveDevViewportUrl(options: DevViewportUrlOptions = {}): string {
  const envUrl = options.envUrl?.trim();
  if (envUrl && envUrl.length > 0) {
    return normalizeEntryUrl(envUrl);
  }

  const vitePort = options.vitePort ?? DEFAULT_VITE_PORT;
  const hostFromExpo = options.hostUri ? extractHostFromExpoHostUri(options.hostUri) : null;
  const fallbackHost = options.platformOs === 'android' ? '10.0.2.2' : 'localhost';
  const host = hostFromExpo ?? fallbackHost;
  const formattedHost = host.includes(':') && !host.startsWith('[') ? `[${host}]` : host;
  return `http://${formattedHost}:${vitePort}/${ENTRY_FILE}`;
}

export class DevViewportAssetServer implements ViewportAssetServer {
  private readonly entryUrl: string;

  constructor(options: DevViewportUrlOptions = {}) {
    this.entryUrl = resolveDevViewportUrl(options);
  }

  async start(): Promise<{ readonly entryUrl: string }> {
    return { entryUrl: this.entryUrl };
  }

  async stop(): Promise<void> {
    // Dev server is managed externally by Vite.
  }
}

function assertLoopbackOrigin(origin: string): string {
  const parsed = new URL(origin);
  if (parsed.protocol !== 'http:') {
    throw new Error(`Expected loopback http origin, received: ${origin}`);
  }
  if (parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost') {
    throw new Error(`Refusing non-loopback static server origin: ${origin}`);
  }
  return `${parsed.origin}/${ENTRY_FILE}`;
}

async function resolveDefaultNativeAssetDir(assetSubdir: string): Promise<string> {
  const [{ Platform }, staticServerModule] = await Promise.all([
    import('react-native'),
    import('@dr.pogodin/react-native-static-server'),
  ]);

  const fileDir = staticServerModule.resolveAssetsPath(assetSubdir);
  if (Platform.OS === 'android') {
    await staticServerModule.extractBundledAssets(fileDir, assetSubdir);
  }
  return fileDir;
}

const defaultNativeServerFactory: StaticServerFactory = async (config) => {
  const staticServerModule = await import('@dr.pogodin/react-native-static-server');
  const StaticServerCtor = staticServerModule.default;
  const instance = new StaticServerCtor({
    fileDir: config.fileDir,
    hostname: config.hostname,
    port: config.port,
    stopInBackground: false,
  });

  return {
    start: () => instance.start(),
    stop: () => instance.stop(),
  };
};

export class ProdViewportAssetServer implements ViewportAssetServer {
  private readonly assetSubdir: string;
  private readonly resolveFileDir: () => Promise<string> | string;
  private readonly serverFactory: StaticServerFactory;

  private activeServer: LoopbackServerHandle | null = null;
  private activeEntryUrl: string | null = null;
  private startPromise: Promise<{ readonly entryUrl: string }> | null = null;

  constructor(options: ProdViewportAssetServerOptions = {}) {
    this.assetSubdir = options.assetSubdir ?? DEFAULT_ASSET_SUBDIR;
    this.resolveFileDir =
      options.resolveFileDir ?? (() => resolveDefaultNativeAssetDir(this.assetSubdir));
    this.serverFactory = options.serverFactory ?? defaultNativeServerFactory;
  }

  async start(): Promise<{ readonly entryUrl: string }> {
    if (this.activeEntryUrl !== null) {
      return { entryUrl: this.activeEntryUrl };
    }
    if (this.startPromise !== null) {
      return this.startPromise;
    }

    this.startPromise = this.startInternal();
    try {
      return await this.startPromise;
    } finally {
      this.startPromise = null;
    }
  }

  async stop(): Promise<void> {
    const server = this.activeServer;
    this.activeServer = null;
    this.activeEntryUrl = null;
    if (server !== null) {
      await server.stop();
    }
  }

  private async startInternal(): Promise<{ readonly entryUrl: string }> {
    const fileDir = await this.resolveFileDir();
    const server = await this.serverFactory({
      fileDir,
      hostname: '127.0.0.1',
      port: 0,
    });

    try {
      const origin = await server.start();
      const entryUrl = assertLoopbackOrigin(origin);
      this.activeServer = server;
      this.activeEntryUrl = entryUrl;
      return { entryUrl };
    } catch (error) {
      await server.stop().catch(() => undefined);
      throw error;
    }
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function readExpoHostUri(): string | undefined {
  try {
    const mod: unknown = require('expo-constants');
    if (!isRecord(mod)) return undefined;
    const constants = mod['default'];
    if (!isRecord(constants)) return undefined;
    const expoConfig = constants['expoConfig'];
    if (!isRecord(expoConfig)) return undefined;
    const hostUri = expoConfig['hostUri'];
    return typeof hostUri === 'string' ? hostUri : undefined;
  } catch {
    return undefined;
  }
}

function readPlatformOs(): string | undefined {
  try {
    const mod: unknown = require('react-native');
    if (!isRecord(mod)) return undefined;
    const platform = mod['Platform'];
    if (!isRecord(platform)) return undefined;
    const os = platform['OS'];
    return typeof os === 'string' ? os : undefined;
  } catch {
    return undefined;
  }
}

export function createViewportAssetServer(
  options: CreateViewportAssetServerOptions = {}
): ViewportAssetServer {
  const envUrl =
    options.envUrl !== undefined ? options.envUrl : process.env['EXPO_PUBLIC_VIEWPORT_URL'];
  const isDev =
    options.isDev !== undefined
      ? options.isDev
      : typeof __DEV__ !== 'undefined' && Boolean(__DEV__);

  if (isDev || (envUrl !== undefined && envUrl.trim().length > 0)) {
    return new DevViewportAssetServer({
      envUrl,
      hostUri: options.hostUri ?? readExpoHostUri(),
      platformOs: options.platformOs ?? readPlatformOs(),
      vitePort: options.vitePort,
    });
  }

  return new ProdViewportAssetServer(options.prodOptions);
}
