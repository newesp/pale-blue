import * as THREE from 'three';
import { CLOUD_ALTITUDE_KM, EARTH_RADIUS, EARTH_RADIUS_KM } from '../domain/constants';
import type { FrameContext, SceneLayer } from '../domain/types';
import { CLOUD_DRIFT_RAD_PER_SEC } from './CloudWeatherLayer';

export interface EarthSurfaceTextures {
  readonly day: THREE.Texture;
  readonly night: THREE.Texture;
  readonly clouds: THREE.Texture;
  readonly specular: THREE.Texture;
  readonly normal: THREE.Texture;
}

const EARTH_VERTEX_SHADER = /* glsl */ `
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

const EARTH_FRAGMENT_SHADER = /* glsl */ `
  precision highp float;

  uniform sampler2D uDayMap;
  uniform sampler2D uNightMap;
  uniform sampler2D uCloudMap;
  uniform sampler2D uSpecularMap;
  uniform sampler2D uNormalMap;

  uniform vec3 uSunDirection;
  uniform vec3 uLocalSunDirection;
  uniform float uCloudDrift;
  uniform float uCloudHeightRatio;
  uniform float uTime;
  uniform float uStarExposure;
  uniform float uAltitudeKm;

  varying vec2 vUv;
  varying vec3 vWorldNormal;
  varying vec3 vWorldPos;
  varying vec3 vLocalDir;

  const float PI = 3.14159265359;
  const float TWO_PI = 6.28318530718;

  float hash31(vec3 p) {
    p = fract(p * vec3(0.1031, 0.1030, 0.0973));
    p += dot(p, p.yxz + 33.33);
    return fract((p.x + p.y) * p.z);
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

  vec3 perturbNormalScreenSpace(
    vec3 q0,
    vec3 q1,
    vec2 st0,
    vec2 st1,
    vec3 surfNormal,
    vec3 mapN,
    float strength
  ) {
    vec3 S = q0 * st1.t - q1 * st0.t;
    vec3 T = -q0 * st1.s + q1 * st0.s;
    float sLen = length(S);
    float tLen = length(T);
    if (sLen < 1e-6 || tLen < 1e-6) {
      return surfNormal;
    }

    vec3 tangent = normalize(S - surfNormal * dot(surfNormal, S));
    vec3 bitangent = normalize(T - surfNormal * dot(surfNormal, T));
    vec3 scaledN = normalize(vec3(mapN.xy * strength, max(mapN.z, 0.15)));
    return normalize(tangent * scaledN.x + bitangent * scaledN.y + surfNormal * scaledN.z);
  }

  float distributionGGX(float NdotH, float roughness) {
    float a = roughness * roughness;
    float a2 = a * a;
    float denom = NdotH * NdotH * (a2 - 1.0) + 1.0;
    return a2 / max(PI * denom * denom, 1e-5);
  }

  float geometrySchlickGGX(float NdotV, float roughness) {
    float r = roughness + 1.0;
    float k = (r * r) * 0.125;
    return NdotV / max(NdotV * (1.0 - k) + k, 1e-5);
  }

  void main() {
    vec3 N_geo = normalize(vWorldNormal);
    vec3 L = normalize(uSunDirection);
    vec3 V = normalize(cameraPosition - vWorldPos);
    vec3 localDir = normalize(vLocalDir);

    vec3 dayAlbedo = texture2D(uDayMap, vUv).rgb;
    vec3 nightTex = texture2D(uNightMap, vUv).rgb;
    float oceanMask = smoothstep(0.18, 0.72, texture2D(uSpecularMap, vUv).r);

    float NdotL_geo = dot(N_geo, L);

    // Twilight terminator band (-0.08..0.22)
    float dayRolloff = smoothstep(-0.08, 0.22, NdotL_geo);
    float twilightBand = smoothstep(-0.08, 0.05, NdotL_geo) * smoothstep(0.22, 0.03, NdotL_geo);

    float landMask = 1.0 - oceanMask;
    float NdotL_land = max(NdotL_geo, 0.0);
    vec3 dPosDx = dFdx(vWorldPos);
    vec3 dPosDy = dFdy(vWorldPos);
    vec2 dUvDx = dFdx(vUv);
    vec2 dUvDy = dFdy(vUv);
    if (landMask > 0.01 && dayRolloff > 0.001) {
      vec3 normalMapSample = texture2D(uNormalMap, vUv).xyz * 2.0 - 1.0;
      float bumpStrength = landMask * mix(0.68, 1.55, twilightBand);
      vec3 N_land = perturbNormalScreenSpace(
        dPosDx,
        dPosDy,
        dUvDx,
        dUvDy,
        N_geo,
        normalMapSample,
        bumpStrength
      );
      NdotL_land = max(dot(N_land, L), 0.0);
    }

    float cosLat = length(localDir.xz);
    vec3 localEast = cosLat > 0.0005 ? vec3(localDir.z, 0.0, -localDir.x) / cosLat : vec3(0.0, 0.0, -1.0);
    vec3 localNorth = normalize(cross(localDir, localEast));

    float shadowDist = min((uCloudHeightRatio * 1.45) / max(NdotL_geo, 0.14), 0.024);
    float dEast = dot(uLocalSunDirection, localEast) * shadowDist;
    float dNorth = dot(uLocalSunDirection, localNorth) * shadowDist;

    float driftU = uCloudDrift / TWO_PI;
    vec2 shadowUv = vec2(
      fract(vUv.x + dEast / (TWO_PI * max(cosLat, 0.22)) - driftU),
      clamp(vUv.y + dNorth / PI, 0.001, 0.999)
    );
    float projectedCloud = texture2DLodEXT(uCloudMap, shadowUv, 2.0).r;
    float shadowOpacity = smoothstep(0.10, 0.85, projectedCloud) * 0.70 * smoothstep(-0.02, 0.16, NdotL_geo);
    float cloudShadow = 1.0 - shadowOpacity;

    // Warm grazing sunlight tint across the twilight terminator
    vec3 sunTint = mix(vec3(1.0, 0.99, 0.96), vec3(1.0, 0.56, 0.30), twilightBand * 0.72);
    float diffuseWeight = mix(max(NdotL_geo, 0.0), NdotL_land, landMask);
    float litFactor = (0.14 * dayRolloff + 0.94 * pow(diffuseWeight, 0.88)) * dayRolloff;
    vec3 surfaceDay = dayAlbedo * sunTint * litFactor * cloudShadow;

    // Subtle cool sky fill on sunlit shadowed regions so cloud shadows remain natural blue-tinted
    vec3 skyFill = dayAlbedo * vec3(0.08, 0.13, 0.22) * dayRolloff * (1.0 - cloudShadow * 0.65);

    vec3 oceanGlint = vec3(0.0);
    if (oceanMask > 0.01 && NdotL_geo > -0.02) {
      float oceanRoughness = 0.20;
      vec3 N_ocean = N_geo;
      float waveDetail = 1.0 - smoothstep(2500.0, 6000.0, uAltitudeKm);
      if (waveDetail > 0.005) {
        float waveA = valueNoise3D(localDir * 145.0 + vec3(uTime * 0.09, -uTime * 0.06, uTime * 0.07));
        float waveB = valueNoise3D(localDir * 290.0 - vec3(uTime * 0.14, uTime * 0.11, 0.0));
        float waveMicro = ((waveA * 0.65 + waveB * 0.35) - 0.5) * waveDetail;
        oceanRoughness = clamp(0.20 + waveMicro * 0.08, 0.12, 0.32);

        float worldCosLat = length(N_geo.xz);
        vec3 worldEast = worldCosLat > 0.0005 ? vec3(N_geo.z, 0.0, -N_geo.x) / worldCosLat : vec3(0.0, 0.0, -1.0);
        vec3 worldNorth = normalize(cross(N_geo, worldEast));
        N_ocean = normalize(
          N_geo + (worldEast * (waveA - 0.5) + worldNorth * (waveB - 0.5)) * (0.028 * waveDetail * oceanMask)
        );
      }

      vec3 H = normalize(L + V);
      float NdotV = max(dot(N_ocean, V), 0.001);
      float NdotL_ocean = max(dot(N_ocean, L), 0.0);
      float NdotH = max(dot(N_ocean, H), 0.0);
      float VdotH = max(dot(V, H), 0.0);

      float D = distributionGGX(NdotH, oceanRoughness);
      float G = geometrySchlickGGX(NdotV, oceanRoughness) * geometrySchlickGGX(NdotL_ocean, oceanRoughness);
      float F = 0.028 + (1.0 - 0.028) * pow(1.0 - VdotH, 5.0);
      float specBrdf = (D * G * F) / max(4.0 * NdotV * NdotL_ocean, 0.001);

      vec3 glintTint = mix(vec3(1.0, 0.96, 0.90), vec3(1.0, 0.62, 0.30), twilightBand * 0.85);
      float glintGate = oceanMask * smoothstep(-0.02, 0.14, NdotL_geo) * cloudShadow;
      oceanGlint = glintTint * min(specBrdf * NdotL_ocean * 1.15, 2.8) * glintGate;
    }

    // Night city lights strictly masked to night & twilight, attenuated beneath thick clouds
    float nightMask = smoothstep(0.08, -0.18, NdotL_geo);
    vec2 overheadCloudUv = vec2(fract(vUv.x - driftU), vUv.y);
    float overheadCloud = texture2D(uCloudMap, overheadCloudUv).r;
    float cloudAttenuation = 1.0 - smoothstep(0.18, 0.88, overheadCloud) * 0.78;
    float exposureBoost = 1.05 + clamp(uStarExposure, 0.2, 1.5) * 0.58;
    vec3 cityLights = nightTex * vec3(1.22, 0.84, 0.46) * nightMask * cloudAttenuation * exposureBoost;

    // Subtle dark-side earthshine so oceans/continents never crush to harsh flat black
    vec3 nightAmbient = dayAlbedo * vec3(0.008, 0.014, 0.026) * (1.0 - dayRolloff);

    // Subtle Fresnel atmospheric limb scattering tint transitioning smoothly into AtmosphereLayer
    float fresnel = pow(1.0 - max(dot(N_geo, V), 0.0), 3.3);
    vec3 limbColor = mix(vec3(0.22, 0.55, 1.0), vec3(0.95, 0.48, 0.24), twilightBand * 0.55);
    float limbDayMask = smoothstep(-0.18, 0.34, NdotL_geo);
    vec3 surfaceLimb = limbColor * fresnel * (0.48 * limbDayMask + 0.03 * (1.0 - limbDayMask));

    vec3 finalColor = surfaceDay + skyFill + oceanGlint + cityLights + nightAmbient + surfaceLimb;
    gl_FragColor = vec4(finalColor, 1.0);
  }
`;

export class EarthSurfaceLayer implements SceneLayer {
  readonly name = 'earth-surface';
  readonly group = new THREE.Group();

  private readonly geometry: THREE.SphereGeometry;
  private readonly material: THREE.ShaderMaterial;
  private readonly mesh: THREE.Mesh;
  private readonly yAxis = new THREE.Vector3(0, 1, 0);

  private readonly uniforms: {
    readonly uDayMap: THREE.IUniform<THREE.Texture>;
    readonly uNightMap: THREE.IUniform<THREE.Texture>;
    readonly uCloudMap: THREE.IUniform<THREE.Texture>;
    readonly uSpecularMap: THREE.IUniform<THREE.Texture>;
    readonly uNormalMap: THREE.IUniform<THREE.Texture>;
    readonly uSunDirection: THREE.IUniform<THREE.Vector3>;
    readonly uLocalSunDirection: THREE.IUniform<THREE.Vector3>;
    readonly uCloudDrift: THREE.IUniform<number>;
    readonly uCloudHeightRatio: THREE.IUniform<number>;
    readonly uTime: THREE.IUniform<number>;
    readonly uStarExposure: THREE.IUniform<number>;
    readonly uAltitudeKm: THREE.IUniform<number>;
  };

  constructor(textures: EarthSurfaceTextures) {
    textures.day.wrapS = THREE.RepeatWrapping;
    textures.night.wrapS = THREE.RepeatWrapping;
    textures.clouds.wrapS = THREE.RepeatWrapping;
    textures.clouds.wrapT = THREE.ClampToEdgeWrapping;
    textures.specular.wrapS = THREE.RepeatWrapping;
    textures.normal.wrapS = THREE.RepeatWrapping;

    this.uniforms = {
      uDayMap: { value: textures.day },
      uNightMap: { value: textures.night },
      uCloudMap: { value: textures.clouds },
      uSpecularMap: { value: textures.specular },
      uNormalMap: { value: textures.normal },
      uSunDirection: { value: new THREE.Vector3(1, 0, 0) },
      uLocalSunDirection: { value: new THREE.Vector3(1, 0, 0) },
      uCloudDrift: { value: 0 },
      uCloudHeightRatio: { value: CLOUD_ALTITUDE_KM / EARTH_RADIUS_KM },
      uTime: { value: 0 },
      uStarExposure: { value: 0.5 },
      uAltitudeKm: { value: 408 },
    };

    this.geometry = new THREE.SphereGeometry(EARTH_RADIUS, 96, 64);
    this.material = new THREE.ShaderMaterial({
      vertexShader: EARTH_VERTEX_SHADER,
      fragmentShader: EARTH_FRAGMENT_SHADER,
      uniforms: this.uniforms,
      side: THREE.FrontSide,
    });

    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.name = 'earth-surface-mesh';
    this.mesh.renderOrder = 1;

    this.group.name = 'earth-surface-layer';
    this.group.add(this.mesh);
  }

  update(frame: FrameContext): void {
    const earthRot = frame.ephemeris.earthRotationRad;
    this.mesh.rotation.y = earthRot;

    this.uniforms.uSunDirection.value.copy(frame.ephemeris.sunDirection);
    this.uniforms.uLocalSunDirection.value
      .copy(frame.ephemeris.sunDirection)
      .applyAxisAngle(this.yAxis, -earthRot)
      .normalize();

    this.uniforms.uCloudDrift.value = frame.elapsedSec * CLOUD_DRIFT_RAD_PER_SEC;
    this.uniforms.uTime.value = frame.elapsedSec;
    this.uniforms.uStarExposure.value = frame.telemetry.starExposure;
    this.uniforms.uAltitudeKm.value = frame.telemetry.altitudeKm;
  }

  replaceTextures(
    updates: Partial<Pick<EarthSurfaceTextures, 'day' | 'night' | 'clouds'>>
  ): void {
    if (updates.day) {
      updates.day.wrapS = THREE.RepeatWrapping;
      updates.day.wrapT = THREE.ClampToEdgeWrapping;
      this.uniforms.uDayMap.value = updates.day;
    }
    if (updates.night) {
      updates.night.wrapS = THREE.RepeatWrapping;
      updates.night.wrapT = THREE.ClampToEdgeWrapping;
      this.uniforms.uNightMap.value = updates.night;
    }
    if (updates.clouds) {
      updates.clouds.wrapS = THREE.RepeatWrapping;
      updates.clouds.wrapT = THREE.ClampToEdgeWrapping;
      this.uniforms.uCloudMap.value = updates.clouds;
    }
  }

  dispose(): void {
    this.geometry.dispose();
    this.material.dispose();
  }
}
