/**
 * @import { WmoCategory, WmoInfo } from '../state/types.js'
 */

/**
 * @typedef {Object} WmoEntry
 * @property {string} label
 * @property {WmoCategory} category
 * @property {0 | 1 | 2 | 3 | 4 | 5} severity
 * @property {string} iconKey
 * @property {string} washToken
 * @property {boolean} dayNightIcon
 * @property {boolean} dayNightWash
 */

/**
 * Complete 29 official Open-Meteo WMO weather interpretation codes (0–99).
 * @type {Readonly<Record<number, Readonly<WmoEntry>>>}
 */
export const WMO_CODES = Object.freeze({
  0: Object.freeze({ label: 'Clear sky', category: 'clear', severity: 0, iconKey: 'clear', washToken: 'clear', dayNightIcon: true, dayNightWash: true }),
  1: Object.freeze({ label: 'Mainly clear', category: 'clear', severity: 0, iconKey: 'mostly-clear', washToken: 'clear', dayNightIcon: true, dayNightWash: true }),
  2: Object.freeze({ label: 'Partly cloudy', category: 'cloudy', severity: 1, iconKey: 'partly-cloudy', washToken: 'cloudy', dayNightIcon: true, dayNightWash: false }),
  3: Object.freeze({ label: 'Overcast', category: 'cloudy', severity: 1, iconKey: 'overcast', washToken: 'overcast', dayNightIcon: false, dayNightWash: false }),
  45: Object.freeze({ label: 'Fog', category: 'fog', severity: 2, iconKey: 'fog', washToken: 'fog', dayNightIcon: false, dayNightWash: false }),
  48: Object.freeze({ label: 'Depositing rime fog', category: 'fog', severity: 2, iconKey: 'rime-fog', washToken: 'frost', dayNightIcon: false, dayNightWash: false }),
  51: Object.freeze({ label: 'Light drizzle', category: 'drizzle', severity: 2, iconKey: 'drizzle-light', washToken: 'rain', dayNightIcon: false, dayNightWash: false }),
  53: Object.freeze({ label: 'Moderate drizzle', category: 'drizzle', severity: 2, iconKey: 'drizzle-moderate', washToken: 'rain', dayNightIcon: false, dayNightWash: false }),
  55: Object.freeze({ label: 'Dense drizzle', category: 'drizzle', severity: 3, iconKey: 'drizzle-dense', washToken: 'rain-heavy', dayNightIcon: false, dayNightWash: false }),
  56: Object.freeze({ label: 'Light freezing drizzle', category: 'freezing', severity: 3, iconKey: 'freezing-drizzle-light', washToken: 'ice', dayNightIcon: false, dayNightWash: false }),
  57: Object.freeze({ label: 'Dense freezing drizzle', category: 'freezing', severity: 4, iconKey: 'freezing-drizzle-dense', washToken: 'ice', dayNightIcon: false, dayNightWash: false }),
  61: Object.freeze({ label: 'Slight rain', category: 'rain', severity: 2, iconKey: 'rain-slight', washToken: 'rain', dayNightIcon: false, dayNightWash: false }),
  63: Object.freeze({ label: 'Moderate rain', category: 'rain', severity: 3, iconKey: 'rain-moderate', washToken: 'rain', dayNightIcon: false, dayNightWash: false }),
  65: Object.freeze({ label: 'Heavy rain', category: 'rain', severity: 4, iconKey: 'rain-heavy', washToken: 'rain-heavy', dayNightIcon: false, dayNightWash: false }),
  66: Object.freeze({ label: 'Light freezing rain', category: 'freezing', severity: 4, iconKey: 'freezing-rain-light', washToken: 'ice', dayNightIcon: false, dayNightWash: false }),
  67: Object.freeze({ label: 'Heavy freezing rain', category: 'freezing', severity: 5, iconKey: 'freezing-rain-heavy', washToken: 'ice', dayNightIcon: false, dayNightWash: false }),
  71: Object.freeze({ label: 'Slight snowfall', category: 'snow', severity: 2, iconKey: 'snow-slight', washToken: 'snow', dayNightIcon: false, dayNightWash: false }),
  73: Object.freeze({ label: 'Moderate snowfall', category: 'snow', severity: 3, iconKey: 'snow-moderate', washToken: 'snow', dayNightIcon: false, dayNightWash: false }),
  75: Object.freeze({ label: 'Heavy snowfall', category: 'snow', severity: 4, iconKey: 'snow-heavy', washToken: 'snow-heavy', dayNightIcon: false, dayNightWash: false }),
  77: Object.freeze({ label: 'Snow grains', category: 'snow', severity: 2, iconKey: 'snow-grains', washToken: 'snow', dayNightIcon: false, dayNightWash: false }),
  80: Object.freeze({ label: 'Slight rain showers', category: 'showers', severity: 2, iconKey: 'showers-slight', washToken: 'rain', dayNightIcon: true, dayNightWash: false }),
  81: Object.freeze({ label: 'Moderate rain showers', category: 'showers', severity: 3, iconKey: 'showers-moderate', washToken: 'rain', dayNightIcon: false, dayNightWash: false }),
  82: Object.freeze({ label: 'Violent rain showers', category: 'showers', severity: 4, iconKey: 'showers-violent', washToken: 'storm', dayNightIcon: false, dayNightWash: false }),
  85: Object.freeze({ label: 'Slight snow showers', category: 'snow-showers', severity: 2, iconKey: 'snow-showers-slight', washToken: 'snow', dayNightIcon: true, dayNightWash: false }),
  86: Object.freeze({ label: 'Heavy snow showers', category: 'snow-showers', severity: 4, iconKey: 'snow-showers-heavy', washToken: 'snow-heavy', dayNightIcon: false, dayNightWash: false }),
  95: Object.freeze({ label: 'Thunderstorm', category: 'storm', severity: 5, iconKey: 'thunderstorm', washToken: 'storm', dayNightIcon: false, dayNightWash: false }),
  96: Object.freeze({ label: 'Thunderstorm with slight hail', category: 'storm', severity: 5, iconKey: 'thunderstorm-hail-slight', washToken: 'storm', dayNightIcon: false, dayNightWash: false }),
  97: Object.freeze({ label: 'Heavy thunderstorm', category: 'storm', severity: 5, iconKey: 'thunderstorm-heavy', washToken: 'storm', dayNightIcon: false, dayNightWash: false }),
  99: Object.freeze({ label: 'Thunderstorm with heavy hail', category: 'storm', severity: 5, iconKey: 'thunderstorm-hail-heavy', washToken: 'storm', dayNightIcon: false, dayNightWash: false })
});

/**
 * Look up normalized WMO metadata for a weather code and day/night flag.
 * @param {number | null | undefined} code
 * @param {boolean | number} [isDay=true]
 * @returns {WmoInfo}
 */
export function getWmoInfo(code, isDay = true) {
  const day = isDay !== false && isDay !== 0;
  if (typeof code === 'number' && Number.isInteger(code) && Object.hasOwn(WMO_CODES, code)) {
    const entry = WMO_CODES[code];
    const suffix = day ? 'day' : 'night';
    return {
      code,
      label: entry.label,
      category: entry.category,
      severity: entry.severity,
      iconKey: entry.dayNightIcon ? `${entry.iconKey}-${suffix}` : entry.iconKey,
      washToken: entry.dayNightWash ? `${entry.washToken}-${suffix}` : entry.washToken
    };
  }

  return {
    code: typeof code === 'number' && Number.isFinite(code) ? code : -1,
    label: 'Unknown conditions',
    category: 'unknown',
    severity: 0,
    iconKey: 'unknown',
    washToken: 'neutral'
  };
}
