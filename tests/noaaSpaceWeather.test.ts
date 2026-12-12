import { describe, expect, it } from 'vitest';
import { parseNoaaKpPayload } from '../src/services/noaaSpaceWeather';

describe('NOAA SWPC Kp-index parser', () => {
  it('parses the latest reading from the current NOAA object-array JSON schema', () => {
    const sample = [
      { time_tag: '2026-12-12T06:00:00', Kp: 2.0, a_running: 7, station_count: 8 },
      { time_tag: '2026-12-12T09:00:00', Kp: 4.33, a_running: 32, station_count: 8 },
    ];
    const result = parseNoaaKpPayload(sample);
    expect(result).toEqual({
      kpIndex: 4.33,
      observedAtUtc: '2026-12-12T09:00:00',
    });
  });

  it('parses legacy NOAA 2D array payloads and skips malformed trailing rows', () => {
    const sample = [
      ['time_tag', 'Kp', 'a_running', 'station_count'],
      ['2026-12-12 06:00:00.000', '3.67', '22', '8'],
      ['2026-12-12 09:00:00.000', 'invalid', '0', '0'],
    ];
    const result = parseNoaaKpPayload(sample);
    expect(result).toEqual({
      kpIndex: 3.67,
      observedAtUtc: '2026-12-12 06:00:00.000',
    });
  });

  it('returns null on empty or malformed payloads', () => {
    expect(parseNoaaKpPayload(null)).toBeNull();
    expect(parseNoaaKpPayload([])).toBeNull();
    expect(parseNoaaKpPayload({ Kp: 3 })).toBeNull();
    expect(parseNoaaKpPayload([{ time_tag: '2026-12-12T00:00:00', Kp: -2 }])).toBeNull();
    expect(parseNoaaKpPayload([{ time_tag: '2026-12-12T00:00:00', Kp: 15 }])).toBeNull();
  });
});
