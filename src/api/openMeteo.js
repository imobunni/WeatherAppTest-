/**
 * @import {
 *   AirQualityCategory,
 *   AirQualityPayload,
 *   BatchCurrentWeatherItem,
 *   DominantPollutant,
 *   PressureTrend,
 *   PressureTrendDirection,
 *   WeatherForecastPayload
 * } from '../state/types.js'
 */

const FORECAST_CACHE_TTL_MS = 5 * 60 * 1000;
const AIR_QUALITY_CACHE_TTL_MS = 15 * 60 * 1000;

const CURRENT_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'apparent_temperature',
  'is_day',
  'precipitation',
  'rain',
  'showers',
  'snowfall',
  'weather_code',
  'cloud_cover',
  'pressure_msl',
  'surface_pressure',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'dew_point_2m',
  'visibility',
  'uv_index',
  'precipitation_probability'
].join(',');

const HOURLY_VARS = [
  'temperature_2m',
  'apparent_temperature',
  'relative_humidity_2m',
  'dew_point_2m',
  'precipitation_probability',
  'precipitation',
  'weather_code',
  'wind_speed_10m',
  'wind_direction_10m',
  'wind_gusts_10m',
  'visibility',
  'uv_index',
  'cloud_cover',
  'pressure_msl',
  'is_day'
].join(',');

const DAILY_VARS = [
  'weather_code',
  'temperature_2m_max',
  'temperature_2m_min',
  'apparent_temperature_max',
  'apparent_temperature_min',
  'sunrise',
  'sunset',
  'daylight_duration',
  'uv_index_max',
  'precipitation_sum',
  'precipitation_probability_max',
  'wind_speed_10m_max',
  'wind_gusts_10m_max',
  'wind_direction_10m_dominant'
].join(',');

const AQ_CURRENT_VARS = [
  'us_aqi',
  'us_aqi_pm2_5',
  'us_aqi_pm10',
  'us_aqi_ozone',
  'us_aqi_nitrogen_dioxide',
  'us_aqi_sulphur_dioxide',
  'us_aqi_carbon_monoxide',
  'pm2_5',
  'pm10',
  'ozone',
  'nitrogen_dioxide',
  'sulphur_dioxide',
  'carbon_monoxide',
  'uv_index'
].join(',');

const AQ_HOURLY_VARS = [
  'us_aqi',
  'pm2_5',
  'ozone',
  'uv_index'
].join(',');

/** @type {Map<string, { expiresAtMs: number, data: WeatherForecastPayload }>} */
const forecastCache = new Map();

/** @type {Map<string, { expiresAtMs: number, data: AirQualityPayload }>} */
const airQualityCache = new Map();

/**
 * Normalized Open-Meteo / Geocoding / Geolocation error.
 */
export class OpenMeteoError extends Error {
  /**
   * @param {string} message
   * @param {{ code: string, status?: number | null, cause?: unknown }} details
   */
  constructor(message, { code, status = null, cause = undefined }) {
    super(message);
    this.name = code === 'ABORTED' ? 'AbortError' : 'OpenMeteoError';
    /** @type {string} */
    this.code = code;
    /** @type {number | null} */
    this.status = status;
    if (cause !== undefined) {
      this.cause = cause;
    }
  }
}

/**
 * @param {unknown} val
 * @param {number} min
 * @param {number} max
 * @returns {val is number}
 */
function isValidCoord(val, min, max) {
  return typeof val === 'number' && Number.isFinite(val) && val >= min && val <= max;
}

/**
 * @param {unknown} val
 * @returns {number | null}
 */
function toFiniteOrNull(val) {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

/**
 * @param {unknown} val
 * @param {number} [fallback=0]
 * @returns {number}
 */
function toFiniteNumber(val, fallback = 0) {
  return typeof val === 'number' && Number.isFinite(val) ? val : fallback;
}

/**
 * @param {unknown} arr
 * @returns {Array<number | null>}
 */
function mapNumberArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => toFiniteOrNull(v));
}

/**
 * @param {unknown} arr
 * @returns {string[]}
 */
function mapStringArray(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((v) => (typeof v === 'string' ? v : String(v ?? '')));
}

/**
 * Parse Open-Meteo local ISO timestamp ("YYYY-MM-DDTHH:mm") into comparable UTC epoch ms.
 * @param {unknown} isoStr
 * @returns {{ ms: number, hourMs: number } | null}
 */
function parseLocalIsoParts(isoStr) {
  if (typeof isoStr !== 'string') return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/.exec(isoStr);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]) - 1;
  const day = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);
  return {
    ms: Date.UTC(year, month, day, hour, minute),
    hourMs: Date.UTC(year, month, day, hour, 0)
  };
}

/**
 * Compute 3-hour barometric pressure trend from current & past_hours=6 hourly data.
 * @param {Record<string, unknown>} current
 * @param {Record<string, unknown>} hourly
 * @returns {PressureTrend}
 */
function computePressureTrend3h(current, hourly) {
  const currentPressure = toFiniteOrNull(current.pressure_msl);
  const currentParsed = parseLocalIsoParts(current.time);
  const times = Array.isArray(hourly.time) ? hourly.time : [];
  const pressures = Array.isArray(hourly.pressure_msl) ? hourly.pressure_msl : [];

  if (currentPressure === null || !currentParsed || times.length === 0 || pressures.length === 0) {
    return { deltaHpa: null, direction: 'steady' };
  }

  const targetHourMs = currentParsed.hourMs - 3 * 3600_000;
  let matchIndex = -1;

  for (let i = 0; i < times.length; i++) {
    const parsed = parseLocalIsoParts(times[i]);
    if (parsed && parsed.ms === targetHourMs) {
      matchIndex = i;
      break;
    }
  }

  if (matchIndex === -1) {
    const approxTargetMs = currentParsed.ms - 3 * 3600_000;
    let bestDiff = 60 * 60_000 + 1;
    for (let i = 0; i < times.length; i++) {
      const parsed = parseLocalIsoParts(times[i]);
      if (!parsed) continue;
      const diff = Math.abs(parsed.ms - approxTargetMs);
      if (diff <= 60 * 60_000 && diff < bestDiff) {
        bestDiff = diff;
        matchIndex = i;
      }
    }
  }

  if (matchIndex === -1) {
    return { deltaHpa: null, direction: 'steady' };
  }

  const pastPressure = toFiniteOrNull(pressures[matchIndex]);
  if (pastPressure === null) {
    return { deltaHpa: null, direction: 'steady' };
  }

  const deltaHpa = Number((currentPressure - pastPressure).toFixed(2));
  /** @type {PressureTrendDirection} */
  const direction = deltaHpa > 1.0 ? 'rising' : deltaHpa < -1.0 ? 'falling' : 'steady';
  return { deltaHpa, direction };
}

/**
 * Classify US AQI into EPA health categories.
 * @param {number | null} aqi
 * @returns {AirQualityCategory}
 */
function classifyUsAqi(aqi) {
  if (aqi === null) return 'Unknown';
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Moderate';
  if (aqi <= 150) return 'Unhealthy for Sensitive Groups';
  if (aqi <= 200) return 'Unhealthy';
  if (aqi <= 300) return 'Very Unhealthy';
  return 'Hazardous';
}

/**
 * Execute a simple CORS GET request and normalize network/HTTP/API errors.
 * @param {string} url
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} options
 * @returns {Promise<any>}
 */
export async function fetchOpenMeteoJson(url, options = {}) {
  const { signal, fetchImpl = globalThis.fetch } = options;

  if (signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: signal.reason });
  }
  if (typeof fetchImpl !== 'function') {
    throw new OpenMeteoError('Fetch API unavailable', { code: 'NETWORK_ERROR' });
  }

  /** @type {Response} */
  let response;
  try {
    response = await fetchImpl(url, signal ? { signal } : undefined);
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: err });
    }
    throw new OpenMeteoError(
      err instanceof Error ? `Network error: ${err.message}` : 'Network error',
      { code: 'NETWORK_ERROR', cause: err }
    );
  }

  if (signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED' });
  }

  if (!response.ok) {
    let reason = `HTTP ${response.status}`;
    try {
      const errBody = await response.json();
      if (errBody && typeof errBody.reason === 'string' && errBody.reason.trim()) {
        reason = errBody.reason.trim();
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: err });
      }
      // Ignore non-JSON error bodies
    }
    if (signal?.aborted) {
      throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: signal.reason });
    }
    throw new OpenMeteoError(reason, { code: 'HTTP_ERROR', status: response.status });
  }

  let data;
  try {
    data = await response.json();
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
      throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: err });
    }
    throw new OpenMeteoError('Invalid JSON response from Open-Meteo', {
      code: 'PARSE_ERROR',
      status: response.status,
      cause: err
    });
  }

  if (signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: signal.reason });
  }

  if (data && !Array.isArray(data) && data.error === true) {
    const msg = typeof data.reason === 'string' && data.reason ? data.reason : 'Open-Meteo API error';
    throw new OpenMeteoError(msg, { code: 'API_ERROR', status: response.status });
  }

  return data;
}

/**
 * Fetch normalized canonical Metric weather forecast for coordinates.
 * Cached per rounded location (4 decimals) for 5 minutes.
 * @param {number} lat
 * @param {number} lon
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch, nowMs?: number }} [options]
 * @returns {Promise<WeatherForecastPayload>}
 */
export async function fetchWeatherForecast(lat, lon, options = {}) {
  if (options.signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: options.signal.reason });
  }
  if (!isValidCoord(lat, -90, 90) || !isValidCoord(lon, -180, 180)) {
    throw new OpenMeteoError('Invalid latitude or longitude', { code: 'INVALID_INPUT' });
  }

  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = forecastCache.get(cacheKey);
  if (cached && nowMs < cached.expiresAtMs) {
    return cached.data;
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=${CURRENT_VARS}` +
    `&hourly=${HOURLY_VARS}` +
    `&daily=${DAILY_VARS}` +
    `&timezone=auto&forecast_days=10&past_hours=6&forecast_hours=48`;

  const raw = await fetchOpenMeteoJson(url, options);
  if (!raw || typeof raw !== 'object' || !raw.current || !raw.hourly || !raw.daily) {
    throw new OpenMeteoError('Incomplete forecast payload from Open-Meteo', { code: 'PARSE_ERROR' });
  }

  const cur = /** @type {Record<string, unknown>} */ (raw.current);
  const hr = /** @type {Record<string, unknown>} */ (raw.hourly);
  const dy = /** @type {Record<string, unknown>} */ (raw.daily);

  /** @type {WeatherForecastPayload} */
  const payload = {
    latitude: toFiniteNumber(raw.latitude, lat),
    longitude: toFiniteNumber(raw.longitude, lon),
    elevation: toFiniteNumber(raw.elevation, 0),
    timezone: typeof raw.timezone === 'string' ? raw.timezone : 'UTC',
    utcOffsetSeconds: toFiniteNumber(raw.utc_offset_seconds, 0),
    current: {
      time: typeof cur.time === 'string' ? cur.time : '',
      interval: toFiniteNumber(cur.interval, 900),
      temperatureC: toFiniteNumber(cur.temperature_2m),
      relativeHumidity: toFiniteNumber(cur.relative_humidity_2m),
      apparentTemperatureC: toFiniteNumber(cur.apparent_temperature),
      isDay: cur.is_day !== 0 && cur.is_day !== false,
      precipitationMm: toFiniteNumber(cur.precipitation),
      rainMm: toFiniteNumber(cur.rain),
      showersMm: toFiniteNumber(cur.showers),
      snowfallCm: toFiniteNumber(cur.snowfall),
      weatherCode: toFiniteNumber(cur.weather_code, -1),
      cloudCover: toFiniteNumber(cur.cloud_cover),
      pressureMslHpa: toFiniteNumber(cur.pressure_msl),
      surfacePressureHpa: toFiniteNumber(cur.surface_pressure),
      windSpeedKmh: toFiniteNumber(cur.wind_speed_10m),
      windDirectionDeg: toFiniteNumber(cur.wind_direction_10m),
      windGustsKmh: toFiniteNumber(cur.wind_gusts_10m),
      dewPointC: toFiniteNumber(cur.dew_point_2m),
      visibilityM: toFiniteNumber(cur.visibility),
      uvIndex: toFiniteNumber(cur.uv_index),
      precipitationProbability: toFiniteNumber(cur.precipitation_probability)
    },
    hourly: {
      time: mapStringArray(hr.time),
      temperatureC: mapNumberArray(hr.temperature_2m),
      apparentTemperatureC: mapNumberArray(hr.apparent_temperature),
      relativeHumidity: mapNumberArray(hr.relative_humidity_2m),
      dewPointC: mapNumberArray(hr.dew_point_2m),
      precipitationProbability: mapNumberArray(hr.precipitation_probability),
      precipitationMm: mapNumberArray(hr.precipitation),
      weatherCode: mapNumberArray(hr.weather_code),
      windSpeedKmh: mapNumberArray(hr.wind_speed_10m),
      windDirectionDeg: mapNumberArray(hr.wind_direction_10m),
      windGustsKmh: mapNumberArray(hr.wind_gusts_10m),
      visibilityM: mapNumberArray(hr.visibility),
      uvIndex: mapNumberArray(hr.uv_index),
      cloudCover: mapNumberArray(hr.cloud_cover),
      pressureMslHpa: mapNumberArray(hr.pressure_msl),
      isDay: Array.isArray(hr.is_day) ? hr.is_day.map((v) => v !== 0 && v !== false) : []
    },
    daily: {
      time: mapStringArray(dy.time),
      weatherCode: mapNumberArray(dy.weather_code),
      temperatureMaxC: mapNumberArray(dy.temperature_2m_max),
      temperatureMinC: mapNumberArray(dy.temperature_2m_min),
      apparentTemperatureMaxC: mapNumberArray(dy.apparent_temperature_max),
      apparentTemperatureMinC: mapNumberArray(dy.apparent_temperature_min),
      sunrise: mapStringArray(dy.sunrise),
      sunset: mapStringArray(dy.sunset),
      daylightDurationS: mapNumberArray(dy.daylight_duration),
      uvIndexMax: mapNumberArray(dy.uv_index_max),
      precipitationSumMm: mapNumberArray(dy.precipitation_sum),
      precipitationProbabilityMax: mapNumberArray(dy.precipitation_probability_max),
      windSpeedMaxKmh: mapNumberArray(dy.wind_speed_10m_max),
      windGustsMaxKmh: mapNumberArray(dy.wind_gusts_10m_max),
      windDirectionDominantDeg: mapNumberArray(dy.wind_direction_10m_dominant)
    },
    pressureTrend3h: computePressureTrend3h(cur, hr),
    fetchedAtMs: nowMs
  };

  forecastCache.set(cacheKey, {
    expiresAtMs: nowMs + FORECAST_CACHE_TTL_MS,
    data: payload
  });

  return payload;
}

/**
 * Fetch normalized US AQI, EPA category, and dominant pollutant for coordinates.
 * Cached per rounded location (4 decimals) for 15 minutes.
 * @param {number} lat
 * @param {number} lon
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch, nowMs?: number }} [options]
 * @returns {Promise<AirQualityPayload>}
 */
export async function fetchAirQuality(lat, lon, options = {}) {
  if (options.signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: options.signal.reason });
  }
  if (!isValidCoord(lat, -90, 90) || !isValidCoord(lon, -180, 180)) {
    throw new OpenMeteoError('Invalid latitude or longitude', { code: 'INVALID_INPUT' });
  }

  const nowMs = options.nowMs ?? Date.now();
  const cacheKey = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const cached = airQualityCache.get(cacheKey);
  if (cached && nowMs < cached.expiresAtMs) {
    return cached.data;
  }

  const url =
    `https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}` +
    `&current=${AQ_CURRENT_VARS}` +
    `&hourly=${AQ_HOURLY_VARS}` +
    `&timezone=auto&forecast_days=2&domains=auto`;

  const raw = await fetchOpenMeteoJson(url, options);
  if (!raw || typeof raw !== 'object' || !raw.current) {
    throw new OpenMeteoError('Incomplete air quality payload from Open-Meteo', { code: 'PARSE_ERROR' });
  }

  const cur = /** @type {Record<string, unknown>} */ (raw.current);
  const hr = /** @type {Record<string, unknown>} */ (raw.hourly ?? {});

  const usAqi = toFiniteOrNull(cur.us_aqi);
  const subIndices = {
    pm25: toFiniteOrNull(cur.us_aqi_pm2_5),
    pm10: toFiniteOrNull(cur.us_aqi_pm10),
    ozone: toFiniteOrNull(cur.us_aqi_ozone),
    no2: toFiniteOrNull(cur.us_aqi_nitrogen_dioxide),
    so2: toFiniteOrNull(cur.us_aqi_sulphur_dioxide),
    co: toFiniteOrNull(cur.us_aqi_carbon_monoxide)
  };

  /** @type {Array<['pm25' | 'pm10' | 'ozone' | 'no2' | 'so2' | 'co', string, number | null]>} */
  const candidates = [
    ['pm25', 'PM2.5', subIndices.pm25],
    ['pm10', 'PM10', subIndices.pm10],
    ['ozone', 'Ozone (O₃)', subIndices.ozone],
    ['no2', 'NO₂', subIndices.no2],
    ['so2', 'SO₂', subIndices.so2],
    ['co', 'CO', subIndices.co]
  ];

  /** @type {DominantPollutant | null} */
  let dominantPollutant = null;
  for (let i = 0; i < candidates.length; i++) {
    const [key, label, subIndex] = candidates[i];
    if (subIndex !== null && (dominantPollutant === null || subIndex > dominantPollutant.subIndex)) {
      dominantPollutant = { key, label, subIndex };
    }
  }

  /** @type {AirQualityPayload} */
  const payload = {
    usAqi,
    category: classifyUsAqi(usAqi),
    dominantPollutant,
    subIndices,
    pollutants: {
      pm25: toFiniteOrNull(cur.pm2_5),
      pm10: toFiniteOrNull(cur.pm10),
      ozone: toFiniteOrNull(cur.ozone),
      no2: toFiniteOrNull(cur.nitrogen_dioxide),
      so2: toFiniteOrNull(cur.sulphur_dioxide),
      co: toFiniteOrNull(cur.carbon_monoxide)
    },
    uvIndex: toFiniteOrNull(cur.uv_index),
    hourly: {
      time: mapStringArray(hr.time),
      usAqi: mapNumberArray(hr.us_aqi),
      pm25: mapNumberArray(hr.pm2_5),
      ozone: mapNumberArray(hr.ozone),
      uvIndex: mapNumberArray(hr.uv_index)
    },
    timezone: typeof raw.timezone === 'string' ? raw.timezone : 'UTC',
    utcOffsetSeconds: toFiniteNumber(raw.utc_offset_seconds, 0),
    fetchedAtMs: nowMs
  };

  airQualityCache.set(cacheKey, {
    expiresAtMs: nowMs + AIR_QUALITY_CACHE_TTL_MS,
    data: payload
  });

  return payload;
}

/**
 * Fetch current temperature, WMO weather code, and day flag for 0..N locations in a single request.
 * Normalizes Open-Meteo's single-object vs array response shape.
 * @param {Array<{ lat: number, lon: number }>} locations
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<BatchCurrentWeatherItem[]>}
 */
export async function fetchBatchCurrentWeather(locations, options = {}) {
  if (options.signal?.aborted) {
    throw new OpenMeteoError('Request aborted', { code: 'ABORTED', cause: options.signal.reason });
  }
  if (!Array.isArray(locations)) {
    throw new OpenMeteoError('Locations must be an array', { code: 'INVALID_INPUT' });
  }
  if (locations.length === 0) {
    return [];
  }

  const lats = [];
  const lons = [];
  for (let i = 0; i < locations.length; i++) {
    const loc = locations[i];
    if (!loc || !isValidCoord(loc.lat, -90, 90) || !isValidCoord(loc.lon, -180, 180)) {
      throw new OpenMeteoError(`Invalid coordinates at index ${i}`, { code: 'INVALID_INPUT' });
    }
    lats.push(loc.lat);
    lons.push(loc.lon);
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lats.join(',')}&longitude=${lons.join(',')}` +
    `&current=temperature_2m,weather_code,is_day&timezone=auto`;

  const raw = await fetchOpenMeteoJson(url, options);
  const list = Array.isArray(raw) ? raw : [raw];
  if (list.length !== locations.length) {
    throw new OpenMeteoError('Batch forecast count mismatch', { code: 'PARSE_ERROR' });
  }

  return list.map((item) => {
    if (!item || typeof item !== 'object' || !item.current) {
      throw new OpenMeteoError('Missing current weather in batch item', { code: 'PARSE_ERROR' });
    }
    const cur = item.current;
    return {
      temperatureC: toFiniteNumber(cur.temperature_2m),
      weatherCode: toFiniteNumber(cur.weather_code, -1),
      isDay: cur.is_day !== 0 && cur.is_day !== false
    };
  });
}

/**
 * Clear in-memory forecast and air quality caches.
 */
export function clearOpenMeteoCache() {
  forecastCache.clear();
  airQualityCache.clear();
}
