import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/main.js';

const require = createRequire(import.meta.url);
require('../../vendor/leaflet/leaflet.js');
const RealLeaflet = /** @type {any} */ (window).L;

const STATIONS = [
  {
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
  {
    id: 'KDMX',
    name: 'Des Moines',
    state: 'IA',
    county: 'Polk',
    lat: 41.7311,
    lon: -93.7229,
    elevM: 299,
    type: 'WSR-88D',
    region: 'CONUS'
  },
  {
    id: 'KJAX',
    name: 'Jacksonville',
    state: 'FL',
    county: 'Duval',
    lat: 30.4847,
    lon: -81.7019,
    elevM: 10,
    type: 'WSR-88D',
    region: 'CONUS'
  },
  {
    id: 'KAMX',
    name: 'Miami',
    state: 'FL',
    county: 'Miami-Dade',
    lat: 25.6111,
    lon: -80.4128,
    elevM: 4,
    type: 'WSR-88D',
    region: 'CONUS'
  }
];

const MIAMI_LOCATION = {
  name: 'Miami',
  admin1: 'Florida',
  country: 'United States',
  countryCode: 'US',
  lat: 25.7617,
  lon: -80.1918,
  timezone: 'America/New_York'
};

function makeDeferred() {
  /** @type {(value: any) => void} */
  let resolve = () => {};
  /** @type {(reason?: any) => void} */
  let reject = () => {};
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeFakeForecast() {
  return {
    latitude: 35.4676,
    longitude: -97.5164,
    elevation: 365,
    timezone: 'America/Chicago',
    utcOffsetSeconds: -21600,
    pressureTrend3h: { deltaHpa: 0, direction: /** @type {const} */ ('steady') },
    fetchedAtMs: Date.now(),
    current: {
      time: '2026-12-24T12:00',
      interval: 900,
      temperatureC: 18,
      relativeHumidity: 52,
      apparentTemperatureC: 18,
      isDay: true,
      precipitationMm: 0,
      rainMm: 0,
      showersMm: 0,
      snowfallCm: 0,
      weatherCode: 1,
      cloudCover: 20,
      pressureMslHpa: 1018,
      surfacePressureHpa: 974,
      windSpeedKmh: 16,
      windDirectionDeg: 180,
      windGustsKmh: 24,
      dewPointC: 8,
      visibilityM: 16090,
      uvIndex: 4,
      precipitationProbability: 10
    },
    hourly: {
      time: ['2026-12-24T12:00', '2026-12-24T13:00'],
      temperatureC: [18, 19],
      apparentTemperatureC: [18, 19],
      relativeHumidity: [52, 50],
      dewPointC: [8, 8],
      precipitationProbability: [10, 15],
      precipitationMm: [0, 0],
      weatherCode: [1, 2],
      windSpeedKmh: [16, 18],
      windDirectionDeg: [180, 190],
      windGustsKmh: [24, 26],
      visibilityM: [16090, 16090],
      uvIndex: [4, 5],
      cloudCover: [20, 30],
      pressureMslHpa: [1018, 1019],
      isDay: [true, true]
    },
    daily: {
      time: ['2026-12-24'],
      weatherCode: [1],
      temperatureMaxC: [21],
      temperatureMinC: [9],
      apparentTemperatureMaxC: [21],
      apparentTemperatureMinC: [8],
      sunrise: ['2026-12-24T07:35'],
      sunset: ['2026-12-24T17:20'],
      daylightDurationS: [35100],
      precipitationSumMm: [0],
      precipitationProbabilityMax: [15],
      windSpeedMaxKmh: [20],
      windGustsMaxKmh: [28],
      uvIndexMax: [4]
    }
  };
}

function mountAppDom() {
  document.body.innerHTML = `
    <a class="skip-link" href="#main-content">Skip</a>
    <div id="app-shell" class="app-shell">
      <header id="app-header" class="top-bar"></header>
      <div id="global-banners" class="global-banners"></div>
      <main id="main-content" class="observatory-main">
        <section class="map-stage">
          <div id="radar-map-container" class="radar-map-container" data-testid="radar-map-container">
            <div id="radar-map-canvas" class="radar-map-canvas" style="width: 800px; height: 600px;"></div>
            <div id="radar-overlay-host" class="radar-overlay-host"></div>
          </div>
        </section>
        <aside id="weather-panel" class="weather-column"></aside>
      </main>
    </div>
  `;
  const canvas = /** @type {HTMLElement} */ (document.getElementById('radar-map-canvas'));
  Object.defineProperties(canvas, {
    clientWidth: { value: 800, configurable: true },
    clientHeight: { value: 600, configurable: true }
  });
}

function createBootApp(loadStationsPromise) {
  const listRecentScansFn = vi.fn().mockResolvedValue([]);
  const app = createApp({
    leaflet: RealLeaflet,
    workerBridge: /** @type {any} */ ({
      isUsingWorker: () => false,
      processScan: vi.fn(),
      cancelPending: vi.fn(),
      terminate: vi.fn(),
      destroy: vi.fn()
    }),
    loadStationsFn: vi.fn(() => loadStationsPromise),
    fetchLiveRadarStatusesFn: vi.fn().mockResolvedValue(new Map()),
    fetchWeatherForecastFn: vi.fn().mockResolvedValue(makeFakeForecast()),
    fetchAirQualityFn: vi.fn().mockResolvedValue(null),
    fetchBatchWeatherFn: vi.fn().mockResolvedValue([]),
    listRecentScansFn,
    fetchScanRangeFn: vi.fn()
  });
  return { app, listRecentScansFn };
}

describe('src/main.js explicit radar site intent during startup loading', () => {
  /** @type {Array<{ destroy: () => void }>} */
  const apps = [];

  beforeEach(() => {
    mountAppDom();
    window.localStorage.clear();
    window.location.hash = '';
  });

  afterEach(() => {
    while (apps.length > 0) {
      apps.pop()?.destroy();
    }
    document.body.innerHTML = '';
    window.location.hash = '';
    vi.restoreAllMocks();
  });

  it('preserves a mid-boot hashchange to #site=KJAX after deferred stations finish loading', async () => {
    const stationsDeferred = makeDeferred();
    const { app, listRecentScansFn } = createBootApp(stationsDeferred.promise);
    apps.push(app);

    window.location.hash = '#site=KJAX';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(app.store.getState().radarSiteId).toBe('KJAX');

    stationsDeferred.resolve(STATIONS);
    await app.stationsReady;

    expect(app.store.getState().radarSiteId).toBe('KJAX');
    expect(listRecentScansFn).toHaveBeenCalledWith('KJAX', expect.any(Object));
  });

  it('switches radarSiteId to KAMX when booting with #site=KDMX and calling selectLocation for Miami mid-boot', async () => {
    window.location.hash = '#site=KDMX';
    const stationsDeferred = makeDeferred();
    const { app, listRecentScansFn } = createBootApp(stationsDeferred.promise);
    apps.push(app);

    expect(app.store.getState().radarSiteId).toBe('KDMX');

    app.selectLocation(MIAMI_LOCATION);

    stationsDeferred.resolve(STATIONS);
    await app.stationsReady;

    expect(app.store.getState().location.name).toBe('Miami');
    expect(app.store.getState().radarSiteId).toBe('KAMX');
    expect(listRecentScansFn).toHaveBeenCalledWith('KAMX', expect.any(Object));
  });

  it('falls back to nearestStations[0] for an invalid mid-boot #site= value after stations load', async () => {
    const stationsDeferred = makeDeferred();
    const { app } = createBootApp(stationsDeferred.promise);
    apps.push(app);

    window.location.hash = '#site=ZZZZ';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(app.store.getState().radarSiteId).toBe('ZZZZ');

    stationsDeferred.resolve(STATIONS);
    await app.stationsReady;

    expect(app.store.getState().radarSiteId).toBe('KTLX');
  });

  it('keeps hasExplicitSite true when a mid-boot hashchange updates both coordinates and #site=', async () => {
    const stationsDeferred = makeDeferred();
    const { app } = createBootApp(stationsDeferred.promise);
    apps.push(app);

    window.location.hash = '#lat=25.7617&lon=-80.1918&name=Miami&site=KJAX';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(app.store.getState().radarSiteId).toBe('KJAX');

    stationsDeferred.resolve(STATIONS);
    await app.stationsReady;

    expect(app.store.getState().location.name).toBe('Miami');
    expect(app.store.getState().radarSiteId).toBe('KJAX');
  });

  it('clears explicit site intent when a mid-boot hashchange changes location without #site=', async () => {
    window.location.hash = '#site=KDMX';
    const stationsDeferred = makeDeferred();
    const { app } = createBootApp(stationsDeferred.promise);
    apps.push(app);

    window.location.hash = '#lat=25.7617&lon=-80.1918&name=Miami';
    window.dispatchEvent(new HashChangeEvent('hashchange'));

    stationsDeferred.resolve(STATIONS);
    await app.stationsReady;

    expect(app.store.getState().location.name).toBe('Miami');
    expect(app.store.getState().radarSiteId).toBe('KAMX');
  });
});
