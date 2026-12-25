/**
 * @import {
 *   AppState,
 *   NexradStationWithDistance,
 *   PressureTrendDirection,
 *   UnitSystem,
 *   WeatherForecastPayload,
 *   WeatherLocation
 * } from '../state/types.js'
 */

import { getWmoInfo } from '../api/wmoCodes.js';
import {
  clear,
  computeDaylightProgress,
  degreesToCardinal16,
  el,
  formatDailyLabel,
  formatDistance,
  formatLocalTime,
  formatPrecip,
  formatPressure,
  formatTemp,
  formatVisibility,
  formatWallHour,
  formatWind,
  getDewPointComfort,
  getEpaAqiBand,
  getUvBand,
  getVisibilityLabel,
  svgEl
} from './dom.js';
import { createUiIcon, createWeatherIcon } from './icons.js';

/**
 * @typedef {Object} WeatherPanelCallbacks
 * @property {(location: WeatherLocation) => void} onToggleFavorite
 * @property {(siteId: string) => void} onFocusRadarSite
 * @property {() => void} [onRetryAirQuality]
 */

/**
 * @param {WeatherLocation} a
 * @param {WeatherLocation} b
 * @returns {boolean}
 */
function sameLocation(a, b) {
  return Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lon - b.lon) < 0.001;
}

/**
 * @param {WeatherLocation} loc
 * @returns {string}
 */
function formatLocSub(loc) {
  const parts = [];
  if (loc.admin1) parts.push(loc.admin1);
  if (loc.countryCode) parts.push(loc.countryCode);
  else if (loc.country) parts.push(loc.country);
  return parts.join(', ');
}

/**
 * @param {PressureTrendDirection} dir
 * @returns {string}
 */
function formatPressureTrendLabel(dir) {
  if (dir === 'rising') return '↑ Rising';
  if (dir === 'falling') return '↓ Falling';
  return '→ Steady';
}

/**
 * Build SVG temperature sparkline path & area for hourly temperatures.
 * Guards flat-temperature cases so NaN never occurs.
 * @param {Array<number | null>} tempsC
 * @param {number} width
 * @param {number} height
 * @returns {{ lineD: string, areaD: string }}
 */
function buildSparklinePaths(tempsC, width, height) {
  /** @type {Array<{ idx: number, val: number }>} */
  const pts = [];
  for (let i = 0; i < tempsC.length; i++) {
    const t = tempsC[i];
    if (typeof t === 'number' && Number.isFinite(t)) {
      pts.push({ idx: i, val: t });
    }
  }
  if (pts.length === 0) {
    const midY = (height / 2).toFixed(1);
    return {
      lineD: `M 0 ${midY} L ${width} ${midY}`,
      areaD: `M 0 ${midY} L ${width} ${midY} L ${width} ${height} L 0 ${height} Z`
    };
  }
  if (pts.length === 1) {
    const midY = (height / 2).toFixed(1);
    return {
      lineD: `M 0 ${midY} L ${width} ${midY}`,
      areaD: `M 0 ${midY} L ${width} ${midY} L ${width} ${height} L 0 ${height} Z`
    };
  }

  let minT = Infinity;
  let maxT = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    if (pts[i].val < minT) minT = pts[i].val;
    if (pts[i].val > maxT) maxT = pts[i].val;
  }
  const span = maxT - minT;
  const padY = 8;
  const usableH = Math.max(1, height - padY * 2);
  const denomX = Math.max(1, tempsC.length - 1);

  const coords = pts.map((p) => {
    const x = (p.idx / denomX) * width;
    const y = span <= 0.0001 ? height / 2 : padY + (1 - (p.val - minT) / span) * usableH;
    return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) };
  });

  const segments = coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x} ${c.y}`);
  const lineD = segments.join(' ');
  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaD = `${lineD} L ${last.x} ${height} L ${first.x} ${height} Z`;
  return { lineD, areaD };
}

/**
 * Create the attribution footer with exactly one Open-Meteo link.
 * @returns {HTMLElement}
 */
function createAttributionFooter() {
  return el(
    'footer',
    { className: 'attribution-footer', 'data-testid': 'attribution-footer' },
    el(
      'a',
      { href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer' },
      'Weather data by Open-Meteo.com'
    ),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el(
      'a',
      { href: 'https://creativecommons.org/licenses/by/4.0/', target: '_blank', rel: 'noopener noreferrer' },
      'CC BY 4.0'
    ),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el('span', null, 'Live NEXRAD Level 2 via NOAA / Unidata AWS S3'),
    el('span', { 'aria-hidden': 'true' }, '·'),
    el('span', null, 'Map tiles © Esri')
  );
}

/**
 * Create the non-blocking top refresh progress strip element.
 * @returns {HTMLElement}
 */
function createRefreshStrip() {
  return el(
    'div',
    { className: 'weather-refresh-strip', 'aria-hidden': 'true' },
    el('div', { className: 'weather-refresh-bar' })
  );
}

/**
 * @typedef {Object} WeatherPanelSnapshot
 * @property {{
 *   name: string,
 *   admin1: string | undefined,
 *   country: string | undefined,
 *   countryCode: string | undefined,
 *   lat: number,
 *   lon: number,
 *   timezone: string | undefined
 * } | null} location
 * @property {UnitSystem} units
 * @property {WeatherForecastPayload | null} forecast
 * @property {boolean} forecastLoading
 * @property {string | null} forecastError
 * @property {AppState['airQuality']} airQuality
 * @property {string | null} airQualityError
 * @property {Array<{ lat: number, lon: number, name: string }>} favorites
 * @property {{
 *   id: string | undefined,
 *   distanceKm: number,
 *   cardinal: string,
 *   bearingDeg: number
 * } | null} nearestStation
 */

/**
 * Snapshot all weather-panel-relevant fields so in-place mutations and fresh
 * wrapper objects/arrays from syncAllViews are compared accurately.
 * @param {AppState & { nearestStation?: NexradStationWithDistance | null }} state
 * @returns {WeatherPanelSnapshot}
 */
function takeWeatherPanelSnapshot(state) {
  const loc = state.location;
  const nearest = state.nearestStation ?? null;
  const favs = Array.isArray(state.favorites) ? state.favorites : [];
  return {
    location: loc
      ? {
          name: loc.name,
          admin1: loc.admin1,
          country: loc.country,
          countryCode: loc.countryCode,
          lat: loc.lat,
          lon: loc.lon,
          timezone: loc.timezone
        }
      : null,
    units: state.units,
    forecast: state.forecast ?? null,
    forecastLoading: Boolean(state.forecastLoading),
    forecastError: state.forecastError ?? null,
    airQuality: state.airQuality ?? null,
    airQualityError: state.airQualityError ?? null,
    favorites: favs.map((f) => ({ lat: f.lat, lon: f.lon, name: f.name })),
    nearestStation: nearest
      ? {
          id: nearest.station?.id,
          distanceKm: nearest.distanceKm,
          cardinal: nearest.cardinal,
          bearingDeg: nearest.bearingDeg
        }
      : null
  };
}

/**
 * Compare two weather-panel snapshots for exact rendering equivalence.
 * @param {WeatherPanelSnapshot} a
 * @param {WeatherPanelSnapshot} b
 * @param {{ ignoreForecastLoading?: boolean }} [options]
 * @returns {boolean}
 */
function snapshotsEqual(a, b, { ignoreForecastLoading = false } = {}) {
  if (
    a.units !== b.units ||
    a.forecast !== b.forecast ||
    (!ignoreForecastLoading && a.forecastLoading !== b.forecastLoading) ||
    a.forecastError !== b.forecastError ||
    a.airQuality !== b.airQuality ||
    a.airQualityError !== b.airQualityError
  ) {
    return false;
  }

  if (a.location === null || b.location === null) {
    if (a.location !== b.location) return false;
  } else if (
    a.location.name !== b.location.name ||
    a.location.admin1 !== b.location.admin1 ||
    a.location.country !== b.location.country ||
    a.location.countryCode !== b.location.countryCode ||
    !Object.is(a.location.lat, b.location.lat) ||
    !Object.is(a.location.lon, b.location.lon) ||
    a.location.timezone !== b.location.timezone
  ) {
    return false;
  }

  if (a.nearestStation === null || b.nearestStation === null) {
    if (a.nearestStation !== b.nearestStation) return false;
  } else if (
    a.nearestStation.id !== b.nearestStation.id ||
    !Object.is(a.nearestStation.distanceKm, b.nearestStation.distanceKm) ||
    a.nearestStation.cardinal !== b.nearestStation.cardinal ||
    !Object.is(a.nearestStation.bearingDeg, b.nearestStation.bearingDeg)
  ) {
    return false;
  }

  if (a.favorites.length !== b.favorites.length) {
    return false;
  }
  for (let i = 0; i < a.favorites.length; i++) {
    const fa = a.favorites[i];
    const fb = b.favorites[i];
    if (!Object.is(fa.lat, fb.lat) || !Object.is(fa.lon, fb.lon) || fa.name !== fb.name) {
      return false;
    }
  }

  return true;
}

/**
 * Build a deterministic, valid DOM id for a daily forecast details panel.
 * Sanitizes date strings and falls back to row index if missing.
 * @param {string | undefined} dateStr
 * @param {number} index
 * @returns {string}
 */
function buildDailyDetailsId(dateStr, index) {
  const sanitized =
    typeof dateStr === 'string'
      ? dateStr
          .trim()
          .replace(/[^A-Za-z0-9_-]+/g, '-')
          .replace(/^-+|-+$/g, '')
      : '';
  return `daily-details-${sanitized || String(index)}`;
}

/**
 * Capture a stable focus key for the currently focused element inside containerEl
 * so external full re-renders can restore keyboard focus deterministically.
 * @param {HTMLElement} containerEl
 * @returns {string | null}
 */
function captureFocusKey(containerEl) {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || !containerEl.contains(active)) {
    return null;
  }
  const testId = active.getAttribute('data-testid');
  if (testId) return `testid:${testId}`;

  if (active.classList.contains('daily-row-trigger')) {
    const controlsId = active.getAttribute('aria-controls');
    if (controlsId) return `daily:${controlsId}`;
  }

  if (active.classList.contains('hourly-strip')) {
    return 'hourly-strip';
  }

  if (active.classList.contains('scroll-nav-btn')) {
    const label = active.getAttribute('aria-label');
    if (label) return `scroll-nav:${label}`;
  }

  if (active.classList.contains('aqi-retry-btn')) {
    return 'aqi-retry';
  }

  if (active.tagName === 'A') {
    const href = active.getAttribute('href');
    if (href) return `link:${href}`;
  }

  return null;
}

/**
 * Restore focus to the element matching focusKey inside containerEl, if it still exists.
 * @param {HTMLElement} containerEl
 * @param {string | null} focusKey
 */
function restoreFocusByKey(containerEl, focusKey) {
  if (!focusKey) return;
  /** @type {HTMLElement | null} */
  let target = null;

  if (focusKey.startsWith('testid:')) {
    const testId = focusKey.slice('testid:'.length);
    target = /** @type {HTMLElement | null} */ (
      Array.from(containerEl.querySelectorAll('[data-testid]')).find((n) => n.getAttribute('data-testid') === testId) ??
        null
    );
  } else if (focusKey.startsWith('daily:')) {
    const controlsId = focusKey.slice('daily:'.length);
    target = /** @type {HTMLElement | null} */ (
      Array.from(containerEl.querySelectorAll('.daily-row-trigger')).find(
        (n) => n.getAttribute('aria-controls') === controlsId
      ) ?? null
    );
  } else if (focusKey === 'hourly-strip') {
    target = /** @type {HTMLElement | null} */ (containerEl.querySelector('.hourly-strip'));
  } else if (focusKey.startsWith('scroll-nav:')) {
    const label = focusKey.slice('scroll-nav:'.length);
    target = /** @type {HTMLElement | null} */ (
      Array.from(containerEl.querySelectorAll('.scroll-nav-btn')).find((n) => n.getAttribute('aria-label') === label) ??
        null
    );
  } else if (focusKey === 'aqi-retry') {
    target = /** @type {HTMLElement | null} */ (containerEl.querySelector('.aqi-retry-btn'));
  } else if (focusKey.startsWith('link:')) {
    const href = focusKey.slice('link:'.length);
    target = /** @type {HTMLElement | null} */ (
      Array.from(containerEl.querySelectorAll('a[href]')).find((n) => n.getAttribute('href') === href) ?? null
    );
  }

  if (target && typeof target.focus === 'function') {
    target.focus({ preventScroll: true });
  }
}

/**
 * Mount the editorial weather briefing column (Hero, Hourly, 7/10-Day, 8 Atmospheric Tiles, Footer).
 * @param {HTMLElement} containerEl
 * @param {WeatherPanelCallbacks} callbacks
 * @returns {{
 *   update: (state: AppState & { nearestStation?: NexradStationWithDistance | null }) => void,
 *   destroy: () => void
 * }}
 */
export function createWeatherPanel(containerEl, callbacks) {
  /** @type {24 | 48} */
  let hourlyRange = 24;
  /** @type {Set<string>} */
  const expandedDays = new Set();
  /** @type {(AppState & { nearestStation?: NexradStationWithDistance | null }) | null} */
  let lastState = null;
  /** @type {WeatherPanelSnapshot | null} */
  let lastSnapshot = null;

  /**
   * @param {AppState & { nearestStation?: NexradStationWithDistance | null }} state
   */
  function render(state) {
    lastState = state;
    lastSnapshot = takeWeatherPanelSnapshot(state);
    const { location, units, forecast, airQuality, airQualityError, favorites, nearestStation } = state;
    const focusKey = captureFocusKey(containerEl);

    if (!forecast) {
      if (state.forecastLoading && !state.forecastError) {
        if (!containerEl.querySelector('.skeleton-wrap')) {
          clear(containerEl);
          containerEl.appendChild(
            el(
              'div',
              { className: 'skeleton-wrap', 'aria-busy': 'true', 'aria-label': 'Loading weather forecast' },
              el('div', { className: 'skeleton-block skeleton-hero' }),
              el('div', { className: 'skeleton-block skeleton-hourly' }),
              el('div', { className: 'skeleton-block skeleton-daily' })
            )
          );
        }
        return;
      }

      clear(containerEl);
      containerEl.appendChild(
        el(
          'div',
          { className: 'weather-column-inner' },
          el(
            'section',
            { className: 'weather-hero', 'data-testid': 'current-weather-hero', 'data-wash': 'neutral' },
            el(
              'div',
              { className: 'hero-location-row' },
              el(
                'div',
                { className: 'hero-location-meta' },
                el('h1', { className: 'hero-location-name', 'data-testid': 'current-location-name' }, location.name),
                formatLocSub(location)
                  ? el('p', { className: 'hero-location-sub' }, formatLocSub(location))
                  : null
              )
            ),
            el(
              'p',
              { className: 'hero-feels-line', style: { marginTop: '12px' } },
              state.forecastError ? 'Unable to load current conditions.' : 'Waiting for forecast data…'
            )
          ),
          createAttributionFooter()
        )
      );
      restoreFocusByKey(containerEl, focusKey);
      return;
    }

    const cur = forecast.current;
    const daily = forecast.daily;
    const wmo = getWmoInfo(cur.weatherCode, cur.isDay);
    const isFav = favorites.some((f) => sameLocation(f, location));
    const subText = formatLocSub(location);
    const localTimeText = formatLocalTime(cur.time, forecast.timezone, { includeZone: true });

    const heroHi = daily.temperatureMaxC[0] ?? null;
    const heroLo = daily.temperatureMinC[0] ?? null;

    const refreshStrip = state.forecastLoading ? createRefreshStrip() : null;

    const heroSection = el(
      'section',
      {
        className: 'weather-hero',
        'data-testid': 'current-weather-hero',
        'data-wash': wmo.washToken
      },
      el(
        'div',
        { className: 'hero-primary-row' },
        createWeatherIcon(wmo.iconKey, { size: 64 }),
        el('div', { className: 'hero-temp tabular-nums', 'data-testid': 'current-temp' }, formatTemp(cur.temperatureC, units)),
        el(
          'div',
          { className: 'hero-condition-col' },
          el('div', { className: 'hero-condition-label', 'data-testid': 'current-condition' }, wmo.label),
          el(
            'div',
            { className: 'hero-feels-line tabular-nums' },
            `Feels like ${formatTemp(cur.apparentTemperatureC, units)} · H: ${formatTemp(heroHi, units)} · L: ${formatTemp(heroLo, units)}`
          )
        )
      ),
      el(
        'div',
        { className: 'hero-location-row' },
        el(
          'div',
          { className: 'hero-location-meta' },
          el('h1', { className: 'hero-location-name', 'data-testid': 'current-location-name' }, location.name),
          subText ? el('p', { className: 'hero-location-sub' }, subText) : null
        ),
        el(
          'div',
          { className: 'hero-header-actions' },
          el('time', { className: 'hero-local-time', dateTime: cur.time }, localTimeText),
          el(
            'button',
            {
              type: 'button',
              className: 'favorite-star-btn',
              'data-testid': 'favorite-toggle-btn',
              'aria-pressed': isFav ? 'true' : 'false',
              'aria-label': isFav ? `Remove ${location.name} from saved cities` : `Save ${location.name}`,
              title: isFav ? 'Remove from saved cities' : 'Save city',
              onClick: () => callbacks.onToggleFavorite(location)
            },
            createUiIcon(isFav ? 'starFilled' : 'star', { size: 16 })
          )
        )
      ),
      nearestStation
        ? el(
            'div',
            { className: 'hero-radar-row' },
            el(
              'button',
              {
                type: 'button',
                className: 'nearest-radar-btn',
                'data-testid': 'nearest-radar-link',
                onClick: () => callbacks.onFocusRadarSite(nearestStation.station.id)
              },
              `Radar: ${nearestStation.station.id} · ${formatDistance(nearestStation.distanceKm, units)} ${nearestStation.cardinal}`
            ),
            nearestStation.distanceKm > 400
              ? el('span', { className: 'nearest-radar-note' }, 'Outside US NEXRAD coverage — showing nearest station')
              : null
          )
        : null
    );

    const hourlySection = buildHourlySection(forecast, units);
    const dailySection = buildDailySection(forecast, units);
    const metricsSection = buildAtmosphericGrid(forecast, airQuality, airQualityError, units, callbacks);

    clear(containerEl);
    containerEl.appendChild(
      el(
        'div',
        { className: 'weather-column-inner' },
        refreshStrip,
        heroSection,
        hourlySection,
        dailySection,
        metricsSection,
        createAttributionFooter()
      )
    );
    restoreFocusByKey(containerEl, focusKey);
  }

  /**
   * @param {WeatherForecastPayload} forecast
   * @param {UnitSystem} units
   * @returns {HTMLElement}
   */
  function buildHourlySection(forecast, units) {
    const { hourly, current } = forecast;
    const curHourKey = typeof current.time === 'string' ? current.time.slice(0, 13) : '';
    let startIdx = 0;
    if (curHourKey && hourly.time.length > 0) {
      const found = hourly.time.findIndex((t) => typeof t === 'string' && t.slice(0, 13) >= curHourKey);
      startIdx = found >= 0 ? found : 0;
    }

    const sparkHeight = 56;
    const sparkAreaPath = svgEl('path', { className: 'hourly-sparkline-area', d: '' });
    const sparkLinePath = svgEl('path', { className: 'hourly-sparkline-path', d: '' });
    const sparkSvg = svgEl(
      'svg',
      {
        className: 'hourly-sparkline-svg',
        viewBox: `0 0 240 ${sparkHeight}`,
        preserveAspectRatio: 'none'
      },
      sparkAreaPath,
      sparkLinePath
    );

    const stripEl = el('div', {
      className: 'hourly-strip',
      role: 'list',
      tabindex: '0',
      'aria-label': 'Hourly forecast timeline',
      onKeydown: (/** @type {KeyboardEvent} */ e) => {
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.stopPropagation();
        }
      }
    });

    const btn24 = el(
      'button',
      {
        type: 'button',
        className: 'segmented-btn',
        'data-testid': 'hourly-range-24h',
        'aria-pressed': hourlyRange === 24 ? 'true' : 'false',
        onClick: () => {
          if (hourlyRange !== 24) {
            hourlyRange = 24;
            syncHourlyContent(true);
          }
        }
      },
      '24h'
    );

    const btn48 = el(
      'button',
      {
        type: 'button',
        className: 'segmented-btn',
        'data-testid': 'hourly-range-48h',
        'aria-pressed': hourlyRange === 48 ? 'true' : 'false',
        onClick: () => {
          if (hourlyRange !== 48) {
            hourlyRange = 48;
            syncHourlyContent(true);
          }
        }
      },
      '48h'
    );

    /**
     * Populate or update the hourly strip items, sparkline paths, and range button states in place
     * so keyboard focus stays on the activated range toggle button.
     * @param {boolean} clampScroll
     */
    function syncHourlyContent(clampScroll) {
      const endIdx = Math.min(hourly.time.length, startIdx + hourlyRange);
      const sliceLen = Math.max(0, endIdx - startIdx);
      const tempsSlice = hourly.temperatureC.slice(startIdx, endIdx);

      const sparkWidth = Math.max(240, sliceLen * 18);
      const { lineD, areaD } = buildSparklinePaths(tempsSlice, sparkWidth, sparkHeight);
      sparkSvg.setAttribute('viewBox', `0 0 ${sparkWidth} ${sparkHeight}`);
      sparkAreaPath.setAttribute('d', areaD);
      sparkLinePath.setAttribute('d', lineD);

      clear(stripEl);
      for (let offset = 0; offset < sliceLen; offset++) {
        const idx = startIdx + offset;
        const isoTime = hourly.time[idx];
        const tempC = hourly.temperatureC[idx];
        const code = hourly.weatherCode[idx] ?? -1;
        const isDay = hourly.isDay[idx] ?? true;
        const prob = hourly.precipitationProbability[idx];
        const windKmh = hourly.windSpeedKmh[idx];
        const windDir = hourly.windDirectionDeg[idx];
        const slotWmo = getWmoInfo(code, isDay);

        const showPrecip = typeof prob === 'number' && Number.isFinite(prob) && prob >= 10;
        const precipPct = showPrecip ? Math.min(100, Math.max(10, Math.round(prob))) : 0;

        const windSpeedText = formatWind(windKmh, units);
        const windCardinal = degreesToCardinal16(windDir);
        const windCompact = windCardinal !== '—' ? `${windSpeedText} ${windCardinal}` : windSpeedText;

        stripEl.appendChild(
          el(
            'div',
            {
              className: offset === 0 ? 'hourly-slot is-now' : 'hourly-slot',
              role: 'listitem',
              'data-hour': isoTime
            },
            el('span', { className: 'hourly-time' }, offset === 0 ? 'Now' : formatWallHour(isoTime)),
            createWeatherIcon(slotWmo.iconKey, { size: 20 }),
            el('span', { className: 'sr-only' }, ` ${slotWmo.label}`),
            el(
              'div',
              { className: 'hourly-precip-slot' },
              showPrecip
                ? [
                    el(
                      'div',
                      { className: 'hourly-precip-bar-track', 'aria-hidden': 'true' },
                      el('div', { className: 'hourly-precip-bar-fill', style: { height: `${precipPct}%` } })
                    ),
                    el(
                      'span',
                      { className: 'hourly-precip-label' },
                      el('span', { className: 'sr-only' }, 'Precipitation '),
                      `${Math.round(prob)}%`
                    )
                  ]
                : null
            ),
            el('span', { className: 'hourly-temp tabular-nums' }, formatTemp(tempC, units)),
            el(
              'span',
              { className: 'hourly-wind tabular-nums' },
              el('span', { className: 'sr-only' }, 'Wind '),
              windCompact
            )
          )
        );
      }

      btn24.setAttribute('aria-pressed', hourlyRange === 24 ? 'true' : 'false');
      btn48.setAttribute('aria-pressed', hourlyRange === 48 ? 'true' : 'false');

      if (clampScroll) {
        const maxScrollLeft = Math.max(0, stripEl.scrollWidth - stripEl.clientWidth);
        if (stripEl.scrollLeft > maxScrollLeft) {
          stripEl.scrollLeft = maxScrollLeft;
        }
      }
    }

    syncHourlyContent(false);

    const scrollStripBy = (/** @type {number} */ delta) => {
      if (typeof stripEl.scrollBy === 'function') {
        stripEl.scrollBy({ left: delta, behavior: 'smooth' });
      } else {
        stripEl.scrollLeft += delta;
      }
    };

    return el(
      'section',
      { className: 'section-block hourly-section', 'data-testid': 'hourly-forecast' },
      el('div', { className: 'hourly-chart-wrap', 'aria-hidden': 'true' }, sparkSvg),
      el(
        'div',
        { className: 'section-header' },
        el('h2', { className: 'section-eyebrow' }, 'Hourly Forecast'),
        el(
          'div',
          { className: 'section-header-controls' },
          el(
            'div',
            { className: 'segmented-control', role: 'group', 'aria-label': 'Hourly forecast range' },
            btn24,
            btn48
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'scroll-nav-btn',
              'aria-label': 'Scroll hourly forecast left',
              onClick: () => scrollStripBy(-240)
            },
            createUiIcon('chevronLeft', { size: 15 })
          ),
          el(
            'button',
            {
              type: 'button',
              className: 'scroll-nav-btn',
              'aria-label': 'Scroll hourly forecast right',
              onClick: () => scrollStripBy(240)
            },
            createUiIcon('chevronRight', { size: 15 })
          )
        )
      ),
      stripEl
    );
  }

  /**
   * @param {WeatherForecastPayload} forecast
   * @param {UnitSystem} units
   * @returns {HTMLElement}
   */
  function buildDailySection(forecast, units) {
    const { daily, current, timezone } = forecast;
    const count = daily.time.length;

    let globalMin = Infinity;
    let globalMax = -Infinity;
    for (let i = 0; i < count; i++) {
      const lo = daily.temperatureMinC[i];
      const hi = daily.temperatureMaxC[i];
      if (typeof lo === 'number' && Number.isFinite(lo) && lo < globalMin) globalMin = lo;
      if (typeof hi === 'number' && Number.isFinite(hi) && hi > globalMax) globalMax = hi;
    }
    if (!Number.isFinite(globalMin) || !Number.isFinite(globalMax)) {
      globalMin = 0;
      globalMax = 10;
    }
    const globalSpan = Math.max(1, globalMax - globalMin);

    const listEl = el('div', { className: 'daily-list' });

    for (let i = 0; i < count; i++) {
      const dateStr = daily.time[i];
      const dayKey = typeof dateStr === 'string' && dateStr.trim() ? dateStr : String(i);
      const detailsId = buildDailyDetailsId(dateStr, i);
      const lo = daily.temperatureMinC[i];
      const hi = daily.temperatureMaxC[i];
      const code = daily.weatherCode[i] ?? -1;
      const prob = daily.precipitationProbabilityMax[i];
      const dayWmo = getWmoInfo(code, true);
      const isExpanded = expandedDays.has(dayKey);

      const safeLo = typeof lo === 'number' && Number.isFinite(lo) ? lo : globalMin;
      const safeHi = typeof hi === 'number' && Number.isFinite(hi) ? hi : globalMax;
      const leftPct = Math.max(0, Math.min(96, ((safeLo - globalMin) / globalSpan) * 100));
      const rawWidthPct = ((safeHi - safeLo) / globalSpan) * 100;
      const widthPct = Math.max(4, Math.min(100 - leftPct, rawWidthPct));

      const showTodayDot = i === 0 && Number.isFinite(current.temperatureC);
      const curDotPct = showTodayDot
        ? Math.max(0, Math.min(100, ((current.temperatureC - globalMin) / globalSpan) * 100))
        : 0;

      const showProb = typeof prob === 'number' && Number.isFinite(prob) && prob >= 10;

      const appMin = daily.apparentTemperatureMinC[i];
      const appMax = daily.apparentTemperatureMaxC[i];
      const precipSum = daily.precipitationSumMm[i];
      const windMax = daily.windSpeedMaxKmh[i];
      const gustMax = daily.windGustsMaxKmh[i];
      const uvMax = daily.uvIndexMax[i];
      const sunrise = daily.sunrise[i];
      const sunset = daily.sunset[i];

      const detailsEl = el(
        'div',
        { id: detailsId, className: 'daily-row-details', hidden: !isExpanded },
        el(
          'div',
          { className: 'daily-detail-item' },
          el('span', { className: 'daily-detail-label' }, 'Feels Like'),
          el('span', { className: 'daily-detail-value' }, `${formatTemp(appMin, units)} / ${formatTemp(appMax, units)}`)
        ),
        el(
          'div',
          { className: 'daily-detail-item' },
          el('span', { className: 'daily-detail-label' }, 'Precip Total'),
          el('span', { className: 'daily-detail-value' }, formatPrecip(precipSum, units))
        ),
        el(
          'div',
          { className: 'daily-detail-item' },
          el('span', { className: 'daily-detail-label' }, 'Wind / Gusts'),
          el('span', { className: 'daily-detail-value' }, `${formatWind(windMax, units)} (Gusts ${formatWind(gustMax, units)})`)
        ),
        el(
          'div',
          { className: 'daily-detail-item' },
          el('span', { className: 'daily-detail-label' }, 'Max UV'),
          el(
            'span',
            { className: 'daily-detail-value' },
            typeof uvMax === 'number' && Number.isFinite(uvMax) ? uvMax.toFixed(1) : '—'
          )
        ),
        el(
          'div',
          { className: 'daily-detail-item', style: { gridColumn: '1 / -1' } },
          el('span', { className: 'daily-detail-label' }, 'Sunrise / Sunset'),
          el(
            'span',
            { className: 'daily-detail-value' },
            `${formatLocalTime(sunrise, timezone)} / ${formatLocalTime(sunset, timezone)}`
          )
        )
      );

      const triggerBtn = el(
        'button',
        {
          type: 'button',
          className: 'daily-row-trigger',
          'aria-expanded': isExpanded ? 'true' : 'false',
          'aria-controls': detailsId,
          onClick: () => {
            if (expandedDays.has(dayKey)) {
              expandedDays.delete(dayKey);
            } else {
              expandedDays.add(dayKey);
            }
            const nextExpanded = expandedDays.has(dayKey);
            triggerBtn.setAttribute('aria-expanded', nextExpanded ? 'true' : 'false');
            detailsEl.hidden = !nextExpanded;
          }
        },
        el('span', { className: 'daily-day-name' }, formatDailyLabel(dateStr, i)),
        createWeatherIcon(dayWmo.iconKey, { size: 22 }),
        el('span', { className: 'sr-only' }, `, ${dayWmo.label}`),
        el(
          'span',
          { className: 'daily-precip-prob tabular-nums' },
          showProb ? [el('span', { className: 'sr-only' }, ', Precipitation '), `${Math.round(prob)}%`] : ''
        ),
        el(
          'span',
          { className: 'daily-temp-low tabular-nums' },
          el('span', { className: 'sr-only' }, ', Low '),
          formatTemp(lo, units)
        ),
        el(
          'div',
          { className: 'daily-range-track', 'aria-hidden': 'true' },
          el('div', {
            className: 'daily-range-fill',
            style: { left: `${leftPct.toFixed(1)}%`, width: `${widthPct.toFixed(1)}%` }
          }),
          showTodayDot
            ? el('span', { className: 'daily-current-dot', style: { left: `${curDotPct.toFixed(1)}%` } })
            : null
        ),
        el(
          'span',
          { className: 'daily-temp-high tabular-nums' },
          el('span', { className: 'sr-only' }, ', High '),
          formatTemp(hi, units)
        ),
        createUiIcon('chevronDown', { size: 14, className: 'daily-chevron' })
      );

      listEl.appendChild(
        el('div', { className: 'daily-row', 'data-testid': 'daily-forecast-row' }, triggerBtn, detailsEl)
      );
    }

    return el(
      'section',
      { className: 'section-block', 'data-testid': 'daily-forecast' },
      el('div', { className: 'section-header' }, el('h2', { className: 'section-eyebrow' }, `${count}-Day Forecast`)),
      listEl
    );
  }

  /**
   * @param {WeatherForecastPayload} forecast
   * @param {AppState['airQuality']} airQuality
   * @param {string | null} airQualityError
   * @param {UnitSystem} units
   * @param {WeatherPanelCallbacks} cb
   * @returns {HTMLElement}
   */
  function buildAtmosphericGrid(forecast, airQuality, airQualityError, units, cb) {
    const cur = forecast.current;
    const daily = forecast.daily;
    const tz = forecast.timezone;

    // 1. Wind
    const cardinal = degreesToCardinal16(cur.windDirectionDeg);
    const windDeg = Number.isFinite(cur.windDirectionDeg) ? Math.round(cur.windDirectionDeg) : 0;
    const windTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-wind' },
      el('div', { className: 'metric-label' }, 'Wind'),
      ' ',
      el(
        'div',
        { className: 'metric-primary-row' },
        el('div', { className: 'metric-value tabular-nums' }, formatWind(cur.windSpeedKmh, units)),
        ' ',
        el(
          'div',
          { className: 'metric-compass', 'aria-hidden': 'true' },
          createUiIcon('compassArrow', { size: 18, rotateDeg: windDeg })
        )
      ),
      ' ',
      el('div', { className: 'metric-sub tabular-nums' }, `${cardinal} ${windDeg}° · Gusts ${formatWind(cur.windGustsKmh, units)}`)
    );

    // 2. Humidity & Dew Point
    const humidityVal = Number.isFinite(cur.relativeHumidity) ? `${Math.round(cur.relativeHumidity)}%` : '—';
    const humidityTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-humidity' },
      el('div', { className: 'metric-label' }, 'Humidity'),
      ' ',
      el('div', { className: 'metric-value tabular-nums' }, humidityVal),
      ' ',
      el(
        'div',
        { className: 'metric-sub tabular-nums' },
        `Dew point ${formatTemp(cur.dewPointC, units)} · ${getDewPointComfort(cur.dewPointC)}`
      )
    );

    // 3. Pressure
    const trend = forecast.pressureTrend3h;
    const trendDeltaText =
      trend.deltaHpa !== null
        ? units === 'imperial'
          ? ` (${trend.deltaHpa >= 0 ? '+' : ''}${(trend.deltaHpa * 0.029529983).toFixed(2)} inHg / 3h)`
          : ` (${trend.deltaHpa >= 0 ? '+' : ''}${trend.deltaHpa.toFixed(1)} hPa / 3h)`
        : '';
    const pressureTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-pressure' },
      el('div', { className: 'metric-label' }, 'Pressure'),
      ' ',
      el('div', { className: 'metric-value tabular-nums' }, formatPressure(cur.pressureMslHpa, units)),
      ' ',
      el('div', { className: 'metric-sub tabular-nums' }, `${formatPressureTrendLabel(trend.direction)}${trendDeltaText}`)
    );

    // 4. UV Index
    const uvBand = getUvBand(cur.uvIndex);
    const uvPct = Number.isFinite(cur.uvIndex) ? Math.max(0, Math.min(100, (cur.uvIndex / 12) * 100)) : 0;
    const uvMaxVal = daily.uvIndexMax[0];
    const uvTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-uv' },
      el('div', { className: 'metric-label' }, 'UV Index'),
      ' ',
      el(
        'div',
        { className: 'metric-value tabular-nums' },
        `${Number.isFinite(cur.uvIndex) ? cur.uvIndex.toFixed(1) : '—'} · ${uvBand.label}`
      ),
      ' ',
      el(
        'div',
        { className: 'metric-scale-track uv-scale-track', 'aria-hidden': 'true' },
        el('div', { className: 'metric-scale-marker', style: { left: `${uvPct.toFixed(1)}%` } })
      ),
      ' ',
      el(
        'div',
        { className: 'metric-sub tabular-nums' },
        `Today Max: ${typeof uvMaxVal === 'number' && Number.isFinite(uvMaxVal) ? uvMaxVal.toFixed(1) : '—'}`
      )
    );

    // 5. Air Quality (fault-isolated)
    let aqiTile;
    if (airQualityError || !airQuality || airQuality.usAqi === null) {
      aqiTile = el(
        'div',
        { className: 'metric-tile', 'data-testid': 'metric-aqi' },
        el('div', { className: 'metric-label' }, 'Air Quality'),
        ' ',
        el('div', { className: 'metric-sub' }, 'Air quality unavailable'),
        ' ',
        cb.onRetryAirQuality
          ? el(
              'button',
              {
                type: 'button',
                className: 'aqi-retry-btn',
                onClick: () => cb.onRetryAirQuality?.()
              },
              'Retry'
            )
          : null
      );
    } else {
      const band = getEpaAqiBand(airQuality.usAqi);
      const aqiPct = Math.max(0, Math.min(100, (airQuality.usAqi / 300) * 100));
      const { pm25, pm10, ozone, no2, co } = airQuality.pollutants;
      const fmtPol = (/** @type {number | null} */ v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v) : '—');
      aqiTile = el(
        'div',
        { className: 'metric-tile', 'data-testid': 'metric-aqi' },
        el('div', { className: 'metric-label' }, 'Air Quality (US AQI)'),
        ' ',
        el(
          'div',
          { className: 'metric-primary-row' },
          el('div', { className: 'metric-value tabular-nums' }, String(Math.round(airQuality.usAqi))),
          ' ',
          el(
            'span',
            { className: 'aqi-badge' },
            el('span', { className: 'aqi-dot', style: { backgroundColor: band.colorToken } }),
            band.category
          )
        ),
        ' ',
        el(
          'div',
          { className: 'metric-scale-track aqi-scale-track', 'aria-hidden': 'true' },
          el('div', { className: 'metric-scale-marker', style: { left: `${aqiPct.toFixed(1)}%` } })
        ),
        ' ',
        airQuality.dominantPollutant
          ? el('div', { className: 'metric-sub' }, `Primary pollutant: ${airQuality.dominantPollutant.label}`)
          : null,
        ' ',
        el(
          'div',
          { className: 'aqi-pollutants tabular-nums' },
          el('span', null, `PM2.5 ${fmtPol(pm25)}`),
          ' ',
          el('span', null, `PM10 ${fmtPol(pm10)}`),
          ' ',
          el('span', null, `O₃ ${fmtPol(ozone)}`),
          ' ',
          el('span', null, `NO₂ ${fmtPol(no2)}`),
          ' ',
          el('span', null, `CO ${fmtPol(co)}`)
        )
      );
    }

    // 6. Visibility
    const visibilityTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-visibility' },
      el('div', { className: 'metric-label' }, 'Visibility'),
      ' ',
      el('div', { className: 'metric-value tabular-nums' }, formatVisibility(cur.visibilityM, units)),
      ' ',
      el('div', { className: 'metric-sub' }, getVisibilityLabel(cur.visibilityM))
    );

    // 7. Sunrise / Sunset Daylight Arc (polar-safe)
    const sunrise0 = daily.sunrise[0] ?? null;
    const sunset0 = daily.sunset[0] ?? null;
    const daylightS0 = daily.daylightDurationS[0] ?? null;
    const daylight = computeDaylightProgress(sunrise0, sunset0, cur.time, daylightS0);

    // Semicircle from (12, 54) to (108, 54), radius 48, center (60, 54)
    const angle = Math.PI * (1 - daylight.progress);
    const sunX = 60 + 48 * Math.cos(angle);
    const sunY = 54 - 48 * Math.sin(angle);
    const safeSunX = Number.isFinite(sunX) ? sunX.toFixed(1) : '60.0';
    const safeSunY = Number.isFinite(sunY) ? sunY.toFixed(1) : '54.0';

    const sunSubText =
      daylight.state === 'polar-night'
        ? 'Polar Night — 0h daylight'
        : daylight.state === 'midnight-sun'
          ? 'Midnight Sun — 24h daylight'
          : `${formatLocalTime(sunrise0, tz)} → ${formatLocalTime(sunset0, tz)}`;

    const sunTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-sun' },
      el('div', { className: 'metric-label' }, 'Daylight'),
      ' ',
      el(
        'div',
        { className: 'metric-primary-row' },
        el('div', { className: 'metric-value tabular-nums' }, daylight.durationText),
        ' ',
        svgEl(
          'svg',
          { viewBox: '0 0 120 68', className: 'daylight-arc-svg', 'aria-hidden': 'true' },
          svgEl('line', { x1: 6, y1: 54, x2: 114, y2: 54, stroke: 'var(--border-strong)', 'stroke-width': '1.2' }),
          svgEl('path', {
            d: 'M 12 54 A 48 48 0 0 1 108 54',
            fill: 'none',
            stroke: 'var(--accent-amber)',
            'stroke-width': '2',
            'stroke-dasharray': daylight.state === 'polar-night' ? '3 3' : undefined
          }),
          daylight.state !== 'polar-night'
            ? svgEl('circle', {
                cx: safeSunX,
                cy: safeSunY,
                r: 4.5,
                fill: 'var(--accent-amber)',
                stroke: 'var(--bg-surface)',
                'stroke-width': '1.5'
              })
            : null
        )
      ),
      ' ',
      el('div', { className: 'metric-sub tabular-nums' }, sunSubText)
    );

    // 8. Precipitation & Cloud Cover
    const precipToday = daily.precipitationSumMm[0] ?? 0;
    const cloudVal = Number.isFinite(cur.cloudCover) ? `${Math.round(cur.cloudCover)}%` : '—';
    const precipTile = el(
      'div',
      { className: 'metric-tile', 'data-testid': 'metric-precip' },
      el('div', { className: 'metric-label' }, 'Precipitation'),
      ' ',
      el('div', { className: 'metric-value tabular-nums' }, formatPrecip(cur.precipitationMm, units)),
      ' ',
      el(
        'div',
        { className: 'metric-sub tabular-nums' },
        `Today ${formatPrecip(precipToday, units)} · Clouds ${cloudVal}`
      )
    );

    return el(
      'section',
      { className: 'atmospheric-section' },
      el('div', { className: 'section-header' }, el('h2', { className: 'section-eyebrow' }, 'Atmospheric Instruments')),
      el(
        'div',
        { className: 'atmospheric-grid' },
        windTile,
        humidityTile,
        pressureTile,
        uvTile,
        aqiTile,
        visibilityTile,
        sunTile,
        precipTile
      )
    );
  }

  /**
   * Public update entry point: avoids detaching/rebuilding #weather-panel DOM
   * when only unrelated radar, map, or theme state changed, and updates
   * .weather-refresh-strip in place when only forecastLoading changes on a
   * loaded forecast.
   * @param {AppState & { nearestStation?: NexradStationWithDistance | null }} state
   */
  function update(state) {
    const nextSnapshot = takeWeatherPanelSnapshot(state);
    if (
      lastSnapshot !== null &&
      containerEl.childElementCount > 0 &&
      snapshotsEqual(lastSnapshot, nextSnapshot)
    ) {
      return;
    }

    if (
      lastSnapshot !== null &&
      lastSnapshot.forecast !== null &&
      nextSnapshot.forecast !== null &&
      snapshotsEqual(lastSnapshot, nextSnapshot, { ignoreForecastLoading: true })
    ) {
      const inner = containerEl.querySelector('.weather-column-inner');
      if (inner) {
        const existingStrip = inner.querySelector('.weather-refresh-strip');
        if (nextSnapshot.forecastLoading && !existingStrip) {
          inner.prepend(createRefreshStrip());
        } else if (!nextSnapshot.forecastLoading && existingStrip) {
          existingStrip.remove();
        }
        lastState = state;
        lastSnapshot = nextSnapshot;
        return;
      }
    }

    render(state);
  }

  function destroy() {
    clear(containerEl);
    lastState = null;
    lastSnapshot = null;
  }

  return {
    update,
    destroy
  };
}
