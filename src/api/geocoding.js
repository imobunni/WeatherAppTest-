/**
 * @import { GeolocationCoords, WeatherLocation } from '../state/types.js'
 */

import { OpenMeteoError, fetchOpenMeteoJson } from './openMeteo.js';

/** @type {Map<string, WeatherLocation[]>} */
const geocodingCache = new Map();

const CITY_STATE_RE = /^([^,]+?)\s+([A-Za-z]{2})$/;

/**
 * Normalize raw Open-Meteo geocoding item into WeatherLocation.
 * @param {unknown} item
 * @returns {WeatherLocation | null}
 */
function normalizeGeoItem(item) {
  if (!item || typeof item !== 'object' || Array.isArray(item)) {
    return null;
  }
  const obj = /** @type {Record<string, unknown>} */ (item);
  if (typeof obj.name !== 'string' || !obj.name.trim()) {
    return null;
  }
  if (typeof obj.latitude !== 'number' || !Number.isFinite(obj.latitude) ||
      typeof obj.longitude !== 'number' || !Number.isFinite(obj.longitude)) {
    return null;
  }

  /** @type {WeatherLocation} */
  const loc = {
    name: obj.name.trim(),
    lat: obj.latitude,
    lon: obj.longitude
  };
  if (typeof obj.admin1 === 'string' && obj.admin1.trim()) loc.admin1 = obj.admin1.trim();
  if (typeof obj.country === 'string' && obj.country.trim()) loc.country = obj.country.trim();
  if (typeof obj.country_code === 'string' && obj.country_code.trim()) loc.countryCode = obj.country_code.trim();
  if (typeof obj.timezone === 'string' && obj.timezone.trim()) loc.timezone = obj.timezone.trim();
  if (typeof obj.elevation === 'number' && Number.isFinite(obj.elevation)) loc.elevation = obj.elevation;
  if (typeof obj.feature_code === 'string' && obj.feature_code.trim()) loc.featureCode = obj.feature_code.trim();
  if (typeof obj.id === 'number' && Number.isFinite(obj.id)) loc.id = obj.id;
  if (typeof obj.population === 'number' && Number.isFinite(obj.population)) loc.population = obj.population;

  return loc;
}

/**
 * Search locations via Open-Meteo Geocoding API with `< 2` char guard,
 * `data.results ?? []` guard, `"City ST"` -> `"City, ST"` auto-comma retry,
 * and session caching.
 * @param {string} query
 * @param {{ signal?: AbortSignal, count?: number, language?: string, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<WeatherLocation[]>}
 */
export async function searchLocations(query, options = {}) {
  const { signal, count = 8, language = 'en', fetchImpl } = options;

  if (signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: signal.reason });
  }

  if (typeof query !== 'string') {
    return [];
  }
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    return [];
  }

  const clampedCount = Math.max(1, Math.min(100, Math.trunc(Number.isFinite(count) ? count : 8)));
  const lang = typeof language === 'string' && language.trim() ? language.trim() : 'en';
  const cacheKey = `${trimmed.toLowerCase()}|${clampedCount}|${lang}`;

  const cached = geocodingCache.get(cacheKey);
  if (cached) {
    return cached.slice();
  }

  const buildUrl = (/** @type {string} */ q) =>
    `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(q)}` +
    `&count=${clampedCount}&language=${encodeURIComponent(lang)}&format=json`;

  const data = await fetchOpenMeteoJson(buildUrl(trimmed), { signal, fetchImpl });
  let rawResults = Array.isArray(data?.results) ? data.results : [];

  if (rawResults.length === 0 && !trimmed.includes(',')) {
    const match = CITY_STATE_RE.exec(trimmed);
    if (match && match[1].trim().length >= 2) {
      const retryQuery = `${match[1].trim()}, ${match[2].toUpperCase()}`;
      const retryData = await fetchOpenMeteoJson(buildUrl(retryQuery), { signal, fetchImpl });
      rawResults = Array.isArray(retryData?.results) ? retryData.results : [];
    }
  }

  /** @type {WeatherLocation[]} */
  const normalized = [];
  for (let i = 0; i < rawResults.length; i++) {
    const loc = normalizeGeoItem(rawResults[i]);
    if (loc) {
      normalized.push(loc);
    }
  }

  geocodingCache.set(cacheKey, normalized);
  return normalized.slice();
}

/**
 * Clear session geocoding cache.
 */
export function clearGeocodingCache() {
  geocodingCache.clear();
}

/**
 * Request current coordinates from browser Geolocation API with normalized error codes.
 * @param {{ timeoutMs?: number, maximumAgeMs?: number, enableHighAccuracy?: boolean, geolocation?: Geolocation }} [options]
 * @returns {Promise<GeolocationCoords>}
 */
export function getBrowserGeolocation(options = {}) {
  const {
    timeoutMs = 10_000,
    maximumAgeMs = 300_000,
    enableHighAccuracy = false,
    geolocation = globalThis.navigator?.geolocation
  } = options;

  if (!geolocation || typeof geolocation.getCurrentPosition !== 'function') {
    return Promise.reject(
      new OpenMeteoError('Browser geolocation is not supported', { code: 'GEOLOCATION_UNSUPPORTED' })
    );
  }

  return new Promise((resolve, reject) => {
    geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
          accuracyM: pos.coords.accuracy
        });
      },
      (err) => {
        if (err && err.code === 1) {
          reject(new OpenMeteoError(
            'Location permission denied — search any city or click a radar site.',
            { code: 'GEOLOCATION_DENIED', cause: err }
          ));
          return;
        }
        if (err && err.code === 3) {
          reject(new OpenMeteoError(
            'Location request timed out.',
            { code: 'GEOLOCATION_TIMEOUT', cause: err }
          ));
          return;
        }
        reject(new OpenMeteoError(
          'Unable to determine current location.',
          { code: 'GEOLOCATION_UNAVAILABLE', cause: err }
        ));
      },
      {
        timeout: timeoutMs,
        maximumAge: maximumAgeMs,
        enableHighAccuracy
      }
    );
  });
}
