import {
  BRIDGE_PROTOCOL_VERSION,
  parseRnToWebMessage,
  serializeBridgeMessage,
  type CameraPresetId,
  type CameraTelemetrySnapshot,
  type RnToWebMessage,
  type SimulationCoreState,
  type TextureQualityTier,
  type TimeScale,
  type ViewportErrorCode,
  type ViewportPauseReason,
  type WebToRnMessage,
} from '@pale-blue/shared';

export const TELEMETRY_THROTTLE_MS = 100;

export type BridgeLifecycleState =
  | 'awaiting_init'
  | 'initializing'
  | 'ready'
  | 'error'
  | 'disposed';

type BridgeInitCommand = Extract<RnToWebMessage, { readonly type: 'bridge/init' }>;
type BridgeRuntimeCommand = Exclude<RnToWebMessage, { readonly type: 'bridge/init' }>;

export class ViewportBootError extends Error {
  readonly code: ViewportErrorCode;
  readonly recoverable: boolean;

  constructor(code: ViewportErrorCode, message: string, recoverable: boolean) {
    super(message);
    this.name = 'ViewportBootError';
    this.code = code;
    this.recoverable = recoverable;
  }
}

export interface BridgeEngineHandle {
  applyPreset(presetId: CameraPresetId): void;
  setAltitudeKm(altitudeKm: number): void;
  setUtcMinutes(utcMinutes: number): void;
  setCruise(enabled: boolean): void;
  setTimeScale(timeScale: TimeScale): void;
  applyCoreState(core: SimulationCoreState): void;
  setPaused(paused: boolean): void;
  getCoreState(): SimulationCoreState;
  getTelemetrySnapshot(): CameraTelemetrySnapshot;
  streamHdTextures?(): Promise<void> | void;
  dispose(): void;
}

export interface BridgeInitRequest {
  readonly initialState: SimulationCoreState;
  readonly qualityTier: TextureQualityTier;
  readonly maxPixelRatio: number;
  readonly onProgress: (fraction: number, label: string) => void;
  readonly onTelemetry: (telemetry: CameraTelemetrySnapshot, state: SimulationCoreState) => void;
  readonly onContextLost: () => void;
  readonly onContextRestored: () => void;
}

export interface BridgeEngineFactory {
  createAndBoot(request: BridgeInitRequest): Promise<BridgeEngineHandle>;
}

export interface WebBridgeHostOptions {
  readonly postMessage: (raw: string) => void;
  readonly engineFactory: BridgeEngineFactory;
  readonly nowFn?: () => number;
  readonly telemetryThrottleMs?: number;
}

function clampUnitFraction(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.max(0, Math.min(1, value));
}

export class WebBridgeHost {
  private readonly postMessage: (raw: string) => void;
  private readonly engineFactory: BridgeEngineFactory;
  private readonly nowFn: () => number;
  private readonly telemetryThrottleMs: number;

  private lifecycle: BridgeLifecycleState = 'awaiting_init';
  private started = false;
  private bootGeneration = 0;
  private lastAppliedSeq = 0;
  private lastTelemetrySentMs: number | null = null;
  private hdTexturesRequested = false;

  private engine: BridgeEngineHandle | null = null;
  private pendingReinit: BridgeInitCommand | null = null;
  private readonly pendingCommands: BridgeRuntimeCommand[] = [];
  private readonly pauseReasons = new Set<ViewportPauseReason>();

  constructor(options: WebBridgeHostOptions) {
    this.postMessage = options.postMessage;
    this.engineFactory = options.engineFactory;
    this.nowFn = options.nowFn ?? (() => performance.now());
    this.telemetryThrottleMs = options.telemetryThrottleMs ?? TELEMETRY_THROTTLE_MS;
  }

  getLifecycleState(): BridgeLifecycleState {
    return this.lifecycle;
  }

  getLastAppliedSeq(): number {
    return this.lastAppliedSeq;
  }

  isPaused(): boolean {
    return this.pauseReasons.size > 0;
  }

  start(): void {
    if (this.lifecycle === 'disposed' || this.started) return;
    this.started = true;
    this.send({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/booted',
    });
  }

  receive(raw: unknown): void {
    if (this.lifecycle === 'disposed') return;

    const parsed = parseRnToWebMessage(raw);
    if (!parsed.ok) {
      this.send({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'viewport/error',
        code: 'PROTOCOL_ERROR',
        message: parsed.reason,
        recoverable: true,
      });
      return;
    }

    this.handleMessage(parsed.value);
  }

  dispose(): void {
    if (this.lifecycle === 'disposed') return;
    this.lifecycle = 'disposed';
    this.bootGeneration += 1;
    this.pendingReinit = null;
    this.pendingCommands.length = 0;
    this.pauseReasons.clear();
    this.engine?.dispose();
    this.engine = null;
  }

  private handleMessage(msg: RnToWebMessage): void {
    switch (msg.type) {
      case 'bridge/init':
        this.handleInit(msg);
        return;

      case 'sim/applyPreset':
      case 'sim/setAltitude':
      case 'sim/setUtcMinutes':
      case 'sim/setCruise':
      case 'sim/setTimeScale':
      case 'engine/setPaused':
      case 'engine/requestStateSync':
        this.handleRuntimeCommand(msg);
        return;

      default: {
        const _exhaustive: never = msg;
        return _exhaustive;
      }
    }
  }

  private handleInit(msg: BridgeInitCommand): void {
    if (this.lifecycle === 'ready' && this.engine !== null) {
      this.engine.applyCoreState(msg.initialState);
      this.engine.setPaused(this.pauseReasons.size > 0);
      this.lastAppliedSeq = msg.seq;
      this.emitReady(this.engine);
      this.maybeTriggerHdTextures(this.engine, msg.qualityTier);
      return;
    }

    if (this.lifecycle === 'initializing') {
      this.pendingReinit = msg;
      return;
    }

    if (this.lifecycle === 'disposed') return;

    this.lifecycle = 'initializing';
    this.pendingReinit = null;
    this.pendingCommands.length = 0;
    this.hdTexturesRequested = false;
    this.bootGeneration += 1;
    const generation = this.bootGeneration;

    void this.engineFactory
      .createAndBoot({
        initialState: msg.initialState,
        qualityTier: msg.qualityTier,
        maxPixelRatio: msg.maxPixelRatio,
        onProgress: (fraction, label) => {
          if (this.lifecycle === 'disposed' || generation !== this.bootGeneration) return;
          this.send({
            v: BRIDGE_PROTOCOL_VERSION,
            type: 'viewport/loadProgress',
            fraction: clampUnitFraction(fraction),
            label,
          });
        },
        onTelemetry: (telemetry, state) => {
          if (this.lifecycle !== 'ready' || generation !== this.bootGeneration) return;
          this.handleContinuousTelemetry(telemetry, state);
        },
        onContextLost: () => {
          if (this.lifecycle === 'disposed' || generation !== this.bootGeneration) return;
          this.send({
            v: BRIDGE_PROTOCOL_VERSION,
            type: 'viewport/error',
            code: 'WEBGL_CONTEXT_LOST',
            message: 'WebGL rendering context lost',
            recoverable: true,
          });
        },
        onContextRestored: () => {
          if (this.lifecycle !== 'ready' || this.engine === null || generation !== this.bootGeneration) {
            return;
          }
          this.engine.setPaused(this.pauseReasons.size > 0);
          this.flushTelemetry(this.engine);
        },
      })
      .then((handle) => {
        if (this.lifecycle === 'disposed' || generation !== this.bootGeneration) {
          handle.dispose();
          return;
        }

        this.engine = handle;
        this.lifecycle = 'ready';
        this.lastAppliedSeq = msg.seq;

        let activeQualityTier: TextureQualityTier = msg.qualityTier;
        if (this.pendingReinit !== null) {
          const latestInit = this.pendingReinit;
          this.pendingReinit = null;
          handle.applyCoreState(latestInit.initialState);
          this.lastAppliedSeq = latestInit.seq;
          activeQualityTier = latestInit.qualityTier;
        }

        if (this.pendingCommands.length > 0) {
          const queued = this.pendingCommands.splice(0, this.pendingCommands.length);
          for (const cmd of queued) {
            this.applyRuntimeCommand(handle, cmd);
            this.lastAppliedSeq = cmd.seq;
          }
        }

        handle.setPaused(this.pauseReasons.size > 0);
        this.emitReady(handle);
        this.maybeTriggerHdTextures(handle, activeQualityTier);
      })
      .catch((err: unknown) => {
        if (this.lifecycle === 'disposed' || generation !== this.bootGeneration) return;

        this.lifecycle = 'error';
        this.pendingReinit = null;
        this.pendingCommands.length = 0;

        if (err instanceof ViewportBootError) {
          this.send({
            v: BRIDGE_PROTOCOL_VERSION,
            type: 'viewport/error',
            code: err.code,
            message: err.message,
            recoverable: err.recoverable,
          });
          return;
        }

        const message = err instanceof Error ? err.message : 'Viewport initialization failed';
        this.send({
          v: BRIDGE_PROTOCOL_VERSION,
          type: 'viewport/error',
          code: 'INTERNAL',
          message,
          recoverable: true,
        });
      });
  }

  private handleRuntimeCommand(cmd: BridgeRuntimeCommand): void {
    if (this.lifecycle === 'initializing') {
      this.pendingCommands.push(cmd);
      return;
    }

    if (this.lifecycle === 'awaiting_init') {
      if (cmd.type === 'engine/setPaused') {
        this.updatePauseReasons(cmd.paused, cmd.reason);
      }
      return;
    }

    if (this.lifecycle !== 'ready' || this.engine === null) return;

    this.applyRuntimeCommand(this.engine, cmd);
    this.lastAppliedSeq = cmd.seq;
    this.flushTelemetry(this.engine);
  }

  private applyRuntimeCommand(engine: BridgeEngineHandle, cmd: BridgeRuntimeCommand): void {
    switch (cmd.type) {
      case 'sim/applyPreset':
        engine.applyPreset(cmd.presetId);
        return;

      case 'sim/setAltitude':
        engine.setAltitudeKm(cmd.altitudeKm);
        return;

      case 'sim/setUtcMinutes':
        engine.setUtcMinutes(cmd.utcMinutes);
        return;

      case 'sim/setCruise':
        engine.setCruise(cmd.enabled);
        return;

      case 'sim/setTimeScale':
        engine.setTimeScale(cmd.timeScale);
        return;

      case 'engine/setPaused':
        this.updatePauseReasons(cmd.paused, cmd.reason);
        engine.setPaused(this.pauseReasons.size > 0);
        return;

      case 'engine/requestStateSync':
        return;

      default: {
        const _exhaustive: never = cmd;
        return _exhaustive;
      }
    }
  }

  private updatePauseReasons(paused: boolean, reason: ViewportPauseReason): void {
    if (paused) {
      this.pauseReasons.add(reason);
    } else {
      this.pauseReasons.delete(reason);
    }
  }

  private handleContinuousTelemetry(
    telemetry: CameraTelemetrySnapshot,
    state: SimulationCoreState
  ): void {
    const now = this.nowFn();
    if (this.lastTelemetrySentMs !== null && now - this.lastTelemetrySentMs < this.telemetryThrottleMs) {
      return;
    }
    this.lastTelemetrySentMs = now;
    this.send({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'viewport/telemetry',
      lastAppliedSeq: this.lastAppliedSeq,
      state,
      telemetry,
    });
  }

  private emitReady(engine: BridgeEngineHandle): void {
    this.lastTelemetrySentMs = this.nowFn();
    this.send({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'viewport/ready',
      lastAppliedSeq: this.lastAppliedSeq,
      state: engine.getCoreState(),
      telemetry: engine.getTelemetrySnapshot(),
    });
  }

  private flushTelemetry(engine: BridgeEngineHandle): void {
    this.lastTelemetrySentMs = this.nowFn();
    this.send({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'viewport/telemetry',
      lastAppliedSeq: this.lastAppliedSeq,
      state: engine.getCoreState(),
      telemetry: engine.getTelemetrySnapshot(),
    });
  }

  private maybeTriggerHdTextures(
    engine: BridgeEngineHandle,
    qualityTier: TextureQualityTier
  ): void {
    if (qualityTier !== 'hd' || this.hdTexturesRequested) return;
    this.hdTexturesRequested = true;
    void Promise.resolve(engine.streamHdTextures?.()).catch(() => {
      // Boot textures remain active if background 4K upgrade fails
    });
  }

  private send(msg: WebToRnMessage): void {
    this.postMessage(serializeBridgeMessage(msg));
  }
}
