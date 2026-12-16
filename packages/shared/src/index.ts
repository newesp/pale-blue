export {
  MAX_ALTITUDE_KM,
  MIN_ALTITUDE_KM,
  altitudeKmToNormalized,
  clampAltitudeKm,
  classifyOrbitRegime,
  normalizedToAltitudeKm,
} from './altitude';

export {
  LIVE_SATELLITE_ORDER,
  LIVE_SATELLITE_REGISTRY,
  parseEpicLatestImage,
  parseHimawariLatestTiles,
  resolveLiveSatelliteImage,
  type LiveSatelliteId,
  type LiveSatelliteSpec,
  type ResolvedSatelliteImage,
} from './liveFeeds';

export {
  PRESET_ORDER,
  PRESET_REGISTRY,
  createSimulationCoreStateFromPreset,
  isCameraPresetId,
} from './presets';

export {
  BRIDGE_PROTOCOL_VERSION,
  parseRnToWebMessage,
  parseWebToRnMessage,
  serializeBridgeMessage,
  type ParseResult,
  type RnToWebMessage,
  type ViewportErrorCode,
  type ViewportPauseReason,
  type WebToRnMessage,
} from './protocol';

export {
  TIME_SCALES,
  isOrbitRegime,
  isTextureQualityTier,
  isTimeScale,
  type CameraPresetId,
  type CameraTelemetrySnapshot,
  type OrbitRegime,
  type PresetSpec,
  type SimulationCoreState,
  type TextureQualityTier,
  type TimeScale,
} from './simulation';
