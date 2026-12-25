/**
 * @import { AirQualityCategory, UnitSystem } from '../state/types.js'
 */

/**
 * @typedef {string | number | boolean | null | undefined | Node | DomChild[]} DomChild
 * @typedef {Record<string, unknown>} DomAttrs
 */

export const SVG_NS = 'http://www.w3.org/2000/svg';

const CARDINAL_16 = Object.freeze([
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'
]);

const BOOLEAN_HTML_ATTRS = new Set(['disabled', 'checked', 'selected', 'hidden', 'readonly']);

/**
 * @param {number | null | undefined} val
 * @returns {val is number}
 */
function isFiniteNum(val) {
  return typeof val === 'number' && Number.isFinite(val);
}

/**
 * Normalize -0 to 0.
 * @param {number} n
 * @returns {number}
 */
function noNegZero(n) {
  return Object.is(n, -0) ? 0 : n;
}

/**
 * Apply attributes and event listeners safely to an Element (HTML or SVG).
 * @param {Element} element
 * @param {DomAttrs | null | undefined} attrs
 * @param {boolean} isSvg
 */
function applyAttrs(element, attrs, isSvg) {
  if (!attrs) return;
  const entries = Object.entries(attrs);
  for (let i = 0; i < entries.length; i++) {
    const [key, val] = entries[i];
    if (val === null || val === undefined || val === false) {
      continue;
    }

    if (key === 'className' || key === 'class') {
      element.setAttribute('class', String(val));
      continue;
    }

    if (key === 'text') {
      element.textContent = String(val);
      continue;
    }

    if (key === 'dataset' && typeof val === 'object') {
      const target = /** @type {HTMLElement | SVGElement} */ (element);
      for (const [dk, dv] of Object.entries(/** @type {Record<string, unknown>} */ (val))) {
        if (dv !== null && dv !== undefined && dv !== false) {
          target.dataset[dk] = String(dv);
        }
      }
      continue;
    }

    if (key === 'style') {
      if (typeof val === 'string') {
        element.setAttribute('style', val);
      } else if (typeof val === 'object') {
        const styled = /** @type {HTMLElement | SVGElement} */ (element);
        for (const [sk, sv] of Object.entries(/** @type {Record<string, unknown>} */ (val))) {
          if (sv === null || sv === undefined) continue;
          if (sk.startsWith('--')) {
            styled.style.setProperty(sk, String(sv));
          } else {
            /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (styled.style))[sk] = String(sv);
          }
        }
      }
      continue;
    }

    if (/^on[A-Za-z]/i.test(key)) {
      if (typeof val === 'function') {
        element.addEventListener(key.slice(2).toLowerCase(), /** @type {EventListener} */ (val));
      }
      continue;
    }

    const lowerKey = key.toLowerCase();
    if (!isSvg && BOOLEAN_HTML_ATTRS.has(lowerKey)) {
      if (val) {
        element.setAttribute(lowerKey, '');
      } else {
        element.removeAttribute(lowerKey);
      }
      if (lowerKey === 'disabled' && 'disabled' in element) {
        /** @type {HTMLButtonElement} */ (element).disabled = Boolean(val);
      } else if (lowerKey === 'checked' && element instanceof HTMLInputElement) {
        element.checked = Boolean(val);
      } else if (lowerKey === 'selected' && element instanceof HTMLOptionElement) {
        element.selected = Boolean(val);
      }
      continue;
    }

    if (!isSvg && key === 'value') {
      if (
        element instanceof HTMLInputElement ||
        element instanceof HTMLSelectElement ||
        element instanceof HTMLTextAreaElement ||
        element instanceof HTMLOptionElement
      ) {
        element.value = String(val);
      }
      if (!(element instanceof HTMLSelectElement) && !(element instanceof HTMLTextAreaElement)) {
        element.setAttribute('value', String(val));
      }
      continue;
    }

    element.setAttribute(key, String(val === true ? '' : val));
  }
}

/**
 * Append nested DomChild entries safely using text nodes (never innerHTML).
 * @param {Element} parent
 * @param {DomChild[]} children
 */
function appendChildren(parent, children) {
  for (let i = 0; i < children.length; i++) {
    const child = children[i];
    if (child === null || child === undefined || typeof child === 'boolean') {
      continue;
    }
    if (Array.isArray(child)) {
      appendChildren(parent, child);
    } else if (child instanceof Node) {
      parent.appendChild(child);
    } else {
      parent.appendChild(document.createTextNode(String(child)));
    }
  }
}

/**
 * Create an HTML element safely without innerHTML.
 * @template {keyof HTMLElementTagNameMap} K
 * @param {K} tag
 * @param {DomAttrs | null} [attrs]
 * @param {...DomChild} children
 * @returns {HTMLElementTagNameMap[K]}
 */
export function el(tag, attrs = null, ...children) {
  const element = document.createElement(tag);
  applyAttrs(element, attrs, false);
  appendChildren(element, children);
  return element;
}

/**
 * Create an SVG namespace element safely without innerHTML.
 * @template {keyof SVGElementTagNameMap} K
 * @param {K} tag
 * @param {DomAttrs | null} [attrs]
 * @param {...DomChild} children
 * @returns {SVGElementTagNameMap[K]}
 */
export function svgEl(tag, attrs = null, ...children) {
  const element = document.createElementNS(SVG_NS, tag);
  applyAttrs(element, attrs, true);
  appendChildren(element, children);
  return element;
}

/**
 * Remove all child nodes from a DOM container.
 * @param {Element | DocumentFragment | null | undefined} node
 * @returns {void}
 */
export function clear(node) {
  if (!node) return;
  while (node.firstChild) {
    node.removeChild(node.firstChild);
  }
}

/**
 * Format canonical Celsius temperature into Imperial (°F) or Metric (°C).
 * @param {number | null | undefined} tempC
 * @param {UnitSystem} units
 * @param {{ decimals?: number, withUnit?: boolean }} [options]
 * @returns {string}
 */
export function formatTemp(tempC, units, options = {}) {
  if (!isFiniteNum(tempC)) return '—';
  const { decimals = 0, withUnit = false } = options;
  const raw = units === 'imperial' ? (tempC * 9) / 5 + 32 : tempC;
  const factor = Math.pow(10, decimals);
  const rounded = noNegZero(Math.round(raw * factor) / factor);
  const numStr = decimals > 0 ? rounded.toFixed(decimals) : String(rounded);
  if (!withUnit) return `${numStr}°`;
  return units === 'imperial' ? `${numStr}°F` : `${numStr}°C`;
}

/**
 * Format canonical km/h wind speed into mph or km/h.
 * @param {number | null | undefined} speedKmh
 * @param {UnitSystem} units
 * @param {{ decimals?: number, includeUnit?: boolean }} [options]
 * @returns {string}
 */
export function formatWind(speedKmh, units, options = {}) {
  if (!isFiniteNum(speedKmh)) return '—';
  const { decimals = 0, includeUnit = true } = options;
  const raw = units === 'imperial' ? speedKmh * 0.621371 : speedKmh;
  const factor = Math.pow(10, decimals);
  const rounded = noNegZero(Math.round(raw * factor) / factor);
  const numStr = decimals > 0 ? rounded.toFixed(decimals) : String(rounded);
  if (!includeUnit) return numStr;
  return units === 'imperial' ? `${numStr} mph` : `${numStr} km/h`;
}

/**
 * Format canonical mm precipitation into inches or mm.
 * @param {number | null | undefined} mm
 * @param {UnitSystem} units
 * @param {{ includeUnit?: boolean }} [options]
 * @returns {string}
 */
export function formatPrecip(mm, units, options = {}) {
  if (!isFiniteNum(mm)) return '—';
  const { includeUnit = true } = options;
  const clamped = Math.max(0, mm);
  if (units === 'imperial') {
    const val = noNegZero(Number((clamped / 25.4).toFixed(2))).toFixed(2);
    return includeUnit ? `${val} in` : val;
  }
  const val = noNegZero(Number(clamped.toFixed(1))).toFixed(1);
  return includeUnit ? `${val} mm` : val;
}

/**
 * Format canonical hPa pressure into inHg or hPa.
 * @param {number | null | undefined} hpa
 * @param {UnitSystem} units
 * @returns {string}
 */
export function formatPressure(hpa, units) {
  if (!isFiniteNum(hpa)) return '—';
  if (units === 'imperial') {
    return `${(hpa * 0.029529983).toFixed(2)} inHg`;
  }
  return `${Math.round(hpa)} hPa`;
}

/**
 * Format canonical meter visibility into miles or kilometers.
 * @param {number | null | undefined} meters
 * @param {UnitSystem} units
 * @returns {string}
 */
export function formatVisibility(meters, units) {
  if (!isFiniteNum(meters)) return '—';
  const clamped = Math.max(0, meters);
  if (units === 'imperial') {
    return `${(clamped / 1609.344).toFixed(1)} mi`;
  }
  return `${(clamped / 1000).toFixed(1)} km`;
}

/**
 * Format canonical kilometer distance into miles or km.
 * @param {number | null | undefined} km
 * @param {UnitSystem} units
 * @returns {string}
 */
export function formatDistance(km, units) {
  if (!isFiniteNum(km)) return '—';
  const clamped = Math.max(0, km);
  if (units === 'imperial') {
    const mi = clamped * 0.621371;
    return mi < 10 ? `${mi.toFixed(1)} mi` : `${Math.round(mi)} mi`;
  }
  return clamped < 10 ? `${clamped.toFixed(1)} km` : `${Math.round(clamped)} km`;
}

/**
 * Resolve short timezone abbreviation (e.g. CST) safely.
 * @param {string | null | undefined} timeZone
 * @param {Date} [refDate]
 * @returns {string}
 */
function resolveTimeZoneAbbr(timeZone, refDate = new Date()) {
  if (!timeZone || typeof timeZone !== 'string') return '';
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'short'
    }).formatToParts(refDate);
    const tzPart = parts.find((p) => p.type === 'timeZoneName');
    return tzPart ? tzPart.value : '';
  } catch {
    return '';
  }
}

/**
 * Resolve the UTC instant corresponding to local wall-clock components in an IANA timezone.
 * Runs a two-pass offset adjustment so DST spring-forward and fall-back boundaries settle accurately.
 * @param {number} year
 * @param {number} month Zero-based month (0-11)
 * @param {number} day
 * @param {number} hour24
 * @param {number} minute
 * @param {string} timeZone
 * @returns {Date}
 */
function resolveWallClockUtcDate(year, month, day, hour24, minute, timeZone) {
  const utcGuessMs = Date.UTC(year, month, day, hour24, minute);
  try {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hourCycle: 'h23'
    });

    /**
     * @param {number} epochMs
     * @returns {number}
     */
    const getOffsetMs = (epochMs) => {
      const parts = dtf.formatToParts(new Date(epochMs));
      let y = 0;
      let m = 1;
      let d = 1;
      let h = 0;
      let min = 0;
      let s = 0;
      for (const p of parts) {
        if (p.type === 'year') y = Number(p.value);
        else if (p.type === 'month') m = Number(p.value);
        else if (p.type === 'day') d = Number(p.value);
        else if (p.type === 'hour') h = Number(p.value) === 24 ? 0 : Number(p.value);
        else if (p.type === 'minute') min = Number(p.value);
        else if (p.type === 'second') s = Number(p.value);
      }
      return Date.UTC(y, m - 1, d, h, min, s) - epochMs;
    };

    const offset1 = getOffsetMs(utcGuessMs);
    const adjustedMs = utcGuessMs - offset1;
    const offset2 = getOffsetMs(adjustedMs);
    return new Date(utcGuessMs - offset2);
  } catch {
    return new Date(utcGuessMs);
  }
}

/**
 * Format Open-Meteo wall-clock ISO strings ("YYYY-MM-DDTHH:mm") or epoch timestamps
 * without browser-timezone shifts.
 * @param {string | number | Date | null | undefined} isoOrEpoch
 * @param {string | null | undefined} timeZone
 * @param {{ includeZone?: boolean, hour12?: boolean, fallbackText?: string }} [options]
 * @returns {string}
 */
export function formatLocalTime(isoOrEpoch, timeZone, options = {}) {
  const { includeZone = false, hour12 = true, fallbackText = '—' } = options;
  if (isoOrEpoch === null || isoOrEpoch === undefined || isoOrEpoch === '') {
    return fallbackText;
  }

  if (typeof isoOrEpoch === 'string') {
    const wallMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::\d{2})?$/.exec(isoOrEpoch.trim());
    if (wallMatch) {
      const year = Number(wallMatch[1]);
      const month = Number(wallMatch[2]) - 1;
      const day = Number(wallMatch[3]);
      const hour24 = Number(wallMatch[4]);
      const minute = Number(wallMatch[5]);
      const minStr = String(minute).padStart(2, '0');
      let timeStr;
      if (hour12) {
        const period = hour24 >= 12 ? 'PM' : 'AM';
        const hour12Val = hour24 % 12 === 0 ? 12 : hour24 % 12;
        timeStr = `${hour12Val}:${minStr} ${period}`;
      } else {
        timeStr = `${String(hour24).padStart(2, '0')}:${minStr}`;
      }
      if (includeZone && timeZone) {
        const refDate = resolveWallClockUtcDate(year, month, day, hour24, minute, timeZone);
        const abbr = resolveTimeZoneAbbr(timeZone, refDate);
        return abbr ? `${timeStr} ${abbr}` : timeStr;
      }
      return timeStr;
    }
  }

  const dateObj = isoOrEpoch instanceof Date ? isoOrEpoch : new Date(isoOrEpoch);
  if (Number.isNaN(dateObj.getTime())) {
    return fallbackText;
  }

  /** @type {Intl.DateTimeFormatOptions} */
  const fmtOpts = {
    hour: 'numeric',
    minute: '2-digit',
    hour12
  };
  if (includeZone) {
    fmtOpts.timeZoneName = 'short';
  }
  if (timeZone && typeof timeZone === 'string') {
    try {
      return new Intl.DateTimeFormat('en-US', { ...fmtOpts, timeZone }).format(dateObj);
    } catch {
      // Fall back to default timezone formatting
    }
  }
  return new Intl.DateTimeFormat('en-US', fmtOpts).format(dateObj);
}

/**
 * Format radar scan age and compute stale state (> 20 min).
 * @param {number | null | undefined} scanTimeMs
 * @param {number} [nowMs]
 * @returns {{ text: string, ageMinutes: number, isStale: boolean }}
 */
export function formatScanAge(scanTimeMs, nowMs = Date.now()) {
  if (!isFiniteNum(scanTimeMs)) {
    return { text: '—', ageMinutes: 0, isStale: false };
  }
  const diffMs = Math.max(0, nowMs - scanTimeMs);
  const ageMinutes = Math.floor(diffMs / 60_000);
  let text;
  if (ageMinutes < 1) {
    text = 'just now';
  } else if (ageMinutes < 60) {
    text = `${ageMinutes}m ago`;
  } else if (ageMinutes < 1440) {
    const h = Math.floor(ageMinutes / 60);
    const m = ageMinutes % 60;
    text = m > 0 ? `${h}h ${m}m ago` : `${h}h ago`;
  } else {
    text = `${Math.floor(ageMinutes / 1440)}d ago`;
  }
  return {
    text,
    ageMinutes,
    isStale: ageMinutes > 20
  };
}

/**
 * Convert degrees (0-360) to 16-point compass cardinal label.
 * @param {number | null | undefined} deg
 * @returns {string}
 */
export function degreesToCardinal16(deg) {
  if (!isFiniteNum(deg)) return '—';
  const norm = ((deg % 360) + 360) % 360;
  const idx = Math.round(norm / 22.5) % 16;
  return CARDINAL_16[idx];
}

/**
 * Format duration in seconds into compact hours/minutes (e.g. "9h 45m").
 * @param {number | null | undefined} seconds
 * @returns {string}
 */
export function formatDaylightDuration(seconds) {
  if (!isFiniteNum(seconds)) return '—';
  const clamped = Math.max(0, Math.min(86400, Math.round(seconds)));
  const totalMins = Math.round(clamped / 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  return `${h}h ${m}m`;
}

/**
 * Parse wall-clock ISO ("YYYY-MM-DDTHH:mm") into comparable UTC epoch ms.
 * @param {string | null | undefined} iso
 * @returns {number | null}
 */
function parseWallMs(iso) {
  if (typeof iso !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(iso.trim());
  if (m) {
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]));
  }
  const parsed = Date.parse(iso);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Compute normalized daylight progress [0..1] and polar state safely without NaN.
 * @param {string | null | undefined} sunriseIso
 * @param {string | null | undefined} sunsetIso
 * @param {string | null | undefined} currentTimeIso
 * @param {number | null | undefined} daylightDurationS
 * @returns {{ progress: number, state: 'polar-night' | 'midnight-sun' | 'pre-dawn' | 'daylight' | 'post-sunset' | 'unknown', durationText: string }}
 */
export function computeDaylightProgress(sunriseIso, sunsetIso, currentTimeIso, daylightDurationS) {
  const durationText = formatDaylightDuration(daylightDurationS);

  if (isFiniteNum(daylightDurationS)) {
    if (daylightDurationS <= 0) {
      return { progress: 0, state: 'polar-night', durationText: '0h 0m' };
    }
    if (daylightDurationS >= 86400) {
      return { progress: 1, state: 'midnight-sun', durationText: '24h 0m' };
    }
  }

  const sunriseMs = parseWallMs(sunriseIso);
  const sunsetMs = parseWallMs(sunsetIso);
  const currentMs = parseWallMs(currentTimeIso);

  if (sunriseMs === null || sunsetMs === null) {
    return { progress: 0, state: 'unknown', durationText };
  }

  if (sunsetMs <= sunriseMs) {
    return { progress: 0, state: 'polar-night', durationText };
  }

  if (currentMs === null) {
    return { progress: 0.5, state: 'daylight', durationText };
  }

  if (currentMs < sunriseMs) {
    return { progress: 0, state: 'pre-dawn', durationText };
  }
  if (currentMs > sunsetMs) {
    return { progress: 1, state: 'post-sunset', durationText };
  }

  const progress = Math.max(0, Math.min(1, (currentMs - sunriseMs) / (sunsetMs - sunriseMs)));
  return { progress, state: 'daylight', durationText };
}

/**
 * Resolve EPA US AQI health band metadata.
 * @param {number | null | undefined} usAqi
 * @returns {{ category: AirQualityCategory, shortLabel: string, colorToken: string, darkHex: string, lightHex: string, guidance: string }}
 */
export function getEpaAqiBand(usAqi) {
  if (!isFiniteNum(usAqi)) {
    return {
      category: 'Unknown',
      shortLabel: 'Unavailable',
      colorToken: 'var(--text-muted)',
      darkHex: '#8496AA',
      lightHex: '#5A6B82',
      guidance: 'Air quality data unavailable.'
    };
  }
  if (usAqi <= 50) {
    return {
      category: 'Good',
      shortLabel: 'Good',
      colorToken: 'var(--aqi-good)',
      darkHex: '#22C55E',
      lightHex: '#15803D',
      guidance: 'Air quality is satisfactory with little or no risk.'
    };
  }
  if (usAqi <= 100) {
    return {
      category: 'Moderate',
      shortLabel: 'Moderate',
      colorToken: 'var(--aqi-moderate)',
      darkHex: '#EAB308',
      lightHex: '#A16207',
      guidance: 'Acceptable air quality; sensitive individuals should take note.'
    };
  }
  if (usAqi <= 150) {
    return {
      category: 'Unhealthy for Sensitive Groups',
      shortLabel: 'Sensitive',
      colorToken: 'var(--aqi-sensitive)',
      darkHex: '#F97316',
      lightHex: '#C2410C',
      guidance: 'Sensitive groups may experience health effects.'
    };
  }
  if (usAqi <= 200) {
    return {
      category: 'Unhealthy',
      shortLabel: 'Unhealthy',
      colorToken: 'var(--aqi-unhealthy)',
      darkHex: '#EF4444',
      lightHex: '#B91C1C',
      guidance: 'Everyone may begin to experience health effects.'
    };
  }
  if (usAqi <= 300) {
    return {
      category: 'Very Unhealthy',
      shortLabel: 'Very Unhealthy',
      colorToken: 'var(--aqi-very-unhealthy)',
      darkHex: '#A855F7',
      lightHex: '#7E22CE',
      guidance: 'Health alert: everyone may experience more serious effects.'
    };
  }
  return {
    category: 'Hazardous',
    shortLabel: 'Hazardous',
    colorToken: 'var(--aqi-hazardous)',
    darkHex: '#E11D48',
    lightHex: '#881337',
    guidance: 'Health warning of emergency conditions.'
  };
}

/**
 * Resolve WHO UV Index severity band.
 * @param {number | null | undefined} uvIndex
 * @returns {{ label: 'Low' | 'Moderate' | 'High' | 'Very High' | 'Extreme' | 'Unknown', level: number, colorHex: string }}
 */
export function getUvBand(uvIndex) {
  if (!isFiniteNum(uvIndex)) {
    return { label: 'Unknown', level: 0, colorHex: '#8496AA' };
  }
  const uv = Math.max(0, uvIndex);
  if (uv < 3) return { label: 'Low', level: uv, colorHex: '#22C55E' };
  if (uv < 6) return { label: 'Moderate', level: uv, colorHex: '#EAB308' };
  if (uv < 8) return { label: 'High', level: uv, colorHex: '#F97316' };
  if (uv < 11) return { label: 'Very High', level: uv, colorHex: '#EF4444' };
  return { label: 'Extreme', level: uv, colorHex: '#A855F7' };
}

/**
 * Human-friendly dew point comfort cue from canonical Celsius.
 * @param {number | null | undefined} dewPointC
 * @returns {string}
 */
export function getDewPointComfort(dewPointC) {
  if (!isFiniteNum(dewPointC)) return '—';
  if (dewPointC < 10) return 'Dry';
  if (dewPointC < 16) return 'Comfortable';
  if (dewPointC < 21) return 'Humid';
  return 'Oppressive';
}

/**
 * Visibility quality label from meters.
 * @param {number | null | undefined} meters
 * @returns {string}
 */
export function getVisibilityLabel(meters) {
  if (!isFiniteNum(meters)) return '—';
  if (meters >= 16000) return 'Clear';
  if (meters >= 8000) return 'Good';
  if (meters >= 3200) return 'Moderate';
  return 'Fog / Poor';
}

/**
 * Format wall-clock hourly label ("5 PM", "12 AM") safely.
 * @param {string | null | undefined} isoStr
 * @returns {string}
 */
export function formatWallHour(isoStr) {
  if (typeof isoStr !== 'string') return '—';
  const m = /T(\d{2}):(\d{2})/.exec(isoStr);
  if (!m) return '—';
  const hour24 = Number(m[1]);
  const period = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12} ${period}`;
}

/**
 * Format daily forecast weekday label ("Today", "Thu", "Fri") without browser TZ drift.
 * @param {string | null | undefined} isoDate
 * @param {number} index
 * @returns {string}
 */
export function formatDailyLabel(isoDate, index) {
  if (index === 0) return 'Today';
  if (typeof isoDate !== 'string') return '—';
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return isoDate;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'short' }).format(d);
}
