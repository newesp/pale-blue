export const NOAA_KP_ENDPOINT =
  'https://services.swpc.noaa.gov/products/noaa-planetary-k-index.json';

export const DEFAULT_SIM_KP_INDEX = 3.5;

export interface NoaaKpReading {
  readonly kpIndex: number;
  readonly observedAtUtc: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseFiniteKp(raw: unknown): number | null {
  const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : NaN;
  if (!Number.isFinite(num) || num < 0 || num > 9.5) return null;
  return Math.max(0, Math.min(9, num));
}

function parseSingleRow(row: unknown): NoaaKpReading | null {
  // Format 1 (current NOAA SWPC JSON): { time_tag: "2026-12-12T12:00:00", Kp: 2.33, ... }
  if (isRecord(row)) {
    const timeTag = row['time_tag'];
    const kpRaw = row['Kp'] ?? row['kp'] ?? row['kp_index'];
    const kpIndex = parseFiniteKp(kpRaw);
    if (typeof timeTag === 'string' && timeTag.length > 0 && kpIndex !== null) {
      return { kpIndex, observedAtUtc: timeTag };
    }
    return null;
  }

  // Format 2 (legacy NOAA 2D array): ["2026-12-12 12:00:00.000", "2.33", ...]
  if (Array.isArray(row) && row.length >= 2) {
    const timeTag: unknown = row[0];
    const kpIndex = parseFiniteKp(row[1]);
    if (typeof timeTag === 'string' && timeTag.length > 0 && kpIndex !== null) {
      return { kpIndex, observedAtUtc: timeTag };
    }
  }

  return null;
}

/**
 * Parse NOAA SWPC planetary K-index payload into the latest valid reading.
 * Returns null if the payload is malformed or contains no valid Kp rows.
 */
export function parseNoaaKpPayload(payload: unknown): NoaaKpReading | null {
  if (!Array.isArray(payload) || payload.length === 0) {
    return null;
  }

  for (let i = payload.length - 1; i >= 0; i -= 1) {
    const parsed = parseSingleRow(payload[i]);
    if (parsed !== null) {
      return parsed;
    }
  }

  return null;
}

export async function fetchLatestNoaaKp(signal?: AbortSignal): Promise<NoaaKpReading> {
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), 10_000);

  const onExternalAbort = (): void => controller.abort();
  if (signal) {
    if (signal.aborted) {
      window.clearTimeout(timeoutId);
      throw new Error('NOAA Kp fetch aborted');
    }
    signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const response = await fetch(NOAA_KP_ENDPOINT, {
      method: 'GET',
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`NOAA SWPC HTTP ${response.status}`);
    }
    const payload: unknown = await response.json();
    const latest = parseNoaaKpPayload(payload);
    if (latest === null) {
      throw new Error('NOAA SWPC 回傳格式無法解析');
    }
    return latest;
  } finally {
    window.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
