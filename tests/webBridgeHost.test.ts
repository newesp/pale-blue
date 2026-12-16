import {
  BRIDGE_PROTOCOL_VERSION,
  PRESET_REGISTRY,
  classifyOrbitRegime,
  createSimulationCoreStateFromPreset,
  parseWebToRnMessage,
  serializeBridgeMessage,
  type CameraPresetId,
  type CameraTelemetrySnapshot,
  type RnToWebMessage,
  type SimulationCoreState,
  type TimeScale,
  type WebToRnMessage,
} from '@pale-blue/shared';
import { describe, expect, it } from 'vitest';
import {
  TELEMETRY_THROTTLE_MS,
  ViewportBootError,
  WebBridgeHost,
  type BridgeEngineFactory,
  type BridgeEngineHandle,
  type BridgeInitRequest,
} from '../src/bridge/WebBridgeHost';
import { computeEffectivePixelRatio } from '../src/engine/PaleBlueEngine';

interface FakeEngineControl {
  readonly handle: BridgeEngineHandle;
  readonly pauseHistory: boolean[];
  readonly getPaused: () => boolean;
  readonly getHdStreamCalls: () => number;
  readonly getDisposed: () => boolean;
  readonly emitTelemetryFrame: (override?: Partial<CameraTelemetrySnapshot>) => void;
  readonly triggerContextLost: () => void;
  readonly triggerContextRestored: () => void;
}

function makeTelemetryForState(
  state: SimulationCoreState,
  override: Partial<CameraTelemetrySnapshot> = {}
): CameraTelemetrySnapshot {
  return {
    altitudeKm: state.altitudeKm,
    orbitalSpeedKmS: 7.66,
    subSatelliteLatDeg: 24.5,
    subSatelliteLonDeg: 121.0,
    regime: classifyOrbitRegime(state.altitudeKm),
    ...override,
  };
}

function createFakeEngineHarness(request: BridgeInitRequest): FakeEngineControl {
  let state: SimulationCoreState = { ...request.initialState };
  let paused = false;
  let hdStreamCalls = 0;
  let disposed = false;
  const pauseHistory: boolean[] = [];

  const handle: BridgeEngineHandle = {
    applyPreset(presetId: CameraPresetId): void {
      const preset = PRESET_REGISTRY[presetId];
      state = {
        ...state,
        altitudeKm: preset.altitudeKm,
        utcMinutes: preset.utcMinutes,
        dayOfYear: preset.dayOfYear,
        cruiseEnabled: preset.cruiseEnabled,
        activePreset: presetId,
      };
    },
    setAltitudeKm(altitudeKm: number): void {
      state = {
        ...state,
        altitudeKm,
        activePreset: null,
      };
    },
    setUtcMinutes(utcMinutes: number): void {
      state = {
        ...state,
        utcMinutes: ((utcMinutes % 1440) + 1440) % 1440,
      };
    },
    setCruise(enabled: boolean): void {
      state = {
        ...state,
        cruiseEnabled: enabled,
      };
    },
    setTimeScale(timeScale: TimeScale): void {
      state = {
        ...state,
        timeScale,
      };
    },
    applyCoreState(core: SimulationCoreState): void {
      state = { ...core };
    },
    setPaused(nextPaused: boolean): void {
      paused = nextPaused;
      pauseHistory.push(nextPaused);
    },
    getCoreState(): SimulationCoreState {
      return { ...state };
    },
    getTelemetrySnapshot(): CameraTelemetrySnapshot {
      return makeTelemetryForState(state);
    },
    streamHdTextures(): void {
      hdStreamCalls += 1;
    },
    dispose(): void {
      disposed = true;
    },
  };

  return {
    handle,
    pauseHistory,
    getPaused: () => paused,
    getHdStreamCalls: () => hdStreamCalls,
    getDisposed: () => disposed,
    emitTelemetryFrame(override?: Partial<CameraTelemetrySnapshot>): void {
      request.onTelemetry(makeTelemetryForState(state, override), { ...state });
    },
    triggerContextLost(): void {
      request.onContextLost();
    },
    triggerContextRestored(): void {
      request.onContextRestored();
    },
  };
}

function parseOutbox(rawMessages: readonly string[]): WebToRnMessage[] {
  return rawMessages.map((raw) => {
    const parsed = parseWebToRnMessage(raw);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) {
      throw new Error(`Invalid WebToRnMessage emitted: ${parsed.reason}`);
    }
    return parsed.value;
  });
}

async function flushMicrotasks(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

interface HarnessFactoryResult {
  readonly factory: BridgeEngineFactory;
  readonly getEngine: () => FakeEngineControl;
  readonly getRequest: () => BridgeInitRequest;
}

function createBootHarnessFactory(
  options: {
    readonly onBoot?: (request: BridgeInitRequest) => void;
    readonly shouldFail?: () => Error | null;
  } = {}
): HarnessFactoryResult {
  let latestEngine: FakeEngineControl | null = null;
  let latestRequest: BridgeInitRequest | null = null;

  const factory: BridgeEngineFactory = {
    async createAndBoot(request): Promise<BridgeEngineHandle> {
      latestRequest = request;
      const failure = options.shouldFail?.() ?? null;
      if (failure !== null) {
        throw failure;
      }
      options.onBoot?.(request);
      latestEngine = createFakeEngineHarness(request);
      return latestEngine.handle;
    },
  };

  return {
    factory,
    getEngine(): FakeEngineControl {
      if (latestEngine === null) {
        throw new Error('Expected fake engine to be booted');
      }
      return latestEngine;
    },
    getRequest(): BridgeInitRequest {
      if (latestRequest === null) {
        throw new Error('Expected bridge/init request to be recorded');
      }
      return latestRequest;
    },
  };
}

describe('WebBridgeHost', () => {
  it('completes handshake (booted -> init -> loadProgress -> ready) and handles all 8 RN commands with immediate seq-echoed flushes', async () => {
    const outbox: string[] = [];
    let nowMs = 1000;
    const harness = createBootHarnessFactory({
      onBoot: (request) => {
        request.onProgress(0.25, '載入地表日面影像…');
        request.onProgress(0.94, '預熱行星著色器與光學管線…');
      },
    });

    const host = new WebBridgeHost({
      postMessage: (raw) => outbox.push(raw),
      engineFactory: harness.factory,
      nowFn: () => nowMs,
    });

    host.start();
    expect(parseOutbox(outbox)).toEqual([
      { v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' },
    ]);

    const initialState = createSimulationCoreStateFromPreset('leo');
    const sendCmd = (msg: RnToWebMessage): void => {
      host.receive(serializeBridgeMessage(msg));
    };

    // 1. bridge/init
    sendCmd({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState,
      qualityTier: 'hd',
      maxPixelRatio: 1.5,
    });
    await flushMicrotasks();

    expect(host.getLifecycleState()).toBe('ready');
    expect(harness.getRequest().maxPixelRatio).toBe(1.5);

    const bootMessages = parseOutbox(outbox);
    expect(bootMessages.map((m) => m.type)).toEqual([
      'bridge/booted',
      'viewport/loadProgress',
      'viewport/loadProgress',
      'viewport/ready',
    ]);
    const readyMsg = bootMessages[3];
    expect(readyMsg?.type).toBe('viewport/ready');
    if (readyMsg?.type === 'viewport/ready') {
      expect(readyMsg.lastAppliedSeq).toBe(1);
      expect(readyMsg.state).toEqual(initialState);
      expect(readyMsg.telemetry.regime).toBe('LEO');
    }

    // 2. sim/applyPreset (bypasses 100ms throttle even at +5ms)
    nowMs = 1005;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/applyPreset', seq: 2, presetId: 'aurora' });

    // 3. sim/setAltitude
    nowMs = 1010;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/setAltitude', seq: 3, altitudeKm: 35786 });

    // 4. sim/setUtcMinutes
    nowMs = 1015;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/setUtcMinutes', seq: 4, utcMinutes: 720 });

    // 5. sim/setCruise
    nowMs = 1020;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/setCruise', seq: 5, enabled: false });

    // 6. sim/setTimeScale
    nowMs = 1025;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/setTimeScale', seq: 6, timeScale: 120 });

    // 7. engine/setPaused
    nowMs = 1030;
    sendCmd({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 7,
      paused: true,
      reason: 'live_mode',
    });

    // 8. engine/requestStateSync
    nowMs = 1035;
    sendCmd({ v: BRIDGE_PROTOCOL_VERSION, type: 'engine/requestStateSync', seq: 8 });

    const allMessages = parseOutbox(outbox);
    const commandReplies = allMessages.slice(4);
    expect(commandReplies).toHaveLength(7);
    expect(commandReplies.map((m) => (m.type === 'viewport/telemetry' ? m.lastAppliedSeq : -1))).toEqual([
      2, 3, 4, 5, 6, 7, 8,
    ]);

    const presetReply = commandReplies[0];
    expect(presetReply?.type).toBe('viewport/telemetry');
    if (presetReply?.type === 'viewport/telemetry') {
      expect(presetReply.state.activePreset).toBe('aurora');
      expect(presetReply.state.altitudeKm).toBe(PRESET_REGISTRY.aurora.altitudeKm);
    }

    const syncReply = commandReplies[6];
    expect(syncReply?.type).toBe('viewport/telemetry');
    if (syncReply?.type === 'viewport/telemetry') {
      expect(syncReply.lastAppliedSeq).toBe(8);
      expect(syncReply.state).toEqual({
        altitudeKm: 35786,
        utcMinutes: 720,
        dayOfYear: PRESET_REGISTRY.aurora.dayOfYear,
        timeScale: 120,
        cruiseEnabled: false,
        activePreset: null,
      });
      expect(syncReply.telemetry.regime).toBe('GEO');
    }

    // Idempotent re-init while already ready re-applies state and emits viewport/ready
    const geoState = createSimulationCoreStateFromPreset('geo');
    sendCmd({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 9,
      initialState: geoState,
      qualityTier: 'hd',
      maxPixelRatio: 1.5,
    });
    const finalMsg = parseOutbox(outbox).at(-1);
    expect(finalMsg?.type).toBe('viewport/ready');
    if (finalMsg?.type === 'viewport/ready') {
      expect(finalMsg.lastAppliedSeq).toBe(9);
      expect(finalMsg.state).toEqual(geoState);
    }

    host.dispose();
    expect(harness.getEngine().getDisposed()).toBe(true);
  });

  it('throttles continuous telemetry to 100ms while flushing discrete commands immediately', async () => {
    const outbox: string[] = [];
    let nowMs = 5000;
    const harness = createBootHarnessFactory();

    const host = new WebBridgeHost({
      postMessage: (raw) => outbox.push(raw),
      engineFactory: harness.factory,
      nowFn: () => nowMs,
    });

    host.start();
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.5,
    });
    await flushMicrotasks();
    outbox.length = 0;

    // 6 frames within 99ms -> all throttled
    for (let dt = 16; dt < TELEMETRY_THROTTLE_MS; dt += 16) {
      nowMs = 5000 + dt;
      harness.getEngine().emitTelemetryFrame();
    }
    expect(outbox).toHaveLength(0);

    // At exactly +100ms -> 1 telemetry packet emitted
    nowMs = 5000 + TELEMETRY_THROTTLE_MS;
    harness.getEngine().emitTelemetryFrame({ subSatelliteLatDeg: 31.2 });
    expect(outbox).toHaveLength(1);

    // Next frame at +150ms -> throttled
    nowMs = 5150;
    harness.getEngine().emitTelemetryFrame();
    expect(outbox).toHaveLength(1);

    // Command at +155ms -> bypasses throttle immediately
    nowMs = 5155;
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/setCruise',
      seq: 2,
      enabled: false,
    });
    expect(outbox).toHaveLength(2);
    const msgs = parseOutbox(outbox);
    expect(msgs[1]?.type).toBe('viewport/telemetry');
    if (msgs[1]?.type === 'viewport/telemetry') {
      expect(msgs[1].lastAppliedSeq).toBe(2);
      expect(msgs[1].state.cruiseEnabled).toBe(false);
    }

    host.dispose();
  });

  it('tracks live_mode and background pause reasons independently so unpausing one keeps engine paused', async () => {
    const outbox: string[] = [];
    const harness = createBootHarnessFactory();

    const host = new WebBridgeHost({
      postMessage: (raw) => outbox.push(raw),
      engineFactory: harness.factory,
    });

    host.start();
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.5,
    });
    await flushMicrotasks();
    expect(harness.getEngine().getPaused()).toBe(false);

    // Enter live_mode -> paused
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 2,
      paused: true,
      reason: 'live_mode',
    });
    expect(host.isPaused()).toBe(true);
    expect(harness.getEngine().getPaused()).toBe(true);

    // App goes to background while in live_mode -> still paused
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 3,
      paused: true,
      reason: 'background',
    });
    expect(host.isPaused()).toBe(true);
    expect(harness.getEngine().getPaused()).toBe(true);

    // App returns to foreground while still in live_mode -> MUST remain paused!
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 4,
      paused: false,
      reason: 'background',
    });
    expect(host.isPaused()).toBe(true);
    expect(harness.getEngine().getPaused()).toBe(true);

    // Leave live_mode -> now resumes!
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 5,
      paused: false,
      reason: 'live_mode',
    });
    expect(host.isPaused()).toBe(false);
    expect(harness.getEngine().getPaused()).toBe(false);

    host.dispose();
  });

  it('gates 4K HD texture streaming strictly on qualityTier: "hd" vs "boot"', async () => {
    const bootHarness = createBootHarnessFactory();
    const bootHost = new WebBridgeHost({
      postMessage: () => {},
      engineFactory: bootHarness.factory,
    });

    bootHost.start();
    bootHost.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.25,
    });
    await flushMicrotasks();
    expect(bootHarness.getEngine().getHdStreamCalls()).toBe(0);

    const hdHarness = createBootHarnessFactory();
    const hdHost = new WebBridgeHost({
      postMessage: () => {},
      engineFactory: hdHarness.factory,
    });

    hdHost.start();
    hdHost.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'hd',
      maxPixelRatio: 1.75,
    });
    await flushMicrotasks();
    expect(hdHarness.getEngine().getHdStreamCalls()).toBe(1);

    // Re-init with 'hd' does not double-stream
    hdHost.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 2,
      initialState: createSimulationCoreStateFromPreset('geo'),
      qualityTier: 'hd',
      maxPixelRatio: 1.75,
    });
    expect(hdHarness.getEngine().getHdStreamCalls()).toBe(1);

    bootHost.dispose();
    hdHost.dispose();
  });

  it('emits recoverable PROTOCOL_ERROR for malformed or invalid RN payloads', () => {
    const outbox: string[] = [];
    const harness = createBootHarnessFactory();
    const host = new WebBridgeHost({
      postMessage: (raw) => outbox.push(raw),
      engineFactory: harness.factory,
    });

    host.receive('{not valid json');
    host.receive(JSON.stringify({ v: 99, type: 'engine/requestStateSync', seq: 1 }));
    host.receive({ v: BRIDGE_PROTOCOL_VERSION, type: 'sim/applyPreset', seq: 2, presetId: 'mars' });

    const messages = parseOutbox(outbox);
    expect(messages).toHaveLength(3);
    for (const msg of messages) {
      expect(msg.type).toBe('viewport/error');
      if (msg.type === 'viewport/error') {
        expect(msg.code).toBe('PROTOCOL_ERROR');
        expect(msg.recoverable).toBe(true);
      }
    }

    host.dispose();
  });

  it('emits WEBGL_CONTEXT_LOST on context loss, resumes on restore only if unpaused, and propagates boot errors', async () => {
    const outbox: string[] = [];
    let shouldFailBoot = true;
    const harness = createBootHarnessFactory({
      shouldFail: () =>
        shouldFailBoot ? new ViewportBootError('TEXTURE_LOAD_FAILED', 'offline', true) : null,
    });

    const host = new WebBridgeHost({
      postMessage: (raw) => outbox.push(raw),
      engineFactory: harness.factory,
    });

    host.start();
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 1,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.5,
    });
    await flushMicrotasks();

    expect(host.getLifecycleState()).toBe('error');
    const bootErr = parseOutbox(outbox).at(-1);
    expect(bootErr).toEqual({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'viewport/error',
      code: 'TEXTURE_LOAD_FAILED',
      message: 'offline',
      recoverable: true,
    });

    // Retry boot succeeds
    shouldFailBoot = false;
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 2,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.5,
    });
    await flushMicrotasks();
    expect(host.getLifecycleState()).toBe('ready');

    // WebGL context lost emits WEBGL_CONTEXT_LOST
    outbox.length = 0;
    harness.getEngine().triggerContextLost();
    const lossMsg = parseOutbox(outbox).at(-1);
    expect(lossMsg?.type).toBe('viewport/error');
    if (lossMsg?.type === 'viewport/error') {
      expect(lossMsg.code).toBe('WEBGL_CONTEXT_LOST');
      expect(lossMsg.recoverable).toBe(true);
    }

    // Restoring while paused for background keeps engine paused
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 3,
      paused: true,
      reason: 'background',
    });
    outbox.length = 0;
    harness.getEngine().triggerContextRestored();
    expect(harness.getEngine().getPaused()).toBe(true);
    expect(parseOutbox(outbox).at(-1)?.type).toBe('viewport/telemetry');

    // Unpause background and restore -> engine resumes
    host.receive({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq: 4,
      paused: false,
      reason: 'background',
    });
    harness.getEngine().triggerContextRestored();
    expect(harness.getEngine().getPaused()).toBe(false);

    host.dispose();
  });
});

describe('computeEffectivePixelRatio custom mobile maxPixelRatio', () => {
  it('caps DPR at caller-provided maxPixelRatio including sub-1.0 tiers', () => {
    expect(computeEffectivePixelRatio(390, 844, 3, 1.5)).toBe(1.5);
    expect(computeEffectivePixelRatio(390, 844, 3, 1.0)).toBe(1.0);
    expect(computeEffectivePixelRatio(390, 844, 3, 0.75)).toBe(0.75);
    expect(computeEffectivePixelRatio(390, 844, 3)).toBe(1.75);
  });
});
