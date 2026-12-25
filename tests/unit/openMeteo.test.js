import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OpenMeteoError,
  clearOpenMeteoCache,
  fetchAirQuality,
  fetchBatchCurrentWeather,
  fetchOpenMeteoJson,
  fetchWeatherForecast
} from '../../src/api/openMeteo.js';

function makeMockForecastJson({
  currentTime = '2026-12-23T16:45',
  currentPressure = 1015.4,
  hourlyTimes = [
    '2026-12-23T12:00',
    '2026-12-23T13:00',
    '2026-12-23T14:00',
    '2026-12-23T15:00',
    '2026-12-23T16:00'
  ],
  hourlyPressures = [1012.0, 1013.0, 1014.0, 1014.8, 1015.2]
} = {}) {
  return {
    latitude: 35.47,
    longitude: -97.52,
    elevation: 365,
    timezone: 'America/Chicago',
    utc_offset_seconds: -21600,
    current: {
      time: currentTime,
      interval: 900,
      temperature_2m: 14.2,
      relative_humidity_2m: 58,
      apparent_temperature: 12.8,
      is_day: 1,
      precipitation: 0,
      rain: 0,
      showers: 0,
      snowfall: 0,
      weather_code: 2,
      cloud_cover: 40,
      pressure_msl: currentPressure,
      surface_pressure: 972.1,
      wind_speed_10m: 18.5,
      wind_direction_10m: 195,
      wind_gusts_10m: 28.0,
      dew_point_2m: 6.1,
      visibility: 16093,
      uv_index: 3.4,
      precipitation_probability: 10
    },
    hourly: {
      time: hourlyTimes,
      temperature_2m: [10, 11, 12, 13, 14],
      apparent_temperature: [9, 10, 11, 12, 13],
      relative_humidity_2m: [65, 62, 60, 59, 58],
      dew_point_2m: [4, 5, 5.5, 6, 6.1],
      precipitation_probability: [0, 5, 10, 10, 10],
      precipitation: [0, 0, 0, 0, 0],
      weather_code: [1, 1, 2, 2, 2],
      wind_speed_10m: [14, 15, 16, 17, 18],
      wind_direction_10m: [180, 185, 190, 192, 195],
      wind_gusts_10m: [20, 22, 24, 26, 28],
      visibility: [16093, 16093, 16093, 16093, 16093],
      uv_index: [1, 2, 3, 3.4, 3.0],
      cloud_cover: [20, 25, 30, 35, 40],
      pressure_msl: hourlyPressures,
      is_day: [1, 1, 1, 1, 1]
    },
    daily: {
      time: ['2026-12-23'],
      weather_code: [2],
      temperature_2m_max: [16.5],
      temperature_2m_min: [4.2],
      apparent_temperature_max: [15.0],
      apparent_temperature_min: [2.5],
      sunrise: ['2026-12-23T07:35'],
      sunset: ['2026-12-23T17:22'],
      daylight_duration: [35220],
      uv_index_max: [3.8],
      precipitation_sum: [0],
      precipitation_probability_max: [15],
      wind_speed_10m_max: [24],
      wind_gusts_10m_max: [36],
      wind_direction_10m_dominant: [190]
    }
  };
}

describe('src/api/openMeteo.js', () => {
  beforeEach(() => {
    clearOpenMeteoCache();
  });

  describe('fetchWeatherForecast', () => {
    it('constructs canonical Metric URL without custom headers and normalizes payload', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(makeMockForecastJson()), { status: 200 }));
      const data = await fetchWeatherForecast(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 1000 });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [calledUrl, init] = fetchMock.mock.calls[0];
      expect(calledUrl).toContain('https://api.open-meteo.com/v1/forecast?');
      expect(calledUrl).toContain('forecast_days=10');
      expect(calledUrl).toContain('past_hours=6');
      expect(calledUrl).toContain('forecast_hours=48');
      expect(calledUrl).toContain('timezone=auto');
      expect(calledUrl).toContain('dew_point_2m');
      expect(calledUrl).toContain('visibility');
      expect(calledUrl).toContain('uv_index');
      expect(calledUrl).toContain('precipitation_probability');
      expect(calledUrl).not.toContain('temperature_unit=');
      expect(calledUrl).not.toContain('wind_speed_unit=');
      expect(calledUrl).not.toContain('precipitation_unit=');
      expect(init).toBeUndefined();

      expect(data.current.temperatureC).toBe(14.2);
      expect(data.current.isDay).toBe(true);
      expect(data.pressureTrend3h).toEqual({ deltaHpa: 2.4, direction: 'rising' });
      expect(data.fetchedAtMs).toBe(1000);
    });

    it('preserves null for all 17 numeric current fields while keeping explicit 0 values and defaults', async () => {
      const nullJson = makeMockForecastJson();
      nullJson.current = {
        time: '2026-12-23T16:45',
        interval: null,
        temperature_2m: null,
        relative_humidity_2m: null,
        apparent_temperature: null,
        is_day: 1,
        precipitation: null,
        rain: null,
        showers: null,
        snowfall: null,
        weather_code: null,
        cloud_cover: null,
        pressure_msl: null,
        surface_pressure: null,
        wind_speed_10m: null,
        wind_direction_10m: null,
        wind_gusts_10m: null,
        dew_point_2m: null,
        visibility: null,
        uv_index: null,
        precipitation_probability: null
      };

      const nullFetch = vi.fn(async () => new Response(JSON.stringify(nullJson), { status: 200 }));
      const nullData = await fetchWeatherForecast(35.4676, -97.5164, { fetchImpl: nullFetch, nowMs: 2000 });

      expect(nullData.current).toEqual({
        time: '2026-12-23T16:45',
        interval: 900,
        temperatureC: null,
        relativeHumidity: null,
        apparentTemperatureC: null,
        isDay: true,
        precipitationMm: null,
        rainMm: null,
        showersMm: null,
        snowfallCm: null,
        weatherCode: -1,
        cloudCover: null,
        pressureMslHpa: null,
        surfacePressureHpa: null,
        windSpeedKmh: null,
        windDirectionDeg: null,
        windGustsKmh: null,
        dewPointC: null,
        visibilityM: null,
        uvIndex: null,
        precipitationProbability: null
      });
      expect(nullData.pressureTrend3h).toEqual({ deltaHpa: null, direction: 'steady' });

      clearOpenMeteoCache();

      const zeroJson = makeMockForecastJson({ currentPressure: 0 });
      zeroJson.current = {
        time: '2026-12-23T16:45',
        interval: 900,
        temperature_2m: 0,
        relative_humidity_2m: 0,
        apparent_temperature: 0,
        is_day: 0,
        precipitation: 0,
        rain: 0,
        showers: 0,
        snowfall: 0,
        weather_code: 0,
        cloud_cover: 0,
        pressure_msl: 0,
        surface_pressure: 0,
        wind_speed_10m: 0,
        wind_direction_10m: 0,
        wind_gusts_10m: 0,
        dew_point_2m: 0,
        visibility: 0,
        uv_index: 0,
        precipitation_probability: 0
      };

      const zeroFetch = vi.fn(async () => new Response(JSON.stringify(zeroJson), { status: 200 }));
      const zeroData = await fetchWeatherForecast(35.4676, -97.5164, { fetchImpl: zeroFetch, nowMs: 3000 });

      expect(zeroData.current).toEqual({
        time: '2026-12-23T16:45',
        interval: 900,
        temperatureC: 0,
        relativeHumidity: 0,
        apparentTemperatureC: 0,
        isDay: false,
        precipitationMm: 0,
        rainMm: 0,
        showersMm: 0,
        snowfallCm: 0,
        weatherCode: 0,
        cloudCover: 0,
        pressureMslHpa: 0,
        surfacePressureHpa: 0,
        windSpeedKmh: 0,
        windDirectionDeg: 0,
        windGustsKmh: 0,
        dewPointC: 0,
        visibilityM: 0,
        uvIndex: 0,
        precipitationProbability: 0
      });
    });

    it('computes 3-hour pressure trend for rising, falling, steady boundaries, and null', async () => {
      const cases = [
        { currentPressure: 1015.4, past: 1013.0, expected: { deltaHpa: 2.4, direction: 'rising' } },
        { currentPressure: 1010.2, past: 1012.0, expected: { deltaHpa: -1.8, direction: 'falling' } },
        { currentPressure: 1014.0, past: 1013.0, expected: { deltaHpa: 1.0, direction: 'steady' } },
        { currentPressure: 1012.0, past: 1013.0, expected: { deltaHpa: -1.0, direction: 'steady' } },
        { currentPressure: 1012.0, past: null, expected: { deltaHpa: null, direction: 'steady' } }
      ];

      for (let i = 0; i < cases.length; i++) {
        clearOpenMeteoCache();
        const c = cases[i];
        const json = makeMockForecastJson({
          currentPressure: c.currentPressure,
          hourlyPressures: [1012.0, c.past, 1014.0, 1014.8, 1015.2]
        });
        const fetchMock = vi.fn(async () => new Response(JSON.stringify(json), { status: 200 }));
        const res = await fetchWeatherForecast(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 5000 });
        expect(res.pressureTrend3h).toEqual(c.expected);
      }
    });

    it('caches forecast responses for 5 minutes and respects clearOpenMeteoCache()', async () => {
      const fetchMock = vi.fn(async () => new Response(JSON.stringify(makeMockForecastJson()), { status: 200 }));

      await fetchWeatherForecast(35.46761, -97.51641, { fetchImpl: fetchMock, nowMs: 10_000 });
      await fetchWeatherForecast(35.46764, -97.51644, { fetchImpl: fetchMock, nowMs: 10_000 + 299_999 });
      expect(fetchMock).toHaveBeenCalledTimes(1);

      await fetchWeatherForecast(35.46761, -97.51641, { fetchImpl: fetchMock, nowMs: 10_000 + 300_000 });
      expect(fetchMock).toHaveBeenCalledTimes(2);

      clearOpenMeteoCache();
      await fetchWeatherForecast(35.46761, -97.51641, { fetchImpl: fetchMock, nowMs: 10_000 + 300_001 });
      expect(fetchMock).toHaveBeenCalledTimes(3);
    });

    it('validates coordinates and normalizes HTTP, network, and abort errors', async () => {
      const fetchMock = vi.fn();
      await expect(fetchWeatherForecast(91, -97.5, { fetchImpl: fetchMock }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(fetchWeatherForecast(35, -181, { fetchImpl: fetchMock }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      await expect(fetchWeatherForecast(Number.NaN, -97, { fetchImpl: fetchMock }))
        .rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(fetchMock).not.toHaveBeenCalled();

      const http400 = vi.fn(async () => new Response(JSON.stringify({ error: true, reason: 'Bad coordinates' }), { status: 400 }));
      await expect(fetchWeatherForecast(35, -97, { fetchImpl: http400 }))
        .rejects.toMatchObject({ code: 'HTTP_ERROR', status: 400, message: 'Bad coordinates' });

      const netErr = vi.fn(async () => { throw new TypeError('Failed to fetch'); });
      await expect(fetchWeatherForecast(35, -97, { fetchImpl: netErr }))
        .rejects.toMatchObject({ code: 'NETWORK_ERROR' });

      const ac = new AbortController();
      ac.abort();
      await expect(fetchWeatherForecast(35, -97, { signal: ac.signal, fetchImpl: netErr }))
        .rejects.toMatchObject({ name: 'AbortError', code: 'ABORTED' });
    });

    it('classifies mid-flight AbortSignal during response.json() as ABORTED (not PARSE_ERROR)', async () => {
      const okAbortAc = new AbortController();
      const okAbortFetch = vi.fn(async () => /** @type {Response} */ (/** @type {unknown} */ ({
        ok: true,
        status: 200,
        async json() {
          okAbortAc.abort();
          throw new DOMException('The operation was aborted', 'AbortError');
        }
      })));

      const okErr = await fetchOpenMeteoJson('https://example.test/ok', {
        signal: okAbortAc.signal,
        fetchImpl: okAbortFetch
      }).catch((e) => e);
      expect(okErr).toBeInstanceOf(OpenMeteoError);
      expect(okErr).toMatchObject({ name: 'AbortError', code: 'ABORTED' });

      const errBodyAbortAc = new AbortController();
      const errBodyAbortFetch = vi.fn(async () => /** @type {Response} */ (/** @type {unknown} */ ({
        ok: false,
        status: 500,
        async json() {
          errBodyAbortAc.abort();
          throw new DOMException('The operation was aborted', 'AbortError');
        }
      })));

      const nonOkErr = await fetchOpenMeteoJson('https://example.test/err', {
        signal: errBodyAbortAc.signal,
        fetchImpl: errBodyAbortFetch
      }).catch((e) => e);
      expect(nonOkErr).toBeInstanceOf(OpenMeteoError);
      expect(nonOkErr).toMatchObject({ name: 'AbortError', code: 'ABORTED' });

      const concurrentAbortAc = new AbortController();
      const concurrentAbortFetch = vi.fn(async () => /** @type {Response} */ (/** @type {unknown} */ ({
        ok: true,
        status: 200,
        async json() {
          concurrentAbortAc.abort();
          return { current: {} };
        }
      })));

      await expect(fetchOpenMeteoJson('https://example.test/concurrent', {
        signal: concurrentAbortAc.signal,
        fetchImpl: concurrentAbortFetch
      })).rejects.toMatchObject({ name: 'AbortError', code: 'ABORTED' });
    });
  });

  describe('fetchAirQuality', () => {
    it('fetches US AQI, classifies all EPA bands, identifies dominant pollutant, and caches 15 min', async () => {
      const payload = {
        timezone: 'America/Chicago',
        utc_offset_seconds: -21600,
        current: {
          us_aqi: 68,
          us_aqi_pm2_5: 42,
          us_aqi_pm10: 25,
          us_aqi_ozone: 68,
          us_aqi_nitrogen_dioxide: 12,
          us_aqi_sulphur_dioxide: 4,
          us_aqi_carbon_monoxide: 2,
          pm2_5: 10.1,
          pm10: 21.4,
          ozone: 112.0,
          nitrogen_dioxide: 8.5,
          sulphur_dioxide: 1.2,
          carbon_monoxide: 220,
          uv_index: 4.1
        },
        hourly: {
          time: ['2026-12-23T16:00'],
          us_aqi: [68],
          pm2_5: [10.1],
          ozone: [112.0],
          uv_index: [4.1]
        }
      };

      const fetchMock = vi.fn(async () => new Response(JSON.stringify(payload), { status: 200 }));
      const aq = await fetchAirQuality(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 1000 });

      expect(fetchMock).toHaveBeenCalledTimes(1);
      const [url] = fetchMock.mock.calls[0];
      expect(url).toContain('https://air-quality-api.open-meteo.com/v1/air-quality?');
      expect(url).toContain('domains=auto');
      expect(url).toContain('forecast_days=2');

      expect(aq.usAqi).toBe(68);
      expect(aq.category).toBe('Moderate');
      expect(aq.dominantPollutant).toEqual({ key: 'ozone', label: 'Ozone (O₃)', subIndex: 68 });

      // Cached at 14m59s, expired at 15m00s
      await fetchAirQuality(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 1000 + 14 * 60_000 + 59_000 });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      await fetchAirQuality(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 1000 + 15 * 60_000 });
      expect(fetchMock).toHaveBeenCalledTimes(2);
    });

    it('handles all EPA AQI bands and null sub-indices safely', async () => {
      const bands = [
        [25, 'Good'],
        [75, 'Moderate'],
        [125, 'Unhealthy for Sensitive Groups'],
        [175, 'Unhealthy'],
        [250, 'Very Unhealthy'],
        [350, 'Hazardous'],
        [null, 'Unknown']
      ];

      for (const [aqi, expectedCategory] of bands) {
        clearOpenMeteoCache();
        const fetchMock = vi.fn(async () =>
          new Response(JSON.stringify({
            current: {
              us_aqi: aqi,
              us_aqi_pm2_5: null,
              us_aqi_pm10: null,
              us_aqi_ozone: null,
              us_aqi_nitrogen_dioxide: null,
              us_aqi_sulphur_dioxide: null,
              us_aqi_carbon_monoxide: null
            }
          }), { status: 200 })
        );
        const res = await fetchAirQuality(35.4676, -97.5164, { fetchImpl: fetchMock, nowMs: 2000 });
        expect(res.category).toBe(expectedCategory);
        expect(res.dominantPollutant).toBeNull();
      }
    });
  });

  describe('fetchBatchCurrentWeather', () => {
    it('returns [] without fetching when given empty array', async () => {
      const fetchMock = vi.fn();
      const res = await fetchBatchCurrentWeather([], { fetchImpl: fetchMock });
      expect(res).toEqual([]);
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('normalizes single-object response for 1 location and array response for N locations', async () => {
      const singleMock = vi.fn(async () =>
        new Response(JSON.stringify({ current: { temperature_2m: 21.5, weather_code: 0, is_day: 1 } }), { status: 200 })
      );
      const single = await fetchBatchCurrentWeather([{ lat: 25.76, lon: -80.19 }], { fetchImpl: singleMock });
      expect(single).toEqual([{ temperatureC: 21.5, weatherCode: 0, isDay: true }]);

      const multiMock = vi.fn(async () =>
        new Response(JSON.stringify([
          { current: { temperature_2m: 12.0, weather_code: 3, is_day: 0 } },
          { current: { temperature_2m: -4.5, weather_code: 71, is_day: 1 } }
        ]), { status: 200 })
      );
      const multi = await fetchBatchCurrentWeather(
        [{ lat: 35.46, lon: -97.51 }, { lat: 41.87, lon: -87.62 }],
        { fetchImpl: multiMock }
      );
      expect(multi).toEqual([
        { temperatureC: 12.0, weatherCode: 3, isDay: false },
        { temperatureC: -4.5, weatherCode: 71, isDay: true }
      ]);
    });

    it('preserves null temperatureC and explicit 0 temperatureC in batch responses', async () => {
      const batchMock = vi.fn(async () =>
        new Response(JSON.stringify([
          { current: { temperature_2m: null, weather_code: null, is_day: 1 } },
          { current: { temperature_2m: 0, weather_code: 0, is_day: 0 } }
        ]), { status: 200 })
      );
      const batch = await fetchBatchCurrentWeather(
        [{ lat: 35.46, lon: -97.51 }, { lat: 41.87, lon: -87.62 }],
        { fetchImpl: batchMock }
      );
      expect(batch).toEqual([
        { temperatureC: null, weatherCode: -1, isDay: true },
        { temperatureC: 0, weatherCode: 0, isDay: false }
      ]);
    });

    it('exposes OpenMeteoError prototype cleanly', () => {
      const err = new OpenMeteoError('Aborted', { code: 'ABORTED' });
      expect(err).toBeInstanceOf(Error);
      expect(err.name).toBe('AbortError');
      expect(err.code).toBe('ABORTED');
    });
  });
});
