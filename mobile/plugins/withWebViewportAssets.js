const fs = require('node:fs');
const path = require('node:path');
const { withDangerousMod } = require('@expo/config-plugins');

/**
 * Expo Prebuild config plugin that copies the compiled WebView 3D viewport bundle
 * from `mobile/assets/web-viewport/` into Android's `app/src/main/assets/web-viewport/`
 * so `@dr.pogodin/react-native-static-server` can extract and serve it over loopback HTTP.
 */
function withWebViewportAssets(config) {
  return withDangerousMod(config, [
    'android',
    async (modConfig) => {
      const sourceDir = path.join(modConfig.modRequest.projectRoot, 'assets', 'web-viewport');
      const entryHtml = path.join(sourceDir, 'viewport.html');
      if (!fs.existsSync(entryHtml)) {
        throw new Error(
          `Missing WebView viewport bundle at "${entryHtml}". Run "npm run build:mobile-web" from the repo root before running expo prebuild.`
        );
      }

      const targetDir = path.join(
        modConfig.modRequest.platformProjectRoot,
        'app',
        'src',
        'main',
        'assets',
        'web-viewport'
      );

      await fs.promises.rm(targetDir, { recursive: true, force: true });
      await fs.promises.mkdir(path.dirname(targetDir), { recursive: true });
      await fs.promises.cp(sourceDir, targetDir, { recursive: true });
      return modConfig;
    },
  ]);
}

module.exports = withWebViewportAssets;
