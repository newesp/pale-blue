import {
  parseWebToRnMessage,
  serializeBridgeMessage,
  type ParseResult,
  type RnToWebMessage,
  type WebToRnMessage,
} from '@pale-blue/shared';

/**
 * Escapes a serialized JSON string so it is safe to embed inside a JS string literal
 * passed to `WebView.injectJavaScript`, including Unicode line separators U+2028/U+2029.
 */
export function toSafeJsStringLiteral(value: string): string {
  return JSON.stringify(value)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

export function buildInjectScript(msg: RnToWebMessage): string {
  const serialized = serializeBridgeMessage(msg);
  const payloadLiteral = toSafeJsStringLiteral(serialized);
  return `window.__PALE_BLUE_BRIDGE__?.receive(${payloadLiteral}); true;`;
}

export function parseIncomingBridgeMessage(raw: unknown): ParseResult<WebToRnMessage> {
  return parseWebToRnMessage(raw);
}
