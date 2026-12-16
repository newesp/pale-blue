import { describe, expect, it } from 'vitest';
import {
  BRIDGE_PROTOCOL_VERSION,
  MAX_ALTITUDE_KM,
  MIN_ALTITUDE_KM,
  PRESET_ORDER,
  PRESET_REGISTRY,
  TIME_SCALES,
  clampAltitudeKm,
  createSimulationCoreStateFromPreset,
  isCameraPresetId,
  parseRnToWebMessage,
  parseWebToRnMessage,
  serializeBridgeMessage,
  type CameraTelemetrySnapshot,
  type RnToWebMessage,
  type SimulationCoreState,
  type WebToRnMessage,
} from '@pale-blue/shared';

const SAMPLE_STATE: SimulationCoreState = {
  altitudeKm: 408,
  utcMinutes: 300,
  dayOfYear: 165,
  timeScale: 20,
  cruiseEnabled: true,
  activePreset: 'leo',
};

const SAMPLE_TELEMETRY: CameraTelemetrySnapshot = {
  altitudeKm: 408,
  orbitalSpeedKmS: 7.66,
  subSatelliteLatDeg: 25.03,
  subSatelliteLonDeg: 121.56,
  regime: 'LEO',
};

const ALL_RN_TO_WEB_MESSAGES: readonly RnToWebMessage[] = [
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'bridge/init',
    seq: 0,
    initialState: SAMPLE_STATE,
    qualityTier: 'boot',
    maxPixelRatio: 1.75,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'sim/applyPreset',
    seq: 1,
    presetId: 'aurora',
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'sim/setAltitude',
    seq: 2,
    altitudeKm: 35786,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'sim/setUtcMinutes',
    seq: 3,
    utcMinutes: 720,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'sim/setCruise',
    seq: 4,
    enabled: false,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'sim/setTimeScale',
    seq: 5,
    timeScale: 120,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'engine/setPaused',
    seq: 6,
    paused: true,
    reason: 'live_mode',
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'engine/requestStateSync',
    seq: 7,
  },
];

const ALL_WEB_TO_RN_MESSAGES: readonly WebToRnMessage[] = [
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'bridge/booted',
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'viewport/loadProgress',
    fraction: 0.5,
    label: '正在載入行星貼圖…',
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'viewport/ready',
    lastAppliedSeq: 1,
    state: { ...SAMPLE_STATE, activePreset: null },
    telemetry: SAMPLE_TELEMETRY,
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'viewport/telemetry',
    lastAppliedSeq: 42,
    state: SAMPLE_STATE,
    telemetry: { ...SAMPLE_TELEMETRY, altitudeKm: 260000, regime: 'DEEP' },
  },
  {
    v: BRIDGE_PROTOCOL_VERSION,
    type: 'viewport/error',
    code: 'WEBGL_CONTEXT_LOST',
    message: 'WebGL context lost',
    recoverable: true,
  },
];

describe('shared simulation helpers', () => {
  it('creates SimulationCoreState from every preset and validates preset IDs safely', () => {
    expect(TIME_SCALES).toEqual([1, 20, 120]);
    for (const id of PRESET_ORDER) {
      expect(isCameraPresetId(id)).toBe(true);
      const spec = PRESET_REGISTRY[id];
      expect(createSimulationCoreStateFromPreset(id)).toEqual({
        altitudeKm: spec.altitudeKm,
        utcMinutes: spec.utcMinutes,
        dayOfYear: spec.dayOfYear,
        timeScale: 1,
        cruiseEnabled: spec.cruiseEnabled,
        activePreset: id,
      });
    }
    expect(isCameraPresetId('mars')).toBe(false);
    expect(isCameraPresetId('toString')).toBe(false);
    expect(isCameraPresetId(null)).toBe(false);
  });

  it('clamps altitude cleanly including boundary and non-finite values', () => {
    expect(clampAltitudeKm(100)).toBe(MIN_ALTITUDE_KM);
    expect(clampAltitudeKm(500000)).toBe(MAX_ALTITUDE_KM);
    expect(clampAltitudeKm(408)).toBe(408);
    expect(clampAltitudeKm(Number.NaN)).toBe(MIN_ALTITUDE_KM);
    expect(clampAltitudeKm(Number.POSITIVE_INFINITY)).toBe(MAX_ALTITUDE_KM);
    expect(clampAltitudeKm(Number.NEGATIVE_INFINITY)).toBe(MIN_ALTITUDE_KM);
  });
});

describe('bridge protocol serialization and boundary parsing', () => {
  it('round-trips all 8 RnToWebMessage variants from JSON string and plain object', () => {
    for (const message of ALL_RN_TO_WEB_MESSAGES) {
      const encoded = serializeBridgeMessage(message);
      const fromJson = parseRnToWebMessage(encoded);
      expect(fromJson).toEqual({ ok: true, value: message });

      const fromObj = parseRnToWebMessage(message);
      expect(fromObj).toEqual({ ok: true, value: message });
    }
  });

  it('round-trips all 5 WebToRnMessage variants from JSON string and plain object', () => {
    for (const message of ALL_WEB_TO_RN_MESSAGES) {
      const encoded = serializeBridgeMessage(message);
      const fromJson = parseWebToRnMessage(encoded);
      expect(fromJson).toEqual({ ok: true, value: message });

      const fromObj = parseWebToRnMessage(message);
      expect(fromObj).toEqual({ ok: true, value: message });
    }
  });

  it('accepts boundary values for fraction, dayOfYear, and coordinates, and strips unknown extra fields', () => {
    const loadZero = parseWebToRnMessage({
      v: 1,
      type: 'viewport/loadProgress',
      fraction: 0,
      label: 'start',
      injectedField: 'should-be-dropped',
    });
    expect(loadZero).toEqual({
      ok: true,
      value: { v: 1, type: 'viewport/loadProgress', fraction: 0, label: 'start' },
    });

    const loadOne = parseWebToRnMessage({
      v: 1,
      type: 'viewport/loadProgress',
      fraction: 1,
      label: 'done',
    });
    expect(loadOne.ok).toBe(true);

    const edgeReady = parseWebToRnMessage({
      v: 1,
      type: 'viewport/ready',
      lastAppliedSeq: 0,
      state: { ...SAMPLE_STATE, dayOfYear: 366, activePreset: null },
      telemetry: {
        altitudeKm: 384400,
        orbitalSpeedKmS: 0,
        subSatelliteLatDeg: -90,
        subSatelliteLonDeg: 180,
        regime: 'DEEP',
      },
    });
    expect(edgeReady.ok).toBe(true);
  });

  it('rejects malformed JSON, non-object envelopes, wrong protocol versions, and unknown types', () => {
    const badEnvelopes: unknown[] = [
      '{invalid json',
      'null',
      '[]',
      '"hello"',
      '42',
      null,
      undefined,
      123,
      [],
      { v: 2, type: 'engine/requestStateSync', seq: 1 },
      { v: '1', type: 'engine/requestStateSync', seq: 1 },
      { type: 'engine/requestStateSync', seq: 1 },
      { v: 1, type: 123, seq: 1 },
      { v: 1, type: 'sim/nonExistent', seq: 1 },
    ];

    for (const raw of badEnvelopes) {
      expect(parseRnToWebMessage(raw).ok).toBe(false);
      expect(parseWebToRnMessage(raw).ok).toBe(false);
    }

    // Cross-direction messages must be rejected by the opposite parser
    expect(parseRnToWebMessage({ v: 1, type: 'bridge/booted' }).ok).toBe(false);
    expect(
      parseWebToRnMessage({ v: 1, type: 'engine/requestStateSync', seq: 1 }).ok
    ).toBe(false);
  });

  it('rejects invalid seq and lastAppliedSeq values', () => {
    const badSeqs: unknown[] = [
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.MAX_SAFE_INTEGER + 1,
      '1',
      null,
      undefined,
    ];

    for (const seq of badSeqs) {
      expect(
        parseRnToWebMessage({ v: 1, type: 'engine/requestStateSync', seq }).ok
      ).toBe(false);
      expect(
        parseWebToRnMessage({
          v: 1,
          type: 'viewport/telemetry',
          lastAppliedSeq: seq,
          state: SAMPLE_STATE,
          telemetry: SAMPLE_TELEMETRY,
        }).ok
      ).toBe(false);
    }
  });

  it('rejects invalid RnToWebMessage payloads across all field constraints', () => {
    const invalidRnMessages: unknown[] = [
      // bridge/init invalid fields
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: null,
        qualityTier: 'boot',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: { ...SAMPLE_STATE, dayOfYear: 0 },
        qualityTier: 'boot',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: { ...SAMPLE_STATE, dayOfYear: 367 },
        qualityTier: 'boot',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: { ...SAMPLE_STATE, timeScale: 10 },
        qualityTier: 'boot',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: { ...SAMPLE_STATE, activePreset: 'constructor' },
        qualityTier: 'boot',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: SAMPLE_STATE,
        qualityTier: 'ultra',
        maxPixelRatio: 1.5,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: SAMPLE_STATE,
        qualityTier: 'hd',
        maxPixelRatio: 0,
      },
      {
        v: 1,
        type: 'bridge/init',
        seq: 1,
        initialState: SAMPLE_STATE,
        qualityTier: 'hd',
        maxPixelRatio: Number.POSITIVE_INFINITY,
      },
      // sim/applyPreset
      { v: 1, type: 'sim/applyPreset', seq: 2, presetId: 'moon' },
      { v: 1, type: 'sim/applyPreset', seq: 2, presetId: 'toString' },
      // sim/setAltitude
      { v: 1, type: 'sim/setAltitude', seq: 3, altitudeKm: Number.NaN },
      { v: 1, type: 'sim/setAltitude', seq: 3, altitudeKm: Number.POSITIVE_INFINITY },
      { v: 1, type: 'sim/setAltitude', seq: 3, altitudeKm: '408' },
      // sim/setUtcMinutes
      { v: 1, type: 'sim/setUtcMinutes', seq: 4, utcMinutes: Number.NaN },
      { v: 1, type: 'sim/setUtcMinutes', seq: 4 },
      // sim/setCruise
      { v: 1, type: 'sim/setCruise', seq: 5, enabled: 'true' },
      // sim/setTimeScale
      { v: 1, type: 'sim/setTimeScale', seq: 6, timeScale: 60 },
      { v: 1, type: 'sim/setTimeScale', seq: 6, timeScale: '20' },
      // engine/setPaused
      { v: 1, type: 'engine/setPaused', seq: 7, paused: 1, reason: 'background' },
      { v: 1, type: 'engine/setPaused', seq: 7, paused: true, reason: 'minimized' },
    ];

    for (const msg of invalidRnMessages) {
      expect(parseRnToWebMessage(msg).ok).toBe(false);
    }
  });

  it('rejects invalid WebToRnMessage payloads across all field constraints', () => {
    const invalidWebMessages: unknown[] = [
      // viewport/loadProgress
      { v: 1, type: 'viewport/loadProgress', fraction: -0.01, label: 'x' },
      { v: 1, type: 'viewport/loadProgress', fraction: 1.01, label: 'x' },
      { v: 1, type: 'viewport/loadProgress', fraction: Number.NaN, label: 'x' },
      { v: 1, type: 'viewport/loadProgress', fraction: 0.5, label: 123 },
      // viewport/ready & viewport/telemetry missing/bad nested fields
      {
        v: 1,
        type: 'viewport/ready',
        lastAppliedSeq: 1,
        state: { ...SAMPLE_STATE, altitudeKm: Number.NaN },
        telemetry: SAMPLE_TELEMETRY,
      },
      {
        v: 1,
        type: 'viewport/ready',
        lastAppliedSeq: 1,
        state: { ...SAMPLE_STATE, cruiseEnabled: 1 },
        telemetry: SAMPLE_TELEMETRY,
      },
      {
        v: 1,
        type: 'viewport/telemetry',
        lastAppliedSeq: 1,
        state: SAMPLE_STATE,
        telemetry: { ...SAMPLE_TELEMETRY, orbitalSpeedKmS: -1 },
      },
      {
        v: 1,
        type: 'viewport/telemetry',
        lastAppliedSeq: 1,
        state: SAMPLE_STATE,
        telemetry: { ...SAMPLE_TELEMETRY, subSatelliteLatDeg: 91 },
      },
      {
        v: 1,
        type: 'viewport/telemetry',
        lastAppliedSeq: 1,
        state: SAMPLE_STATE,
        telemetry: { ...SAMPLE_TELEMETRY, subSatelliteLonDeg: -181 },
      },
      {
        v: 1,
        type: 'viewport/telemetry',
        lastAppliedSeq: 1,
        state: SAMPLE_STATE,
        telemetry: { ...SAMPLE_TELEMETRY, regime: 'HEO' },
      },
      {
        v: 1,
        type: 'viewport/telemetry',
        lastAppliedSeq: 1,
        state: SAMPLE_STATE,
      },
      // viewport/error
      {
        v: 1,
        type: 'viewport/error',
        code: 'UNKNOWN_ERROR',
        message: 'boom',
        recoverable: false,
      },
      {
        v: 1,
        type: 'viewport/error',
        code: 'INTERNAL',
        message: 404,
        recoverable: false,
      },
      {
        v: 1,
        type: 'viewport/error',
        code: 'INTERNAL',
        message: 'boom',
        recoverable: 'no',
      },
    ];

    for (const msg of invalidWebMessages) {
      expect(parseWebToRnMessage(msg).ok).toBe(false);
    }
  });
});
