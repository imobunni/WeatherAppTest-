import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  clearGeocodingCache,
  getBrowserGeolocation,
  searchLocations
} from '../../src/api/geocoding.js';

describe('src/api/geocoding.js', () => {
  beforeEach(() => {
    clearGeocodingCache();
  });

  describe('searchLocations', () => {
    it('guards queries shorter than 2 trimmed characters with zero network calls', async () => {
      const fetchMock = vi.fn();
      expect(await searchLocations('', { fetchImpl: fetchMock })).toEqual([]);
      expect(await searchLocations('   ', { fetchImpl: fetchMock })).toEqual([]);
      expect(await searchLocations(' a ', { fetchImpl: fetchMock })).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('handles omitted results key gracefully and normalizes GeoNames items', async () => {
      const emptyMock = vi.fn(async () => new Response(JSON.stringify({ generationtime_ms: 0.2 }), { status: 200 }));
      expect(await searchLocations('Atlantis', { fetchImpl: emptyMock })).toEqual([]);

      const hitMock = vi.fn(async () =>
        new Response(JSON.stringify({
          results: [
            {
              id: 4544349,
              name: 'Oklahoma City',
              latitude: 35.46756,
              longitude: -97.51643,
              elevation: 365,
              feature_code: 'PPLA',
              country_code: 'US',
              admin1: 'Oklahoma',
              country: 'United States',
              timezone: 'America/Chicago',
              population: 681054
            },
            { name: '', latitude: 0, longitude: 0 }
          ]
        }), { status: 200 })
      );

      const results = await searchLocations('Oklahoma City', { fetchImpl: hitMock, count: 5 });
      expect(results).toEqual([
        {
          id: 4544349,
          name: 'Oklahoma City',
          lat: 35.46756,
          lon: -97.51643,
          elevation: 365,
          featureCode: 'PPLA',
          countryCode: 'US',
          admin1: 'Oklahoma',
          country: 'United States',
          timezone: 'America/Chicago',
          population: 681054
        }
      ]);
    });

    it('automatically retries "City ST" as "City, ST" only when initial search has 0 results', async () => {
      const fetchMock = vi.fn(async (url) => {
        if (url.includes('Oklahoma%20City%20OK')) {
          return new Response(JSON.stringify({ generationtime_ms: 0.1 }), { status: 200 });
        }
        if (url.includes('Oklahoma%20City%2C%20OK')) {
          return new Response(JSON.stringify({
            results: [
              { name: 'Oklahoma City', latitude: 35.4676, longitude: -97.5164, admin1: 'Oklahoma', country_code: 'US' }
            ]
          }), { status: 200 });
        }
        throw new Error(`Unexpected URL: ${url}`);
      });

      const res = await searchLocations('Oklahoma City OK', { fetchImpl: fetchMock });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(res).toHaveLength(1);
      expect(res[0].name).toBe('Oklahoma City');

      // Session cache hit on repeated query (even with different case/whitespace)
      const cached = await searchLocations('  oklahoma city ok ', { fetchImpl: fetchMock });
      expect(fetchMock).toHaveBeenCalledTimes(2);
      expect(cached).toHaveLength(1);

      clearGeocodingCache();
      await searchLocations('Oklahoma City OK', { fetchImpl: fetchMock });
      expect(fetchMock).toHaveBeenCalledTimes(4);
    });

    it('does NOT issue a double-comma retry when query already contains a comma', async () => {
      /** @type {string[]} */
      const urls = [];
      const emptyMock = vi.fn(async (url) => {
        urls.push(String(url));
        return new Response(JSON.stringify({ generationtime_ms: 0.1 }), { status: 200 });
      });

      const res = await searchLocations('Oklahoma City, OK', { fetchImpl: emptyMock });
      expect(res).toEqual([]);
      expect(emptyMock).toHaveBeenCalledTimes(1);
      expect(urls[0]).not.toContain('%2C%2C');

      const res2 = await searchLocations('St. Louis, MO', { fetchImpl: emptyMock });
      expect(res2).toEqual([]);
      expect(emptyMock).toHaveBeenCalledTimes(2);
      expect(urls[1]).not.toContain('%2C%2C');

      // Space-separated "City ST" still retries once as "City, ST"
      const retryUrls = [];
      const retryMock = vi.fn(async (url) => {
        retryUrls.push(String(url));
        if (String(url).includes('Oklahoma%20City%20OK')) {
          return new Response(JSON.stringify({ generationtime_ms: 0.1 }), { status: 200 });
        }
        return new Response(JSON.stringify({
          results: [{ name: 'Oklahoma City', latitude: 35.4676, longitude: -97.5164, admin1: 'Oklahoma', country_code: 'US' }]
        }), { status: 200 });
      });

      const retried = await searchLocations('Oklahoma City OK', { fetchImpl: retryMock });
      expect(retryMock).toHaveBeenCalledTimes(2);
      expect(retryUrls[1]).toContain('Oklahoma%20City%2C%20OK');
      expect(retryUrls[1]).not.toContain('%2C%2C');
      expect(retried).toHaveLength(1);
    });

    it('handles AbortController and HTTP/network errors without caching failures', async () => {
      const ac = new AbortController();
      ac.abort();
      const fetchMock = vi.fn();
      await expect(searchLocations('Norman', { signal: ac.signal, fetchImpl: fetchMock }))
        .rejects.toMatchObject({ name: 'AbortError', code: 'ABORTED' });

      const errMock = vi.fn(async () => new Response(JSON.stringify({ error: true, reason: 'Rate limit' }), { status: 429 }));
      await expect(searchLocations('Norman', { fetchImpl: errMock }))
        .rejects.toMatchObject({ code: 'HTTP_ERROR', status: 429 });
    });
  });

  describe('getBrowserGeolocation', () => {
    it('resolves coordinates on success', async () => {
      const geo = /** @type {Geolocation} */ ({
        getCurrentPosition(success) {
          success(/** @type {GeolocationPosition} */ ({
            coords: { latitude: 35.4676, longitude: -97.5164, accuracy: 25 }
          }));
        },
        watchPosition: () => 0,
        clearWatch: () => {}
      });

      const coords = await getBrowserGeolocation({ geolocation: geo });
      expect(coords).toEqual({ lat: 35.4676, lon: -97.5164, accuracyM: 25 });
    });

    it('maps missing geolocation and error codes 1, 2, 3 cleanly', async () => {
      await expect(getBrowserGeolocation({ geolocation: /** @type {any} */ (null) }))
        .rejects.toMatchObject({ code: 'GEOLOCATION_UNSUPPORTED' });

      const makeErrGeo = (code) => /** @type {Geolocation} */ ({
        getCurrentPosition(_ok, fail) {
          fail(/** @type {GeolocationPositionError} */ ({ code, message: 'err', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }));
        },
        watchPosition: () => 0,
        clearWatch: () => {}
      });

      await expect(getBrowserGeolocation({ geolocation: makeErrGeo(1) }))
        .rejects.toMatchObject({ code: 'GEOLOCATION_DENIED' });
      await expect(getBrowserGeolocation({ geolocation: makeErrGeo(2) }))
        .rejects.toMatchObject({ code: 'GEOLOCATION_UNAVAILABLE' });
      await expect(getBrowserGeolocation({ geolocation: makeErrGeo(3) }))
        .rejects.toMatchObject({ code: 'GEOLOCATION_TIMEOUT' });
    });
  });
});
