/**
 * @import {
 *   NexradStation,
 *   NexradStationWithDistance
 * } from '../state/types.js'
 */

const EARTH_RADIUS_KM = 6371.0088;
const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;

const CARDINAL_DIRS = [
  'N', 'NNE', 'NE', 'ENE',
  'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW',
  'W', 'WNW', 'NW', 'NNW'
];

const NWS_RADAR_STATIONS_URL = 'https://api.weather.gov/radar/stations';

/**
 * @typedef {Object} LiveRadarStatus
 * @property {string | null} status
 * @property {string | null} [operabilityStatus]
 * @property {number | null} vcp
 * @property {string | null} lastReceived
 */

/**
 * Load the static NEXRAD station catalog JSON.
 * @param {string} [url='./data/nexrad-stations.json']
 * @param {{ fetchImpl?: typeof fetch, signal?: AbortSignal }} [options]
 * @returns {Promise<NexradStation[]>}
 */
export async function loadStations(url = './data/nexrad-stations.json', options = {}) {
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    throw new Error('Fetch API is unavailable in this environment');
  }
  const response = await fetchFn(url, { signal: options.signal });
  if (!response.ok) {
    throw new Error(`Failed to load NEXRAD stations from ${url}: HTTP ${response.status}`);
  }
  const data = await response.json();
  if (!Array.isArray(data)) {
    throw new Error('Invalid NEXRAD stations catalog format: expected array');
  }
  return /** @type {NexradStation[]} */ (data);
}

/**
 * Look up a station by 4-character ICAO identifier (case-insensitive).
 * @param {NexradStation[]} stations
 * @param {string} icao
 * @returns {NexradStation | null}
 */
export function getStationById(stations, icao) {
  if (!Array.isArray(stations) || typeof icao !== 'string') {
    return null;
  }
  const target = icao.trim().toUpperCase();
  if (!target) {
    return null;
  }
  for (const station of stations) {
    if (station.id.toUpperCase() === target) {
      return station;
    }
  }
  return null;
}

/**
 * Great-circle Haversine distance in kilometers between two WGS84 points.
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number}
 */
export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dPhi = (lat2 - lat1) * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const sinDPhi = Math.sin(dPhi * 0.5);
  const sinDLambda = Math.sin(dLambda * 0.5);
  const a = sinDPhi * sinDPhi + Math.cos(phi1) * Math.cos(phi2) * sinDLambda * sinDLambda;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Initial forward bearing in degrees [0, 360) clockwise from true North.
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number}
 */
export function bearingDegrees(lat1, lon1, lat2, lon2) {
  if (lat1 === lat2 && lon1 === lon2) {
    return 0;
  }
  const phi1 = lat1 * DEG_TO_RAD;
  const phi2 = lat2 * DEG_TO_RAD;
  const dLambda = (lon2 - lon1) * DEG_TO_RAD;

  const y = Math.sin(dLambda) * Math.cos(phi2);
  const x = Math.cos(phi1) * Math.sin(phi2) - Math.sin(phi1) * Math.cos(phi2) * Math.cos(dLambda);
  const deg = Math.atan2(y, x) * RAD_TO_DEG;
  return ((deg % 360) + 360) % 360;
}

/**
 * Convert a bearing in degrees into a 16-point cardinal compass direction.
 * @param {number} deg
 * @returns {string}
 */
export function degreesToCardinal(deg) {
  if (!Number.isFinite(deg)) {
    return '—';
  }
  const normalized = ((deg % 360) + 360) % 360;
  const index = Math.round(normalized / 22.5) % 16;
  return CARDINAL_DIRS[index];
}

/**
 * Find the nearest NEXRAD stations sorted ascending by distance.
 * @param {NexradStation[]} stations
 * @param {number} lat
 * @param {number} lon
 * @param {number} [limit=10]
 * @returns {NexradStationWithDistance[]}
 */
export function findNearestStations(stations, lat, lon, limit = 10) {
  if (!Array.isArray(stations) || limit <= 0) {
    return [];
  }
  /** @type {NexradStationWithDistance[]} */
  const enriched = stations.map((station) => {
    const distanceKm = haversineDistanceKm(lat, lon, station.lat, station.lon);
    const bearingDeg = bearingDegrees(lat, lon, station.lat, station.lon);
    return {
      station,
      distanceKm,
      bearingDeg,
      cardinal: degreesToCardinal(bearingDeg)
    };
  });

  enriched.sort((a, b) => {
    if (a.distanceKm !== b.distanceKm) {
      return a.distanceKm - b.distanceKm;
    }
    return a.station.id.localeCompare(b.station.id);
  });

  return enriched.slice(0, limit);
}

/**
 * Parse VCP number from NWS RDA properties (e.g. "R35", "R215", or 215).
 * @param {unknown} rawVcp
 * @returns {number | null}
 */
function parseVcpNumber(rawVcp) {
  if (typeof rawVcp === 'number' && Number.isFinite(rawVcp)) {
    return rawVcp;
  }
  if (typeof rawVcp === 'string') {
    const match = rawVcp.match(/(\d+)/);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed)) {
        return parsed;
      }
    }
  }
  return null;
}

/**
 * Optionally fetch live radar operational statuses from NWS API.
 * Silently returns an empty Map on network, HTTP, or parse failures.
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Map<string, LiveRadarStatus>>}
 */
export async function fetchLiveRadarStatuses(options = {}) {
  /** @type {Map<string, LiveRadarStatus>} */
  const result = new Map();
  const fetchFn = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchFn !== 'function') {
    return result;
  }

  try {
    const response = await fetchFn(NWS_RADAR_STATIONS_URL, {
      signal: options.signal,
      headers: { Accept: 'application/geo+json, application/json' }
    });
    if (!response.ok) {
      return result;
    }
    const payload = await response.json();
    const features = Array.isArray(payload?.features) ? payload.features : [];
    for (const feature of features) {
      const props = feature?.properties;
      if (!props || typeof props.id !== 'string') {
        continue;
      }
      const id = props.id.trim().toUpperCase();
      if (!id) {
        continue;
      }
      const rdaProps = props.rda?.properties ?? {};
      const status = typeof rdaProps.status === 'string' ? rdaProps.status : null;
      const operabilityStatus =
        typeof rdaProps.operabilityStatus === 'string' ? rdaProps.operabilityStatus : null;
      const vcp = parseVcpNumber(rdaProps.volumeCoveragePattern);
      const lastReceived =
        typeof props.latency?.levelTwoLastReceivedTime === 'string'
          ? props.latency.levelTwoLastReceivedTime
          : null;

      result.set(id, {
        status,
        operabilityStatus,
        vcp,
        lastReceived
      });
    }
  } catch {
    return result;
  }

  return result;
}
