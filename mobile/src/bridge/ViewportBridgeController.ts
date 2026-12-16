import {
  BRIDGE_PROTOCOL_VERSION,
  type CameraPresetId,
  type RnToWebMessage,
  type SimulationCoreState,
  type TextureQualityTier,
  type TimeScale,
  type ViewportPauseReason,
  type WebToRnMessage,
} from '@pale-blue/shared';
import type { AppMode } from '../state/appReducer';
import { buildInjectScript, parseIncomingBridgeMessage } from './transport';

export type BridgePhase = 'waiting_boot' | 'initializing' | 'ready' | 'terminated';

export interface BridgeInitContext {
  readonly simState: SimulationCoreState;
  readonly qualityTier: TextureQualityTier;
  readonly maxPixelRatio: number;
}

export interface ViewportBridgeControllerOptions {
  readonly injectScript: (script: string) => void;
  readonly getInitContext: () => BridgeInitContext;
  readonly onEvent: (event: WebToRnMessage) => void;
  readonly onProcessTerminated?: () => void;
  readonly onProtocolWarning?: (reason: string) => void;
}

export const DEFAULT_MAX_PIXEL_RATIO = 1.75;

export class ViewportBridgeController {
  private readonly injectScript: (script: string) => void;
  private readonly getInitContext: () => BridgeInitContext;
  private readonly onEvent: (event: WebToRnMessage) => void;
  private readonly onProcessTerminated: (() => void) | undefined;
  private readonly onProtocolWarning: ((reason: string) => void) | undefined;

  private seq = 0;
  private phase: BridgePhase = 'waiting_boot';
  private pendingCommands: RnToWebMessage[] = [];
  private appActive = true;
  private mode: AppMode = 'simulation';
  private lastSentPaused = false;

  constructor(options: ViewportBridgeControllerOptions) {
    this.injectScript = options.injectScript;
    this.getInitContext = options.getInitContext;
    this.onEvent = options.onEvent;
    this.onProcessTerminated = options.onProcessTerminated;
    this.onProtocolWarning = options.onProtocolWarning;
  }

  getPhase(): BridgePhase {
    return this.phase;
  }

  getLastSeq(): number {
    return this.seq;
  }

  nextSeq(): number {
    this.seq += 1;
    return this.seq;
  }

  handleRawMessage(raw: unknown): void {
    const parsed = parseIncomingBridgeMessage(raw);
    if (!parsed.ok) {
      this.onProtocolWarning?.(parsed.reason);
      return;
    }

    const msg = parsed.value;
    switch (msg.type) {
      case 'bridge/booted': {
        this.phase = 'initializing';
        this.lastSentPaused = false;
        this.onEvent(msg);
        const ctx = this.getInitContext();
        const initMsg: RnToWebMessage = {
          v: BRIDGE_PROTOCOL_VERSION,
          type: 'bridge/init',
          seq: this.nextSeq(),
          initialState: ctx.simState,
          qualityTier: ctx.qualityTier,
          maxPixelRatio: ctx.maxPixelRatio,
        };
        this.injectScript(buildInjectScript(initMsg));
        return;
      }

      case 'viewport/loadProgress':
        this.onEvent(msg);
        return;

      case 'viewport/ready': {
        this.phase = 'ready';
        this.onEvent(msg);
        this.flushPendingCommands();
        this.reconcilePauseState(this.appActive ? 'live_mode' : 'background');
        return;
      }

      case 'viewport/telemetry':
        this.onEvent(msg);
        return;

      case 'viewport/error':
        this.onEvent(msg);
        return;

      default: {
        const _exhaustive: never = msg;
        return _exhaustive;
      }
    }
  }

  sendCommand(build: (seq: number) => RnToWebMessage): number {
    const seq = this.nextSeq();
    const msg = build(seq);
    if (this.phase === 'ready') {
      this.injectScript(buildInjectScript(msg));
    } else {
      this.pendingCommands.push(msg);
    }
    return seq;
  }

  applyPreset(presetId: CameraPresetId): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/applyPreset',
      seq,
      presetId,
    }));
  }

  setAltitude(altitudeKm: number): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/setAltitude',
      seq,
      altitudeKm,
    }));
  }

  setUtcMinutes(utcMinutes: number): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/setUtcMinutes',
      seq,
      utcMinutes,
    }));
  }

  setCruise(enabled: boolean): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/setCruise',
      seq,
      enabled,
    }));
  }

  setTimeScale(timeScale: TimeScale): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'sim/setTimeScale',
      seq,
      timeScale,
    }));
  }

  requestStateSync(): number {
    return this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/requestStateSync',
      seq,
    }));
  }

  setAppActive(active: boolean): void {
    if (this.appActive === active) return;
    this.appActive = active;
    this.reconcilePauseState('background');
  }

  setMode(mode: AppMode): void {
    if (this.mode === mode) return;
    this.mode = mode;
    this.reconcilePauseState('live_mode');
  }

  handleProcessTerminated(): void {
    this.phase = 'terminated';
    this.pendingCommands = [];
    this.lastSentPaused = false;
    this.onProcessTerminated?.();
  }

  resetForRemount(): void {
    this.phase = 'waiting_boot';
    this.pendingCommands = [];
    this.lastSentPaused = false;
  }

  private flushPendingCommands(): void {
    if (this.pendingCommands.length === 0) return;
    const queued = this.pendingCommands;
    this.pendingCommands = [];
    for (const cmd of queued) {
      if (cmd.type === 'engine/setPaused') {
        this.lastSentPaused = cmd.paused;
      }
      this.injectScript(buildInjectScript(cmd));
    }
  }

  private reconcilePauseState(triggerReason: ViewportPauseReason): void {
    const shouldPause = !this.appActive || this.mode === 'live';
    if (this.phase !== 'ready') {
      return;
    }
    if (shouldPause === this.lastSentPaused) {
      return;
    }
    this.lastSentPaused = shouldPause;
    const reason: ViewportPauseReason = !this.appActive ? 'background' : triggerReason;
    this.sendCommand((seq) => ({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'engine/setPaused',
      seq,
      paused: shouldPause,
      reason,
    }));
  }
}
