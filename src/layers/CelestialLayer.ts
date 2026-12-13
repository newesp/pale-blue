import * as THREE from 'three';
import {
  MOON_RADIUS,
  SKY_DOME_RADIUS,
  SUN_DISTANCE_UNITS,
} from '../domain/constants';
import type { FrameContext, SceneLayer } from '../domain/types';

export interface BrightStarRecord {
  readonly name: string;
  /** J2000 Right Ascension in decimal hours [0, 24). */
  readonly raHours: number;
  /** J2000 Declination in decimal degrees [-90, 90]. */
  readonly decDeg: number;
  /** Apparent visual V magnitude. */
  readonly mag: number;
  /** B-V color index. */
  readonly bv: number;
}

/**
 * Curated catalog of brightest navigation and constellation landmark stars (J2000).
 * Coordinates, V magnitudes, and B-V color indices follow Hipparcos / Yale Bright Star Catalog values.
 */
export const BRIGHT_STAR_CATALOG: readonly BrightStarRecord[] = [
  // Brightest stars in the sky & navigational landmarks
  { name: 'Sirius', raHours: 6.7525, decDeg: -16.7161, mag: -1.46, bv: 0.00 },
  { name: 'Canopus', raHours: 6.3992, decDeg: -52.6957, mag: -0.74, bv: 0.15 },
  { name: 'Rigil Kentaurus', raHours: 14.6601, decDeg: -60.8340, mag: -0.27, bv: 0.71 },
  { name: 'Arcturus', raHours: 14.2610, decDeg: 19.1824, mag: -0.05, bv: 1.23 },
  { name: 'Vega', raHours: 18.6156, decDeg: 38.7837, mag: 0.03, bv: 0.00 },
  { name: 'Capella', raHours: 5.2782, decDeg: 45.9980, mag: 0.08, bv: 0.80 },
  { name: 'Rigel', raHours: 5.2423, decDeg: -8.2016, mag: 0.13, bv: -0.03 },
  { name: 'Procyon', raHours: 7.6550, decDeg: 5.2250, mag: 0.34, bv: 0.42 },
  { name: 'Achernar', raHours: 1.6286, decDeg: -57.2368, mag: 0.46, bv: -0.16 },
  { name: 'Betelgeuse', raHours: 5.9195, decDeg: 7.4071, mag: 0.50, bv: 1.85 },
  { name: 'Hadar', raHours: 14.0637, decDeg: -60.3730, mag: 0.61, bv: -0.23 },
  { name: 'Altair', raHours: 19.8464, decDeg: 8.8683, mag: 0.76, bv: 0.22 },
  { name: 'Acrux', raHours: 12.4433, decDeg: -63.0991, mag: 0.76, bv: -0.24 },
  { name: 'Aldebaran', raHours: 4.5987, decDeg: 16.5093, mag: 0.86, bv: 1.54 },
  { name: 'Spica', raHours: 13.4199, decDeg: -11.1613, mag: 0.97, bv: -0.23 },
  { name: 'Antares', raHours: 16.4901, decDeg: -26.4320, mag: 1.06, bv: 1.83 },
  { name: 'Pollux', raHours: 7.7553, decDeg: 28.0262, mag: 1.14, bv: 1.00 },
  { name: 'Fomalhaut', raHours: 22.9608, decDeg: -29.6222, mag: 1.16, bv: 0.09 },
  { name: 'Deneb', raHours: 20.6905, decDeg: 45.2803, mag: 1.25, bv: 0.09 },
  { name: 'Mimosa', raHours: 12.7953, decDeg: -59.6888, mag: 1.25, bv: -0.23 },
  { name: 'Regulus', raHours: 10.1395, decDeg: 11.9672, mag: 1.35, bv: -0.11 },
  { name: 'Adhara', raHours: 6.9771, decDeg: -28.9721, mag: 1.50, bv: -0.21 },
  { name: 'Castor', raHours: 7.5767, decDeg: 31.8883, mag: 1.58, bv: 0.03 },
  { name: 'Shaula', raHours: 17.5601, decDeg: -37.1038, mag: 1.62, bv: -0.22 },

  // Orion
  { name: 'Bellatrix', raHours: 5.4189, decDeg: 6.3497, mag: 1.64, bv: -0.22 },
  { name: 'Elnath', raHours: 5.4382, decDeg: 28.6075, mag: 1.65, bv: -0.13 },
  { name: 'Alnilam', raHours: 5.6036, decDeg: -1.2019, mag: 1.69, bv: -0.18 },
  { name: 'Alnitak', raHours: 5.6793, decDeg: -1.9426, mag: 1.77, bv: -0.21 },
  { name: 'Saiph', raHours: 5.7959, decDeg: -9.6696, mag: 2.09, bv: -0.17 },
  { name: 'Mintaka', raHours: 5.5334, decDeg: -0.2991, mag: 2.23, bv: -0.22 },

  // Ursa Minor & Big Dipper (Ursa Major)
  { name: 'Polaris', raHours: 2.5303, decDeg: 89.2641, mag: 1.98, bv: 0.60 },
  { name: 'Kochab', raHours: 14.8451, decDeg: 74.1555, mag: 2.08, bv: 1.47 },
  { name: 'Pherkad', raHours: 15.3455, decDeg: 71.8340, mag: 3.05, bv: 0.05 },
  { name: 'Alioth', raHours: 12.9005, decDeg: 55.9598, mag: 1.77, bv: -0.02 },
  { name: 'Dubhe', raHours: 11.0621, decDeg: 61.7510, mag: 1.79, bv: 1.07 },
  { name: 'Alkaid', raHours: 13.7923, decDeg: 49.3133, mag: 1.86, bv: -0.19 },
  { name: 'Mizar', raHours: 13.3988, decDeg: 54.9254, mag: 2.23, bv: 0.02 },
  { name: 'Merak', raHours: 11.0307, decDeg: 56.3824, mag: 2.37, bv: -0.02 },
  { name: 'Phecda', raHours: 11.8972, decDeg: 53.6948, mag: 2.44, bv: 0.00 },
  { name: 'Megrez', raHours: 12.2570, decDeg: 57.0326, mag: 3.31, bv: 0.08 },

  // Southern Cross (Crux)
  { name: 'Gacrux', raHours: 12.5194, decDeg: -57.1132, mag: 1.63, bv: 1.59 },
  { name: 'Imai', raHours: 12.2524, decDeg: -58.7489, mag: 2.79, bv: -0.23 },

  // Cassiopeia
  { name: 'Schedar', raHours: 0.6751, decDeg: 56.5373, mag: 2.24, bv: 1.17 },
  { name: 'Caph', raHours: 0.1529, decDeg: 59.1498, mag: 2.28, bv: 0.34 },
  { name: 'Gamma Cas', raHours: 0.9451, decDeg: 60.7167, mag: 2.47, bv: -0.15 },
  { name: 'Ruchbah', raHours: 1.4303, decDeg: 60.2353, mag: 2.68, bv: 0.13 },
  { name: 'Segin', raHours: 1.9066, decDeg: 63.6701, mag: 3.38, bv: -0.15 },

  // Pleiades & Taurus
  { name: 'Alcyone', raHours: 3.7914, decDeg: 24.1051, mag: 2.87, bv: -0.09 },
  { name: 'Tianguan', raHours: 5.6274, decDeg: 21.1425, mag: 3.00, bv: -0.19 },
  { name: 'Ain', raHours: 4.4769, decDeg: 19.1804, mag: 3.53, bv: 1.01 },

  // Scorpius
  { name: 'Sargas', raHours: 17.6220, decDeg: -42.9978, mag: 1.86, bv: 0.40 },
  { name: 'Dschubba', raHours: 16.0056, decDeg: -22.6217, mag: 2.32, bv: -0.12 },
  { name: 'Larawag', raHours: 16.8361, decDeg: -34.2932, mag: 2.29, bv: 1.15 },
  { name: 'Acrab', raHours: 16.0906, decDeg: -19.8055, mag: 2.62, bv: -0.07 },
  { name: 'Lesath', raHours: 17.5127, decDeg: -37.2958, mag: 2.70, bv: -0.22 },

  // Cygnus
  { name: 'Sadr', raHours: 20.3705, decDeg: 40.2567, mag: 2.23, bv: 0.67 },
  { name: 'Gienah Cygni', raHours: 20.7702, decDeg: 33.9703, mag: 2.48, bv: 1.03 },
  { name: 'Fawaris', raHours: 19.7496, decDeg: 45.1308, mag: 2.87, bv: -0.03 },
  { name: 'Albireo', raHours: 19.5120, decDeg: 27.9597, mag: 3.05, bv: 1.13 },

  // Lyra & Aquila
  { name: 'Sulafat', raHours: 18.9824, decDeg: 32.6896, mag: 3.25, bv: -0.05 },
  { name: 'Sheliak', raHours: 18.8347, decDeg: 33.3627, mag: 3.52, bv: 0.00 },
  { name: 'Tarazed', raHours: 19.7710, decDeg: 10.6133, mag: 2.72, bv: 1.52 },
  { name: 'Okab', raHours: 19.0902, decDeg: 13.8635, mag: 2.99, bv: 0.01 },
  { name: 'Alshain', raHours: 19.9219, decDeg: 6.4068, mag: 3.71, bv: 0.86 },

  // Leo
  { name: 'Denebola', raHours: 11.8177, decDeg: 14.5721, mag: 2.14, bv: 0.09 },
  { name: 'Algieba', raHours: 10.3329, decDeg: 19.8415, mag: 2.28, bv: 1.15 },
  { name: 'Zosma', raHours: 11.2351, decDeg: 20.5237, mag: 2.56, bv: 0.12 },

  // Perseus
  { name: 'Mirfak', raHours: 3.4054, decDeg: 49.8612, mag: 1.79, bv: 0.48 },
  { name: 'Algol', raHours: 3.1361, decDeg: 40.9556, mag: 2.12, bv: -0.05 },
  { name: 'Atik', raHours: 3.9023, decDeg: 31.8836, mag: 2.85, bv: 0.12 },

  // Additional bright sky landmarks (Southern & Northern hemispheres)
  { name: 'Miaplacidus', raHours: 9.2200, decDeg: -69.7172, mag: 1.67, bv: 0.00 },
  { name: 'Alnair', raHours: 22.1372, decDeg: -46.9610, mag: 1.74, bv: -0.13 },
  { name: 'Regor', raHours: 8.1589, decDeg: -47.3366, mag: 1.78, bv: -0.22 },
  { name: 'Kaus Australis', raHours: 18.4029, decDeg: -34.3846, mag: 1.85, bv: -0.03 },
  { name: 'Wezen', raHours: 7.1399, decDeg: -26.3932, mag: 1.83, bv: 0.67 },
  { name: 'Avior', raHours: 8.3752, decDeg: -59.5095, mag: 1.86, bv: 1.28 },
  { name: 'Menkalinan', raHours: 5.9921, decDeg: 44.9474, mag: 1.90, bv: 0.03 },
  { name: 'Atria', raHours: 16.8111, decDeg: -69.0277, mag: 1.91, bv: 1.44 },
  { name: 'Alhena', raHours: 6.6285, decDeg: 16.3993, mag: 1.93, bv: 0.00 },
  { name: 'Peacock', raHours: 20.4275, decDeg: -56.7351, mag: 1.94, bv: -0.20 },
  { name: 'Mirzam', raHours: 6.3783, decDeg: -17.9559, mag: 1.98, bv: -0.23 },
  { name: 'Alphard', raHours: 9.4598, decDeg: -8.6586, mag: 1.99, bv: 1.44 },
  { name: 'Hamal', raHours: 2.1196, decDeg: 23.4624, mag: 2.01, bv: 1.15 },
  { name: 'Diphda', raHours: 0.7265, decDeg: -17.9866, mag: 2.04, bv: 1.02 },
  { name: 'Nunki', raHours: 18.9211, decDeg: -26.2967, mag: 2.05, bv: -0.20 },
  { name: 'Menkent', raHours: 14.1114, decDeg: -36.3700, mag: 2.06, bv: 1.01 },
  { name: 'Mirach', raHours: 1.1622, decDeg: 35.6206, mag: 2.07, bv: 1.58 },
  { name: 'Alpheratz', raHours: 0.1398, decDeg: 29.0904, mag: 2.07, bv: -0.11 },
  { name: 'Rasalhague', raHours: 17.5822, decDeg: 12.5600, mag: 2.08, bv: 0.15 },
  { name: 'Almach', raHours: 2.0650, decDeg: 42.3297, mag: 2.10, bv: 1.37 },
  { name: 'Enif', raHours: 21.7364, decDeg: 9.8750, mag: 2.38, bv: 1.52 },
  { name: 'Markab', raHours: 23.0793, decDeg: 15.2053, mag: 2.49, bv: -0.04 },
];

const BACKGROUND_STAR_COUNT = 14000;
const DEG_TO_RAD = Math.PI / 180;
const HOURS_TO_RAD = (15 * Math.PI) / 180;

// IAU J2000 Galactic coordinate anchors
const NGP_RA_RAD = 192.85948 * DEG_TO_RAD;
const NGP_DEC_RAD = 27.12825 * DEG_TO_RAD;
const GC_RA_RAD = 266.4051 * DEG_TO_RAD;
const GC_DEC_RAD = -28.936175 * DEG_TO_RAD;

function equatorialToEciUnit(raRad: number, decRad: number): THREE.Vector3 {
  const cosDec = Math.cos(decRad);
  return new THREE.Vector3(
    cosDec * Math.cos(raRad),
    Math.sin(decRad),
    -cosDec * Math.sin(raRad)
  ).normalize();
}

const GALACTIC_X = equatorialToEciUnit(GC_RA_RAD, GC_DEC_RAD);
const GALACTIC_Z = equatorialToEciUnit(NGP_RA_RAD, NGP_DEC_RAD);
const GALACTIC_Y = new THREE.Vector3().crossVectors(GALACTIC_Z, GALACTIC_X).normalize();

function srgbChannelToLinear(c: number): number {
  const clamped = Math.max(0, Math.min(1, c));
  return clamped <= 0.04045 ? clamped / 12.92 : Math.pow((clamped + 0.055) / 1.055, 2.4);
}

/**
 * Convert astronomical B-V color index to normalized linear RGB via Ballesteros (2012)
 * effective temperature and Planckian sRGB blackbody approximation.
 */
export function bvToLinearRgb(bv: number): [number, number, number] {
  const clampedBv = Math.max(-0.4, Math.min(2.0, bv));
  // Ballesteros (2012) formula: B-V -> effective temperature in Kelvin
  const kelvin =
    4600 * (1 / (0.92 * clampedBv + 1.7) + 1 / (0.92 * clampedBv + 0.62));
  const temp = kelvin / 100;

  let rSrgb: number;
  let gSrgb: number;
  let bSrgb: number;

  if (temp <= 66) {
    rSrgb = 1.0;
    gSrgb = (99.4708025861 * Math.log(Math.max(1, temp)) - 161.1195681661) / 255;
    if (temp <= 19) {
      bSrgb = 0.0;
    } else {
      bSrgb = (138.5177312231 * Math.log(temp - 10) - 305.0447927307) / 255;
    }
  } else {
    const tMinus60 = temp - 60;
    rSrgb = (329.698727446 * Math.pow(tMinus60, -0.1332047592)) / 255;
    gSrgb = (288.1221695283 * Math.pow(tMinus60, -0.0755148492)) / 255;
    bSrgb = 1.0;
  }

  const rLin = srgbChannelToLinear(rSrgb);
  const gLin = srgbChannelToLinear(gSrgb);
  const bLin = srgbChannelToLinear(bSrgb);
  const maxChannel = Math.max(rLin, gLin, bLin, 1e-4);

  return [rLin / maxChannel, gLin / maxChannel, bLin / maxChannel];
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function sampleGaussian(rng: () => number): number {
  const u1 = Math.max(1e-7, rng());
  const u2 = rng();
  return Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
}

const STAR_VERTEX_SHADER = /* glsl */ `
attribute vec3 aColor;
attribute float aMag;
attribute float aSeed;

uniform float uPixelRatio;
uniform float uStarExposure;
uniform float uTime;

varying vec3 vColor;
varying float vMag;
varying float vBrightness;

void main() {
  vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
  gl_Position = projectionMatrix * mvPosition;

  // Compress astronomical Pogson scale for HDR orbital photography
  float baseFlux = pow(2.512, (2.75 - aMag) * 0.56);
  float shimmer = 1.0 + 0.03 * sin(uTime * (1.4 + aSeed * 2.1) + aSeed * 62.8318);
  vBrightness = baseFlux * shimmer * uStarExposure;
  vColor = aColor;
  vMag = aMag;

  // Give bright stars pixel room for a delicate diffraction cross; keep faint stars crisp pinpoints
  float sizePx = mix(1.55, 5.2, clamp((7.6 - aMag) / 6.3, 0.0, 1.0));
  if (aMag < 1.3) {
    float brightBoost = clamp((1.3 - aMag) / 2.8, 0.0, 1.0);
    sizePx = mix(6.5, 22.0, brightBoost);
  }
  gl_PointSize = clamp(sizePx * uPixelRatio, 1.25, 42.0);
}
`;

const STAR_FRAGMENT_SHADER = /* glsl */ `
varying vec3 vColor;
varying float vMag;
varying float vBrightness;

void main() {
  vec2 p = gl_PointCoord - 0.5;
  float r = length(p) * 2.0;
  if (r > 1.0) discard;

  // Tight Airy-disc core with gentle optical wing
  float coreTightness = vMag < 1.3 ? 44.0 : 18.0;
  float core = exp(-r * r * coreTightness);
  float halo = 0.20 * exp(-r * 5.2) * (1.0 - smoothstep(0.65, 1.0, r));

  // Subtle 4-point optical diffraction cross on bright stars (mag < 1.3)
  float crossMask = 0.0;
  if (vMag < 1.3) {
    float strength = smoothstep(1.3, -1.2, vMag) * 0.42;
    // Slight 12-degree rotation for optical realism
    float c = 0.9781;
    float s = 0.2079;
    vec2 rp = vec2(c * p.x - s * p.y, s * p.x + c * p.y);
    float spikeH = exp(-abs(rp.y) * 52.0) * exp(-abs(rp.x) * 4.4);
    float spikeV = exp(-abs(rp.x) * 52.0) * exp(-abs(rp.y) * 4.4);
    float edgeFade = 1.0 - smoothstep(0.72, 1.0, r);
    crossMask = (spikeH + spikeV) * strength * edgeFade;
  }

  float intensity = (core + halo + crossMask) * vBrightness;
  // Hot star centers gently desaturate toward incandescent white
  vec3 tint = mix(vColor, vec3(1.0), clamp(core * intensity * 0.16, 0.0, 0.65));
  gl_FragColor = vec4(tint * intensity, 1.0);
}
`;

const MILKY_WAY_VERTEX_SHADER = /* glsl */ `
varying vec3 vDir;

void main() {
  vDir = normalize(position);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const MILKY_WAY_RADIANCE_GLSL = /* glsl */ `
uniform vec3 uGalacticX;
uniform vec3 uGalacticY;
uniform vec3 uGalacticZ;

float hash31(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.yzx + 33.33);
  return fract((p.x + p.y) * p.z);
}

float noise3D(vec3 p) {
  vec3 i = floor(p);
  vec3 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);

  float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
  float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
  float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
  float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
  float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
  float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
  float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
  float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

  float nx00 = mix(n000, n100, f.x);
  float nx10 = mix(n010, n110, f.x);
  float nx01 = mix(n001, n101, f.x);
  float nx11 = mix(n011, n111, f.x);

  float nxy0 = mix(nx00, nx10, f.y);
  float nxy1 = mix(nx01, nx11, f.y);

  return mix(nxy0, nxy1, f.z);
}

float fbm(vec3 p) {
  float sum = 0.0;
  float amp = 0.5;
  for (int i = 0; i < 5; i++) {
    sum += amp * noise3D(p);
    p = p * 2.07 + vec3(13.1, 7.7, 19.3);
    amp *= 0.5;
  }
  return sum;
}

vec3 computeMilkyWayRadiance(vec3 d) {
  // Transform ECI direction to IAU J2000 Galactic frame
  vec3 g = vec3(dot(d, uGalacticX), dot(d, uGalacticY), dot(d, uGalacticZ));
  float b = asin(clamp(g.z, -1.0, 1.0));
  float l = atan(g.y, g.x); // 0 = Galactic Center (Sagittarius)

  // Galactic disc latitude profile
  float narrowBand = exp(-pow(b / 0.21, 2.0));
  float broadBand = exp(-pow(b / 0.48, 2.0));

  // Warped 3D noise for spiral star clouds (seam-free on sphere)
  vec3 warp = vec3(
    fbm(g * 3.1 + vec3(1.7, 4.2, 2.9)),
    fbm(g * 3.1 + vec3(8.3, 2.1, 6.4)),
    fbm(g * 3.1 + vec3(4.9, 9.5, 1.3))
  );
  float cloudPrimary = fbm(g * 4.4 + (warp - 0.5) * 1.15);
  float cloudFine = fbm(g * 11.5 + warp * 0.65);

  // Warm golden galactic core bulge centered near l = 0, b = 0
  float coreLong = exp(-pow(l / 0.58, 2.0));
  float coreBulge = coreLong * exp(-pow(b / 0.25, 2.0));

  // Interstellar dust lanes (Great Rift strongest from l = -0.5 to +1.6 rad)
  float riftNoise = fbm(g * 7.8 + vec3(0.0, 0.0, 3.2) + (warp - 0.5) * 0.9);
  float riftRidge = 1.0 - abs(riftNoise * 2.0 - 1.0);
  float riftLongMask = smoothstep(-0.9, 0.15, l) * (1.0 - smoothstep(1.3, 2.5, l));
  float riftLatMask = exp(-pow((b - 0.015 * sin(l * 3.0)) / 0.11, 2.0));
  float dustAbsorption = clamp(
    pow(riftRidge, 2.1) * riftLatMask * (0.48 + 0.44 * riftLongMask),
    0.0,
    0.84
  );

  // Star cloud radiance
  float spiralStrength = (0.35 + 0.95 * smoothstep(0.28, 0.78, cloudPrimary)) *
    (0.65 + 0.35 * cloudFine);
  vec3 coolSpiral = vec3(0.54, 0.68, 0.94) * (narrowBand * 0.85 + broadBand * 0.24) * spiralStrength;
  vec3 warmCore = vec3(0.98, 0.76, 0.50) * coreBulge * (0.65 + 0.55 * cloudPrimary);

  // Restrained faint H-II and reflection nebula hints inside the plane
  float nebulaMask = smoothstep(0.64, 0.86, cloudFine) * narrowBand * (0.4 + 0.6 * coreLong);
  vec3 nebulaHint = vec3(0.75, 0.32, 0.46) * nebulaMask * 0.12;

  return (coolSpiral * 0.13 + warmCore * 0.20 + nebulaHint) * (1.0 - dustAbsorption);
}
`;

const MILKY_WAY_FRAGMENT_SHADER = /* glsl */ `
${MILKY_WAY_RADIANCE_GLSL}
uniform float uStarExposure;

varying vec3 vDir;

void main() {
  vec3 milkyWay = computeMilkyWayRadiance(normalize(vDir));

  // Photographic exposure scaling: nearly black in daylight glare, rich on night side / deep space
  float exposureScale = clamp(uStarExposure * 0.44, 0.05, 1.75);
  vec3 deepSpace = vec3(0.0007, 0.0011, 0.0020);
  vec3 finalColor = deepSpace + milkyWay * exposureScale;

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

const MILKY_WAY_BAKE_FRAGMENT_SHADER = /* glsl */ `
${MILKY_WAY_RADIANCE_GLSL}
varying vec3 vDir;

void main() {
  gl_FragColor = vec4(computeMilkyWayRadiance(normalize(vDir)), 1.0);
}
`;

const MILKY_WAY_BAKED_FRAGMENT_SHADER = /* glsl */ `
uniform samplerCube uMilkyWayCube;
uniform float uStarExposure;

varying vec3 vDir;

void main() {
  vec3 milkyWay = textureCube(uMilkyWayCube, normalize(vDir)).rgb;
  float exposureScale = clamp(uStarExposure * 0.44, 0.05, 1.75);
  vec3 deepSpace = vec3(0.0007, 0.0011, 0.0020);
  gl_FragColor = vec4(deepSpace + milkyWay * exposureScale, 1.0);
}
`;

const SUN_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const SUN_FRAGMENT_SHADER = /* glsl */ `
varying vec2 vUv;

void main() {
  vec2 p = (vUv - 0.5) * 2.0;
  float r = length(p);
  if (r > 1.0) discard;

  // True 0.53 deg solar disc sits at r ~ 0.034 on the 4200-unit billboard at 14960 units
  float discRadius = 0.034;
  float discEdge = 1.0 - smoothstep(discRadius * 0.72, discRadius * 1.18, r);
  float limbDark = sqrt(max(0.0, 1.0 - min(1.0, (r / discRadius) * (r / discRadius))));
  vec3 photosphere = mix(vec3(1.0, 0.86, 0.62), vec3(1.0, 0.99, 0.96), limbDark) * discEdge * 18.0;

  // Smooth Mie inner corona & soft outer halo fading cleanly to zero at quad border
  float outerFade = pow(1.0 - smoothstep(0.0, 1.0, r), 2.2);
  float innerCorona = exp(-r * 16.0) * 2.4;
  float midCorona = (0.048 / (r + 0.032)) * outerFade;
  float outerHalo = exp(-r * 3.8) * 0.16 * outerFade;

  // Delicate 6-fold optical diffraction flare
  float angle = atan(p.y, p.x);
  float rays = pow(abs(cos(angle * 3.0 + 0.35)), 24.0) * exp(-r * 5.5) * 0.22 * outerFade;

  vec3 coronaColor = vec3(1.0, 0.93, 0.80) * (innerCorona + rays)
    + vec3(0.95, 0.88, 0.76) * midCorona
    + vec3(0.78, 0.86, 1.0) * outerHalo;

  vec3 color = photosphere + coronaColor;
  gl_FragColor = vec4(color, 1.0);
}
`;

const MOON_VERTEX_SHADER = /* glsl */ `
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vUv = uv;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const MOON_FRAGMENT_SHADER = /* glsl */ `
uniform sampler2D uMoonMap;
uniform vec3 uSunDirection;

varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec3 N = normalize(vWorldNormal);
  vec3 L = normalize(uSunDirection);
  vec3 V = normalize(cameraPosition - vWorldPos);

  vec3 albedo = texture2D(uMoonMap, vUv).rgb;

  float rawNdotL = dot(N, L);
  float NdotL = max(rawNdotL, 0.0);
  float NdotV = max(dot(N, V), 0.0);

  // Oren-Nayar rough lunar regolith term (sigma = 0.85 rad)
  float sigma2 = 0.7225;
  float A = 1.0 - 0.5 * (sigma2 / (sigma2 + 0.33));
  float B = 0.45 * (sigma2 / (sigma2 + 0.09));
  float thetaI = acos(clamp(NdotL, 0.0, 1.0));
  float thetaR = acos(clamp(NdotV, 0.0, 1.0));
  float alpha = max(thetaI, thetaR);
  float beta = min(thetaI, thetaR);
  vec3 lightProj = L - N * rawNdotL;
  vec3 viewProj = V - N * dot(N, V);
  float projLen = length(lightProj) * length(viewProj);
  float cosPhiDiff = projLen > 1e-4 ? max(0.0, dot(lightProj, viewProj) / projLen) : 0.0;
  float orenNayar = NdotL * (A + B * cosPhiDiff * sin(alpha) * tan(min(beta, 1.52)));

  // Lommel-Seeliger dusty scattering keeps illuminated lunar limb crisp and powdery
  float lommelSeeliger = NdotL / max(NdotL + NdotV, 0.06);
  float terminator = smoothstep(-0.025, 0.045, rawNdotL);
  float solarDiffuse = mix(orenNayar, lommelSeeliger * 1.38, 0.52) * terminator;

  // Faint bluish Earthshine on the unlit hemisphere facing sunlit Earth
  vec3 toEarth = normalize(-vWorldPos);
  float earthLitFromMoon = clamp(dot(normalize(vWorldPos), L) * 0.5 + 0.5, 0.0, 1.0);
  float earthshineMask = max(dot(N, toEarth), 0.0) * earthLitFromMoon * (1.0 - terminator);
  vec3 earthshine = albedo * vec3(0.020, 0.032, 0.055) * earthshineMask;

  vec3 sunlit = albedo * vec3(1.06, 1.04, 1.00) * solarDiffuse * 1.15;
  gl_FragColor = vec4(sunlit + earthshine, 1.0);
}
`;

export class CelestialLayer implements SceneLayer {
  public readonly name = 'celestial';
  public readonly group = new THREE.Group();

  private readonly milkyWayGeometry: THREE.SphereGeometry;
  private milkyWayMaterial: THREE.ShaderMaterial;
  private readonly milkyWayMesh: THREE.Mesh;
  private milkyWayCubeTarget: THREE.WebGLCubeRenderTarget | null = null;
  private readonly milkyWayExposureUniform: THREE.IUniform<number> = { value: 1.0 };
  private readonly milkyWayUniforms = {
    uGalacticX: { value: GALACTIC_X.clone() },
    uGalacticY: { value: GALACTIC_Y.clone() },
    uGalacticZ: { value: GALACTIC_Z.clone() },
    uStarExposure: this.milkyWayExposureUniform,
  };

  private readonly starGeometry: THREE.BufferGeometry;
  private readonly starMaterial: THREE.ShaderMaterial;
  private readonly starPoints: THREE.Points;
  private readonly starUniforms = {
    uPixelRatio: { value: 1.0 },
    uStarExposure: { value: 1.0 },
    uTime: { value: 0.0 },
  };

  private readonly sunGeometry: THREE.PlaneGeometry;
  private readonly sunMaterial: THREE.ShaderMaterial;
  private readonly sunMesh: THREE.Mesh;

  private readonly moonGeometry: THREE.SphereGeometry;
  private readonly moonMaterial: THREE.ShaderMaterial;
  private readonly moonMesh: THREE.Mesh;
  private readonly moonUniforms: {
    readonly uMoonMap: { value: THREE.Texture };
    readonly uSunDirection: { value: THREE.Vector3 };
  };

  private readonly scratchVec = new THREE.Vector3();

  constructor(moonTexture: THREE.Texture) {
    this.group.name = this.name;

    // 1. Procedural Milky Way & deep-space sky dome
    this.milkyWayGeometry = new THREE.SphereGeometry(SKY_DOME_RADIUS * 0.99, 64, 48);
    this.milkyWayMaterial = new THREE.ShaderMaterial({
      vertexShader: MILKY_WAY_VERTEX_SHADER,
      fragmentShader: MILKY_WAY_FRAGMENT_SHADER,
      uniforms: this.milkyWayUniforms,
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
    });
    this.milkyWayMesh = new THREE.Mesh(this.milkyWayGeometry, this.milkyWayMaterial);
    this.milkyWayMesh.frustumCulled = false;
    this.milkyWayMesh.renderOrder = 2;
    this.group.add(this.milkyWayMesh);

    // 2. Real bright star catalog + seeded galactic background starfield
    this.starGeometry = this.buildStarfieldGeometry();
    this.starUniforms.uPixelRatio.value =
      typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.starMaterial = new THREE.ShaderMaterial({
      vertexShader: STAR_VERTEX_SHADER,
      fragmentShader: STAR_FRAGMENT_SHADER,
      uniforms: this.starUniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.starPoints = new THREE.Points(this.starGeometry, this.starMaterial);
    this.starPoints.frustumCulled = false;
    this.starPoints.renderOrder = -10;
    this.group.add(this.starPoints);

    // 3. Physical Sun disc & corona billboard
    this.sunGeometry = new THREE.PlaneGeometry(4200, 4200);
    this.sunMaterial = new THREE.ShaderMaterial({
      vertexShader: SUN_VERTEX_SHADER,
      fragmentShader: SUN_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.sunMesh = new THREE.Mesh(this.sunGeometry, this.sunMaterial);
    this.sunMesh.frustumCulled = false;
    this.sunMesh.renderOrder = 8;
    this.group.add(this.sunMesh);

    // 4. True-scale Moon with Lommel-Seeliger / Oren-Nayar regolith shader + Earthshine
    this.moonUniforms = {
      uMoonMap: { value: moonTexture },
      uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
    };
    this.moonGeometry = new THREE.SphereGeometry(MOON_RADIUS, 64, 48);
    this.moonMaterial = new THREE.ShaderMaterial({
      vertexShader: MOON_VERTEX_SHADER,
      fragmentShader: MOON_FRAGMENT_SHADER,
      uniforms: this.moonUniforms,
    });
    this.moonMesh = new THREE.Mesh(this.moonGeometry, this.moonMaterial);
    this.moonMesh.renderOrder = 0;
    this.group.add(this.moonMesh);
  }

  private buildStarfieldGeometry(): THREE.BufferGeometry {
    const totalCount = BRIGHT_STAR_CATALOG.length + BACKGROUND_STAR_COUNT;
    const positions = new Float32Array(totalCount * 3);
    const colors = new Float32Array(totalCount * 3);
    const magnitudes = new Float32Array(totalCount);
    const seeds = new Float32Array(totalCount);

    const rng = createMulberry32(0x50414c45);
    let idx = 0;

    // Insert real J2000 bright stars first
    for (const star of BRIGHT_STAR_CATALOG) {
      const dir = equatorialToEciUnit(star.raHours * HOURS_TO_RAD, star.decDeg * DEG_TO_RAD);
      const [r, g, b] = bvToLinearRgb(star.bv);

      positions[idx * 3] = dir.x * SKY_DOME_RADIUS;
      positions[idx * 3 + 1] = dir.y * SKY_DOME_RADIUS;
      positions[idx * 3 + 2] = dir.z * SKY_DOME_RADIUS;

      colors[idx * 3] = r;
      colors[idx * 3 + 1] = g;
      colors[idx * 3 + 2] = b;

      magnitudes[idx] = star.mag;
      seeds[idx] = rng();
      idx += 1;
    }

    // Deterministic seeded background field with galactic plane concentration
    const dir = new THREE.Vector3();
    for (let i = 0; i < BACKGROUND_STAR_COUNT; i += 1) {
      const inGalacticPlane = rng() < 0.44;
      let galLatRad: number;
      let galLonRad: number;

      if (inGalacticPlane) {
        const sigmaRad = (8.5 + rng() * 6.5) * DEG_TO_RAD;
        galLatRad = Math.max(-Math.PI * 0.49, Math.min(Math.PI * 0.49, sampleGaussian(rng) * sigmaRad));
        // Slight longitudinal clustering toward galactic core (l = 0)
        const uLon = rng();
        galLonRad =
          uLon < 0.35
            ? sampleGaussian(rng) * 0.85
            : (rng() * 2 - 1) * Math.PI;
      } else {
        galLatRad = Math.asin(rng() * 2 - 1);
        galLonRad = (rng() * 2 - 1) * Math.PI;
      }

      const cosB = Math.cos(galLatRad);
      const gx = cosB * Math.cos(galLonRad);
      const gy = cosB * Math.sin(galLonRad);
      const gz = Math.sin(galLatRad);

      dir
        .set(
          GALACTIC_X.x * gx + GALACTIC_Y.x * gy + GALACTIC_Z.x * gz,
          GALACTIC_X.y * gx + GALACTIC_Y.y * gy + GALACTIC_Z.y * gz,
          GALACTIC_X.z * gx + GALACTIC_Y.z * gy + GALACTIC_Z.z * gz
        )
        .normalize();

      // Realistic power-law magnitude distribution (V = 3.2 .. 7.8)
      const mag = 3.2 + 4.6 * Math.pow(rng(), 0.36);

      // Realistic stellar B-V population (more hot O/B/A stars near galactic plane)
      const popRoll = rng();
      let bv: number;
      if (inGalacticPlane && popRoll < 0.24) {
        bv = -0.22 + rng() * 0.32;
      } else if (popRoll < 0.72) {
        bv = 0.12 + rng() * 0.88;
      } else {
        bv = 0.95 + rng() * 0.75;
      }

      const [r, g, b] = bvToLinearRgb(bv);

      positions[idx * 3] = dir.x * SKY_DOME_RADIUS;
      positions[idx * 3 + 1] = dir.y * SKY_DOME_RADIUS;
      positions[idx * 3 + 2] = dir.z * SKY_DOME_RADIUS;

      colors[idx * 3] = r;
      colors[idx * 3 + 1] = g;
      colors[idx * 3 + 2] = b;

      magnitudes[idx] = mag;
      seeds[idx] = rng();
      idx += 1;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
    geometry.setAttribute('aMag', new THREE.BufferAttribute(magnitudes, 1));
    geometry.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));
    return geometry;
  }

  public prewarm(renderer: THREE.WebGLRenderer): void {
    if (this.milkyWayCubeTarget !== null) return;

    const cubeTarget = new THREE.WebGLCubeRenderTarget(512, {
      type: THREE.HalfFloatType,
      generateMipmaps: false,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    });

    const bakeScene = new THREE.Scene();
    const bakeGeometry = new THREE.SphereGeometry(10, 32, 24);
    const bakeMaterial = new THREE.ShaderMaterial({
      vertexShader: MILKY_WAY_VERTEX_SHADER,
      fragmentShader: MILKY_WAY_BAKE_FRAGMENT_SHADER,
      uniforms: {
        uGalacticX: { value: GALACTIC_X.clone() },
        uGalacticY: { value: GALACTIC_Y.clone() },
        uGalacticZ: { value: GALACTIC_Z.clone() },
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: false,
      toneMapped: false,
    });
    bakeScene.add(new THREE.Mesh(bakeGeometry, bakeMaterial));

    const prevAutoClear = renderer.autoClear;
    const prevToneMapping = renderer.toneMapping;
    try {
      renderer.autoClear = true;
      renderer.toneMapping = THREE.NoToneMapping;
      const cubeCamera = new THREE.CubeCamera(0.1, 100, cubeTarget);
      cubeCamera.update(renderer, bakeScene);
    } finally {
      renderer.autoClear = prevAutoClear;
      renderer.toneMapping = prevToneMapping;
      bakeGeometry.dispose();
      bakeMaterial.dispose();
    }

    const bakedMaterial = new THREE.ShaderMaterial({
      vertexShader: MILKY_WAY_VERTEX_SHADER,
      fragmentShader: MILKY_WAY_BAKED_FRAGMENT_SHADER,
      uniforms: {
        uMilkyWayCube: { value: cubeTarget.texture },
        uStarExposure: this.milkyWayExposureUniform,
      },
      side: THREE.BackSide,
      depthWrite: false,
      depthTest: true,
    });

    const prevMaterial = this.milkyWayMaterial;
    this.milkyWayMaterial = bakedMaterial;
    this.milkyWayMesh.material = bakedMaterial;
    this.milkyWayCubeTarget = cubeTarget;
    prevMaterial.dispose();
  }

  public update(frame: FrameContext): void {
    const camPos = frame.camera.position;

    // Keep sky dome and starfield centered on camera so stars lie at infinity with zero parallax
    this.milkyWayMesh.position.copy(camPos);
    this.starPoints.position.copy(camPos);

    const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
    this.starUniforms.uPixelRatio.value = dpr;
    this.starUniforms.uStarExposure.value = frame.telemetry.starExposure;
    this.starUniforms.uTime.value = frame.elapsedSec;
    this.milkyWayUniforms.uStarExposure.value = frame.telemetry.starExposure;

    // Position Sun billboard at infinite effective distance along sunDirection relative to camera
    this.sunMesh.position
      .copy(frame.ephemeris.sunDirection)
      .multiplyScalar(SUN_DISTANCE_UNITS)
      .add(camPos);
    this.sunMesh.quaternion.copy(frame.camera.quaternion);

    // Position true-scale Moon in ECI world space, tidally oriented toward Earth
    this.moonMesh.position.copy(frame.ephemeris.moonPosition);
    this.scratchVec.set(0, 0, 0);
    this.moonMesh.lookAt(this.scratchVec);
    this.moonUniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
  }

  public dispose(): void {
    this.milkyWayGeometry.dispose();
    this.milkyWayMaterial.dispose();
    this.milkyWayCubeTarget?.dispose();
    this.milkyWayCubeTarget = null;
    this.starGeometry.dispose();
    this.starMaterial.dispose();
    this.sunGeometry.dispose();
    this.sunMaterial.dispose();
    this.moonGeometry.dispose();
    this.moonMaterial.dispose();
  }
}
