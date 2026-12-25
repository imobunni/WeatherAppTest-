import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_LOCATION,
  DEFAULT_PREFS,
  DEFAULT_SITE_ID,
  PREFS_STORAGE_KEY,
  createInitialState,
  createStore,
  loadPersistedPrefs,
  parseHashState,
  savePersistedPrefs,
  serializeHashState
} from '../../src/state/store.js';

describe('src/state/store.js', () => {
  it('exposes canonical DEFAULT_LOCATION and DEFAULT_SITE_ID', () => {
    expect(DEFAULT_SITE_ID).toBe('KTLX');
    expect(DEFAULT_LOCATION).toMatchObject({
      name: 'Oklahoma City',
      countryCode: 'US',
      lat: 35.4676,
      lon: -97.5164,
      timezone: 'America/Chicago'
    });
  });

  describe('createStore', () => {
    it('merges partial updates and supports functional updaters', () => {
      const store = createStore({ count: 0, label: 'okc' });
      expect(store.getState()).toEqual({ count: 0, label: 'okc' });

      store.setState({ count: 2 });
      expect(store.getState()).toEqual({ count: 2, label: 'okc' });

      store.setState((prev) => ({ count: prev.count + 3 }));
      expect(store.getState()).toEqual({ count: 5, label: 'okc' });
    });

    it('short-circuits no-op patches and invalid patch values', () => {
      const store = createStore({ a: 1, b: Number.NaN });
      const listener = vi.fn();
      store.subscribe(listener);

      store.setState({ a: 1 });
      store.setState({ b: Number.NaN });
      // @ts-expect-error runtime guard check
      store.setState(null);
      // @ts-expect-error runtime guard check
      store.setState([1, 2]);
      expect(listener).not.toHaveBeenCalled();

      store.setState({ a: 2 });
      expect(listener).toHaveBeenCalledTimes(1);
      expect(listener).toHaveBeenCalledWith({ a: 2, b: Number.NaN }, { a: 1, b: Number.NaN });
    });

    it('handles unsubscribe safely including idempotency and mid-dispatch removal', () => {
      const store = createStore({ value: 0 });
      const calls = [];
      let unsubB = () => {};

      const unsubA = store.subscribe((next) => {
        calls.push(`A:${next.value}`);
        unsubB();
      });
      unsubB = store.subscribe((next) => {
        calls.push(`B:${next.value}`);
      });

      let lateListenerCalled = false;
      store.subscribe(() => {
        store.subscribe(() => {
          lateListenerCalled = true;
        });
      });

      store.setState({ value: 1 });
      expect(calls).toEqual(['A:1']);
      expect(lateListenerCalled).toBe(false);

      unsubA();
      unsubA();
      store.setState({ value: 2 });
      expect(calls).toEqual(['A:1']);
      expect(lateListenerCalled).toBe(true);
    });
  });

  describe('loadPersistedPrefs & savePersistedPrefs', () => {
    it('round-trips valid preferences cleanly', () => {
      const data = new Map();
      const mockStorage = {
        getItem: (k) => data.get(k) ?? null,
        setItem: (k, v) => { data.set(k, v); }
      };

      const prefs = {
        units: /** @type {const} */ ('metric'),
        theme: /** @type {const} */ ('light'),
        basemap: /** @type {const} */ ('satellite'),
        opacity: 0.65,
        rangeRings: false,
        autoSync: true,
        clearAir: true,
        favorites: [
          { name: 'Norman', admin1: 'Oklahoma', countryCode: 'US', lat: 35.2226, lon: -97.4395 }
        ],
        lastLocation: { name: 'Norman', lat: 35.2226, lon: -97.4395 }
      };

      expect(savePersistedPrefs(prefs, mockStorage)).toBe(true);
      expect(loadPersistedPrefs(mockStorage)).toEqual(prefs);
    });

    it('falls back safely on missing, throwing, or corrupted storage', () => {
      expect(loadPersistedPrefs(null)).toEqual(DEFAULT_PREFS);
      expect(savePersistedPrefs({ units: 'metric' }, null)).toBe(false);

      const throwingStorage = {
        getItem: () => { throw new DOMException('Blocked', 'SecurityError'); },
        setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); }
      };
      expect(loadPersistedPrefs(throwingStorage)).toEqual(DEFAULT_PREFS);
      expect(savePersistedPrefs({ units: 'metric' }, throwingStorage)).toBe(false);

      const badJsonStorage = {
        getItem: () => '{bad json',
        setItem: () => {}
      };
      expect(loadPersistedPrefs(badJsonStorage)).toEqual(DEFAULT_PREFS);
    });

    it('sanitizes invalid enum values, out-of-range opacity, and malformed favorites', () => {
      const raw = {
        units: 'kelvin',
        theme: 'neon',
        basemap: 'osm',
        opacity: 1.5,
        rangeRings: 'yes',
        autoSync: 1,
        clearAir: null,
        favorites: [
          { name: '', lat: 35, lon: -97 },
          { name: 'Invalid Lat', lat: 999, lon: -97 },
          { name: 'Valid City', lat: 35.4676, lon: -97.5164 },
          { name: 'Duplicate City', lat: 35.4676, lon: -97.5164 }
        ],
        lastLocation: { name: 'Bad', lat: 35, lon: 'abc' }
      };
      const storage = {
        getItem: (k) => (k === PREFS_STORAGE_KEY ? JSON.stringify(raw) : null),
        setItem: () => {}
      };

      const loaded = loadPersistedPrefs(storage);
      expect(loaded.units).toBe('imperial');
      expect(loaded.theme).toBe('dark');
      expect(loaded.basemap).toBe('dark');
      expect(loaded.opacity).toBe(0.8);
      expect(loaded.rangeRings).toBe(true);
      expect(loaded.autoSync).toBe(false);
      expect(loaded.clearAir).toBe(false);
      expect(loaded.favorites).toEqual([{ name: 'Valid City', lat: 35.4676, lon: -97.5164 }]);
      expect(loaded.lastLocation).toBeNull();
    });
  });

  describe('parseHashState & serializeHashState', () => {
    it('parses and normalizes valid hash fragments with or without #', () => {
      expect(parseHashState('')).toEqual({});
      expect(parseHashState('#')).toEqual({});

      expect(
        parseHashState('#site=ktlx&lat=35.4676&lon=-97.5164&name=Oklahoma%20City&units=metric&prod=vel')
      ).toEqual({
        site: 'KTLX',
        lat: 35.4676,
        lon: -97.5164,
        name: 'Oklahoma City',
        units: 'metric',
        prod: 'VEL'
      });

      expect(parseHashState('site=KAMX&prod=ZDR')).toEqual({
        site: 'KAMX',
        prod: 'ZDR'
      });
    });

    it('rejects out-of-range values and survives malformed percent encoding', () => {
      expect(
        parseHashState('#site=ABC&lat=91&lon=-181&units=kelvin&prod=SW&unknown=1')
      ).toEqual({});

      expect(
        parseHashState('#name=%E0%A4%A&site=KTLX&units=metric&lat=NaN')
      ).toEqual({
        site: 'KTLX',
        units: 'metric'
      });
    });

    it('serializes both HashState and AppState and round-trips cleanly', () => {
      expect(serializeHashState({})).toBe('');
      expect(serializeHashState(null)).toBe('');

      const hash = serializeHashState({
        radarSiteId: 'khdc',
        location: { name: 'New Orleans', lat: 29.9511, lon: -90.0715 },
        units: 'imperial',
        radarProduct: 'RHO'
      });
      expect(hash).toBe('#site=KHDC&lat=29.9511&lon=-90.0715&name=New%20Orleans&units=imperial&prod=RHO');
      expect(parseHashState(hash)).toEqual({
        site: 'KHDC',
        lat: 29.9511,
        lon: -90.0715,
        name: 'New Orleans',
        units: 'imperial',
        prod: 'RHO'
      });
    });

    it('builds initial state prioritizing hash coordinates and site over prefs', () => {
      const state = createInitialState({
        prefs: {
          ...DEFAULT_PREFS,
          units: 'metric',
          theme: 'light',
          favorites: []
        },
        hash: '#site=KIWA&lat=33.4484&lon=-112.074&name=Phoenix&prod=VEL'
      });
      expect(state.radarSiteId).toBe('KIWA');
      expect(state.radarProduct).toBe('VEL');
      expect(state.units).toBe('metric');
      expect(state.theme).toBe('light');
      expect(state.location).toEqual({ name: 'Phoenix', lat: 33.4484, lon: -112.074 });
    });
  });
});
