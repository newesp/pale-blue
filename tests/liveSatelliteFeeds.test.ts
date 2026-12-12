import { describe, expect, it } from 'vitest';
import {
  LIVE_SATELLITE_ORDER,
  LIVE_SATELLITE_REGISTRY,
  parseEpicLatestImage,
  parseHimawariLatestTiles,
} from '../src/services/liveSatelliteFeeds';

describe('liveSatelliteFeeds parsers & registry', () => {
  it('registers all four real-time satellite feeds cleanly', () => {
    for (const id of LIVE_SATELLITE_ORDER) {
      const spec = LIVE_SATELLITE_REGISTRY[id];
      expect(spec.id).toBe(id);
      expect(spec.altitudeKm).toBeGreaterThanOrEqual(35000);
    }
  });

  it('parses JMA Himawari-9 targetTimes_fd.json with 20-min NICT publication lag buffer', () => {
    const sample = [
      { basetime: '20261212141000', validtime: '20261212141000' },
      { basetime: '20261212142000', validtime: '20261212142000' },
      { basetime: '20261212143000', validtime: '20261212143000' },
      { basetime: '20261212144000', validtime: '20261212144000' },
    ];
    const parsed = parseHimawariLatestTiles(sample);
    expect(parsed).toEqual({
      tileUrls: [
        'https://himawari8-dl.nict.go.jp/himawari.asia/img/D531106/2d/550/2026/12/12/142000_0_0.png',
        'https://himawari8-dl.nict.go.jp/himawari.asia/img/D531106/2d/550/2026/12/12/142000_1_0.png',
        'https://himawari8-dl.nict.go.jp/himawari.asia/img/D531106/2d/550/2026/12/12/142000_0_1.png',
        'https://himawari8-dl.nict.go.jp/himawari.asia/img/D531106/2d/550/2026/12/12/142000_1_1.png',
      ],
      observedAtUtc: '2026-12-12 14:20 UTC',
    });
  });

  it('parses NASA DSCOVR EPIC natural API response into latest full-disc JPG URL', () => {
    const sample = [
      { date: '2026-12-10 20:30:12', image: 'epic_1b_20261210203500' },
      { date: '2026-12-10 21:40:12', image: 'epic_1b_20261210214500' },
    ];
    const parsed = parseEpicLatestImage(sample);
    expect(parsed).toEqual({
      imageUrl: 'https://epic.gsfc.nasa.gov/archive/natural/2026/12/10/jpg/epic_1b_20261210214500.jpg',
      observedAtUtc: '2026-12-10 21:40 UTC',
    });
  });

  it('returns null on malformed or empty payloads', () => {
    expect(parseHimawariLatestTiles(null)).toBeNull();
    expect(parseHimawariLatestTiles([{ validtime: 'bad' }])).toBeNull();
    expect(parseEpicLatestImage([])).toBeNull();
    expect(parseEpicLatestImage([{ date: 'invalid', image: '' }])).toBeNull();
  });
});
