import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  BRIGHT_STAR_CATALOG,
  bvToLinearRgb,
  CelestialLayer,
} from '../src/layers/CelestialLayer';
import { AtmosphereLayer } from '../src/layers/AtmosphereLayer';
import { AuroraLayer } from '../src/layers/AuroraLayer';
import { CloudWeatherLayer } from '../src/layers/CloudWeatherLayer';
import { EarthSurfaceLayer } from '../src/layers/EarthSurfaceLayer';
import { computeEphemeris } from '../src/domain/ephemeris';
import type { FrameContext } from '../src/domain/types';

function createTestFrame(): FrameContext {
  const camera = new THREE.PerspectiveCamera(45, 16 / 9, 0.01, 50000);
  camera.position.set(0, 2.5, 6.8);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();

  return {
    elapsedSec: 12.5,
    deltaSec: 1 / 60,
    camera,
    ephemeris: computeEphemeris(720, 172),
    telemetry: {
      altitudeKm: 408,
      orbitalSpeedKmS: 7.66,
      subSatelliteLatDeg: 20,
      subSatelliteLonDeg: -45,
      starExposure: 2.2,
      earthGlareFactor: 0.2,
      regime: 'LEO',
    },
    state: {
      altitudeKm: 408,
      utcMinutes: 720,
      dayOfYear: 172,
      timeScale: 1,
      cruiseEnabled: true,
      activePreset: 'leo',
      hudVisible: true,
      liveMode: false,
    },
  };
}

describe('bright star catalog & B-V blackbody color conversion', () => {
  it('contains at least 60 unique real navigation and constellation stars', () => {
    expect(BRIGHT_STAR_CATALOG.length).toBeGreaterThanOrEqual(60);

    const names = new Set<string>();
    for (const star of BRIGHT_STAR_CATALOG) {
      expect(star.name.trim().length).toBeGreaterThan(0);
      expect(names.has(star.name)).toBe(false);
      names.add(star.name);
    }

    for (const landmark of [
      'Sirius',
      'Canopus',
      'Arcturus',
      'Vega',
      'Betelgeuse',
      'Rigel',
      'Antares',
      'Polaris',
      'Dubhe',
      'Acrux',
      'Alcyone',
    ]) {
      expect(names.has(landmark)).toBe(true);
    }
  });

  it('has astronomically valid RA, Dec, magnitude, and B-V ranges for every star', () => {
    for (const star of BRIGHT_STAR_CATALOG) {
      expect(Number.isFinite(star.raHours)).toBe(true);
      expect(star.raHours).toBeGreaterThanOrEqual(0);
      expect(star.raHours).toBeLessThan(24);

      expect(Number.isFinite(star.decDeg)).toBe(true);
      expect(star.decDeg).toBeGreaterThanOrEqual(-90);
      expect(star.decDeg).toBeLessThanOrEqual(90);

      expect(Number.isFinite(star.mag)).toBe(true);
      expect(star.mag).toBeGreaterThanOrEqual(-2.0);
      expect(star.mag).toBeLessThanOrEqual(6.0);

      expect(Number.isFinite(star.bv)).toBe(true);
      expect(star.bv).toBeGreaterThanOrEqual(-0.4);
      expect(star.bv).toBeLessThanOrEqual(2.5);
    }
  });

  it('maps hot stars (B-V < -0.1) to blue-dominant linear RGB', () => {
    for (const bv of [-0.35, -0.24, -0.15, -0.11]) {
      const [r, g, b] = bvToLinearRgb(bv);
      expect(b).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(r);
      expect(r).toBeGreaterThanOrEqual(0);
      expect(b).toBeLessThanOrEqual(1);
    }
  });

  it('maps cool stars (B-V > 1.4) to red/orange-dominant linear RGB', () => {
    for (const bv of [1.45, 1.54, 1.83, 1.95]) {
      const [r, g, b] = bvToLinearRgb(bv);
      expect(r).toBeGreaterThan(g);
      expect(g).toBeGreaterThan(b);
      expect(b).toBeGreaterThanOrEqual(0);
      expect(r).toBeLessThanOrEqual(1);
    }
  });

  it('stays finite and clamped in [0, 1] across extreme B-V inputs', () => {
    for (const bv of [-1.0, -0.4, 0.0, 0.65, 1.2, 2.0, 3.0]) {
      const [r, g, b] = bvToLinearRgb(bv);
      for (const channel of [r, g, b]) {
        expect(Number.isFinite(channel)).toBe(true);
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('space, atmosphere, and aurora scene layers', () => {
  it('constructs, updates, and disposes CelestialLayer, AtmosphereLayer, and AuroraLayer cleanly', () => {
    const frame = createTestFrame();
    const moonTexture = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);

    const celestial = new CelestialLayer(moonTexture);
    const atmosphere = new AtmosphereLayer();
    const aurora = new AuroraLayer();

    expect(celestial.name).toBe('celestial');
    expect(atmosphere.name).toBe('atmosphere');
    expect(aurora.name).toBe('aurora');

    celestial.update(frame);
    atmosphere.update(frame);
    aurora.update(frame);

    // Aurora rotates its Earth-aligned child with earthRotationRad
    const earthChild = aurora.group.children[0];
    expect(earthChild).toBeDefined();
    expect(earthChild?.rotation.y).toBeCloseTo(frame.ephemeris.earthRotationRad, 6);

    celestial.dispose();
    atmosphere.dispose();
    aurora.dispose();
    moonTexture.dispose();
  });

  it('culls airglow above 6,500 km, culls aurora above 30,000 km, and enforces optimized mesh budgets', () => {
    const dummyTex = new THREE.DataTexture(new Uint8Array([128, 128, 128, 255]), 1, 1);
    const celestial = new CelestialLayer(dummyTex);
    const earth = new EarthSurfaceLayer({
      day: dummyTex,
      night: dummyTex,
      clouds: dummyTex,
      specular: dummyTex,
      normal: dummyTex,
    });
    const clouds = new CloudWeatherLayer(dummyTex);
    const atmosphere = new AtmosphereLayer();
    const aurora = new AuroraLayer();

    const milkyWayMesh = celestial.group.children[0];
    const starPoints = celestial.group.children[1];
    const moonMesh = celestial.group.children[3];
    expect(moonMesh?.renderOrder).toBe(0);
    expect(earth.group.children[0]?.renderOrder).toBe(1);
    expect(milkyWayMesh?.renderOrder).toBe(2);
    expect(starPoints?.renderOrder).toBe(-10);

    const countTriangles = (root: THREE.Object3D): number => {
      let tris = 0;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const idx = obj.geometry.getIndex();
          const pos = obj.geometry.getAttribute('position');
          if (idx) {
            tris += idx.count / 3;
          } else if (pos) {
            tris += pos.count / 3;
          }
        }
      });
      return tris;
    };

    const countVertices = (root: THREE.Object3D): number => {
      let verts = 0;
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const pos = obj.geometry.getAttribute('position');
          if (pos) verts += pos.count;
        }
      });
      return verts;
    };

    // Three.js SphereGeometry(r, W, H) emits 1 triangle per width segment on both polar cap rows -> W * (H - 1) * 2 tris
    expect(countTriangles(earth.group)).toBe(96 * 63 * 2);
    expect(countTriangles(clouds.group)).toBe(96 * 63 * 2);
    expect(countTriangles(atmosphere.group)).toBe(2 * 64 * 47 * 2);
    expect(countTriangles(aurora.group)).toBe(2 * 6 * 128 * 6 * 2);
    expect(countVertices(aurora.group)).toBe(2 * 6 * 129 * 7);

    const atmoMesh = atmosphere.group.children[0];
    const airglowMesh = atmosphere.group.children[1];
    expect(atmoMesh).toBeDefined();
    expect(airglowMesh).toBeDefined();

    const leoFrame = createTestFrame();
    atmosphere.update(leoFrame);
    aurora.update(leoFrame);
    expect(airglowMesh?.visible).toBe(true);
    expect(aurora.group.visible).toBe(true);

    const meoFrame: FrameContext = {
      ...leoFrame,
      telemetry: { ...leoFrame.telemetry, altitudeKm: 8000, regime: 'MEO' },
    };
    atmosphere.update(meoFrame);
    aurora.update(meoFrame);
    expect(atmoMesh?.visible).toBe(true);
    expect(airglowMesh?.visible).toBe(false);
    expect(aurora.group.visible).toBe(true);

    const geoFrame: FrameContext = {
      ...leoFrame,
      telemetry: { ...leoFrame.telemetry, altitudeKm: 35786, regime: 'GEO' },
    };
    atmosphere.update(geoFrame);
    aurora.update(geoFrame);
    expect(airglowMesh?.visible).toBe(false);
    expect(aurora.group.visible).toBe(false);

    atmosphere.update(leoFrame);
    aurora.update(leoFrame);
    expect(airglowMesh?.visible).toBe(true);
    expect(aurora.group.visible).toBe(true);

    celestial.dispose();
    earth.dispose();
    clouds.dispose();
    atmosphere.dispose();
    aurora.dispose();
    dummyTex.dispose();
  });
});
