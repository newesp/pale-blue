import type { CameraPresetId, PresetSpec, SimulationCoreState } from './simulation';

export const PRESET_REGISTRY = {
  leo: {
    id: 'leo',
    label: '近地軌道巡航',
    altitudeKm: 408,
    orbitPhaseRad: 0.42,
    inclinationDeg: 51.64,
    ascendingNodeDeg: 22,
    lookPitchRad: -0.22,
    lookYawRad: 0.14,
    utcMinutes: 300, // East Asia / Pacific sunlit limb
    dayOfYear: 165,
    cruiseEnabled: true,
  },
  terminator: {
    id: 'terminator',
    label: '晨昏線日出',
    altitudeKm: 340,
    orbitPhaseRad: -1.68,
    inclinationDeg: 42.0,
    ascendingNodeDeg: 0,
    lookPitchRad: -0.05,
    lookYawRad: 0.0,
    utcMinutes: 360, // Flying directly across the golden sunrise terminator into the rising Sun
    dayOfYear: 80,
    cruiseEnabled: true,
  },
  aurora: {
    id: 'aurora',
    label: '極光飛越',
    altitudeKm: 460,
    orbitPhaseRad: 1.25,
    inclinationDeg: 78.0,
    ascendingNodeDeg: -68,
    lookPitchRad: -0.16,
    lookYawRad: 0.0,
    utcMinutes: 310, // Night over North Atlantic / Canada / Greenland geomagnetic oval
    dayOfYear: 350, // Northern winter darkness
    cruiseEnabled: true,
  },
  geo: {
    id: 'geo',
    label: '同步軌道全景',
    altitudeKm: 35786,
    orbitPhaseRad: 0.18,
    inclinationDeg: 8.0,
    ascendingNodeDeg: 10,
    lookPitchRad: 0.0,
    lookYawRad: 0.0,
    utcMinutes: 460,
    dayOfYear: 140,
    cruiseEnabled: false,
  },
  pbd: {
    id: 'pbd',
    label: '黯淡藍點',
    altitudeKm: 260000,
    orbitPhaseRad: 0.85,
    inclinationDeg: 16.0,
    ascendingNodeDeg: 45,
    lookPitchRad: 0.0,
    lookYawRad: 0.0,
    utcMinutes: 640,
    dayOfYear: 120,
    cruiseEnabled: false,
  },
} as const satisfies Record<CameraPresetId, PresetSpec>;

export const PRESET_ORDER: readonly CameraPresetId[] = [
  'leo',
  'terminator',
  'aurora',
  'geo',
  'pbd',
];

export function isCameraPresetId(value: unknown): value is CameraPresetId {
  switch (value) {
    case 'leo':
    case 'terminator':
    case 'aurora':
    case 'geo':
    case 'pbd':
      return true;
    default:
      return false;
  }
}

export function createSimulationCoreStateFromPreset(
  presetId: CameraPresetId
): SimulationCoreState {
  const preset = PRESET_REGISTRY[presetId];
  return {
    altitudeKm: preset.altitudeKm,
    utcMinutes: preset.utcMinutes,
    dayOfYear: preset.dayOfYear,
    timeScale: 1,
    cruiseEnabled: preset.cruiseEnabled,
    activePreset: preset.id,
  };
}
