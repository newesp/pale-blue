import { requireNativeModule } from 'expo-modules-core';

export interface LocalViewportServerNativeModule {
  start(assetSubdir: string): Promise<string>;
  stop(): Promise<void>;
}

let cachedModule: LocalViewportServerNativeModule | null = null;

export function getLocalViewportServerModule(): LocalViewportServerNativeModule {
  if (cachedModule === null) {
    cachedModule = requireNativeModule<LocalViewportServerNativeModule>('LocalViewportServer');
  }
  return cachedModule;
}
