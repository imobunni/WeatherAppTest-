/**
 * @import {
 *   AppState,
 *   BasemapStyle,
 *   HashState,
 *   PersistedPrefs,
 *   RadarProduct,
 *   ThemeMode,
 *   UnitSystem,
 *   WeatherLocation
 * } from './types.js'
 */

export const PREFS_STORAGE_KEY = 'atmos_weather_prefs_v1';
export const DEFAULT_SITE_ID = 'KTLX';

/** @type {Readonly<WeatherLocation>} */
export const DEFAULT_LOCATION = Object.freeze({
  name: 'Oklahoma City',
  admin1: 'Oklahoma',
  country: 'United States',
  countryCode: 'US',
  lat: 35.4676,
  lon: -97.5164,
  timezone: 'America/Chicago'
});

/** @type {Readonly<PersistedPrefs>} */
export const DEFAULT_PREFS = Object.freeze({
  units: 'imperial',
  theme: 'dark',
  basemap: 'dark',
  opacity: 0.8,
  rangeRings: true,
  autoSync: false,
  clearAir: false,
  favorites: /** @type {WeatherLocation[]} */ (/** @type {unknown} */ (Object.freeze([]))),
  lastLocation: null
});

const VALID_UNITS = new Set(['imperial', 'metric']);
const VALID_THEMES = new Set(['dark', 'light']);
const VALID_BASEMAPS = new Set(['dark', 'light', 'satellite']);
const VALID_PRODUCTS = new Set(['REF', 'VEL', 'RHO', 'ZDR']);
const ICAO_RE = /^[A-Z0-9]{4}$/;
const MAX_FAVORITES = 25;

/**
 * Create a reactive pub/sub store with shallow equality short-circuiting.
 * @template {Record<string, any>} T
 * @param {T} initialState
 */
export function createStore(initialState) {
  /** @type {T} */
  let state = { ...initialState };
  /** @type {Set<(nextState: T, prevState: T) => void>} */
  const listeners = new Set();

  /**
   * @returns {T}
   */
  function getState() {
    return state;
  }

  /**
   * @param {Partial<T> | ((prev: T) => Partial<T>)} partialOrFn
   */
  function setState(partialOrFn) {
    const patch = typeof partialOrFn === 'function' ? partialOrFn(state) : partialOrFn;
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
      return;
    }

    const keys = Object.keys(patch);
    let changed = false;
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (!Object.hasOwn(state, k) || !Object.is(state[k], patch[k])) {
        changed = true;
        break;
      }
    }
    if (!changed) {
      return;
    }

    const prevState = state;
    state = { ...state, ...patch };

    const snapshot = Array.from(listeners);
    for (let i = 0; i < snapshot.length; i++) {
      const fn = snapshot[i];
      if (listeners.has(fn)) {
        fn(state, prevState);
      }
    }
  }

  /**
   * @param {(nextState: T, prevState: T) => void} listener
   * @returns {() => void}
   */
  function subscribe(listener) {
    if (typeof listener !== 'function') {
      throw new TypeError('Store listener must be a function');
    }
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  }

  return {
    getState,
    setState,
    subscribe
  };
}

/**
 * Safely resolve localStorage or injected Storage-like object.
 * @param {Pick<Storage, 'getItem' | 'setItem'> | null | undefined} [storage]
 * @returns {Pick<Storage, 'getItem' | 'setItem'> | null}
 */
function resolveStorage(storage) {
  if (storage !== undefined) {
    return storage ?? null;
  }
  try {
    if (typeof globalThis !== 'undefined' && 'localStorage' in globalThis && globalThis.localStorage) {
      return globalThis.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Validate and normalize a location object.
 * @param {unknown} raw
 * @returns {WeatherLocation | null}
 */
function sanitizeLocation(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (raw);
  if (typeof obj.name !== 'string') {
    return null;
  }
  const name = obj.name.trim();
  if (!name) {
    return null;
  }
  if (typeof obj.lat !== 'number' || !Number.isFinite(obj.lat) || obj.lat < -90 || obj.lat > 90) {
    return null;
  }
  if (typeof obj.lon !== 'number' || !Number.isFinite(obj.lon) || obj.lon < -180 || obj.lon > 180) {
    return null;
  }

  /** @type {WeatherLocation} */
  const loc = {
    name: name.slice(0, 120),
    lat: obj.lat,
    lon: obj.lon
  };
  if (typeof obj.admin1 === 'string' && obj.admin1.trim()) loc.admin1 = obj.admin1.trim();
  if (typeof obj.country === 'string' && obj.country.trim()) loc.country = obj.country.trim();
  if (typeof obj.countryCode === 'string' && obj.countryCode.trim()) loc.countryCode = obj.countryCode.trim();
  if (typeof obj.timezone === 'string' && obj.timezone.trim()) loc.timezone = obj.timezone.trim();
  if (typeof obj.elevation === 'number' && Number.isFinite(obj.elevation)) loc.elevation = obj.elevation;
  if (typeof obj.featureCode === 'string' && obj.featureCode.trim()) loc.featureCode = obj.featureCode.trim();
  if (typeof obj.id === 'number' && Number.isFinite(obj.id)) loc.id = obj.id;
  if (typeof obj.population === 'number' && Number.isFinite(obj.population)) loc.population = obj.population;

  return loc;
}

/**
 * Sanitize raw persisted preferences object.
 * @param {unknown} raw
 * @returns {PersistedPrefs}
 */
function sanitizePrefs(raw) {
  /** @type {PersistedPrefs} */
  const clean = {
    units: DEFAULT_PREFS.units,
    theme: DEFAULT_PREFS.theme,
    basemap: DEFAULT_PREFS.basemap,
    opacity: DEFAULT_PREFS.opacity,
    rangeRings: DEFAULT_PREFS.rangeRings,
    autoSync: DEFAULT_PREFS.autoSync,
    clearAir: DEFAULT_PREFS.clearAir,
    favorites: [],
    lastLocation: null
  };

  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return clean;
  }

  const obj = /** @type {Record<string, unknown>} */ (raw);
  if (typeof obj.units === 'string' && VALID_UNITS.has(obj.units)) {
    clean.units = /** @type {UnitSystem} */ (obj.units);
  }
  if (typeof obj.theme === 'string' && VALID_THEMES.has(obj.theme)) {
    clean.theme = /** @type {ThemeMode} */ (obj.theme);
  }
  if (typeof obj.basemap === 'string' && VALID_BASEMAPS.has(obj.basemap)) {
    clean.basemap = /** @type {BasemapStyle} */ (obj.basemap);
  }
  if (typeof obj.opacity === 'number' && Number.isFinite(obj.opacity) && obj.opacity >= 0 && obj.opacity <= 1) {
    clean.opacity = obj.opacity;
  }
  if (typeof obj.rangeRings === 'boolean') {
    clean.rangeRings = obj.rangeRings;
  }
  if (typeof obj.autoSync === 'boolean') {
    clean.autoSync = obj.autoSync;
  }
  if (typeof obj.clearAir === 'boolean') {
    clean.clearAir = obj.clearAir;
  }
  if (Array.isArray(obj.favorites)) {
    const seen = new Set();
    for (let i = 0; i < obj.favorites.length; i++) {
      if (clean.favorites.length >= MAX_FAVORITES) break;
      const loc = sanitizeLocation(obj.favorites[i]);
      if (!loc) continue;
      const dedupeKey = `${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      clean.favorites.push(loc);
    }
  }
  clean.lastLocation = sanitizeLocation(obj.lastLocation);

  return clean;
}

/**
 * Load and sanitize persisted preferences from storage. Never throws.
 * @param {Pick<Storage, 'getItem' | 'setItem'> | null} [storage]
 * @returns {PersistedPrefs}
 */
export function loadPersistedPrefs(storage) {
  const store = resolveStorage(storage);
  if (!store) {
    return sanitizePrefs(null);
  }
  try {
    const rawText = store.getItem(PREFS_STORAGE_KEY);
    if (!rawText) {
      return sanitizePrefs(null);
    }
    const parsed = JSON.parse(rawText);
    return sanitizePrefs(parsed);
  } catch {
    return sanitizePrefs(null);
  }
}

/**
 * Sanitize and save preferences to storage. Never throws.
 * @param {Partial<PersistedPrefs>} prefs
 * @param {Pick<Storage, 'getItem' | 'setItem'> | null} [storage]
 * @returns {boolean}
 */
export function savePersistedPrefs(prefs, storage) {
  const store = resolveStorage(storage);
  if (!store) {
    return false;
  }
  try {
    const clean = sanitizePrefs(prefs);
    store.setItem(PREFS_STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

/**
 * Safe URI component decoder that returns null on malformed sequences.
 * @param {string} value
 * @returns {string | null}
 */
function safeDecode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

/**
 * Parse URL hash fragment into validated HashState.
 * @param {string | null | undefined} hash
 * @returns {HashState}
 */
export function parseHashState(hash) {
  if (typeof hash !== 'string') {
    return {};
  }
  const stripped = hash.trim().replace(/^#/, '');
  if (!stripped) {
    return {};
  }

  /** @type {HashState} */
  const result = {};
  const segments = stripped.split('&');

  for (let i = 0; i < segments.length; i++) {
    const seg = segments[i];
    if (!seg) continue;
    const eqIdx = seg.indexOf('=');
    if (eqIdx === -1) continue;

    const key = safeDecode(seg.slice(0, eqIdx));
    const rawVal = safeDecode(seg.slice(eqIdx + 1));
    if (key === null || rawVal === null) continue;

    const trimmedVal = rawVal.trim();
    if (!trimmedVal) continue;

    switch (key) {
      case 'site': {
        const upper = trimmedVal.toUpperCase();
        if (ICAO_RE.test(upper)) {
          result.site = upper;
        }
        break;
      }
      case 'lat': {
        const n = Number(trimmedVal);
        if (Number.isFinite(n) && n >= -90 && n <= 90) {
          result.lat = n;
        }
        break;
      }
      case 'lon': {
        const n = Number(trimmedVal);
        if (Number.isFinite(n) && n >= -180 && n <= 180) {
          result.lon = n;
        }
        break;
      }
      case 'name': {
        result.name = trimmedVal.slice(0, 120);
        break;
      }
      case 'units': {
        const lower = trimmedVal.toLowerCase();
        if (VALID_UNITS.has(lower)) {
          result.units = /** @type {UnitSystem} */ (lower);
        }
        break;
      }
      case 'prod': {
        const upper = trimmedVal.toUpperCase();
        if (VALID_PRODUCTS.has(upper)) {
          result.prod = /** @type {RadarProduct} */ (upper);
        }
        break;
      }
      default:
        break;
    }
  }

  return result;
}

/**
 * Serialize HashState or AppState into a subpath-safe URL hash fragment.
 * @param {HashState | Partial<AppState> | null | undefined} state
 * @returns {string}
 */
export function serializeHashState(state) {
  if (!state || typeof state !== 'object') {
    return '';
  }

  const s = /** @type {HashState & Partial<AppState>} */ (state);
  const rawSite = s.site ?? s.radarSiteId;
  const rawLat = s.lat ?? s.location?.lat;
  const rawLon = s.lon ?? s.location?.lon;
  const rawName = s.name ?? s.location?.name;
  const rawUnits = s.units;
  const rawProd = s.prod ?? s.radarProduct;

  /** @type {string[]} */
  const parts = [];

  if (typeof rawSite === 'string') {
    const upperSite = rawSite.trim().toUpperCase();
    if (ICAO_RE.test(upperSite)) {
      parts.push(`site=${encodeURIComponent(upperSite)}`);
    }
  }

  if (typeof rawLat === 'number' && Number.isFinite(rawLat) && rawLat >= -90 && rawLat <= 90) {
    parts.push(`lat=${Number(rawLat.toFixed(4))}`);
  }

  if (typeof rawLon === 'number' && Number.isFinite(rawLon) && rawLon >= -180 && rawLon <= 180) {
    parts.push(`lon=${Number(rawLon.toFixed(4))}`);
  }

  if (typeof rawName === 'string' && rawName.trim()) {
    parts.push(`name=${encodeURIComponent(rawName.trim().slice(0, 120))}`);
  }

  if (typeof rawUnits === 'string' && VALID_UNITS.has(rawUnits)) {
    parts.push(`units=${rawUnits}`);
  }

  if (typeof rawProd === 'string') {
    const upperProd = rawProd.trim().toUpperCase();
    if (VALID_PRODUCTS.has(upperProd)) {
      parts.push(`prod=${upperProd}`);
    }
  }

  return parts.length > 0 ? `#${parts.join('&')}` : '';
}

/**
 * Build initial AppState from persisted prefs and URL hash state.
 * @param {{ prefs?: PersistedPrefs, hash?: string }} [options]
 * @returns {AppState}
 */
export function createInitialState(options = {}) {
  const prefs = options.prefs ? sanitizePrefs(options.prefs) : loadPersistedPrefs();
  const rawHash = options.hash !== undefined ? options.hash : (globalThis.location?.hash ?? '');
  const hashState = parseHashState(rawHash);

  /** @type {WeatherLocation} */
  let location;
  if (typeof hashState.lat === 'number' && typeof hashState.lon === 'number') {
    location = {
      name: hashState.name ?? 'Custom Location',
      lat: hashState.lat,
      lon: hashState.lon
    };
  } else if (prefs.lastLocation) {
    location = prefs.lastLocation;
  } else {
    location = { ...DEFAULT_LOCATION };
  }

  const radarSiteId = hashState.site ?? DEFAULT_SITE_ID;
  const units = hashState.units ?? prefs.units;
  const radarProduct = hashState.prod ?? 'REF';

  return {
    location,
    units,
    theme: prefs.theme,
    basemap: prefs.basemap,
    radarSiteId,
    radarProduct,
    radarElevationNumber: null,
    radarOpacity: prefs.opacity,
    rangeRings: prefs.rangeRings,
    clearAir: prefs.clearAir,
    autoSync: prefs.autoSync,
    autoRefresh: true,
    recentSiteIds: [radarSiteId],
    favorites: prefs.favorites.slice(),
    forecast: null,
    forecastLoading: false,
    forecastError: null,
    airQuality: null,
    airQualityLoading: false,
    airQualityError: null,
    radarLoading: false,
    radarError: null,
    isOffline: typeof globalThis.navigator !== 'undefined' && globalThis.navigator.onLine === false
  };
}
