import * as THREE from 'three';
import {
  AIRGLOW_RADIUS,
  ATMOSPHERE_RADIUS,
  EARTH_RADIUS,
} from '../domain/constants';
import type { FrameContext, SceneLayer } from '../domain/types';

const ATMOSPHERE_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const ATMOSPHERE_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDirection;

varying vec3 vWorldPos;

const float PI = 3.14159265359;
const float EARTH_R = ${EARTH_RADIUS.toFixed(6)};
const float ATMO_R = ${ATMOSPHERE_RADIUS.toFixed(6)};

// Earth-scale physical parameters in scene units (1 unit = 1,000 km)
const float H_RAYLEIGH = 0.0085; // 8.5 km
const float H_MIE = 0.0012;      // 1.2 km
const float H_OZONE_CENTER = 0.025; // 25 km
const float H_OZONE_WIDTH = 0.015;  // 15 km half-width

const vec3 BETA_RAYLEIGH = vec3(5.5, 13.0, 28.4);
const vec3 BETA_MIE = vec3(21.0);
const vec3 BETA_OZONE = vec3(0.65, 1.88, 0.085);
const float MIE_G = 0.78;
const float SUN_INTENSITY = 17.5;

const int PRIMARY_STEPS = 8;
const int LIGHT_STEPS = 3;

// Numerically stable ray-sphere intersection using closest-approach vector q
// to avoid catastrophic cancellation when camera is up to 384,400 km away.
vec2 raySphere(vec3 ro, vec3 rd, float radius) {
  float b = dot(ro, rd);
  vec3 q = ro - rd * b;
  float h = radius * radius - dot(q, q);
  if (h < 0.0) return vec2(-1.0);
  float d = sqrt(h);
  return vec2(-b - d, -b + d);
}

void main() {
  vec3 ro = cameraPosition;
  vec3 rd = normalize(vWorldPos - ro);
  vec3 sunDir = normalize(uSunDirection);

  vec2 tAtmo = raySphere(ro, rd, ATMO_R);
  if (tAtmo.y <= 0.0) discard;

  float tStart = max(0.0, tAtmo.x);
  float tEnd = tAtmo.y;

  vec2 tEarth = raySphere(ro, rd, EARTH_R);
  bool hitEarth = tEarth.x > 0.0 && tEarth.x < tEnd;
  if (hitEarth) {
    tEnd = tEarth.x;
  }

  if (tEnd <= tStart) discard;

  float segLen = (tEnd - tStart) / float(PRIMARY_STEPS);

  float mu = clamp(dot(rd, sunDir), -1.0, 1.0);
  float phaseR = (3.0 / (16.0 * PI)) * (1.0 + mu * mu);
  float g2 = MIE_G * MIE_G;
  float mieDenom = max(1e-4, 1.0 + g2 - 2.0 * MIE_G * mu);
  float phaseM = (3.0 / (8.0 * PI)) * ((1.0 - g2) * (1.0 + mu * mu)) /
    ((2.0 + g2) * pow(mieDenom, 1.5));

  vec3 totalRayleigh = vec3(0.0);
  vec3 totalMie = vec3(0.0);
  float optDepthR = 0.0;
  float optDepthM = 0.0;
  float optDepthO = 0.0;

  for (int i = 0; i < PRIMARY_STEPS; i++) {
    float t = tStart + (float(i) + 0.5) * segLen;
    vec3 p = ro + rd * t;
    float r = length(p);
    float h = max(0.0, r - EARTH_R);

    float dR = exp(-h / H_RAYLEIGH) * segLen;
    float dM = exp(-h / H_MIE) * segLen;
    float dO = max(0.0, 1.0 - abs(h - H_OZONE_CENTER) / H_OZONE_WIDTH) * segLen;

    optDepthR += dR;
    optDepthM += dM;
    optDepthO += dO;

    // Analytic soft planetary umbra/penumbra check for the light ray
    float pDotSun = dot(p, sunDir);
    float earthShadow = 1.0;
    if (pDotSun < 0.0) {
      float rMinLight = length(p - sunDir * pDotSun);
      earthShadow = smoothstep(EARTH_R - 0.0035, EARTH_R + 0.0025, rMinLight);
    }

    if (earthShadow <= 0.0005) {
      continue;
    }

    vec2 tLight = raySphere(p, sunDir, ATMO_R);
    if (tLight.y <= 0.0) {
      continue;
    }

    float lightStep = tLight.y / float(LIGHT_STEPS);
    float lightDepthR = 0.0;
    float lightDepthM = 0.0;
    float lightDepthO = 0.0;

    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 lp = p + sunDir * ((float(j) + 0.5) * lightStep);
      float lh = max(0.0, length(lp) - EARTH_R);
      lightDepthR += exp(-lh / H_RAYLEIGH) * lightStep;
      lightDepthM += exp(-lh / H_MIE) * lightStep;
      lightDepthO += max(0.0, 1.0 - abs(lh - H_OZONE_CENTER) / H_OZONE_WIDTH) * lightStep;
    }

    vec3 tau =
      BETA_RAYLEIGH * (optDepthR + lightDepthR) +
      BETA_MIE * 1.11 * (optDepthM + lightDepthM) +
      BETA_OZONE * (optDepthO + lightDepthO);
    vec3 transmittance = exp(-min(tau, vec3(60.0))) * earthShadow;

    totalRayleigh += dR * transmittance;
    totalMie += dM * transmittance;
  }

  vec3 scatter = SUN_INTENSITY * (
    totalRayleigh * BETA_RAYLEIGH * phaseR +
    totalMie * BETA_MIE * phaseM
  );

  // Smoothly temper straight-down nadir aerial haze while keeping the grazing limb vibrant azure
  if (hitEarth) {
    vec3 hitPos = ro + rd * tEnd;
    float cosView = max(0.0, dot(normalize(hitPos), -rd));
    float discFactor = mix(0.84, 0.24, smoothstep(0.0, 0.45, cosView));
    scatter *= discFactor;
  }

  // Gentle HDR shoulder to prevent harsh whiteout near bright clouds & grazing solar Mie glare
  scatter = scatter / (1.0 + scatter * 0.24);

  gl_FragColor = vec4(max(scatter, vec3(0.0)), 1.0);
}
`;

const AIRGLOW_VERTEX_SHADER = /* glsl */ `
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec4 worldPosition = modelMatrix * vec4(position, 1.0);
  vWorldPos = worldPosition.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
}
`;

const AIRGLOW_FRAGMENT_SHADER = /* glsl */ `
uniform vec3 uSunDirection;
uniform float uStarExposure;
uniform float uAltitudeKm;
uniform float uTime;

varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  // Physically, 95 km atomic-oxygen airglow is an ultra-thin LEO horizon veil;
  // fade it smoothly out above LEO so GEO and deep-space views have no green rim artifact.
  float altFade = 1.0 - smoothstep(1200.0, 6500.0, uAltitudeKm);
  if (altFade <= 0.001) discard;

  vec3 N = normalize(vWorldNormal);
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 sunDir = normalize(uSunDirection);

  float ndv = clamp(dot(N, V), 0.0, 1.0);

  // Sharply peaked emission along the 95 km grazing limb, fading smoothly at the silhouette edge
  float outerSoft = smoothstep(0.0, 0.095, ndv);
  float innerFalloff = pow(1.0 - ndv, 9.5);
  float limbPeak = outerSoft * innerFalloff * 2.1;

  // Mask strictly to night and deep-twilight hemisphere
  float sunDot = dot(N, sunDir);
  float nightMask = smoothstep(0.06, -0.24, sunDot);

  // Subtle mesopause gravity-wave modulation
  float wave = 0.86 + 0.14 * sin(N.x * 19.0 + uTime * 0.15) * cos(N.z * 17.0 - uTime * 0.11);

  // Gentle scaling with camera dark-adaptation exposure
  float exposureScale = mix(0.25, 1.0, clamp((uStarExposure - 0.6) / 1.0, 0.0, 1.0));

  // 557.7 nm atomic oxygen emerald-green emission
  vec3 airglowColor = vec3(0.18, 0.94, 0.50);
  vec3 finalColor = airglowColor * limbPeak * nightMask * wave * exposureScale * altFade * 0.36;

  gl_FragColor = vec4(finalColor, 1.0);
}
`;

export class AtmosphereLayer implements SceneLayer {
  public readonly name = 'atmosphere';
  public readonly group = new THREE.Group();

  private readonly atmoGeometry: THREE.SphereGeometry;
  private readonly atmoMaterial: THREE.ShaderMaterial;
  private readonly atmoMesh: THREE.Mesh;
  private readonly atmoUniforms = {
    uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
  };

  private readonly airglowGeometry: THREE.SphereGeometry;
  private readonly airglowMaterial: THREE.ShaderMaterial;
  private readonly airglowMesh: THREE.Mesh;
  private readonly airglowUniforms = {
    uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
    uStarExposure: { value: 1.0 },
    uAltitudeKm: { value: 408.0 },
    uTime: { value: 0.0 },
  };

  constructor() {
    this.group.name = this.name;

    // 1. Physically-based Rayleigh + Mie atmospheric scattering shell
    this.atmoGeometry = new THREE.SphereGeometry(ATMOSPHERE_RADIUS, 64, 48);
    this.atmoMaterial = new THREE.ShaderMaterial({
      vertexShader: ATMOSPHERE_VERTEX_SHADER,
      fragmentShader: ATMOSPHERE_FRAGMENT_SHADER,
      uniforms: this.atmoUniforms,
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
    });
    this.atmoMesh = new THREE.Mesh(this.atmoGeometry, this.atmoMaterial);
    this.atmoMesh.frustumCulled = false;
    this.atmoMesh.renderOrder = 5;
    this.group.add(this.atmoMesh);

    // 2. Night-side 557.7 nm emerald-green atomic oxygen airglow shell
    this.airglowGeometry = new THREE.SphereGeometry(AIRGLOW_RADIUS, 64, 48);
    this.airglowMaterial = new THREE.ShaderMaterial({
      vertexShader: AIRGLOW_VERTEX_SHADER,
      fragmentShader: AIRGLOW_FRAGMENT_SHADER,
      uniforms: this.airglowUniforms,
      side: THREE.FrontSide,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
    });
    this.airglowMesh = new THREE.Mesh(this.airglowGeometry, this.airglowMaterial);
    this.airglowMesh.renderOrder = 4;
    this.group.add(this.airglowMesh);
  }

  public update(frame: FrameContext): void {
    this.atmoUniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
    const showAirglow = frame.telemetry.altitudeKm < 6500;
    this.airglowMesh.visible = showAirglow;
    if (!showAirglow) return;

    this.airglowUniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
    this.airglowUniforms.uStarExposure.value = frame.telemetry.starExposure;
    this.airglowUniforms.uAltitudeKm.value = frame.telemetry.altitudeKm;
    this.airglowUniforms.uTime.value = frame.elapsedSec;
  }

  public dispose(): void {
    this.atmoGeometry.dispose();
    this.atmoMaterial.dispose();
    this.airglowGeometry.dispose();
    this.airglowMaterial.dispose();
  }
}
