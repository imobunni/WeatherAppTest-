import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/main.js';
import { DEFAULT_LOCATION, DEFAULT_PREFS, PREFS_STORAGE_KEY } from '../../src/state/store.js';

const require = createRequire(import.meta.url);
require('../../vendor/leaflet/leaflet.js');
const RealLeaflet = /** @type {any} */ (window).L;

const KTLX_STATION = {
  id: 'KTLX',
  name: 'Oklahoma City',
  state: 'OK',
  county: 'Oklahoma',
  lat: 35.3331,
  lon: -97.2778,
  elevM: 370,
  type: 'WSR-88D',
  region: 'CONUS'
};

function mountAppShell() {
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

/**
 * Build a minimal Window-like object for createApp unit tests with customizable
 * `localStorage` property descriptor.
 * @param {PropertyDescriptor | null} localStorageDescriptor
 * @returns {Window}
 */
function createMockWindow(localStorageDescriptor) {
  const mockWin = {
    location: window.location,
    history: window.history,
    navigator: window.navigator,
    addEventListener: window.addEventListener.bind(window),
    removeEventListener: window.removeEventListener.bind(window),
    requestAnimationFrame: window.requestAnimationFrame.bind(window)
  };
  if (localStorageDescriptor !== null) {
    Object.defineProperty(mockWin, 'localStorage', localStorageDescriptor);
  }
  return /** @type {Window} */ (/** @type {unknown} */ (mockWin));
}

/**
 * Create an in-memory Storage mock.
 * @param {Record<string, string>} [initial]
 */
function createMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  const storage = {
    get length() {
      return data.size;
    },
    clear: vi.fn(() => {
      data.clear();
    }),
    getItem: vi.fn((key) => data.get(String(key)) ?? null),
    key: vi.fn((index) => Array.from(data.keys())[index] ?? null),
    removeItem: vi.fn((key) => {
      data.delete(String(key));
    }),
    setItem: vi.fn((key, value) => {
      data.set(String(key), String(value));
    })
  };
  return { storage: /** @type {Storage} */ (/** @type {unknown} */ (storage)), data };
}

function createStubAppOptions() {
  return {
    leaflet: RealLeaflet,
    workerBridge: /** @type {any} */ ({
      processScan: vi.fn().mockResolvedValue({
        volumeKey: '',
        sweep: null,
        needsMoreBytes: false,
        availableElevations: [],
        availableProducts: ['REF'],
        resolvedElevationNumber: null,
        vcp: null
      }),
      clearCache: vi.fn(),
      cancelPending: vi.fn(),
      isUsingWorker: () => false,
      destroy: vi.fn()
    }),
    loadStationsFn: vi.fn().mockResolvedValue([KTLX_STATION]),
    fetchLiveRadarStatusesFn: vi.fn().mockResolvedValue(new Map()),
    fetchWeatherForecastFn: vi.fn().mockReturnValue(new Promise(() => {})),
    fetchAirQualityFn: vi.fn().mockReturnValue(new Promise(() => {})),
    fetchBatchWeatherFn: vi.fn().mockResolvedValue(new Map()),
    listRecentScansFn: vi.fn().mockResolvedValue([]),
    fetchScanRangeFn: vi.fn().mockResolvedValue(new Uint8Array(0))
  };
}

describe('src/main.js createApp storage resolution', () => {
  /** @type {Array<{ destroy: () => void }>} */
  const mountedApps = [];

  beforeEach(() => {
    mountAppShell();
    window.localStorage.clear();
    window.location.hash = '';
  });

  afterEach(() => {
    while (mountedApps.length > 0) {
      mountedApps.pop()?.destroy();
    }
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('mounts cleanly with default state when win.localStorage getter throws SecurityError', async () => {
    const blockedGetter = vi.fn(() => {
      throw new DOMException(
        "Failed to read the 'localStorage' property from 'Window': Access is denied for this document.",
        'SecurityError'
      );
    });
    const blockedWin = createMockWindow({
      configurable: true,
      get: blockedGetter
    });

    const app = createApp({
      ...createStubAppOptions(),
      window: blockedWin
    });
    mountedApps.push(app);
    await app.stationsReady;

    expect(blockedGetter).toHaveBeenCalledTimes(1);

    const state = app.store.getState();
    expect(state.units).toBe(DEFAULT_PREFS.units);
    expect(state.theme).toBe(DEFAULT_PREFS.theme);
    expect(state.basemap).toBe(DEFAULT_PREFS.basemap);
    expect(state.radarOpacity).toBe(DEFAULT_PREFS.opacity);
    expect(state.rangeRings).toBe(DEFAULT_PREFS.rangeRings);
    expect(state.autoSync).toBe(DEFAULT_PREFS.autoSync);
    expect(state.clearAir).toBe(DEFAULT_PREFS.clearAir);
    expect(state.favorites).toEqual(DEFAULT_PREFS.favorites);
    expect(state.location).toEqual(DEFAULT_LOCATION);

    expect(document.documentElement.getAttribute('data-theme')).toBe(DEFAULT_PREFS.theme);
    expect(document.getElementById('app-header')?.children.length).toBeGreaterThan(0);
    expect(document.getElementById('weather-panel')?.children.length).toBeGreaterThan(0);
    expect(document.getElementById('radar-overlay-host')?.children.length).toBeGreaterThan(0);

    // Updating persisted preferences continues to work safely without throwing
    expect(() => app.setUnits('metric')).not.toThrow();
    expect(() => app.setTheme('light')).not.toThrow();
    expect(app.store.getState().units).toBe('metric');
    expect(app.store.getState().theme).toBe('light');
  });

  it('loads and persists saved preferences when an explicit options.storage mock is injected', async () => {
    const savedPrefs = {
      units: 'metric',
      theme: 'light',
      basemap: 'satellite',
      opacity: 0.65,
      rangeRings: false,
      autoSync: true,
      clearAir: true,
      favorites: [
        { name: 'Miami', admin1: 'Florida', countryCode: 'US', lat: 25.7617, lon: -80.1918 }
      ],
      lastLocation: {
        name: 'Miami',
        admin1: 'Florida',
        countryCode: 'US',
        lat: 25.7617,
        lon: -80.1918
      }
    };
    const { storage, data } = createMemoryStorage({
      [PREFS_STORAGE_KEY]: JSON.stringify(savedPrefs)
    });

    const blockedGetter = vi.fn(() => {
      throw new DOMException('Access is denied', 'SecurityError');
    });
    const blockedWin = createMockWindow({
      configurable: true,
      get: blockedGetter
    });

    const app = createApp({
      ...createStubAppOptions(),
      window: blockedWin,
      storage
    });
    mountedApps.push(app);
    await app.stationsReady;

    // Explicit options.storage bypasses win.localStorage completely
    expect(blockedGetter).not.toHaveBeenCalled();

    const state = app.store.getState();
    expect(state.units).toBe('metric');
    expect(state.theme).toBe('light');
    expect(state.basemap).toBe('satellite');
    expect(state.radarOpacity).toBe(0.65);
    expect(state.rangeRings).toBe(false);
    expect(state.autoSync).toBe(true);
    expect(state.clearAir).toBe(true);
    expect(state.favorites).toEqual(savedPrefs.favorites);
    expect(state.location).toEqual(savedPrefs.lastLocation);
    expect(document.documentElement.getAttribute('data-theme')).toBe('light');

    app.setUnits('imperial');
    const persisted = JSON.parse(data.get(PREFS_STORAGE_KEY) ?? '{}');
    expect(persisted.units).toBe('imperial');
  });

  it('handles missing localStorage, null win.localStorage, and explicit null options.storage', async () => {
    const winWithoutStorage = createMockWindow(null);
    const appWithout = createApp({
      ...createStubAppOptions(),
      window: winWithoutStorage
    });
    mountedApps.push(appWithout);
    await appWithout.stationsReady;
    expect(appWithout.store.getState().units).toBe(DEFAULT_PREFS.units);
    appWithout.destroy();

    const winWithNullStorage = createMockWindow({
      configurable: true,
      value: null
    });
    const appNullWin = createApp({
      ...createStubAppOptions(),
      window: winWithNullStorage
    });
    mountedApps.push(appNullWin);
    await appNullWin.stationsReady;
    expect(appNullWin.store.getState().units).toBe(DEFAULT_PREFS.units);
    appNullWin.destroy();

    // Explicit options.storage: null disables persistence even when window.localStorage has data
    window.localStorage.setItem(
      PREFS_STORAGE_KEY,
      JSON.stringify({ units: 'metric', theme: 'light' })
    );
    const appExplicitNull = createApp({
      ...createStubAppOptions(),
      storage: null
    });
    mountedApps.push(appExplicitNull);
    await appExplicitNull.stationsReady;
    expect(appExplicitNull.store.getState().units).toBe(DEFAULT_PREFS.units);
    expect(appExplicitNull.store.getState().theme).toBe(DEFAULT_PREFS.theme);
  });
});
