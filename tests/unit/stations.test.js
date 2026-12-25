// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  bearingDegrees,
  degreesToCardinal,
  fetchLiveRadarStatuses,
  findNearestStations,
  getStationById,
  haversineDistanceKm,
  loadStations
} from '../../src/radar/stations.js';

const CATALOG_PATH = resolve('data/nexrad-stations.json');
const stations = JSON.parse(readFileSync(CATALOG_PATH, 'utf8'));

describe('data/nexrad-stations.json & src/radar/stations.js', () => {
  it('contains exactly 156 active US WSR-88D stations across CONUS/AK/HI/PR/GU', () => {
    expect(Array.isArray(stations)).toBe(true);
    expect(stations).toHaveLength(156);

    const byRegion = { CONUS: 0, AK: 0, HI: 0, PR: 0, GU: 0 };
    const seenIds = new Set();

    for (const st of stations) {
      expect(st.id).toMatch(/^[A-Z0-9]{4}$/);
      expect(seenIds.has(st.id)).toBe(false);
      seenIds.add(st.id);
      expect(typeof st.name).toBe('string');
      expect(st.name.length).toBeGreaterThan(0);
      expect(st.state).toMatch(/^[A-Z]{2}$/);
      expect(typeof st.county).toBe('string');
      expect(st.county.length).toBeGreaterThan(0);
      expect(Number.isFinite(st.lat)).toBe(true);
      expect(Number.isFinite(st.lon)).toBe(true);
      expect(Number.isFinite(st.elevM)).toBe(true);
      expect(st.type).toBe('WSR-88D');
      expect(byRegion).toHaveProperty(st.region);
      byRegion[st.region] += 1;
    }

    expect(byRegion).toEqual({ CONUS: 143, AK: 7, HI: 4, PR: 1, GU: 1 });
  });

  it('includes real WSR-88D sites and excludes decommissioned/non-US/TDWR traps', () => {
    for (const id of ['KAMX', 'KIWA', 'KHDC', 'KTLX', 'PAHG', 'PHMO', 'TJUA', 'PGUA']) {
      expect(getStationById(stations, id)).not.toBeNull();
    }
    for (const excluded of ['KMIA', 'KPHX', 'KLIX', 'KCRI', 'KOUN', 'LPLA', 'RKSG', 'RKJK', 'RODN']) {
      expect(getStationById(stations, excluded)).toBeNull();
    }
  });

  it('formats station names and counties in clean Title Case with preserved acronyms', () => {
    expect(getStationById(stations, 'KTLX')?.name).toBe('Oklahoma City');
    expect(getStationById(stations, 'KAMX')?.name).toBe('Miami');
    expect(getStationById(stations, 'KAMX')?.county).toBe('Miami-Dade');
    expect(getStationById(stations, 'KIWA')?.name).toBe('Phoenix');
    expect(getStationById(stations, 'KHDC')?.name).toBe('Hammond');
    expect(getStationById(stations, 'KCLX')?.name).toBe('Charleston, SC');
    expect(getStationById(stations, 'KMBX')?.county).toBe('McHenry');
    expect(getStationById(stations, 'KPAH')?.county).toBe('McCracken');
    expect(getStationById(stations, 'KARX')?.county).toBe('La Crosse');
    expect(getStationById(stations, 'KDLH')?.county).toBe('St. Louis');
    expect(getStationById(stations, 'PGUA')?.name).toContain('AFB');
    expect(getStationById(stations, 'PABC')?.name).toContain('FAA');
  });

  it('loads stations via fetchImpl and rejects invalid HTTP or malformed JSON', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => stations.slice(0, 3)
    }));
    const loaded = await loadStations('./data/nexrad-stations.json', {
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (okFetch))
    });
    expect(loaded).toHaveLength(3);
    expect(okFetch).toHaveBeenCalledWith('./data/nexrad-stations.json', { signal: undefined });

    const errFetch = vi.fn(async () => ({ ok: false, status: 404 }));
    await expect(
      loadStations('./missing.json', {
        fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (errFetch))
      })
    ).rejects.toThrow(/HTTP 404/);

    const badShapeFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ notAnArray: true })
    }));
    await expect(
      loadStations('./bad.json', {
        fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (badShapeFetch))
      })
    ).rejects.toThrow(/expected array/);
  });

  it('looks up stations case-insensitively and handles missing inputs', () => {
    expect(getStationById(stations, 'ktlx')?.id).toBe('KTLX');
    expect(getStationById(stations, '  kamx ')?.id).toBe('KAMX');
    expect(getStationById(stations, '')).toBeNull();
    expect(getStationById(stations, 'ZZZZ')).toBeNull();
  });

  it('computes accurate Haversine distance, bearing, and 16-point cardinal directions', () => {
    const ktlx = getStationById(stations, 'KTLX');
    expect(ktlx).not.toBeNull();
    if (!ktlx) return;

    // Downtown Oklahoma City (35.4676, -97.5164) to KTLX (~26.3 km SE)
    const dist = haversineDistanceKm(35.4676, -97.5164, ktlx.lat, ktlx.lon);
    expect(dist).toBeGreaterThan(24);
    expect(dist).toBeLessThan(29);

    const brg = bearingDegrees(35.4676, -97.5164, ktlx.lat, ktlx.lon);
    expect(brg).toBeGreaterThan(110);
    expect(brg).toBeLessThan(145);
    expect(degreesToCardinal(brg)).toBe('SE');

    expect(haversineDistanceKm(35, -97, 35, -97)).toBe(0);
    expect(bearingDegrees(35, -97, 35, -97)).toBe(0);
    expect(degreesToCardinal(0)).toBe('N');
    expect(degreesToCardinal(360)).toBe('N');
    expect(degreesToCardinal(-90)).toBe('W');
    expect(degreesToCardinal(22.5)).toBe('NNE');
    expect(degreesToCardinal(247.5)).toBe('WSW');
    expect(degreesToCardinal(Number.NaN)).toBe('—');
    expect(degreesToCardinal(Number.POSITIVE_INFINITY)).toBe('—');
    expect(degreesToCardinal(Number.NEGATIVE_INFINITY)).toBe('—');
  });

  it('finds nearest stations for OKC, Miami, Phoenix, New Orleans, Anchorage, Honolulu', () => {
    expect(findNearestStations(stations, 35.4676, -97.5164, 5)[0].station.id).toBe('KTLX');
    expect(findNearestStations(stations, 25.7617, -80.1918, 3)[0].station.id).toBe('KAMX');
    expect(findNearestStations(stations, 33.4484, -112.074, 3)[0].station.id).toBe('KIWA');
    expect(findNearestStations(stations, 29.9511, -90.0715, 3)[0].station.id).toBe('KHDC');
    expect(findNearestStations(stations, 61.2181, -149.9003, 3)[0].station.id).toBe('PAHG');
    expect(findNearestStations(stations, 21.3069, -157.8583, 3)[0].station.id).toBe('PHMO');

    const top3 = findNearestStations(stations, 35.4676, -97.5164, 3);
    expect(top3).toHaveLength(3);
    expect(top3[0].distanceKm).toBeLessThanOrEqual(top3[1].distanceKm);
    expect(top3[1].distanceKm).toBeLessThanOrEqual(top3[2].distanceKm);
    expect(findNearestStations(stations, 35.4676, -97.5164, 0)).toEqual([]);
  });

  it('fetches live NWS radar statuses and fails silently to empty Map on errors', async () => {
    const okFetch = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({
        features: [
          {
            properties: {
              id: 'KTLX',
              rda: {
                properties: {
                  status: 'Operate',
                  operabilityStatus: 'Normal',
                  volumeCoveragePattern: 'R35'
                }
              },
              latency: {
                levelTwoLastReceivedTime: '2026-12-24T05:54:22Z'
              }
            }
          },
          {
            properties: {
              id: 'KATX',
              rda: {
                properties: {
                  status: 'Operate',
                  volumeCoveragePattern: 215
                }
              }
            }
          }
        ]
      })
    }));

    const map = await fetchLiveRadarStatuses({
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (okFetch))
    });
    expect(map.get('KTLX')).toEqual({
      status: 'Operate',
      operabilityStatus: 'Normal',
      vcp: 35,
      lastReceived: '2026-12-24T05:54:22Z'
    });
    expect(map.get('KATX')?.vcp).toBe(215);
    expect(map.get('KATX')?.lastReceived).toBeNull();

    const failFetch = vi.fn(async () => {
      throw new Error('Network down');
    });
    const emptyOnNetErr = await fetchLiveRadarStatuses({
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (failFetch))
    });
    expect(emptyOnNetErr.size).toBe(0);

    const httpErrFetch = vi.fn(async () => ({ ok: false, status: 503 }));
    const emptyOnHttpErr = await fetchLiveRadarStatuses({
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (httpErrFetch))
    });
    expect(emptyOnHttpErr.size).toBe(0);
  });
});
