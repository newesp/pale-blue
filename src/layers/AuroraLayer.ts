import * as THREE from 'three';
import {
  AURORA_BASE_RADIUS,
  AURORA_TOP_RADIUS,
  GEOMAG_NORTH_LAT_DEG,
  GEOMAG_NORTH_LON_DEG,
} from '../domain/constants';
import { latLonDegToLocalUnit } from '../domain/ephemeris';
import type { FrameContext, SceneLayer } from '../domain/types';

const AZIMUTH_SEGMENTS = 220;
const VERTICAL_SEGMENTS = 20;
const RIBBONS_PER_POLE = 6;
const DEG_TO_RAD = Math.PI / 180;
const TWO_PI = Math.PI * 2;

interface RibbonConfig {
  readonly baseLatDeg: number;
  readonly seed: number;
  readonly phase1: number;
  readonly phase2: number;
  readonly phase3: number;
  readonly phase4: number;
  readonly ampScale: number;
  readonly intensity: number;
}

const RIBBON_CONFIGS: readonly RibbonConfig[] = [
  { baseLatDeg: 65.4, seed: 1.13, phase1: 0.25, phase2: 1.70, phase3: 0.90, phase4: 2.40, ampScale: 1.10, intensity: 0.78 },
  { baseLatDeg: 67.1, seed: 2.47, phase1: 1.40, phase2: 0.35, phase3: 2.80, phase4: 0.65, ampScale: 1.00, intensity: 1.00 },
  { baseLatDeg: 68.7, seed: 3.81, phase1: 2.65, phase2: 2.15, phase3: 1.15, phase4: 4.10, ampScale: 0.95, intensity: 1.05 },
  { baseLatDeg: 70.3, seed: 5.19, phase1: 4.10, phase2: 3.40, phase3: 3.70, phase4: 1.85, ampScale: 0.90, intensity: 0.92 },
  { baseLatDeg: 71.9, seed: 6.53, phase1: 5.20, phase2: 4.80, phase3: 0.45, phase4: 5.30, ampScale: 0.85, intensity: 0.74 },
  { baseLatDeg: 73.6, seed: 7.97, phase1: 0.95, phase2: 5.60, phase3: 4.95, phase4: 3.20, ampScale: 0.80, intensity: 0.58 },
];

const AURORA_VERTEX_SHADER = /* glsl */ `
attribute float aPhi;
attribute float aSeed;
attribute float aRibbonIntensity;

uniform float uTime;
uniform float uKpIndex;

varying vec2 vUv;
varying float vPhi;
varying float vSeed;
varying float vRibbonIntensity;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

void main() {
  vUv = uv;
  vPhi = aPhi;
  vSeed = aSeed;
  vRibbonIntensity = aRibbonIntensity;

  float kpNorm = clamp(uKpIndex / 9.0, 0.0, 1.0);
  float waveSpeed = mix(0.75, 1.65, kpNorm);

  // Traveling geomagnetic substorm ripple along the curtain normal
  float wave1 = sin(aPhi * 4.0 + uTime * 0.24 * waveSpeed + aSeed * 2.1);
  float wave2 = cos(aPhi * 9.0 - uTime * 0.38 * waveSpeed + aSeed * 3.7);
  float sway = (wave1 * 0.016 + wave2 * 0.007) * (0.25 + 0.75 * uv.y);

  // Equatorward oval expansion with rising Kp index (-normal points equatorward for both poles)
  float ovalExpansion = clamp((uKpIndex - 3.5) * 0.055, -0.10, 0.32);
  float baseRadius = length(position);
  vec3 displaced = normalize(position + normal * (sway - ovalExpansion)) * baseRadius;

  vec4 worldPosition = modelMatrix * vec4(displaced, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);

  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const AURORA_FRAGMENT_SHADER = /* glsl */ `
uniform float uTime;
uniform vec3 uSunDirection;
uniform float uStarExposure;
uniform float uAltitudeKm;
uniform float uKpIndex;

varying vec2 vUv;
varying float vPhi;
varying float vSeed;
varying float vRibbonIntensity;
varying vec3 vWorldPos;
varying vec3 vWorldNormal;

// 3D Simplex Noise (Ashima / Gustavson)
vec4 permute(vec4 x) {
  return mod(((x * 34.0) + 1.0) * x, 289.0);
}

vec4 taylorInvSqrt(vec4 r) {
  return 1.79284291400159 - 0.85373472095314 * r;
}

float snoise(vec3 v) {
  const vec2 C = vec2(1.0 / 6.0, 1.0 / 3.0);
  const vec4 D = vec4(0.0, 0.5, 1.0, 2.0);

  vec3 i = floor(v + dot(v, C.yyy));
  vec3 x0 = v - i + dot(i, C.xxx);

  vec3 g = step(x0.yzx, x0.xyz);
  vec3 l = 1.0 - g;
  vec3 i1 = min(g.xyz, l.zxy);
  vec3 i2 = max(g.xyz, l.zxy);

  vec3 x1 = x0 - i1 + C.xxx;
  vec3 x2 = x0 - i2 + C.yyy;
  vec3 x3 = x0 - D.yyy;

  i = mod(i, 289.0);
  vec4 p = permute(
    permute(
      permute(i.z + vec4(0.0, i1.z, i2.z, 1.0)) +
      i.y + vec4(0.0, i1.y, i2.y, 1.0)
    ) +
    i.x + vec4(0.0, i1.x, i2.x, 1.0)
  );

  float n_ = 1.0 / 7.0;
  vec3 ns = n_ * D.wyz - D.xzx;

  vec4 j = p - 49.0 * floor(p * ns.z * ns.z);
  vec4 x_ = floor(j * ns.z);
  vec4 y_ = floor(j - 7.0 * x_);

  vec4 x = x_ * ns.x + ns.yyyy;
  vec4 y = y_ * ns.x + ns.yyyy;
  vec4 h = 1.0 - abs(x) - abs(y);

  vec4 b0 = vec4(x.xy, y.xy);
  vec4 b1 = vec4(x.zw, y.zw);

  vec4 s0 = floor(b0) * 2.0 + 1.0;
  vec4 s1 = floor(b1) * 2.0 + 1.0;
  vec4 sh = -step(h, vec4(0.0));

  vec4 a0 = b0.xzyw + s0.xzyw * sh.xxyy;
  vec4 a1 = b1.xzyw + s1.xzyw * sh.zzww;

  vec3 p0 = vec3(a0.xy, h.x);
  vec3 p1 = vec3(a0.zw, h.y);
  vec3 p2 = vec3(a1.xy, h.z);
  vec3 p3 = vec3(a1.zw, h.w);

  vec4 norm = taylorInvSqrt(vec4(dot(p0, p0), dot(p1, p1), dot(p2, p2), dot(p3, p3)));
  p0 *= norm.x;
  p1 *= norm.y;
  p2 *= norm.z;
  p3 *= norm.w;

  vec4 m = max(0.6 - vec4(dot(x0, x0), dot(x1, x1), dot(x2, x2), dot(x3, x3)), 0.0);
  m = m * m;
  return 42.0 * dot(m * m, vec4(dot(p0, x0), dot(p1, x1), dot(p2, x2), dot(p3, x3)));
}

void main() {
  // Completely fade out aurora above 30,000 km so GEO and deep space have zero polar edge artifacts
  float altScale = 1.0 - smoothstep(8000.0, 30000.0, uAltitudeKm);
  if (altScale <= 0.001) discard;

  float kpNorm = clamp(uKpIndex / 9.0, 0.0, 1.0);
  float h = vUv.y;
  // Seam-free periodic coordinates around the 360-degree oval
  vec2 ring = vec2(cos(vPhi), sin(vPhi));

  // Large-scale traveling geomagnetic arc envelopes (breaks ring into dramatic active arcs)
  float arcWave = snoise(vec3(ring * 2.8, vSeed * 1.3 + uTime * 0.045));
  float substormSurge = snoise(vec3(ring * 5.6 + vec2(uTime * 0.08, -uTime * 0.06), vSeed * 2.1));
  float arcMask = smoothstep(-0.32, 0.52, arcWave * 0.65 + substormSurge * 0.35);

  // Fine vertical magnetic-field-aligned ray striations
  float rayCoarse = snoise(vec3(ring * 15.0 + vec2(uTime * 0.14, 0.0), vSeed * 3.9 + h * 0.22));
  float rayFine = snoise(vec3(ring * 34.0 - vec2(0.0, uTime * 0.22), vSeed * 6.3 + h * 0.38));
  float rayShimmer = snoise(vec3(ring * 52.0 + vec2(uTime * 0.35, -uTime * 0.28), vSeed * 9.1 + h * 0.55));
  float rays = clamp(
    0.32 + 0.55 * smoothstep(-0.15, 0.78, rayCoarse) +
    0.34 * smoothstep(0.05, 0.85, rayFine) +
    0.16 * smoothstep(0.15, 0.90, rayShimmer),
    0.0,
    1.5
  );

  // Vary vertical reach per ray so bright filaments climb higher into the upper thermosphere
  float rayHeightFactor = clamp(0.68 + 0.38 * rayCoarse, 0.45, 1.08);
  float hScaled = clamp(h / rayHeightFactor, 0.0, 1.0);

  // Crisp 105 km lower precipitation boundary and soft wispy upper fade
  float bottomFade = smoothstep(0.0, 0.11, h);
  float topFade = pow(1.0 - smoothstep(0.14, 1.0, hScaled), 1.65);
  float lowerCoreBoost = exp(-pow((h - 0.16) / 0.14, 2.0)) * 0.85 + 0.38;
  float verticalProfile = bottomFade * topFade * lowerCoreBoost;

  // Authentic thermospheric emission spectrum:
  // Faint N2+ magenta-pink on brightest bottom tips -> 557.7 nm O emerald green -> teal -> 630.0 nm O violet/crimson
  vec3 n2Lower = vec3(0.86, 0.20, 0.56);
  vec3 oxygenGreen = vec3(0.12, 0.96, 0.44);
  vec3 midTeal = vec3(0.08, 0.74, 0.78);
  vec3 oxygenViolet = vec3(0.54, 0.16, 0.66);
  vec3 oxygenCrimson = vec3(0.76, 0.12, 0.26);

  vec3 spectrum = mix(oxygenGreen, midTeal, smoothstep(0.32, 0.58, h));
  float upperRedBoost = mix(0.65, 1.25, kpNorm);
  spectrum = mix(spectrum, oxygenViolet * upperRedBoost, smoothstep(0.55, 0.78, h));
  spectrum = mix(spectrum, oxygenCrimson * upperRedBoost, smoothstep(0.74, 0.96, h));

  float lowerPinkMask = smoothstep(0.14, 0.03, h) * smoothstep(0.75, 1.25, rays) * mix(0.28, 0.58, kpNorm);
  spectrum = mix(spectrum, n2Lower, lowerPinkMask);

  // Brighter on night & twilight side; softened on bright noon side
  vec3 radial = normalize(vWorldPos);
  float sunDot = dot(radial, normalize(uSunDirection));
  float dayNightFactor = mix(1.0, 0.14, smoothstep(-0.14, 0.42, sunDot));

  // Gentle optical-depth boost when viewing curtains obliquely without harsh edge spikes
  vec3 viewDir = normalize(cameraPosition - vWorldPos);
  float absNdotV = abs(dot(normalize(vWorldNormal), viewDir));
  float viewWeight = mix(1.22, 0.62, smoothstep(0.08, 0.88, absNdotV));

  // Scale aurora radiance with NOAA Kp geomagnetic activity (quiet Kp 0-1 -> soft, storm Kp 6-9 -> intense)
  float kpIntensity = mix(0.32, 1.85, pow(kpNorm, 0.85));
  float exposureScale = mix(0.68, 1.25, clamp((uStarExposure - 0.5) / 1.0, 0.0, 1.0));
  float intensity =
    verticalProfile * arcMask * rays * vRibbonIntensity *
    dayNightFactor * viewWeight * exposureScale * altScale * kpIntensity * 0.72;

  gl_FragColor = vec4(spectrum * intensity, 1.0);
}
`;

function buildPolarOvalGeometry(poleSign: 1 | -1): THREE.BufferGeometry {
  const vertsPerRibbon = (AZIMUTH_SEGMENTS + 1) * (VERTICAL_SEGMENTS + 1);
  const totalVerts = vertsPerRibbon * RIBBONS_PER_POLE;
  const trisPerRibbon = AZIMUTH_SEGMENTS * VERTICAL_SEGMENTS * 2;
  const totalIndices = trisPerRibbon * 3 * RIBBONS_PER_POLE;

  const positions = new Float32Array(totalVerts * 3);
  const normals = new Float32Array(totalVerts * 3);
  const uvs = new Float32Array(totalVerts * 2);
  const phis = new Float32Array(totalVerts);
  const seeds = new Float32Array(totalVerts);
  const intensities = new Float32Array(totalVerts);
  const indices = new Uint32Array(totalIndices);

  const poleSeedOffset = poleSign > 0 ? 0.0 : 17.3;
  let vCursor = 0;
  let iCursor = 0;

  for (let rIdx = 0; rIdx < RIBBONS_PER_POLE; rIdx += 1) {
    const cfg = RIBBON_CONFIGS[rIdx];
    if (!cfg) continue;

    const ribbonBaseVertex = vCursor;
    const ribbonSeed = cfg.seed + poleSeedOffset;

    for (let i = 0; i <= AZIMUTH_SEGMENTS; i += 1) {
      const u = i / AZIMUTH_SEGMENTS;
      const phi = u * TWO_PI;
      const cosPhi = Math.cos(phi);
      const sinPhi = Math.sin(phi);

      // Multi-harmonic meandering curtain path (seamlessly closed at phi = 0 / 2*PI)
      const meanderDeg =
        cfg.ampScale *
        (1.35 * Math.sin(2 * phi + cfg.phase1 + poleSeedOffset) +
          0.85 * Math.cos(3 * phi + cfg.phase2) +
          0.52 * Math.sin(5 * phi + cfg.phase3) +
          0.32 * Math.cos(7 * phi + cfg.phase4));

      const baseLatDeg = Math.max(62.5, Math.min(77.0, cfg.baseLatDeg + meanderDeg));

      for (let j = 0; j <= VERTICAL_SEGMENTS; j += 1) {
        const v = j / VERTICAL_SEGMENTS;
        const radius = AURORA_BASE_RADIUS + (AURORA_TOP_RADIUS - AURORA_BASE_RADIUS) * v;

        // Subtle dipole magnetic field line curvature with altitude
        const fieldLineTiltDeg = -0.55 * v;
        const latRad = poleSign * (baseLatDeg + fieldLineTiltDeg) * DEG_TO_RAD;
        const cosLat = Math.cos(latRad);
        const sinLat = Math.sin(latRad);

        const px = radius * cosLat * cosPhi;
        const py = radius * sinLat;
        const pz = -radius * cosLat * sinPhi;

        // Meridional tangent unit vector serves as curtain outward normal
        const nx = -sinLat * cosPhi * poleSign;
        const ny = cosLat * poleSign;
        const nz = sinLat * sinPhi * poleSign;

        positions[vCursor * 3] = px;
        positions[vCursor * 3 + 1] = py;
        positions[vCursor * 3 + 2] = pz;

        normals[vCursor * 3] = nx;
        normals[vCursor * 3 + 1] = ny;
        normals[vCursor * 3 + 2] = nz;

        uvs[vCursor * 2] = u;
        uvs[vCursor * 2 + 1] = v;

        phis[vCursor] = phi;
        seeds[vCursor] = ribbonSeed;
        intensities[vCursor] = cfg.intensity;
        vCursor += 1;
      }
    }

    const rowStride = VERTICAL_SEGMENTS + 1;
    for (let i = 0; i < AZIMUTH_SEGMENTS; i += 1) {
      for (let j = 0; j < VERTICAL_SEGMENTS; j += 1) {
        const a = ribbonBaseVertex + i * rowStride + j;
        const b = ribbonBaseVertex + (i + 1) * rowStride + j;
        const c = ribbonBaseVertex + (i + 1) * rowStride + (j + 1);
        const d = ribbonBaseVertex + i * rowStride + (j + 1);

        indices[iCursor++] = a;
        indices[iCursor++] = b;
        indices[iCursor++] = c;

        indices[iCursor++] = a;
        indices[iCursor++] = c;
        indices[iCursor++] = d;
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geometry.setAttribute('aPhi', new THREE.BufferAttribute(phis, 1));
  geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
  geometry.setAttribute('aRibbonIntensity', new THREE.BufferAttribute(intensities, 1));
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  return geometry;
}

export class AuroraLayer implements SceneLayer {
  public readonly name = 'aurora';
  public readonly group = new THREE.Group();

  private readonly earthAlignedGroup = new THREE.Group();
  private readonly geomagGroup = new THREE.Group();

  private readonly borealisGeometry: THREE.BufferGeometry;
  private readonly australisGeometry: THREE.BufferGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly borealisMesh: THREE.Mesh;
  private readonly australisMesh: THREE.Mesh;

  private readonly uniforms = {
    uTime: { value: 0.0 },
    uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
    uStarExposure: { value: 1.0 },
    uAltitudeKm: { value: 408.0 },
    uKpIndex: { value: 3.5 },
  };

  constructor() {
    this.group.name = this.name;

    // Anchor auroral ovals to the real tilted geomagnetic axis inside an Earth-rotating child group
    const geomagNorth = latLonDegToLocalUnit(GEOMAG_NORTH_LAT_DEG, GEOMAG_NORTH_LON_DEG);
    this.geomagGroup.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), geomagNorth);
    this.earthAlignedGroup.add(this.geomagGroup);
    this.group.add(this.earthAlignedGroup);

    this.material = new THREE.ShaderMaterial({
      vertexShader: AURORA_VERTEX_SHADER,
      fragmentShader: AURORA_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });

    this.borealisGeometry = buildPolarOvalGeometry(1);
    this.borealisMesh = new THREE.Mesh(this.borealisGeometry, this.material);
    this.borealisMesh.name = 'aurora-borealis';
    this.borealisMesh.renderOrder = 6;
    this.geomagGroup.add(this.borealisMesh);

    this.australisGeometry = buildPolarOvalGeometry(-1);
    this.australisMesh = new THREE.Mesh(this.australisGeometry, this.material);
    this.australisMesh.name = 'aurora-australis';
    this.australisMesh.renderOrder = 6;
    this.geomagGroup.add(this.australisMesh);
  }

  public update(frame: FrameContext): void {
    this.earthAlignedGroup.rotation.y = frame.ephemeris.earthRotationRad;
    this.uniforms.uTime.value = frame.elapsedSec;
    this.uniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
    this.uniforms.uStarExposure.value = frame.telemetry.starExposure;
    this.uniforms.uAltitudeKm.value = frame.telemetry.altitudeKm;
    this.uniforms.uKpIndex.value = frame.state.kpIndex;
  }

  public dispose(): void {
    this.borealisGeometry.dispose();
    this.australisGeometry.dispose();
    this.material.dispose();
  }
}
