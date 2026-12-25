import { afterEach, describe, expect, it, vi } from 'vitest';
import { createInitialState } from '../../src/state/store.js';
import { createSearchHeader } from '../../src/ui/searchHeader.js';
import { createStatusBannerController } from '../../src/ui/statusBanner.js';
import { createWeatherPanel } from '../../src/ui/weatherPanel.js';

function makeForecastFixture(overrides = {}) {
  const times = [];
  const temps = [];
  const codes = [];
  const probs = [];
  const winds = [];
  const dirs = [];
  const isDays = [];

  for (let i = 0; i < 54; i++) {
    const hourOffset = i - 6;
    const d = new Date(Date.UTC(2026, 11, 23, 16 + hourOffset, 0));
    const iso = d.toISOString().slice(0, 16);
    times.push(iso);
    temps.push(10 + Math.sin(i / 4) * 5);
    codes.push(i % 2 === 0 ? 0 : 61);
    probs.push(i === 7 ? 75 : i === 8 ? 5 : 20);
    winds.push(20);
    dirs.push(180);
    isDays.push(i % 24 < 12);
  }

  return {
    latitude: 35.4676,
    longitude: -97.5164,
    elevation: 365,
    timezone: 'America/Chicago',
    utcOffsetSeconds: -21600,
    pressureTrend3h: { deltaHpa: 2.1, direction: 'rising' },
    fetchedAtMs: Date.now(),
    current: {
      time: '2026-12-23T16:00',
      interval: 900,
      temperatureC: 15.5,
      relativeHumidity: 48,
      apparentTemperatureC: 14.2,
      isDay: true,
      precipitationMm: 0.0,
      rainMm: 0.0,
      showersMm: 0.0,
      snowfallCm: 0.0,
      weatherCode: 1,
      cloudCover: 22,
      pressureMslHpa: 1016.0,
      surfacePressureHpa: 974.0,
      windSpeedKmh: 25.2,
      windDirectionDeg: 326,
      windGustsKmh: 38.0,
      dewPointC: 4.5,
      visibilityM: 42900,
      uvIndex: 3.4,
      precipitationProbability: 15
    },
    hourly: {
      time: times,
      temperatureC: temps,
      apparentTemperatureC: temps,
      relativeHumidity: times.map(() => 50),
      dewPointC: times.map(() => 5),
      precipitationProbability: probs,
      precipitationMm: times.map(() => 0),
      weatherCode: codes,
      windSpeedKmh: winds,
      windDirectionDeg: dirs,
      windGustsKmh: winds,
      visibilityM: times.map(() => 24000),
      uvIndex: times.map(() => 2),
      cloudCover: times.map(() => 20),
      pressureMslHpa: times.map(() => 1016),
      isDay: isDays
    },
    daily: {
      time: ['2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26', '2026-12-27', '2026-12-28', '2026-12-29'],
      weatherCode: [1, 63, 2, 0, 95, 3, 71],
      temperatureMaxC: [18, 14, 16, 20, 21, 12, 5],
      temperatureMinC: [4, 2, 5, 7, 9, 1, -3],
      apparentTemperatureMaxC: [17, 13, 15, 19, 20, 10, 2],
      apparentTemperatureMinC: [2, 0, 3, 5, 7, -2, -6],
      sunrise: Array(7).fill('2026-12-23T07:35'),
      sunset: Array(7).fill('2026-12-23T17:20'),
      daylightDurationS: Array(7).fill(35100),
      uvIndexMax: [4.2, 3.1, 4.0, 5.1, 4.8, 2.5, 2.0],
      precipitationSumMm: [0, 8.5, 0, 0, 12.2, 0, 4.1],
      precipitationProbabilityMax: [5, 80, 15, 0, 90, 20, 60],
      windSpeedMaxKmh: [28, 35, 18, 15, 42, 22, 25],
      windGustsMaxKmh: [44, 52, 28, 22, 65, 34, 38],
      windDirectionDominantDeg: [320, 180, 210, 150, 240, 350, 10]
    },
    ...overrides
  };
}

function makeAirQualityFixture() {
  return {
    usAqi: 42,
    category: /** @type {const} */ ('Good'),
    dominantPollutant: { key: /** @type {const} */ ('pm25'), label: 'PM2.5', subIndex: 42 },
    subIndices: { pm25: 42, pm10: 18, ozone: 31, no2: 12, so2: 2, co: 4 },
    pollutants: { pm25: 10.1, pm10: 19.4, ozone: 62.0, no2: 14.0, so2: 3.0, co: 220.0 },
    uvIndex: 3.4,
    hourly: { time: [], usAqi: [], pm25: [], ozone: [], uvIndex: [] },
    timezone: 'America/Chicago',
    utcOffsetSeconds: -21600,
    fetchedAtMs: Date.now()
  };
}

describe('Weather UI Modules (weatherPanel, searchHeader, statusBanner)', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  describe('createWeatherPanel', () => {
    it('renders Hero, 24h/48h hourly toggle + sparkline, <10% precip suppression, expandable daily rows, 8 metrics, and attribution footer', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);

      const onToggleFavorite = vi.fn();
      const onFocusRadarSite = vi.fn();
      const panel = createWeatherPanel(host, { onToggleFavorite, onFocusRadarSite });

      const state = createInitialState({ hash: '' });
      state.forecast = makeForecastFixture();
      state.airQuality = makeAirQualityFixture();

      panel.update({
        ...state,
        nearestStation: {
          station: {
            id: 'KTLX',
            name: 'Oklahoma City',
            state: 'OK',
            county: 'Oklahoma',
            lat: 35.3331,
            lon: -97.2778,
            elevM: 370,
            type: 'WSR-88D',
            region: 'CONUS'
          },
          distanceKm: 26.2,
          bearingDeg: 125,
          cardinal: 'SE'
        }
      });

      expect(host.querySelector('[data-testid="current-location-name"]')?.textContent).toBe('Oklahoma City');
      expect(host.querySelector('[data-testid="current-temp"]')?.textContent).toBe('60°');
      expect(host.querySelector('[data-testid="current-condition"]')?.textContent).toBe('Mainly clear');
      expect(host.querySelector('[data-testid="nearest-radar-link"]')?.textContent).toContain('KTLX');
      expect(host.querySelectorAll('[data-testid="current-weather-hero"] svg').length).toBeGreaterThan(0);

      // Hourly 24h -> 48h toggle & precip suppression
      const hourlySection = host.querySelector('[data-testid="hourly-forecast"]');
      expect(hourlySection?.querySelectorAll('.hourly-slot')).toHaveLength(24);
      const path24 = hourlySection?.querySelector('.hourly-sparkline-path')?.getAttribute('d');
      const slots24 = hourlySection?.querySelectorAll('.hourly-slot');
      expect(slots24?.[1]?.textContent).toContain('75%');
      expect(slots24?.[2]?.textContent).not.toContain('5%');

      const btn48 = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="hourly-range-48h"]'));
      btn48.click();
      expect(host.querySelector('[data-testid="hourly-range-48h"]')?.getAttribute('aria-pressed')).toBe('true');
      expect(host.querySelectorAll('.hourly-slot')).toHaveLength(48);
      const path48 = host.querySelector('.hourly-sparkline-path')?.getAttribute('d');
      expect(path48).not.toBe(path24);

      // Daily rows & expandable details
      const dailyRows = host.querySelectorAll('[data-testid="daily-forecast-row"]');
      expect(dailyRows).toHaveLength(7);
      expect(dailyRows[0].textContent).toContain('Today');
      expect(dailyRows[0].querySelector('.daily-range-fill')?.getAttribute('style')).toContain('width:');

      const row2Trigger = /** @type {HTMLButtonElement} */ (dailyRows[1].querySelector('.daily-row-trigger'));
      const row2Details = /** @type {HTMLElement} */ (dailyRows[1].querySelector('.daily-row-details'));
      expect(row2Trigger.getAttribute('aria-expanded')).toBe('false');
      expect(row2Details.hidden).toBe(true);
      row2Trigger.click();
      const updatedRow2 = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
      expect(updatedRow2.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');
      expect(/** @type {HTMLElement} */ (updatedRow2.querySelector('.daily-row-details')).hidden).toBe(false);

      // 8 metrics
      for (const id of ['metric-wind', 'metric-humidity', 'metric-pressure', 'metric-uv', 'metric-aqi', 'metric-visibility', 'metric-sun', 'metric-precip']) {
        expect(host.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
      }
      expect(host.querySelector('[data-testid="metric-aqi"]')?.textContent).toContain('PM2.5');

      // Attribution footer: exactly 1 Open-Meteo link
      const footer = host.querySelector('[data-testid="attribution-footer"]');
      expect(footer?.querySelectorAll('a[href*="open-meteo.com"]')).toHaveLength(1);
      expect(footer?.textContent).toContain('CC BY 4.0');
      expect(footer?.textContent).toContain('NOAA');
      expect(footer?.textContent).toContain('Esri');

      // Click nearest radar link & favorite toggle
      /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="nearest-radar-link"]')).click();
      expect(onFocusRadarSite).toHaveBeenCalledWith('KTLX');
      /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="favorite-toggle-btn"]')).click();
      expect(onToggleFavorite).toHaveBeenCalledTimes(1);

      panel.destroy();
    });

    it('handles airQuality: null and polar night cleanly without NaN', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const onRetryAirQuality = vi.fn();
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn(),
        onRetryAirQuality
      });

      const state = createInitialState({ hash: '' });
      const forecast = makeForecastFixture();
      forecast.daily.daylightDurationS[0] = 0;
      forecast.daily.sunrise[0] = '2026-12-23T00:00';
      forecast.daily.sunset[0] = '2026-12-23T00:00';
      state.forecast = forecast;
      state.airQuality = null;
      state.airQualityError = 'AQ service timeout';

      panel.update(state);

      expect(host.querySelector('[data-testid="metric-aqi"]')?.textContent).toContain('Air quality unavailable');
      expect(host.querySelector('[data-testid="metric-sun"]')?.textContent).toContain('Polar Night');
      expect(host.querySelector('[data-testid="metric-sun"]')?.innerHTML).not.toContain('NaN');

      const retryBtn = /** @type {HTMLButtonElement} */ (host.querySelector('.aqi-retry-btn'));
      retryBtn.click();
      expect(onRetryAirQuality).toHaveBeenCalledTimes(1);

      panel.destroy();
    });

    it('preserves exact DOM node identity across unrelated radar/map/theme updates even with cloned objects', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const baseStation = {
        station: {
          id: 'KTLX',
          name: 'Oklahoma City',
          state: 'OK',
          county: 'Oklahoma',
          lat: 35.3331,
          lon: -97.2778,
          elevM: 370,
          type: /** @type {const} */ ('WSR-88D'),
          region: /** @type {const} */ ('CONUS')
        },
        distanceKm: 26.2,
        bearingDeg: 125,
        cardinal: 'SE'
      };

      const state = createInitialState({ hash: '' });
      state.forecast = makeForecastFixture();
      state.airQuality = makeAirQualityFixture();
      state.favorites = [{ name: 'Seattle', admin1: 'Washington', countryCode: 'US', lat: 47.6062, lon: -122.3321 }];

      panel.update({
        ...state,
        location: { ...state.location },
        favorites: state.favorites.map((f) => ({ ...f })),
        nearestStation: { ...baseStation, station: { ...baseStation.station } }
      });

      // Expand a daily row and capture exact DOM node references
      const dailyRowTrigger = /** @type {HTMLButtonElement} */ (
        host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-trigger')
      );
      dailyRowTrigger.click();

      const heroBefore = host.querySelector('[data-testid="current-weather-hero"]');
      const footerBefore = host.querySelector('[data-testid="attribution-footer"]');
      const expandedRowBefore = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
      expect(expandedRowBefore.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');

      // Repeatedly push radar/map/theme changes with fresh cloned wrapper objects/arrays
      const radarUpdates = [
        { radarLoading: true, radarSiteId: 'KFWS', radarProduct: /** @type {const} */ ('VEL') },
        { radarLoading: false, radarOpacity: 0.55, basemap: /** @type {const} */ ('satellite'), rangeRings: false },
        {
          theme: /** @type {const} */ ('light'),
          clearAir: true,
          autoSync: false,
          autoRefresh: false,
          recentSiteIds: ['KTLX', 'KFWS'],
          radarElevationNumber: 2,
          radarError: 'Transient S3 error'
        }
      ];

      for (const patch of radarUpdates) {
        panel.update({
          ...state,
          ...patch,
          location: { ...state.location },
          favorites: state.favorites.map((f) => ({ ...f })),
          nearestStation: { ...baseStation, station: { ...baseStation.station } }
        });

        expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(heroBefore);
        expect(host.querySelector('[data-testid="attribution-footer"]')).toBe(footerBefore);
        const expandedRowAfter = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
        expect(expandedRowAfter).toBe(expandedRowBefore);
        expect(expandedRowAfter.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');
        expect(/** @type {HTMLElement} */ (expandedRowAfter.querySelector('.daily-row-details')).hidden).toBe(false);
      }

      // Externally emptied container must still recover on the next update
      host.innerHTML = '';
      panel.update({
        ...state,
        nearestStation: { ...baseStation, station: { ...baseStation.station } }
      });
      expect(host.querySelector('[data-testid="attribution-footer"]')).not.toBeNull();
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBeNull();

      panel.destroy();
    });

    it('toggles .weather-refresh-strip in place on forecastLoading false -> true -> false when forecast is loaded while preserving exact DOM node identity, and transitions skeleton when forecast is null', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const state = {
        ...createInitialState({ hash: '' }),
        forecast: makeForecastFixture(),
        airQuality: makeAirQualityFixture(),
        forecastLoading: false
      };
      panel.update(state);

      // Expand a daily row and capture exact DOM node references
      const rowTrigger = /** @type {HTMLButtonElement} */ (
        host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-trigger')
      );
      rowTrigger.click();

      const heroBefore = host.querySelector('[data-testid="current-weather-hero"]');
      const footerBefore = host.querySelector('[data-testid="attribution-footer"]');
      const expandedRowBefore = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
      expect(host.querySelector('.weather-refresh-strip')).toBeNull();
      expect(expandedRowBefore.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');
      expect(/** @type {HTMLElement} */ (expandedRowBefore.querySelector('.daily-row-details')).hidden).toBe(false);

      // false -> true: adds .weather-refresh-strip in place without detaching DOM nodes
      panel.update({ ...state, forecastLoading: true });
      expect(host.querySelectorAll('.weather-refresh-strip')).toHaveLength(1);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(heroBefore);
      expect(host.querySelector('[data-testid="attribution-footer"]')).toBe(footerBefore);
      const expandedDuringRefresh = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
      expect(expandedDuringRefresh).toBe(expandedRowBefore);
      expect(expandedDuringRefresh.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');
      expect(/** @type {HTMLElement} */ (expandedDuringRefresh.querySelector('.daily-row-details')).hidden).toBe(false);

      // true -> false: removes .weather-refresh-strip in place without detaching DOM nodes
      panel.update({ ...state, forecastLoading: false });
      expect(host.querySelector('.weather-refresh-strip')).toBeNull();
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(heroBefore);
      expect(host.querySelector('[data-testid="attribution-footer"]')).toBe(footerBefore);
      const expandedAfterRefresh = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1];
      expect(expandedAfterRefresh).toBe(expandedRowBefore);
      expect(expandedAfterRefresh.querySelector('.daily-row-trigger')?.getAttribute('aria-expanded')).toBe('true');
      expect(/** @type {HTMLElement} */ (expandedAfterRefresh.querySelector('.daily-row-details')).hidden).toBe(false);

      // When forecast === null, toggling forecastLoading: false -> true -> false transitions between fallback hero and .skeleton-wrap
      panel.update({ ...state, forecast: null, forecastLoading: false, forecastError: null });
      expect(host.querySelector('.skeleton-wrap')).toBeNull();
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBeNull();
      expect(host.textContent).toContain('Waiting for forecast data…');

      panel.update({ ...state, forecast: null, forecastLoading: true, forecastError: null });
      expect(host.querySelector('.skeleton-wrap')).not.toBeNull();
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBeNull();

      panel.update({ ...state, forecast: null, forecastLoading: false, forecastError: null });
      expect(host.querySelector('.skeleton-wrap')).toBeNull();
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBeNull();
      expect(host.textContent).toContain('Waiting for forecast data…');

      panel.destroy();
    });

    it('re-renders immediately when any weather-panel-relevant prop changes', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const makeNearest = (id = 'KTLX', distanceKm = 26.2) => ({
        station: {
          id,
          name: 'Oklahoma City',
          state: 'OK',
          county: 'Oklahoma',
          lat: 35.3331,
          lon: -97.2778,
          elevM: 370,
          type: /** @type {const} */ ('WSR-88D'),
          region: /** @type {const} */ ('CONUS')
        },
        distanceKm,
        bearingDeg: 125,
        cardinal: 'SE'
      });

      let state = {
        ...createInitialState({ hash: '' }),
        forecast: makeForecastFixture(),
        airQuality: makeAirQualityFixture(),
        nearestStation: makeNearest('KTLX', 26.2)
      };
      panel.update(state);

      // 1. units
      let prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, units: 'metric' };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="current-temp"]')?.textContent).toBe('16°');

      // 2. favorites
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, favorites: [{ ...state.location }] };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="favorite-toggle-btn"]')?.getAttribute('aria-pressed')).toBe('true');

      // 3. forecast
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      const nextForecast = makeForecastFixture();
      nextForecast.current.temperatureC = 22.0;
      state = { ...state, forecast: nextForecast };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="current-temp"]')?.textContent).toBe('22°');

      // 4. airQuality
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      const nextAq = makeAirQualityFixture();
      nextAq.usAqi = 88;
      state = { ...state, airQuality: nextAq };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="metric-aqi"]')?.textContent).toContain('88');

      // 5. airQualityError
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, airQualityError: 'AQ failed' };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="metric-aqi"]')?.textContent).toContain('Air quality unavailable');

      // 6. nearestStation
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, nearestStation: makeNearest('KFWS', 142.5) };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="nearest-radar-link"]')?.textContent).toContain('KFWS');

      // 7. location
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, location: { ...state.location, name: 'Norman' } };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).not.toBe(prevHero);
      expect(host.querySelector('[data-testid="current-location-name"]')?.textContent).toBe('Norman');

      // 8. forecastLoading (in-place .weather-refresh-strip while preserving hero identity)
      prevHero = host.querySelector('[data-testid="current-weather-hero"]');
      state = { ...state, forecastLoading: true };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(prevHero);
      expect(host.querySelector('.weather-refresh-strip')).not.toBeNull();
      state = { ...state, forecastLoading: false };
      panel.update(state);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(prevHero);
      expect(host.querySelector('.weather-refresh-strip')).toBeNull();

      // 9. forecastError (when forecast is null)
      state = { ...state, forecast: null, forecastLoading: false, forecastError: 'Forecast fetch failed' };
      panel.update(state);
      expect(host.textContent).toContain('Unable to load current conditions.');

      panel.destroy();
    });

    it('preserves keyboard focus and node identity on 24h/48h and daily accordion toggles and clamps scrollLeft', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const state = createInitialState({ hash: '' });
      state.forecast = makeForecastFixture();
      state.airQuality = makeAirQualityFixture();
      panel.update(state);

      const heroBefore = host.querySelector('[data-testid="current-weather-hero"]');
      const btn24 = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="hourly-range-24h"]'));
      const btn48 = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="hourly-range-48h"]'));
      const stripEl = /** @type {HTMLElement} */ (host.querySelector('.hourly-strip'));

      // Focus and activate 48h toggle in place
      btn48.focus();
      expect(document.activeElement).toBe(btn48);
      btn48.click();
      expect(document.activeElement).toBe(btn48);
      expect(host.querySelector('[data-testid="hourly-range-48h"]')).toBe(btn48);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(heroBefore);
      expect(btn48.getAttribute('aria-pressed')).toBe('true');
      expect(btn24.getAttribute('aria-pressed')).toBe('false');
      expect(host.querySelectorAll('.hourly-slot')).toHaveLength(48);

      // Simulate horizontal scroll in 48h view, then switch back to 24h
      stripEl.scrollLeft = 600;
      btn24.focus();
      expect(document.activeElement).toBe(btn24);
      btn24.click();
      expect(document.activeElement).toBe(btn24);
      expect(host.querySelector('[data-testid="hourly-range-24h"]')).toBe(btn24);
      expect(btn24.getAttribute('aria-pressed')).toBe('true');
      expect(btn48.getAttribute('aria-pressed')).toBe('false');
      expect(host.querySelectorAll('.hourly-slot')).toHaveLength(24);
      expect(stripEl.scrollLeft).toBe(0);

      // Focus and toggle daily accordion row in place (expand and collapse)
      const row2Trigger = /** @type {HTMLButtonElement} */ (
        host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-trigger')
      );
      const row2Details = /** @type {HTMLElement} */ (
        host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-details')
      );
      row2Trigger.focus();
      expect(document.activeElement).toBe(row2Trigger);
      row2Trigger.click();
      expect(document.activeElement).toBe(row2Trigger);
      expect(host.querySelector('[data-testid="current-weather-hero"]')).toBe(heroBefore);
      expect(row2Trigger.getAttribute('aria-expanded')).toBe('true');
      expect(row2Details.hidden).toBe(false);

      row2Trigger.click();
      expect(document.activeElement).toBe(row2Trigger);
      expect(row2Trigger.getAttribute('aria-expanded')).toBe('false');
      expect(row2Details.hidden).toBe(true);

      panel.destroy();
    });

    it('links daily triggers to details via aria-controls, sanitizes/falls back IDs, and exposes labeled daily and hourly text', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const state = createInitialState({ hash: '' });
      const forecast = makeForecastFixture();
      // Test missing date string fallback and sanitization
      forecast.daily.time[5] = '2026/12/28 special';
      forecast.daily.time[6] = '';
      state.forecast = forecast;
      state.airQuality = makeAirQualityFixture();
      panel.update(state);

      // Hourly strip focusability & visible wind + sr-only condition without title attribute
      const stripEl = /** @type {HTMLElement} */ (host.querySelector('.hourly-strip'));
      expect(stripEl.getAttribute('tabindex')).toBe('0');

      const winKeySpy = vi.fn();
      window.addEventListener('keydown', winKeySpy);
      const rightEvt = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
      const leftEvt = new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true, cancelable: true });
      stripEl.dispatchEvent(rightEvt);
      stripEl.dispatchEvent(leftEvt);
      window.removeEventListener('keydown', winKeySpy);
      expect(winKeySpy).not.toHaveBeenCalled();
      expect(rightEvt.defaultPrevented).toBe(false);
      expect(leftEvt.defaultPrevented).toBe(false);
      const slots = Array.from(stripEl.querySelectorAll('.hourly-slot'));
      expect(slots).toHaveLength(24);
      for (const slot of slots) {
        expect(slot.hasAttribute('title')).toBe(false);
        const windEl = slot.querySelector('.hourly-wind');
        expect(windEl).not.toBeNull();
        expect(windEl?.textContent).toContain('12 mph S');
        expect(slot.querySelector('.sr-only')?.textContent?.trim().length).toBeGreaterThan(0);
      }

      // Daily rows: aria-controls -> matching .daily-row-details id, plus labeled text
      const dailyRows = Array.from(host.querySelectorAll('[data-testid="daily-forecast-row"]'));
      expect(dailyRows).toHaveLength(7);

      const seenIds = new Set();
      for (const row of dailyRows) {
        const trigger = /** @type {HTMLButtonElement} */ (row.querySelector('.daily-row-trigger'));
        const details = /** @type {HTMLElement} */ (row.querySelector('.daily-row-details'));
        const controlsId = trigger.getAttribute('aria-controls');
        expect(controlsId).toBeTruthy();
        expect(details.id).toBe(controlsId);
        expect(host.querySelector(`#${controlsId}`)).toBe(details);
        expect(seenIds.has(controlsId)).toBe(false);
        seenIds.add(controlsId);

        expect(trigger.textContent).toContain('Low ');
        expect(trigger.textContent).toContain('High ');
      }

      expect(dailyRows[0].querySelector('.daily-row-details')?.id).toBe('daily-details-2026-12-23');
      expect(dailyRows[5].querySelector('.daily-row-details')?.id).toBe('daily-details-2026-12-28-special');
      expect(dailyRows[6].querySelector('.daily-row-details')?.id).toBe('daily-details-6');

      // Row 1 has 80% precip chance -> labeled precipitation text + condition label
      const row1TriggerText = dailyRows[1].querySelector('.daily-row-trigger')?.textContent ?? '';
      expect(row1TriggerText).toContain('Precipitation 80%');
      expect(row1TriggerText).toContain('Moderate rain');
      expect(row1TriggerText).toContain('Low ');
      expect(row1TriggerText).toContain('High ');

      panel.destroy();
    });

    it('restores keyboard focus deterministically across external full re-renders and guards missing targets', () => {
      const host = document.createElement('div');
      document.body.appendChild(host);
      const panel = createWeatherPanel(host, {
        onToggleFavorite: vi.fn(),
        onFocusRadarSite: vi.fn()
      });

      const baseStation = {
        station: {
          id: 'KTLX',
          name: 'Oklahoma City',
          state: 'OK',
          county: 'Oklahoma',
          lat: 35.3331,
          lon: -97.2778,
          elevM: 370,
          type: /** @type {const} */ ('WSR-88D'),
          region: /** @type {const} */ ('CONUS')
        },
        distanceKm: 26.2,
        bearingDeg: 125,
        cardinal: 'SE'
      };

      let state = {
        ...createInitialState({ hash: '' }),
        forecast: makeForecastFixture(),
        airQuality: makeAirQualityFixture(),
        nearestStation: baseStation
      };
      panel.update(state);

      // Focus a daily row trigger and trigger an external full re-render (units change)
      const row1Trigger = /** @type {HTMLButtonElement} */ (
        host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-trigger')
      );
      row1Trigger.focus();
      expect(document.activeElement).toBe(row1Trigger);

      state = { ...state, units: 'metric' };
      panel.update(state);

      const rebuiltRow1Trigger = host.querySelectorAll('[data-testid="daily-forecast-row"]')[1].querySelector('.daily-row-trigger');
      expect(rebuiltRow1Trigger).not.toBe(row1Trigger);
      expect(document.activeElement).toBe(rebuiltRow1Trigger);

      // Focus nearest-radar-link, then remove nearestStation -> should not throw
      const radarBtn = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="nearest-radar-link"]'));
      radarBtn.focus();
      expect(document.activeElement).toBe(radarBtn);

      state = { ...state, nearestStation: null };
      expect(() => panel.update(state)).not.toThrow();
      expect(host.querySelector('[data-testid="nearest-radar-link"]')).toBeNull();

      panel.destroy();
    });
  });

  describe('createSearchHeader', () => {
    it('guards <2 chars, debounces 250ms search, supports keyboard selection, favorites dropdown, and unit/theme toggles', async () => {
      vi.useFakeTimers();
      const host = document.createElement('header');
      document.body.appendChild(host);

      const searchLocationsFn = vi.fn(async () => [
        { name: 'Miami', admin1: 'Florida', country: 'United States', countryCode: 'US', lat: 25.7617, lon: -80.1918 }
      ]);
      const fetchBatchWeatherFn = vi.fn(async () => [
        { temperatureC: 25, weatherCode: 0, isDay: true }
      ]);
      const onSelectLocation = vi.fn();
      const onChangeUnits = vi.fn();
      const onToggleTheme = vi.fn();
      const onRemoveFavorite = vi.fn();

      const header = createSearchHeader(host, {
        onSelectLocation,
        onRequestGeolocation: vi.fn(),
        onChangeUnits,
        onToggleTheme,
        onRemoveFavorite,
        searchLocationsFn,
        fetchBatchWeatherFn
      });

      const state = createInitialState({ hash: '' });
      state.favorites = [
        { name: 'Seattle', admin1: 'Washington', countryCode: 'US', lat: 47.6062, lon: -122.3321 }
      ];
      header.update(state);

      const input = /** @type {HTMLInputElement} */ (host.querySelector('[data-testid="location-search-input"]'));
      input.focus();
      input.value = 'M';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(300);
      expect(searchLocationsFn).not.toHaveBeenCalled();

      input.value = 'Miami';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(250);
      await vi.runAllTimersAsync();

      expect(searchLocationsFn).toHaveBeenCalledTimes(1);
      const options = host.querySelectorAll('[data-testid="location-search-option"]');
      expect(options).toHaveLength(1);
      expect(options[0].textContent).toContain('Miami');

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      expect(input.getAttribute('aria-activedescendant')).toBe('search-opt-0');
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      expect(onSelectLocation).toHaveBeenCalledWith(expect.objectContaining({ name: 'Miami' }));

      // Escape closes listbox
      input.blur();
      input.focus();
      expect(/** @type {HTMLElement} */ (host.querySelector('[data-testid="location-search-results"]')).hidden).toBe(false);
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      expect(/** @type {HTMLElement} */ (host.querySelector('[data-testid="location-search-results"]')).hidden).toBe(true);

      // Favorites dropdown & batch weather
      const favBtn = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="favorites-dropdown-btn"]'));
      favBtn.click();
      await Promise.resolve();
      await Promise.resolve();
      expect(fetchBatchWeatherFn).toHaveBeenCalledTimes(1);
      const chip = host.querySelector('[data-testid="saved-city-chip"]');
      expect(chip?.textContent).toContain('Seattle');
      expect(chip?.textContent).toContain('77°');

      // Unit & theme toggles
      /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="unit-toggle-metric"]')).click();
      expect(onChangeUnits).toHaveBeenCalledWith('metric');
      /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="theme-toggle-btn"]')).click();
      expect(onToggleTheme).toHaveBeenCalledWith('light');

      header.destroy();
    });

    it('blurs search input upon Enter or click selection and cancels pending debounced searches', async () => {
      vi.useFakeTimers();
      const host = document.createElement('header');
      document.body.appendChild(host);

      const searchLocationsFn = vi.fn(async () => [
        { name: 'Chicago', admin1: 'Illinois', country: 'United States', countryCode: 'US', lat: 41.8781, lon: -87.6298 }
      ]);
      const onSelectLocation = vi.fn();

      const header = createSearchHeader(host, {
        onSelectLocation,
        onRequestGeolocation: vi.fn(),
        onChangeUnits: vi.fn(),
        onToggleTheme: vi.fn(),
        onRemoveFavorite: vi.fn(),
        searchLocationsFn,
        fetchBatchWeatherFn: vi.fn(async () => [])
      });

      header.update(createInitialState({ hash: '' }));

      const input = /** @type {HTMLInputElement} */ (host.querySelector('[data-testid="location-search-input"]'));
      const listbox = /** @type {HTMLElement} */ (host.querySelector('[data-testid="location-search-results"]'));

      // 1. Enter selection blurs search input so global shortcuts (e.g. 'u', 'Space') work immediately
      input.focus();
      expect(document.activeElement).toBe(input);

      input.value = 'Chicago';
      input.dispatchEvent(new Event('input', { bubbles: true }));
      vi.advanceTimersByTime(250);
      await vi.runAllTimersAsync();

      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      expect(onSelectLocation).toHaveBeenCalledTimes(1);
      expect(onSelectLocation).toHaveBeenLastCalledWith(expect.objectContaining({ name: 'Chicago' }));
      expect(document.activeElement).not.toBe(input);
      expect(listbox.hidden).toBe(true);
      expect(input.value).toBe('');

      // 2. Clicking a suggestion option also blurs search input and closes listbox
      input.focus();
      expect(document.activeElement).toBe(input);
      const firstPopular = /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="location-search-option"]'));
      firstPopular.click();

      expect(onSelectLocation).toHaveBeenCalledTimes(2);
      expect(document.activeElement).not.toBe(input);
      expect(listbox.hidden).toBe(true);
      expect(input.value).toBe('');

      // Verify no extra debounced searches fired after selection
      vi.advanceTimersByTime(500);
      await vi.runAllTimersAsync();
      expect(searchLocationsFn).toHaveBeenCalledTimes(1);

      header.destroy();
    });
  });

  describe('createStatusBannerController', () => {
    it('renders weather, radar, and offline banners independently and triggers retry callbacks', () => {
      const bannerHost = document.createElement('div');
      const radarHost = document.createElement('div');
      const weatherHost = document.createElement('div');
      document.body.append(bannerHost, radarHost, weatherHost);

      const onRetryWeather = vi.fn();
      const onRetryRadar = vi.fn();
      const onSwitchNearestRadar = vi.fn();

      const ctrl = createStatusBannerController(
        { bannerHostEl: bannerHost, radarStatusHostEl: radarHost, weatherContainerEl: weatherHost },
        { onRetryWeather, onRetryRadar, onSwitchNearestRadar }
      );

      const state = createInitialState({ hash: '' });
      state.isOffline = true;
      state.forecastError = 'Timeout';
      state.radarError = 'S3 503';

      ctrl.update(state);

      expect(bannerHost.querySelector('[data-testid="offline-banner"]')).not.toBeNull();
      const wxBanner = bannerHost.querySelector('[data-testid="weather-error-banner"]');
      expect(wxBanner?.textContent).toContain('Timeout');
      /** @type {HTMLButtonElement} */ (wxBanner?.querySelector('button')).click();
      expect(onRetryWeather).toHaveBeenCalledTimes(1);

      const radBanner = radarHost.querySelector('[data-testid="radar-error-banner"]');
      expect(radBanner?.textContent).toContain('S3 503');
      const radButtons = radBanner?.querySelectorAll('button');
      radButtons?.[0].click();
      radButtons?.[1].click();
      expect(onRetryRadar).toHaveBeenCalledTimes(1);
      expect(onSwitchNearestRadar).toHaveBeenCalledTimes(1);

      // When both forecastError and geolocationError exist, weather-error-banner appears only once
      state.geolocationError = 'Location permission denied';
      ctrl.update(state);
      expect(bannerHost.querySelectorAll('[data-testid="weather-error-banner"]')).toHaveLength(1);

      // When forecastError is cleared, geolocationError surfaces as weather-error-banner
      state.forecastError = null;
      ctrl.update(state);
      const geoBanner = bannerHost.querySelector('[data-testid="weather-error-banner"]');
      expect(geoBanner).not.toBeNull();
      expect(geoBanner?.textContent).toContain('Location permission denied');

      ctrl.destroy();
    });
  });
});
