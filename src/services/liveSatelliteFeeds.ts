export type LiveSatelliteId = 'goes19' | 'goes18' | 'himawari9' | 'epic';

export interface LiveSatelliteSpec {
  readonly id: LiveSatelliteId;
  readonly label: string;
  readonly provider: string;
  readonly region: string;
  readonly orbitLabel: string;
  readonly altitudeKm: number;
  readonly cadenceLabel: string;
  readonly note?: string;
}

export type ResolvedSatelliteImage =
  | {
      readonly kind: 'single';
      readonly satellite: LiveSatelliteSpec;
      readonly imageUrl: string;
      readonly observedAtUtc: string | null;
      readonly observedAtPromise?: Promise<string | null>;
    }
  | {
      readonly kind: 'grid2x2';
      readonly satellite: LiveSatelliteSpec;
      /** 4 tile URLs ordered row-major: [topLeft, topRight, bottomLeft, bottomRight]. */
      readonly tileUrls: readonly [string, string, string, string];
      readonly observedAtUtc: string;
    };

export const LIVE_SATELLITE_REGISTRY = {
  goes19: {
    id: 'goes19',
    label: 'GOES-19 美洲・大西洋',
    provider: 'NOAA / NESDIS GeoColor',
    region: '美洲・大西洋（75.2°W）',
    orbitLabel: '地球同步軌道',
    altitudeKm: 35786,
    cadenceLabel: '每 10 分鐘更新',
  },
  goes18: {
    id: 'goes18',
    label: 'GOES-18 太平洋・美西',
    provider: 'NOAA / NESDIS GeoColor',
    region: '太平洋・北美西岸（137.2°W）',
    orbitLabel: '地球同步軌道',
    altitudeKm: 35786,
    cadenceLabel: '每 10 分鐘更新',
  },
  himawari9: {
    id: 'himawari9',
    label: '向日葵 9 號 東亞・台灣',
    provider: 'JMA / NICT 真彩色',
    region: '東亞・台灣・西太平洋（140.7°E）',
    orbitLabel: '地球同步軌道',
    altitudeKm: 35786,
    cadenceLabel: '每 10 分鐘更新',
    note: '可見光波段於當地夜間呈真實暗面',
  },
  epic: {
    id: 'epic',
    label: 'NASA EPIC 全日面',
    provider: 'NASA DSCOVR EPIC',
    region: '日地 L1 點全日面原拍',
    orbitLabel: '日地 L1 拉格朗日點',
    altitudeKm: 1500000,
    cadenceLabel: '每日多次拍攝',
  },
} as const satisfies Record<LiveSatelliteId, LiveSatelliteSpec>;

export const LIVE_SATELLITE_ORDER: readonly LiveSatelliteId[] = [
  'goes19',
  'goes18',
  'himawari9',
  'epic',
];

const GOES_URLS: Readonly<Record<'goes19' | 'goes18', string>> = {
  goes19: 'https://cdn.star.nesdis.noaa.gov/GOES19/ABI/FD/GEOCOLOR/1808x1808.jpg',
  goes18: 'https://cdn.star.nesdis.noaa.gov/GOES18/ABI/FD/GEOCOLOR/1808x1808.jpg',
};

const JMA_HIMAWARI_TIMES_URL =
  'https://www.jma.go.jp/bosai/himawari/data/satimg/targetTimes_fd.json';
const NASA_EPIC_API_URL = 'https://epic.gsfc.nasa.gov/api/natural';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Parse JMA Himawari-9 targetTimes_fd.json and build the 2x2 (1100x1100) NICT full-disc tile URLs.
 * Steps back 2 ten-minute slots when available because NICT tile rendering lags JMA's index by ~10-20 min.
 */
export function parseHimawariLatestTiles(payload: unknown): {
  readonly tileUrls: readonly [string, string, string, string];
  readonly observedAtUtc: string;
} | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;

  const validTimes: string[] = [];
  for (const entry of payload) {
    if (!isRecord(entry)) continue;
    const valid = entry['validtime'];
    if (typeof valid === 'string' && /^\d{14}$/.test(valid)) {
      validTimes.push(valid);
    }
  }

  if (validTimes.length === 0) return null;

  const chosenIndex = Math.max(0, validTimes.length - 3);
  const valid = validTimes[chosenIndex];
  if (!valid) return null;

  const yyyy = valid.slice(0, 4);
  const mm = valid.slice(4, 6);
  const dd = valid.slice(6, 8);
  const hh = valid.slice(8, 10);
  const min = valid.slice(10, 12);
  const ss = valid.slice(12, 14);
  const base = `https://himawari8-dl.nict.go.jp/himawari.asia/img/D531106/2d/550/${yyyy}/${mm}/${dd}/${hh}${min}${ss}`;

  return {
    // NICT naming is _{x}_{y}.png where x = column (0..1), y = row (0..1)
    tileUrls: [
      `${base}_0_0.png`,
      `${base}_1_0.png`,
      `${base}_0_1.png`,
      `${base}_1_1.png`,
    ],
    observedAtUtc: `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`,
  };
}

/**
 * Parse NASA DSCOVR EPIC /api/natural payload into the latest natural-color full-disc image URL.
 */
export function parseEpicLatestImage(payload: unknown): {
  readonly imageUrl: string;
  readonly observedAtUtc: string;
} | null {
  if (!Array.isArray(payload) || payload.length === 0) return null;

  for (let i = payload.length - 1; i >= 0; i -= 1) {
    const entry: unknown = payload[i];
    if (!isRecord(entry)) continue;
    const image = entry['image'];
    const date = entry['date'];
    if (typeof image !== 'string' || image.length === 0) continue;
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}/.test(date)) continue;

    const datePath = date.slice(0, 10).replace(/-/g, '/');
    return {
      imageUrl: `https://epic.gsfc.nasa.gov/archive/natural/${datePath}/jpg/${image}.jpg`,
      observedAtUtc: `${date.slice(0, 16)} UTC`,
    };
  }

  return null;
}

function formatUtcTimestamp(date: Date): string {
  const yyyy = date.getUTCFullYear();
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const min = String(date.getUTCMinutes()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd} ${hh}:${min} UTC`;
}

async function fetchWithTimeout(
  url: string,
  method: 'GET' | 'HEAD',
  signal?: AbortSignal
): Promise<Response> {
  const controller = new AbortController();
  const timeoutId = globalThis.setTimeout(() => controller.abort(), 12_000);
  const onAbort = (): void => controller.abort();
  if (signal) {
    if (signal.aborted) {
      globalThis.clearTimeout(timeoutId);
      throw new Error('請求已取消');
    }
    signal.addEventListener('abort', onAbort, { once: true });
  }

  try {
    const response = await fetch(url, {
      method,
      cache: 'no-store',
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`衛星影像服務回傳 HTTP ${response.status}`);
    }
    return response;
  } finally {
    globalThis.clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onAbort);
  }
}

export async function resolveLiveSatelliteImage(
  id: LiveSatelliteId,
  signal?: AbortSignal
): Promise<ResolvedSatelliteImage> {
  const satellite = LIVE_SATELLITE_REGISTRY[id];

  if (id === 'goes19' || id === 'goes18') {
    const baseUrl = GOES_URLS[id];
    const cacheBuster = Math.floor(Date.now() / 60_000);
    const observedAtPromise = (async (): Promise<string | null> => {
      try {
        const head = await fetchWithTimeout(baseUrl, 'HEAD', signal);
        const lastMod = head.headers.get('Last-Modified');
        if (lastMod) {
          const parsed = new Date(lastMod);
          if (!Number.isNaN(parsed.getTime())) {
            return formatUtcTimestamp(parsed);
          }
        }
      } catch {}
      return null;
    })();

    return {
      kind: 'single',
      satellite,
      imageUrl: `${baseUrl}?t=${cacheBuster}`,
      observedAtUtc: null,
      observedAtPromise,
    };
  }

  if (id === 'himawari9') {
    const response = await fetchWithTimeout(JMA_HIMAWARI_TIMES_URL, 'GET', signal);
    const payload: unknown = await response.json();
    const parsed = parseHimawariLatestTiles(payload);
    if (parsed === null) {
      throw new Error('無法解析向日葵 9 號最新時間索引');
    }
    return {
      kind: 'grid2x2',
      satellite,
      tileUrls: parsed.tileUrls,
      observedAtUtc: parsed.observedAtUtc,
    };
  }

  const response = await fetchWithTimeout(NASA_EPIC_API_URL, 'GET', signal);
  const payload: unknown = await response.json();
  const parsed = parseEpicLatestImage(payload);
  if (parsed === null) {
    throw new Error('無法解析 NASA EPIC 最新影像清單');
  }
  return {
    kind: 'single',
    satellite,
    imageUrl: parsed.imageUrl,
    observedAtUtc: parsed.observedAtUtc,
  };
}
