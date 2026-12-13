# Pale Blue

Interactive 3D orbital Earth overview simulation built with TypeScript, Three.js, and WebGL2.

## Features

- **Orbital Overview Simulation**: Five-layer WebGL scene (`CelestialLayer`, `EarthSurfaceLayer`, `CloudWeatherLayer`, `AtmosphereLayer`, `AuroraLayer`) with real-time Rayleigh + Mie atmospheric scattering, atomic oxygen airglow, polar auroral ovals, and cloud-top relief with intra-cloud lightning.
- **Direct 1:1 Pointer Drag & Inertia**: Immediate camera look response during drag with smooth angular-velocity coasting on release, plus logarithmic altitude zooming from LEO (250 km) to lunar distance (384,400 km).
- **Progressive WebP Asset Pipeline**: Instant 674 KB WebP boot set followed by off-main-thread `createImageBitmap` decoding and staggered 4K WebP background upgrades.
- **Live Earth Mode**: Real-time full-disc satellite imagery viewer supporting NOAA GOES-19, GOES-18, JMA Himawari-9, and NASA DSCOVR EPIC.

## Development

```bash
npm install
npm run dev
```

## Scripts

- `npm run dev` — Start the Vite development server
- `npm run build` — Typecheck and build the production bundle into `dist/`
- `npm run preview` — Preview the production build locally
- `npm test` — Run the Vitest unit test suite
- `npm run typecheck` — Run `tsc --noEmit`
- `python scripts/build-textures.py` — Regenerate the tiered WebP textures in `public/textures/`
