/**
 * True-scale astronomical & planetary constants.
 * World unit: 1 scene unit = 1,000 km.
 */
export const KM_PER_UNIT = 1000;

export const EARTH_RADIUS_KM = 6371;
export const EARTH_RADIUS = EARTH_RADIUS_KM / KM_PER_UNIT; // 6.371

export const CLOUD_ALTITUDE_KM = 15;
export const CLOUD_RADIUS = (EARTH_RADIUS_KM + CLOUD_ALTITUDE_KM) / KM_PER_UNIT;

export const AIRGLOW_ALTITUDE_KM = 95;
export const AIRGLOW_RADIUS = (EARTH_RADIUS_KM + AIRGLOW_ALTITUDE_KM) / KM_PER_UNIT;

export const ATMOSPHERE_THICKNESS_KM = 120;
export const ATMOSPHERE_RADIUS = (EARTH_RADIUS_KM + ATMOSPHERE_THICKNESS_KM) / KM_PER_UNIT;

export const AURORA_BASE_ALTITUDE_KM = 105;
export const AURORA_TOP_ALTITUDE_KM = 310;
export const AURORA_BASE_RADIUS = (EARTH_RADIUS_KM + AURORA_BASE_ALTITUDE_KM) / KM_PER_UNIT;
export const AURORA_TOP_RADIUS = (EARTH_RADIUS_KM + AURORA_TOP_ALTITUDE_KM) / KM_PER_UNIT;

export const MOON_RADIUS_KM = 1737.4;
export const MOON_RADIUS = MOON_RADIUS_KM / KM_PER_UNIT; // 1.7374
export const MOON_DISTANCE_KM = 384400;
export const MOON_DISTANCE = MOON_DISTANCE_KM / KM_PER_UNIT; // 384.4

export const SUN_DISTANCE_UNITS = 14960; // Scaled far enough for parallel rays without precision issues
export const SKY_DOME_RADIUS = 22000;

export const MIN_ALTITUDE_KM = 250;
export const MAX_ALTITUDE_KM = 384400;

/** Earth standard gravitational parameter (km^3 / s^2). */
export const GM_EARTH_KM3_S2 = 398600.4418;

/** Earth axial obliquity in radians (~23.439 deg). */
export const EARTH_OBLIQUITY_RAD = (23.439 * Math.PI) / 180;

/** Default ISS orbital inclination in radians (51.64 deg). */
export const ISS_INCLINATION_RAD = (51.64 * Math.PI) / 180;

/** Geomagnetic North Pole (IGRF-13 approximate geographic coords in degrees). */
export const GEOMAG_NORTH_LAT_DEG = 80.7;
export const GEOMAG_NORTH_LON_DEG = -72.7;

export const BOOT_TEXTURE_PATHS = {
  earthDay: '/textures/earth_day_2k_preview.webp',
  earthNight: '/textures/earth_night_1k_preview.webp',
  earthClouds: '/textures/earth_clouds_1k_preview.webp',
  earthSpecular: '/textures/earth_specular_2k.webp',
  earthNormal: '/textures/earth_normal_2k.webp',
  moonAlbedo: '/textures/moon_1k.webp',
} as const;

export const HD_TEXTURE_PATHS = {
  earthDay: '/textures/earth_day_4k.webp',
  earthNight: '/textures/earth_night_4k.webp',
  earthClouds: '/textures/earth_clouds_4k.webp',
} as const;

export const TEXTURE_PATHS = BOOT_TEXTURE_PATHS;
