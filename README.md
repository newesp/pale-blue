# Pale Blue

Interactive 3D orbital Earth overview simulation built with TypeScript, Three.js, and WebGL2, with a companion Android React Native app.

## Try Online / Download Android Beta

- **Live Web Demo (Vercel)**: https://pale-blue-seven.vercel.app/
  - Works directly in desktop and mobile browsers (recommended for iOS users or anyone who prefers not to install an APK).
- **Android App Beta (APK)**: [Download from GitHub Releases](https://github.com/newesp/pale-blue/releases/latest)
  - Standalone `arm64-v8a` Android APK built directly from this repository (`mobile/`), including offline 3D orbital textures, native HUD controls, and Live Earth satellite feeds.
  - Each release includes the file size and SHA-256 checksum for verification.

## Features

- **Orbital Overview Simulation**: Five-layer WebGL scene (`CelestialLayer`, `EarthSurfaceLayer`, `CloudWeatherLayer`, `AtmosphereLayer`, `AuroraLayer`) with real-time Rayleigh + Mie atmospheric scattering, atomic oxygen airglow, polar auroral ovals, and cloud-top relief with intra-cloud lightning.
- **Direct 1:1 Pointer Drag, Pinch Zoom & Inertia**: Immediate camera look response during drag with smooth angular-velocity coasting on release, two-finger pinch zoom on touch devices, and logarithmic altitude zooming from LEO (250 km) to lunar distance (384,400 km).
- **Progressive WebP Asset Pipeline**: Instant 674 KB WebP boot set followed by off-main-thread `createImageBitmap` decoding and staggered 4K WebP background upgrades (gated by quality tier on mobile).
- **Live Earth Mode**: Real-time full-disc satellite imagery viewer supporting NOAA GOES-19, GOES-18, JMA Himawari-9, and NASA DSCOVR EPIC.
- **Android Mobile App (`mobile/`)**: Expo + React Native shell hosting a lean WebView 3D viewport served over a pure-Kotlin local loopback server (`127.0.0.1`), paired with a native HUD and native Live Earth viewer sharing contracts via `@pale-blue/shared`.

## Development

```bash
npm install
npm run dev
```

## Scripts

- `npm run dev` — Start the Vite development server
- `npm run build` — Typecheck and build the multi-entry production bundle (`index.html` + `viewport.html`) into `dist/`
- `npm run build:mobile-web` — Build `dist/` and sync the lean WebView viewport assets into `mobile/assets/web-viewport/`
- `npm run preview` — Preview the production build locally
- `npm test` — Run the Vitest unit test suite
- `npm run typecheck` — Run `tsc --noEmit`
- `python scripts/build-textures.py` — Regenerate the tiered WebP textures in `public/textures/`

## Building the Android APK Locally

```powershell
npm run build:mobile-web
$env:ANDROID_HOME = "$env:LOCALAPPDATA\Android\Sdk"
cd mobile
npm install
npx expo prebuild --platform android --clean
cd android
.\gradlew.bat assembleRelease "-PreactNativeArchitectures=arm64-v8a" --no-daemon
```
