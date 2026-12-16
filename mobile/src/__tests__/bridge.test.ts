import vm from 'node:vm';
import { describe, expect, it, vi } from 'vitest';
import {
  BRIDGE_PROTOCOL_VERSION,
  createSimulationCoreStateFromPreset,
  parseRnToWebMessage,
  type RnToWebMessage,
  type WebToRnMessage,
} from '@pale-blue/shared';
import {
  buildInjectScript,
  parseIncomingBridgeMessage,
  toSafeJsStringLiteral,
} from '../bridge/transport';
import {
  DEFAULT_MAX_PIXEL_RATIO,
  ViewportBridgeController,
} from '../bridge/ViewportBridgeController';

function evaluateInjectedScript(script: string): RnToWebMessage {
  let received: unknown = null;
  const mockWindow = {
    __PALE_BLUE_BRIDGE__: {
      receive: (payload: unknown) => {
        received = payload;
      },
    },
  };
  const result: unknown = vm.runInNewContext(script, { window: mockWindow });
  expect(result).toBe(true);

  const parsed = parseRnToWebMessage(received);
  expect(parsed.ok).toBe(true);
  if (!parsed.ok) {
    throw new Error(parsed.reason);
  }
  return parsed.value;
}

describe('bridge transport', () => {
  it('safely serializes and escapes RnToWebMessage for injectJavaScript', () => {
    const msg: RnToWebMessage = {
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 7,
      initialState: createSimulationCoreStateFromPreset('aurora'),
      qualityTier: 'hd',
      maxPixelRatio: 1.75,
    };

    const script = buildInjectScript(msg);
    expect(script.endsWith('; true;')).toBe(true);
    const decoded = evaluateInjectedScript(script);
    expect(decoded).toEqual(msg);
  });

  it('escapes quotes, backslashes, newlines, and Unicode line separators', () => {
    const tricky = 'line1\n"quoted"\\path\u2028sep1\u2029sep2';
    const literal = toSafeJsStringLiteral(tricky);
    expect(literal).not.toContain('\u2028');
    expect(literal).not.toContain('\u2029');
    expect(literal).not.toContain('\n');
    expect(vm.runInNewContext(literal, {})).toBe(tricky);
  });

  it('validates incoming WebToRnMessage payloads at the boundary', () => {
    const valid = parseIncomingBridgeMessage(
      JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' })
    );
    expect(valid.ok).toBe(true);

    const invalidVersion = parseIncomingBridgeMessage(
      JSON.stringify({ v: 99, type: 'bridge/booted' })
    );
    expect(invalidVersion.ok).toBe(false);

    const invalidJson = parseIncomingBridgeMessage('{not-valid-json');
    expect(invalidJson.ok).toBe(false);
  });
});

describe('ViewportBridgeController', () => {
  function setup() {
    const injectedScripts: string[] = [];
    const events: WebToRnMessage[] = [];
    const warnings: string[] = [];
    const onTerminated = vi.fn();
    let simState = createSimulationCoreStateFromPreset('leo');
    let qualityTier: 'boot' | 'hd' = 'boot';

    const controller = new ViewportBridgeController({
      injectScript: (script) => injectedScripts.push(script),
      getInitContext: () => ({
        simState,
        qualityTier,
        maxPixelRatio: DEFAULT_MAX_PIXEL_RATIO,
      }),
      onEvent: (event) => events.push(event),
      onProcessTerminated: onTerminated,
      onProtocolWarning: (reason) => warnings.push(reason),
    });

    const getSentMessages = (): RnToWebMessage[] =>
      injectedScripts.map((script) => evaluateInjectedScript(script));

    return {
      controller,
      injectedScripts,
      events,
      warnings,
      onTerminated,
      getSentMessages,
      setSimState: (next: typeof simState) => {
        simState = next;
      },
      setQualityTier: (next: 'boot' | 'hd') => {
        qualityTier = next;
      },
    };
  }

  it('completes bridge/booted -> bridge/init handshake and flushes queued commands on ready', () => {
    const ctx = setup();

    // Queue commands before WebView is ready
    const presetSeq = ctx.controller.applyPreset('aurora');
    const altSeq = ctx.controller.setAltitude(12000);
    expect(presetSeq).toBe(1);
    expect(altSeq).toBe(2);
    expect(ctx.injectedScripts).toHaveLength(0);

    // WebView boots -> controller injects bridge/init immediately
    ctx.controller.handleRawMessage(
      JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' })
    );
    expect(ctx.controller.getPhase()).toBe('initializing');
    const afterBoot = ctx.getSentMessages();
    expect(afterBoot).toHaveLength(1);
    expect(afterBoot[0]).toEqual({
      v: BRIDGE_PROTOCOL_VERSION,
      type: 'bridge/init',
      seq: 3,
      initialState: createSimulationCoreStateFromPreset('leo'),
      qualityTier: 'boot',
      maxPixelRatio: 1.75,
    });

    // WebView reports ready -> controller replays buffered commands in order
    ctx.controller.handleRawMessage(
      JSON.stringify({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'viewport/ready',
        lastAppliedSeq: 3,
        state: createSimulationCoreStateFromPreset('leo'),
        telemetry: {
          altitudeKm: 408,
          orbitalSpeedKmS: 7.66,
          subSatelliteLatDeg: 0,
          subSatelliteLonDeg: 0,
          regime: 'LEO',
        },
      })
    );
    expect(ctx.controller.getPhase()).toBe('ready');
    const allSent = ctx.getSentMessages();
    expect(allSent).toHaveLength(3);
    expect(allSent[1]?.type).toBe('sim/applyPreset');
    expect(allSent[2]?.type).toBe('sim/setAltitude');
  });

  it('pauses on AppState background and keeps paused when returning active in Live mode', () => {
    const ctx = setup();
    ctx.controller.handleRawMessage(
      JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' })
    );
    ctx.controller.handleRawMessage(
      JSON.stringify({
        v: BRIDGE_PROTOCOL_VERSION,
        type: 'viewport/ready',
        lastAppliedSeq: 1,
        state: createSimulationCoreStateFromPreset('leo'),
        telemetry: {
          altitudeKm: 408,
          orbitalSpeedKmS: 7.66,
          subSatelliteLatDeg: 0,
          subSatelliteLonDeg: 0,
          regime: 'LEO',
        },
      })
    );

    ctx.controller.setAppActive(false);
    let sent = ctx.getSentMessages();
    expect(sent[sent.length - 1]).toMatchObject({
      type: 'engine/setPaused',
      paused: true,
      reason: 'background',
    });

    // Switch to Live mode while backgrounded, then return active -> must stay paused
    ctx.controller.setMode('live');
    const countBeforeActive = ctx.injectedScripts.length;
    ctx.controller.setAppActive(true);
    expect(ctx.injectedScripts).toHaveLength(countBeforeActive);

    // Switching back to simulation while active -> resumes engine
    ctx.controller.setMode('simulation');
    sent = ctx.getSentMessages();
    expect(sent[sent.length - 1]).toMatchObject({
      type: 'engine/setPaused',
      paused: false,
      reason: 'live_mode',
    });
  });

  it('recovers from WebView process termination by re-initializing with latest state', () => {
    const ctx = setup();
    ctx.controller.handleRawMessage(
      JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' })
    );

    // State moves to GEO + HD before OS kills WebView
    ctx.setSimState(createSimulationCoreStateFromPreset('geo'));
    ctx.setQualityTier('hd');
    ctx.controller.handleProcessTerminated();

    expect(ctx.controller.getPhase()).toBe('terminated');
    expect(ctx.onTerminated).toHaveBeenCalledTimes(1);

    // Fresh WebView mounts and emits bridge/booted
    ctx.controller.handleRawMessage(
      JSON.stringify({ v: BRIDGE_PROTOCOL_VERSION, type: 'bridge/booted' })
    );
    const sent = ctx.getSentMessages();
    const reInit = sent[sent.length - 1];
    expect(reInit).toMatchObject({
      type: 'bridge/init',
      qualityTier: 'hd',
      initialState: createSimulationCoreStateFromPreset('geo'),
    });
  });

  it('warns and ignores malformed WebView messages without throwing', () => {
    const ctx = setup();
    ctx.controller.handleRawMessage('{"v":1,"type":"unknown/event"}');
    expect(ctx.warnings).toHaveLength(1);
    expect(ctx.events).toHaveLength(0);
  });
});
