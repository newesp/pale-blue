import type { ConfigContext, ExpoConfig } from 'expo/config';

export default ({ config }: ConfigContext): ExpoConfig => ({
  ...config,
  name: 'Pale Blue',
  slug: 'pale-blue',
  version: '0.1.0',
  orientation: 'default',
  userInterfaceStyle: 'dark',
  backgroundColor: '#010206',
  ios: {
    bundleIdentifier: 'com.paleblue.orbital',
    supportsTablet: true,
    infoPlist: {
      NSAppTransportSecurity: {
        NSAllowsLocalNetworking: true,
      },
    },
  },
  android: {
    package: 'com.paleblue.orbital',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#010206',
    },
  },
  plugins: [
    'expo-status-bar',
    'expo-asset',
    './plugins/withLoopbackCleartext.js',
    './plugins/withWebViewportAssets.js',
  ],
});
