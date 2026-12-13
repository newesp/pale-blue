import * as THREE from 'three';
import { CLOUD_RADIUS } from '../domain/constants';
import type { FrameContext, SceneLayer } from '../domain/types';

/** Eastward super-rotation angular drift of the global cloud shell (rad/s). */
export const CLOUD_DRIFT_RAD_PER_SEC = 0.00018;

const CLOUD_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  void main() {
    vUv = uv;
    vLocalDir = normalize(position);
    vec4 worldPosition = modelMatrix * vec4(position, 1.0);
    vWorldPos = worldPosition.xyz;
    vWorldNormal = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * worldPosition;
  }
`;

const CLOUD_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uCloudMap;
  uniform vec3 uSunDirection;
  uniform float uTime;
  uniform float uAltitudeKm;
  uniform float uStarExposure;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  const float RAD_TO_DEG = 57.295779513;

  float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
  }

  vec3 hash33(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.xxy + p.yxx) * p.zyx);
  }

  float valueNoise3D(vec3 p) {
    vec3 i = floor(p);
    vec3 f = fract(p);
    vec3 u = f * f * (3.0 - 2.0 * f);

    float n000 = hash31(i + vec3(0.0, 0.0, 0.0));
    float n100 = hash31(i + vec3(1.0, 0.0, 0.0));
    float n010 = hash31(i + vec3(0.0, 1.0, 0.0));
    float n110 = hash31(i + vec3(1.0, 1.0, 0.0));
    float n001 = hash31(i + vec3(0.0, 0.0, 1.0));
    float n101 = hash31(i + vec3(1.0, 0.0, 1.0));
    float n011 = hash31(i + vec3(0.0, 1.0, 1.0));
    float n111 = hash31(i + vec3(1.0, 1.0, 1.0));

    float nx00 = mix(n000, n100, u.x);
    float nx10 = mix(n010, n110, u.x);
    float nx01 = mix(n001, n101, u.x);
    float nx11 = mix(n011, n111, u.x);

    float nxy0 = mix(nx00, nx10, u.y);
    float nxy1 = mix(nx01, nx11, u.y);

    return mix(nxy0, nxy1, u.z);
  }

  float fbm3D(vec3 p) {
    float value = 0.0;
    float amp = 0.5;
    for (int i = 0; i < 4; i++) {
      value += amp * valueNoise3D(p);
      p = p * 2.04 + vec3(17.1, 31.7, 11.3);
      amp *= 0.5;
    }
    return value;
  }

  vec2 voronoiStorm(vec3 x) {
    vec3 n = floor(x - 0.5);
    vec3 f = x - n;

    float minDistSq = 8.0;
    vec3 bestCell = n;

    for (int k = 0; k <= 1; k++) {
      for (int j = 0; j <= 1; j++) {
        for (int i = 0; i <= 1; i++) {
          vec3 g = vec3(float(i), float(j), float(k));
          vec3 cell = n + g;
          vec3 jitter = hash33(cell);
          vec3 r = g + jitter - f;
          float dSq = dot(r, r);
          if (dSq < minDistSq) {
            minDistSq = dSq;
            bestCell = cell;
          }
        }
      }
    }

    return vec2(sqrt(minDistSq), hash31(bestCell + vec3(4.17, 9.23, 2.71)));
  }

  void main() {
    vec3 N = normalize(vWorldNormal);
    vec3 L = normalize(uSunDirection);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 localDir = normalize(vLocalDir);

    float baseCloud = texture2D(uCloudMap, vUv).r;
    if (baseCloud < 0.042) {
      discard;
    }

    // Smooth LEO procedural FBM micro-detail so close-up orbital clouds stay wispy
    float leoDetailWeight = smoothstep(3500.0, 320.0, uAltitudeKm);
    float cloudDensity = baseCloud;
    if (leoDetailWeight > 0.001) {
      vec3 driftPos = localDir * 44.0 + vec3(uTime * 0.0012, 0.0, -uTime * 0.0008);
      float macroWisp = fbm3D(driftPos);
      float microWisp = valueNoise3D(localDir * 145.0 + vec3(macroWisp * 1.4));
      float detail = (macroWisp * 0.68 + microWisp * 0.32) - 0.48;
      float edgeMask = smoothstep(0.04, 0.42, baseCloud) * (1.0 - 0.55 * smoothstep(0.75, 1.0, baseCloud));
      cloudDensity = clamp(baseCloud + detail * 0.36 * leoDetailWeight * edgeMask, 0.0, 1.0);
    }

    float cloudAlpha = smoothstep(0.05, 0.90, cloudDensity);
    if (cloudAlpha < 0.004) {
      discard;
    }

    float NdotL = dot(N, L);

    // Finite-difference cloud-top relief along local sun direction
    float horizLen = length(N.xz);
    vec3 tangentEast = horizLen > 0.0005 ? vec3(N.z, 0.0, -N.x) / horizLen : vec3(0.0, 0.0, -1.0);
    vec3 tangentNorth = normalize(cross(N, tangentEast));

    float sunEast = dot(L, tangentEast);
    float sunNorth = dot(L, tangentNorth);
    float eps = 0.0014;
    vec2 sunStepUv = vec2(
      fract(vUv.x + (sunEast * eps) / max(horizLen, 0.24)),
      clamp(vUv.y + sunNorth * eps * 2.0, 0.001, 0.999)
    );
    float sunwardCloud = texture2D(uCloudMap, sunStepUv).r;
    float relief = clamp((cloudDensity - sunwardCloud) * 3.0, -0.35, 0.42);

    float terminatorBand = exp(-pow((NdotL - 0.04) / 0.24, 2.0));
    float dayMask = smoothstep(-0.10, 0.24, NdotL);
    float directSun = pow(max(NdotL, 0.0), 0.72);

    // Cloud-top sunlit color with subtle forward scatter and grazing relief
    float forwardScatter = pow(max(dot(-V, L), 0.0), 5.0) * (1.0 - cloudAlpha * 0.55) * 0.22;
    vec3 litCloud = mix(vec3(0.84, 0.90, 0.98), vec3(1.0, 0.99, 0.97), directSun);
    litCloud *= (0.86 + relief * (0.28 + 0.42 * terminatorBand) + forwardScatter);

    // Warm sunrise/sunset coral-amber tint along the terminator
    float sunsetMask = exp(-pow((NdotL - 0.015) / 0.135, 2.0)) * smoothstep(-0.15, 0.02, NdotL);
    vec3 sunsetTint = vec3(1.0, 0.49, 0.24);
    vec3 dayColor = mix(litCloud, litCloud * sunsetTint * 1.18, sunsetMask * 0.78);

    // Subtle cool night-side cloud veil (earthshine / moonlight)
    vec3 nightBase = vec3(0.012, 0.018, 0.032) * (0.65 + 0.35 * clamp(uStarExposure, 0.2, 1.4));
    vec3 color = mix(nightBase, dayColor, dayMask);

    // Subtle, realistic intra-cloud night-side thunderstorm lightning in LEO only
    float altLightningFade = 1.0 - smoothstep(1800.0, 6500.0, uAltitudeKm);
    float absLatDeg = abs(asin(clamp(localDir.y, -1.0, 1.0))) * RAD_TO_DEG;
    float latGate = smoothstep(46.0, 32.0, absLatDeg);
    float nightGate = smoothstep(-0.08, -0.22, NdotL);
    float cloudGate = smoothstep(0.55, 0.78, cloudAlpha);

    float lightningIntensity = 0.0;
    if (altLightningFade > 0.001 && latGate > 0.001 && nightGate > 0.001 && cloudGate > 0.001) {
      // Storm cell scale ~130 km with tight 15-35 km illuminated cloud core
      vec2 storm = voronoiStorm(localDir * 96.0);
      float cellDist = storm.x;
      float cellSeed = storm.y;

      // Only ~10% of dense convective cloud cells produce occasional flashes
      float isStormCell = step(0.90, cellSeed);
      float rate = 0.45 + fract(cellSeed * 19.37) * 0.55;
      float phaseTime = uTime * rate + cellSeed * 137.5;
      float slot = floor(phaseTime);
      float slotFrac = fract(phaseTime);

      float strikeRoll = hash31(vec3(cellSeed * 91.7, slot * 0.317, 13.7));
      float strikeActive = step(0.968, strikeRoll);

      // Brief, restrained intra-cloud flash (~0.12s) with rare faint restrike
      float primaryPulse = exp(-slotFrac * 24.0);
      float restrike = step(0.08, slotFrac) * exp(-(slotFrac - 0.08) * 32.0) * 0.45;
      float temporalEnv = (primaryPulse + restrike) * smoothstep(0.28, 0.0, slotFrac);

      // Tight intra-cloud core plus soft diffused anvil glow (no harsh neon halo)
      float spatialGlow = exp(-cellDist * cellDist * 65.0) * 0.82 + exp(-cellDist * cellDist * 18.0) * 0.18;

      lightningIntensity =
        altLightningFade * latGate * nightGate * cloudGate *
        isStormCell * strikeActive * temporalEnv * spatialGlow;
      color += vec3(0.72, 0.86, 1.0) * 0.95 * lightningIntensity;
    }

    // Keep night clouds slightly more translucent unless softly illuminated so city lights shine beneath
    float nightAlphaScale = mix(0.68, 1.0, dayMask);
    float finalAlpha = clamp(cloudAlpha * nightAlphaScale + lightningIntensity * 0.22, 0.0, 1.0);

    gl_FragColor = vec4(color, finalAlpha);
  }
`;

export class CloudWeatherLayer implements SceneLayer {
  readonly name = 'cloud-weather';
  readonly group = new THREE.Group();

  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;

  private readonly uniforms: {
    readonly uCloudMap: THREE.IUniform<THREE.Texture>;
    readonly uSunDirection: THREE.IUniform<THREE.Vector3>;
    readonly uTime: THREE.IUniform<number>;
    readonly uAltitudeKm: THREE.IUniform<number>;
    readonly uStarExposure: THREE.IUniform<number>;
  };

  constructor(cloudTexture: THREE.Texture) {
    cloudTexture.wrapS = THREE.RepeatWrapping;
    cloudTexture.wrapT = THREE.ClampToEdgeWrapping;

    this.uniforms = {
      uCloudMap: { value: cloudTexture },
      uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
      uTime: { value: 0 },
      uAltitudeKm: { value: 408 },
      uStarExposure: { value: 0.5 },
    };

    this.geometry = new THREE.SphereGeometry(CLOUD_RADIUS, 96, 64);
    this.material = new THREE.ShaderMaterial({
      vertexShader: CLOUD_VERTEX_SHADER,
      fragmentShader: CLOUD_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'earth-clouds-mesh';
    this.mesh.renderOrder = 2;

    this.group.name = 'cloud-weather-layer';
    this.group.add(this.mesh);
  }

  update(frame: FrameContext): void {
    this.mesh.rotation.y =
      frame.ephemeris.earthRotationRad + frame.elapsedSec * CLOUD_DRIFT_RAD_PER_SEC;

    this.uniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
    this.uniforms.uTime.value = frame.elapsedSec;
    this.uniforms.uAltitudeKm.value = frame.telemetry.altitudeKm;
    this.uniforms.uStarExposure.value = frame.telemetry.starExposure;
  }

  replaceCloudTexture(cloudTexture: THREE.Texture): void {
    cloudTexture.wrapS = THREE.RepeatWrapping;
    cloudTexture.wrapT = THREE.ClampToEdgeWrapping;
    this.uniforms.uCloudMap.value = cloudTexture;
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
