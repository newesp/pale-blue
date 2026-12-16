import { isCameraPresetId } from './presets';
import {
  isOrbitRegime,
  isTextureQualityTier,
  isTimeScale,
  type CameraPresetId,
  type CameraTelemetrySnapshot,
  type SimulationCoreState,
  type TextureQualityTier,
  type TimeScale,
} from './simulation';

export const BRIDGE_PROTOCOL_VERSION = 1 as const;

export type ViewportPauseReason = 'live_mode' | 'background';

export type ViewportErrorCode =
  | 'WEBGL_UNAVAILABLE'
  | 'WEBGL_CONTEXT_LOST'
  | 'TEXTURE_LOAD_FAILED'
  | 'PROTOCOL_ERROR'
  | 'INTERNAL';

export type RnToWebMessage =
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'bridge/init';
      readonly seq: number;
      readonly initialState: SimulationCoreState;
      readonly qualityTier: TextureQualityTier;
      readonly maxPixelRatio: number;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'sim/applyPreset';
      readonly seq: number;
      readonly presetId: CameraPresetId;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'sim/setAltitude';
      readonly seq: number;
      readonly altitudeKm: number;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'sim/setUtcMinutes';
      readonly seq: number;
      readonly utcMinutes: number;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'sim/setCruise';
      readonly seq: number;
      readonly enabled: boolean;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'sim/setTimeScale';
      readonly seq: number;
      readonly timeScale: TimeScale;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'engine/setPaused';
      readonly seq: number;
      readonly paused: boolean;
      readonly reason: ViewportPauseReason;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'engine/requestStateSync';
      readonly seq: number;
    };

export type WebToRnMessage =
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'bridge/booted';
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'viewport/loadProgress';
      readonly fraction: number;
      readonly label: string;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'viewport/ready';
      readonly lastAppliedSeq: number;
      readonly state: SimulationCoreState;
      readonly telemetry: CameraTelemetrySnapshot;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'viewport/telemetry';
      readonly lastAppliedSeq: number;
      readonly state: SimulationCoreState;
      readonly telemetry: CameraTelemetrySnapshot;
    }
  | {
      readonly v: typeof BRIDGE_PROTOCOL_VERSION;
      readonly type: 'viewport/error';
      readonly code: ViewportErrorCode;
      readonly message: string;
      readonly recoverable: boolean;
    };

export type ParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly reason: string };

function ok<T>(value: T): ParseResult<T> {
  return { ok: true, value };
}

function fail<T>(reason: string): ParseResult<T> {
  return { ok: false, reason };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeSafeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isViewportPauseReason(value: unknown): value is ViewportPauseReason {
  return value === 'live_mode' || value === 'background';
}

function isViewportErrorCode(value: unknown): value is ViewportErrorCode {
  switch (value) {
    case 'WEBGL_UNAVAILABLE':
    case 'WEBGL_CONTEXT_LOST':
    case 'TEXTURE_LOAD_FAILED':
    case 'PROTOCOL_ERROR':
    case 'INTERNAL':
      return true;
    default:
      return false;
  }
}

function parseEnvelope(raw: unknown): ParseResult<Record<string, unknown>> {
  let decoded: unknown = raw;
  if (typeof raw === 'string') {
    try {
      decoded = JSON.parse(raw);
    } catch {
      return fail('Invalid JSON payload');
    }
  }

  if (!isRecord(decoded)) {
    return fail('Bridge message must be a JSON object');
  }

  if (decoded['v'] !== BRIDGE_PROTOCOL_VERSION) {
    return fail(`Unsupported bridge protocol version: ${String(decoded['v'])}`);
  }

  if (typeof decoded['type'] !== 'string') {
    return fail('Bridge message requires a string type');
  }

  return ok(decoded);
}

function parseSimulationCoreState(
  raw: unknown,
  fieldName: string
): ParseResult<SimulationCoreState> {
  if (!isRecord(raw)) {
    return fail(`${fieldName} must be an object`);
  }

  const altitudeKm = raw['altitudeKm'];
  if (!isFiniteNumber(altitudeKm)) {
    return fail(`${fieldName}.altitudeKm must be a finite number`);
  }

  const utcMinutes = raw['utcMinutes'];
  if (!isFiniteNumber(utcMinutes)) {
    return fail(`${fieldName}.utcMinutes must be a finite number`);
  }

  const dayOfYear = raw['dayOfYear'];
  if (!isFiniteNumber(dayOfYear) || dayOfYear < 1 || dayOfYear > 366) {
    return fail(`${fieldName}.dayOfYear must be a finite number in [1..366]`);
  }

  const timeScale = raw['timeScale'];
  if (!isTimeScale(timeScale)) {
    return fail(`${fieldName}.timeScale must be 1, 20, or 120`);
  }

  const cruiseEnabled = raw['cruiseEnabled'];
  if (typeof cruiseEnabled !== 'boolean') {
    return fail(`${fieldName}.cruiseEnabled must be a boolean`);
  }

  const activePreset = raw['activePreset'];
  if (activePreset !== null && !isCameraPresetId(activePreset)) {
    return fail(`${fieldName}.activePreset must be a valid CameraPresetId or null`);
  }

  return ok({
    altitudeKm,
    utcMinutes,
    dayOfYear,
    timeScale,
    cruiseEnabled,
    activePreset,
  });
}

function parseCameraTelemetrySnapshot(
  raw: unknown,
  fieldName: string
): ParseResult<CameraTelemetrySnapshot> {
  if (!isRecord(raw)) {
    return fail(`${fieldName} must be an object`);
  }

  const altitudeKm = raw['altitudeKm'];
  if (!isFiniteNumber(altitudeKm)) {
    return fail(`${fieldName}.altitudeKm must be a finite number`);
  }

  const orbitalSpeedKmS = raw['orbitalSpeedKmS'];
  if (!isFiniteNumber(orbitalSpeedKmS) || orbitalSpeedKmS < 0) {
    return fail(`${fieldName}.orbitalSpeedKmS must be a non-negative finite number`);
  }

  const subSatelliteLatDeg = raw['subSatelliteLatDeg'];
  if (!isFiniteNumber(subSatelliteLatDeg) || subSatelliteLatDeg < -90 || subSatelliteLatDeg > 90) {
    return fail(`${fieldName}.subSatelliteLatDeg must be a finite number in [-90..90]`);
  }

  const subSatelliteLonDeg = raw['subSatelliteLonDeg'];
  if (
    !isFiniteNumber(subSatelliteLonDeg) ||
    subSatelliteLonDeg < -180 ||
    subSatelliteLonDeg > 180
  ) {
    return fail(`${fieldName}.subSatelliteLonDeg must be a finite number in [-180..180]`);
  }

  const regime = raw['regime'];
  if (!isOrbitRegime(regime)) {
    return fail(`${fieldName}.regime must be LEO, MEO, GEO, or DEEP`);
  }

  return ok({
    altitudeKm,
    orbitalSpeedKmS,
    subSatelliteLatDeg,
    subSatelliteLonDeg,
    regime,
  });
}

export function parseRnToWebMessage(raw: unknown): ParseResult<RnToWebMessage> {
  const env = parseEnvelope(raw);
  if (!env.ok) return env;
  const obj = env.value;

  const seq = obj['seq'];
  if (!isNonNegativeSafeInt(seq)) {
    return fail('seq must be a non-negative safe integer');
  }

  switch (obj['type']) {
    case 'bridge/init': {
      const initialState = parseSimulationCoreState(obj['initialState'], 'initialState');
      if (!initialState.ok) return initialState;

      const qualityTier = obj['qualityTier'];
      if (!isTextureQualityTier(qualityTier)) {
        return fail('qualityTier must be "boot" or "hd"');
      }

      const maxPixelRatio = obj['maxPixelRatio'];
      if (!isFiniteNumber(maxPixelRatio) || maxPixelRatio <= 0) {
        return fail('maxPixelRatio must be a positive finite number');
      }

      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'bridge/init',
        seq,
        initialState: initialState.value,
        qualityTier,
        maxPixelRatio,
      });
    }

    case 'sim/applyPreset': {
      const presetId = obj['presetId'];
      if (!isCameraPresetId(presetId)) {
        return fail('presetId must be a valid CameraPresetId');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'sim/applyPreset',
        seq,
        presetId,
      });
    }

    case 'sim/setAltitude': {
      const altitudeKm = obj['altitudeKm'];
      if (!isFiniteNumber(altitudeKm)) {
        return fail('altitudeKm must be a finite number');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'sim/setAltitude',
        seq,
        altitudeKm,
      });
    }

    case 'sim/setUtcMinutes': {
      const utcMinutes = obj['utcMinutes'];
      if (!isFiniteNumber(utcMinutes)) {
        return fail('utcMinutes must be a finite number');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'sim/setUtcMinutes',
        seq,
        utcMinutes,
      });
    }

    case 'sim/setCruise': {
      const enabled = obj['enabled'];
      if (typeof enabled !== 'boolean') {
        return fail('enabled must be a boolean');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'sim/setCruise',
        seq,
        enabled,
      });
    }

    case 'sim/setTimeScale': {
      const timeScale = obj['timeScale'];
      if (!isTimeScale(timeScale)) {
        return fail('timeScale must be 1, 20, or 120');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'sim/setTimeScale',
        seq,
        timeScale,
      });
    }

    case 'engine/setPaused': {
      const paused = obj['paused'];
      if (typeof paused !== 'boolean') {
        return fail('paused must be a boolean');
      }
      const reason = obj['reason'];
      if (!isViewportPauseReason(reason)) {
        return fail('reason must be "live_mode" or "background"');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'engine/setPaused',
        seq,
        paused,
        reason,
      });
    }

    case 'engine/requestStateSync':
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'engine/requestStateSync',
        seq,
      });

    default:
      return fail(`Unknown RnToWebMessage type: ${String(obj['type'])}`);
  }
}

export function parseWebToRnMessage(raw: unknown): ParseResult<WebToRnMessage> {
  const env = parseEnvelope(raw);
  if (!env.ok) return env;
  const obj = env.value;

  switch (obj['type']) {
    case 'bridge/booted':
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'bridge/booted',
      });

    case 'viewport/loadProgress': {
      const fraction = obj['fraction'];
      if (!isFiniteNumber(fraction) || fraction < 0 || fraction > 1) {
        return fail('fraction must be a finite number in [0..1]');
      }
      const label = obj['label'];
      if (typeof label !== 'string') {
        return fail('label must be a string');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'viewport/loadProgress',
        fraction,
        label,
      });
    }

    case 'viewport/ready':
    case 'viewport/telemetry': {
      const lastAppliedSeq = obj['lastAppliedSeq'];
      if (!isNonNegativeSafeInt(lastAppliedSeq)) {
        return fail('lastAppliedSeq must be a non-negative safe integer');
      }
      const state = parseSimulationCoreState(obj['state'], 'state');
      if (!state.ok) return state;

      const telemetry = parseCameraTelemetrySnapshot(obj['telemetry'], 'telemetry');
      if (!telemetry.ok) return telemetry;

      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: obj['type'],
        lastAppliedSeq,
        state: state.value,
        telemetry: telemetry.value,
      });
    }

    case 'viewport/error': {
      const code = obj['code'];
      if (!isViewportErrorCode(code)) {
        return fail('code must be a valid ViewportErrorCode');
      }
      const message = obj['message'];
      if (typeof message !== 'string') {
        return fail('message must be a string');
      }
      const recoverable = obj['recoverable'];
      if (typeof recoverable !== 'boolean') {
        return fail('recoverable must be a boolean');
      }
      return ok({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'viewport/error',
        code,
        message,
        recoverable,
      });
    }

    default:
      return fail(`Unknown WebToRnMessage type: ${String(obj['type'])}`);
  }
}

export function serializeBridgeMessage(msg: RnToWebMessage | WebToRnMessage): string {
  return JSON.stringify(msg);
}
