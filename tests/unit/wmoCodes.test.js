import { describe, expect, it } from 'vitest';
import { WMO_CODES, getWmoInfo } from '../../src/api/wmoCodes.js';

const EXPECTED_CODES = [
  [0, 'Clear sky'],
  [1, 'Mainly clear'],
  [2, 'Partly cloudy'],
  [3, 'Overcast'],
  [45, 'Fog'],
  [48, 'Depositing rime fog'],
  [51, 'Light drizzle'],
  [53, 'Moderate drizzle'],
  [55, 'Dense drizzle'],
  [56, 'Light freezing drizzle'],
  [57, 'Dense freezing drizzle'],
  [61, 'Slight rain'],
  [63, 'Moderate rain'],
  [65, 'Heavy rain'],
  [66, 'Light freezing rain'],
  [67, 'Heavy freezing rain'],
  [71, 'Slight snowfall'],
  [73, 'Moderate snowfall'],
  [75, 'Heavy snowfall'],
  [77, 'Snow grains'],
  [80, 'Slight rain showers'],
  [81, 'Moderate rain showers'],
  [82, 'Violent rain showers'],
  [85, 'Slight snow showers'],
  [86, 'Heavy snow showers'],
  [95, 'Thunderstorm'],
  [96, 'Thunderstorm with slight hail'],
  [97, 'Heavy thunderstorm'],
  [99, 'Thunderstorm with heavy hail']
];

describe('src/api/wmoCodes.js', () => {
  it('contains all 29 official Open-Meteo WMO codes including 97', () => {
    expect(Object.keys(WMO_CODES).length).toBe(29);
    for (const [code, expectedLabel] of EXPECTED_CODES) {
      const info = getWmoInfo(/** @type {number} */ (code), true);
      expect(info.code).toBe(code);
      expect(info.label).toBe(expectedLabel);
      expect(info.iconKey.length).toBeGreaterThan(0);
      expect(info.washToken.length).toBeGreaterThan(0);
    }
  });

  it('produces day/night distinct iconKey and washToken where appropriate', () => {
    expect(getWmoInfo(0, true)).toMatchObject({ iconKey: 'clear-day', washToken: 'clear-day' });
    expect(getWmoInfo(0, false)).toMatchObject({ iconKey: 'clear-night', washToken: 'clear-night' });
    expect(getWmoInfo(1, 0)).toMatchObject({ iconKey: 'mostly-clear-night', washToken: 'clear-night' });
    expect(getWmoInfo(2, false).iconKey).toBe('partly-cloudy-night');
    expect(getWmoInfo(80, true).iconKey).toBe('showers-slight-day');
    expect(getWmoInfo(80, false).iconKey).toBe('showers-slight-night');
    expect(getWmoInfo(85, false).iconKey).toBe('snow-showers-slight-night');
  });

  it('returns safe fallback for unknown or invalid codes', () => {
    for (const bad of [4, 100, -5, Number.NaN, null, undefined, '95']) {
      // @ts-expect-error testing runtime fallback for invalid code inputs
      const info = getWmoInfo(bad, true);
      expect(info).toMatchObject({
        label: 'Unknown conditions',
        category: 'unknown',
        severity: 0,
        iconKey: 'unknown',
        washToken: 'neutral'
      });
    }
  });
});
