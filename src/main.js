/**
 * ATMOS — Application bootstrap, reactive store wiring, live Open-Meteo & AWS NEXRAD
 * Level 2 orchestration, bidirectional City <-> Radar sync, playback loop, and keyboard shortcuts.
 *
 * @import {
 *   AppState,
 *   BasemapStyle,
 *   NexradStation,
 *   NexradStationWithDistance,
 *   RadarProduct,
 *   RasterizedSweep,
 *   S3ScanEntry,
 *   ThemeMode,
 *   UnitSystem,
 *   WeatherLocation
 * } from './state/types.js'
 * @import { LiveStationStatus } from './map/siteButtons.js'
 * @import { ProcessScanResult } from './radar/pipeline.js'
 * @import { RadarWorkerBridge } from './radar/workerBridge.js'
 */

import { getBrowserGeolocation, searchLocations } from './api/geocoding.js';
import {
  fetchAirQuality,
  fetchBatchCurrentWeather,
  fetchWeatherForecast
} from './api/openMeteo.js';
import { getBasemapConfig } from './map/basemaps.js';
import { createRadarMap } from './map/radarMap.js';
import { createSiteButtonsController } from './map/siteButtons.js';
import { getLegendStops } from './radar/colorTables.js';
import { fetchScanRange, listRecentScans } from './radar/s3Client.js';
import {
  fetchLiveRadarStatuses,
  findNearestStations,
  getStationById,
  loadStations
} from './radar/stations.js';
import { createRadarWorkerBridge } from './radar/workerBridge.js';
import {
  createInitialState,
  createStore,
  loadPersistedPrefs,
  parseHashState,
  savePersistedPrefs,
  serializeHashState
} from './state/store.js';
import { createRadarControls } from './ui/radarControls.js';
import { createSearchHeader } from './ui/searchHeader.js';
import { createStatusBannerController } from './ui/statusBanner.js';
import { createWeatherPanel } from './ui/weatherPanel.js';

const INITIAL_RANGE_BYTES = 1_835_008; // 1.75 MiB (0..1835007)
const CONTINUATION_CHUNK_BYTES = 1_048_576; // 1 MiB
const MAX_ADAPTIVE_CHUNKS = 10;
const MAX_SCAN_FETCH_BYTES = 12 * 1024 * 1024;
const LOOP_SCAN_LIMIT = 6;
const SCAN_BUFFER_CACHE_MAX = 8;
const MAX_RECENT_SITES = 6;
const MAX_FAVORITES = 25;
const AUTO_SYNC_DISTANCE_KM = 40;
const AUTO_REFRESH_INTERVAL_MS = 5 * 60 * 1000;
const SCAN_AGE_TICK_MS = 30_000;
const BASE_FRAME_INTERVAL_MS = 700;
const SPEED_OPTIONS = Object.freeze([0.5, 1, 2, 4]);

/**
 * Determine whether a keyboard event target is an editable field where global
 * single-key shortcuts must not interfere with typing.
 * @param {EventTarget | null} target
 * @returns {boolean}
 */
export function isEditableTarget(target) {
  if (!target || typeof target !== 'object') return false;
  const el = /** @type {Element & { isContentEditable?: boolean }} */ (target);
  if (el.isContentEditable) return true;
  const tag = typeof el.tagName === 'string' ? el.tagName.toUpperCase() : '';
  if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') {
    return true;
  }
  if (typeof el.closest === 'function') {
    return Boolean(el.closest('input, select, textarea, [contenteditable]'));
  }
  return false;
}

/**
 * @param {WeatherLocation} a
 * @param {WeatherLocation} b
 * @returns {boolean}
 */
function sameLocation(a, b) {
  return Math.abs(a.lat - b.lat) < 0.001 && Math.abs(a.lon - b.lon) < 0.001;
}

/**
 * Classify a station's live NWS operational status string.
 * @param {LiveStationStatus | undefined} liveStatus
 * @returns {'operational' | 'unavailable' | 'unknown'}
 */
function classifyLiveStationStatus(liveStatus) {
  const raw = typeof liveStatus?.status === 'string' ? liveStatus.status.trim().toLowerCase() : '';
  if (!raw) return 'unknown';
  if (
    raw === 'active' ||
    raw === 'operate' ||
    raw === 'operational' ||
    raw === 'online' ||
    raw === 'normal' ||
    raw === 'ok'
  ) {
    return 'operational';
  }
  if (
    raw.includes('down') ||
    raw.includes('maint') ||
    raw.includes('offline') ||
    raw.includes('outage') ||
    raw.includes('inactive') ||
    raw.includes('inop') ||
    raw.includes('standby') ||
    raw.includes('decomm') ||
    raw.includes('error') ||
    raw.includes('fail')
  ) {
    return 'unavailable';
  }
  return 'unknown';
}

/**
 * Pick the closest operational alternative radar station ID, excluding `currentSiteId`.
 * Prefers operational sites in `liveStatuses`, skips down/maintenance sites when possible,
 * and falls back to the closest non-current station if statuses are missing or all sites are down.
 * @param {{
 *   currentSiteId: string,
 *   nearestStations: NexradStationWithDistance[],
 *   stations: NexradStation[],
 *   location: WeatherLocation,
 *   liveStatuses: Map<string, LiveStationStatus>
 * }} params
 * @returns {string | null}
 */
function selectAlternativeRadarSite({
  currentSiteId,
  nearestStations,
  stations,
  location,
  liveStatuses
}) {
  const currentUpper = typeof currentSiteId === 'string' ? currentSiteId.trim().toUpperCase() : '';

  /**
   * @param {NexradStation[]} candidateList
   * @returns {{ operational: string | null, unknown: string | null, first: string | null }}
   */
  function scanCandidates(candidateList) {
    /** @type {string | null} */
    let operational = null;
    /** @type {string | null} */
    let unknown = null;
    /** @type {string | null} */
    let first = null;

    for (const station of candidateList) {
      if (!station?.id) continue;
      if (station.id.toUpperCase() === currentUpper) continue;
      if (first === null) {
        first = station.id;
      }
      if (liveStatuses.size === 0) {
        return { operational: null, unknown: first, first };
      }
      const statusInfo =
        liveStatuses.get(station.id) ?? liveStatuses.get(station.id.toUpperCase());
      const classification = classifyLiveStationStatus(statusInfo);
      if (classification === 'operational') {
        operational = station.id;
        break;
      }
      if (classification === 'unknown' && unknown === null) {
        unknown = station.id;
      }
    }

    return { operational, unknown, first };
  }

  const nearestList = nearestStations.map((entry) => entry.station);
  const nearestPick = scanCandidates(nearestList);
  if (nearestPick.operational) {
    return nearestPick.operational;
  }
  if (liveStatuses.size === 0 && nearestPick.first) {
    return nearestPick.first;
  }

  if (stations.length > nearestList.length) {
    const allNearest = findNearestStations(stations, location.lat, location.lon, stations.length).map(
      (entry) => entry.station
    );
    const allPick = scanCandidates(allNearest);
    return allPick.operational ?? allPick.unknown ?? allPick.first;
  }

  return nearestPick.unknown ?? nearestPick.first;
}

/**
 * Check if an error represents an intentional AbortController cancellation.
 * @param {unknown} err
 * @returns {boolean}
 */
function isAbortError(err) {
  if (!err || typeof err !== 'object') return false;
  const e = /** @type {{ name?: string, code?: string }} */ (err);
  return e.name === 'AbortError' || e.code === 'ABORTED';
}

/**
 * Check whether the store's current elevation still matches the snapshot captured
 * before an async decode, treating an auto-tilt `null` -> resolved elevation
 * transition for the same sweep as matching rather than a user tilt switch.
 * @param {number | null} expectedElev
 * @param {number | null} currentElev
 * @param {ProcessScanResult | null | undefined} result
 * @returns {boolean}
 */
function doesElevationMatchSnapshot(expectedElev, currentElev, result) {
  if (expectedElev !== null) {
    return currentElev === expectedElev;
  }
  if (currentElev === null) {
    return true;
  }
  const resolvedElev =
    result?.resolvedElevationNumber ?? result?.sweep?.elevationNumber ?? null;
  return resolvedElev !== null && currentElev === resolvedElev;
}

/**
 * Push a site ICAO to the front of recentSiteIds (deduped, capped).
 * @param {string[]} current
 * @param {string} icao
 * @returns {string[]}
 */
function prependRecentSite(current, icao) {
  const upper = icao.trim().toUpperCase();
  return [upper, ...current.filter((id) => id !== upper)].slice(0, MAX_RECENT_SITES);
}

/**
 * Create and start the ATMOS Weather & NEXRAD Radar application controller.
 * @param {{
 *   document?: Document,
 *   window?: Window,
 *   storage?: Storage | null,
 *   leaflet?: typeof L,
 *   workerBridge?: RadarWorkerBridge,
 *   loadStationsFn?: typeof loadStations,
 *   fetchLiveRadarStatusesFn?: typeof fetchLiveRadarStatuses,
 *   fetchWeatherForecastFn?: typeof fetchWeatherForecast,
 *   fetchAirQualityFn?: typeof fetchAirQuality,
 *   fetchBatchWeatherFn?: typeof fetchBatchCurrentWeather,
 *   searchLocationsFn?: typeof searchLocations,
 *   getBrowserGeolocationFn?: typeof getBrowserGeolocation,
 *   listRecentScansFn?: typeof listRecentScans,
 *   fetchScanRangeFn?: typeof fetchScanRange,
 *   stationsUrl?: string
 * }} [options]
 */
export function createApp(options = {}) {
  const doc = options.document ?? document;
  const win = options.window ?? window;
  const storage =
    options.storage !== undefined
      ? options.storage
      : typeof win.localStorage !== 'undefined'
        ? win.localStorage
        : null;

  const boundFetch =
    typeof win.fetch === 'function'
      ? /** @type {typeof fetch} */ ((input, init) => win.fetch(input, init))
      : undefined;

  const loadStationsFn = options.loadStationsFn ?? loadStations;
  const fetchLiveStatusesFn = options.fetchLiveRadarStatusesFn ?? fetchLiveRadarStatuses;
  const fetchForecastFn = options.fetchWeatherForecastFn ?? fetchWeatherForecast;
  const fetchAqFn = options.fetchAirQualityFn ?? fetchAirQuality;
  const fetchBatchWeatherFn = options.fetchBatchWeatherFn ?? fetchBatchCurrentWeather;
  const searchLocationsFn = options.searchLocationsFn ?? searchLocations;
  const getGeolocationFn = options.getBrowserGeolocationFn ?? getBrowserGeolocation;
  const listScansFn = options.listRecentScansFn ?? listRecentScans;
  const fetchRangeFn = options.fetchScanRangeFn ?? fetchScanRange;
  const stationsUrl = options.stationsUrl ?? './data/nexrad-stations.json';

  const rawAppShellEl = /** @type {HTMLElement | null} */ (doc.getElementById('app-shell'));
  const rawHeaderEl = /** @type {HTMLElement | null} */ (doc.getElementById('app-header'));
  const rawBannerHostEl = /** @type {HTMLElement | null} */ (doc.getElementById('global-banners'));
  const mainEl = /** @type {HTMLElement | null} */ (doc.getElementById('main-content'));
  const mapStageEl = /** @type {HTMLElement | null} */ (doc.querySelector('.map-stage'));
  const rawMapCanvasEl = /** @type {HTMLElement | null} */ (doc.getElementById('radar-map-canvas'));
  const rawOverlayHostEl = /** @type {HTMLElement | null} */ (
    doc.getElementById('radar-overlay-host')
  );
  const rawWeatherPanelEl = /** @type {HTMLElement | null} */ (
    doc.getElementById('weather-panel')
  );

  if (
    !rawAppShellEl ||
    !rawHeaderEl ||
    !rawBannerHostEl ||
    !rawMapCanvasEl ||
    !rawOverlayHostEl ||
    !rawWeatherPanelEl
  ) {
    throw new Error('ATMOS mount failed: missing required #app-shell DOM landmarks');
  }

  const appShellEl = rawAppShellEl;
  const headerEl = rawHeaderEl;
  const bannerHostEl = rawBannerHostEl;
  const mapCanvasEl = rawMapCanvasEl;
  const overlayHostEl = rawOverlayHostEl;
  const weatherPanelEl = rawWeatherPanelEl;

  const prefs = loadPersistedPrefs(storage);
  const initialRawHash = win.location?.hash ?? '';
  const initialHashState = parseHashState(initialRawHash);
  const store = createStore(createInitialState({ prefs, hash: initialRawHash }));

  // Ensure initial offline status reflects runtime navigator.onLine
  if (typeof win.navigator !== 'undefined' && win.navigator.onLine === false) {
    store.setState({ isOffline: true });
  }

  doc.documentElement.setAttribute('data-theme', store.getState().theme);

  let destroyed = false;
  let lastWrittenHash = '';

  /** @type {NexradStation[]} */
  let stations = [];
  /** @type {NexradStationWithDistance[]} */
  let nearestStations = [];
  /** @type {Map<string, LiveStationStatus>} */
  let liveStatuses = new Map();
  /** @type {string | null} */
  let geolocationError = null;

  // Radar playback & loop state
  /** @type {S3ScanEntry[]} */
  let loopScans = [];
  /** @type {Array<ProcessScanResult | null>} */
  let loopResults = [];
  /** @type {Array<{ gen: number, product: RadarProduct, elevationNumber: number | null, clearAir: boolean } | null>} */
  let loopResultMeta = [];
  let activeFrameIndex = 0;
  let isPlaying = false;
  let speedIdx = 1; // default 1x
  let isFullscreen = false;
  let vcp = /** @type {number | null} */ (null);
  let scanTimeMs = /** @type {number | null} */ (null);
  /** @type {import('./state/types.js').ElevationOption[]} */
  let availableElevations = [];
  /** @type {RadarProduct[]} */
  let availableProducts = ['REF', 'VEL', 'RHO', 'ZDR'];
  /** @type {number | null} */
  let autoRefreshNextMs = null;

  // Bounded LRU cache of raw scan buffers (key -> Uint8Array) for instant product/tilt switches & Range appends
  /** @type {Map<string, Uint8Array>} */
  const scanBufferCache = new Map();

  // Concurrency tokens & abort controllers
  /** @type {AbortController | null} */
  let weatherAbort = null;
  /** @type {AbortController | null} */
  let aqAbort = null;
  /** @type {AbortController | null} */
  let radarAbort = null;
  /** @type {AbortController | null} */
  let radarPollAbort = null;
  let activeLoadToken = 0;
  let frameRenderToken = 0;
  let loopRenderGeneration = 0;

  // Timers
  /** @type {ReturnType<typeof setTimeout> | null} */
  let playbackTimer = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let autoRefreshTimer = null;
  /** @type {ReturnType<typeof setInterval> | null} */
  let scanAgeTimer = null;

  const workerBridge = options.workerBridge ?? createRadarWorkerBridge();

  /**
   * @param {string} scanKey
   * @param {Uint8Array} bytes
   */
  function cacheScanBuffer(scanKey, bytes) {
    scanBufferCache.delete(scanKey);
    scanBufferCache.set(scanKey, bytes);
    while (scanBufferCache.size > SCAN_BUFFER_CACHE_MAX) {
      const oldest = scanBufferCache.keys().next().value;
      if (oldest === undefined) break;
      scanBufferCache.delete(oldest);
    }
  }

  /**
   * @param {AppState} state
   */
  function persistPrefsFromState(state) {
    savePersistedPrefs(
      {
        units: state.units,
        theme: state.theme,
        basemap: state.basemap,
        opacity: state.radarOpacity,
        rangeRings: state.rangeRings,
        autoSync: state.autoSync,
        clearAir: state.clearAir,
        favorites: state.favorites,
        lastLocation: state.location
      },
      storage
    );
  }

  /**
   * @param {AppState} state
   */
  function syncUrlHash(state) {
    const nextHash = serializeHashState(state);
    if (!nextHash || !win.location) return;
    if (win.location.hash === nextHash) {
      lastWrittenHash = nextHash;
      return;
    }
    lastWrittenHash = nextHash;
    if (typeof win.history?.replaceState === 'function') {
      win.history.replaceState(null, '', nextHash);
    } else {
      win.location.hash = nextHash;
    }
  }

  /**
   * @param {string} siteId
   * @returns {NexradStation | null}
   */
  function resolveStation(siteId) {
    return getStationById(stations, siteId);
  }

  /**
   * Synchronize the Radar HUD controls with current state and loop metadata.
   * @param {number} [nowMs]
   */
  function syncRadarControls(nowMs = Date.now()) {
    const state = store.getState();
    const activeStation = resolveStation(state.radarSiteId);
    const frameTimesMs = loopScans.map((s) => s.scanTimeMs);

    radarControls.update({
      siteId: state.radarSiteId,
      siteName: activeStation?.name,
      siteState: activeStation?.state,
      product: state.radarProduct,
      availableProducts,
      elevationNumber: state.radarElevationNumber,
      availableElevations,
      vcp,
      scanTimeMs,
      timezone: state.forecast?.timezone,
      frameIndex: activeFrameIndex,
      frameCount: loopScans.length,
      frameTimesMs,
      isPlaying,
      speedMultiplier: SPEED_OPTIONS[speedIdx],
      opacity: state.radarOpacity,
      clearAir: state.clearAir,
      rangeRings: state.rangeRings,
      basemap: state.basemap,
      autoRefresh: state.autoRefresh,
      autoRefreshNextMs,
      isFullscreen,
      loading: state.radarLoading,
      legendStops: getLegendStops(state.radarProduct, {
        showClearAir: state.clearAir,
        unitSystem: state.units
      }),
      nowMs
    });
  }

  /**
   * Synchronize all mounted UI panels with current store state.
   * @param {AppState} state
   */
  function syncAllViews(state) {
    if (destroyed) return;
    doc.documentElement.setAttribute('data-theme', state.theme);
    searchHeader.update(state);
    weatherPanel.update({
      ...state,
      nearestStation: nearestStations[0] ?? null
    });
    statusBanner.update({
      ...state,
      geolocationError,
      canSwitchNearestRadar: Boolean(
        selectAlternativeRadarSite({
          currentSiteId: state.radarSiteId,
          nearestStations,
          stations,
          location: state.location,
          liveStatuses
        })
      )
    });
    siteButtons?.update({
      activeSiteId: state.radarSiteId,
      location: state.location,
      nearestStations,
      recentSiteIds: state.recentSiteIds,
      autoSync: state.autoSync,
      units: state.units,
      liveStatuses
    });
    syncRadarControls();
  }

  /**
   * Stop loop playback timer cleanly.
   */
  function stopPlaybackTimer() {
    if (playbackTimer !== null) {
      clearTimeout(playbackTimer);
      playbackTimer = null;
    }
  }

  function stopPlayback() {
    isPlaying = false;
    stopPlaybackTimer();
    syncRadarControls();
  }

  function scheduleNextPlaybackTick() {
    stopPlaybackTimer();
    if (destroyed || !isPlaying || loopScans.length <= 1) return;

    const speed = SPEED_OPTIONS[speedIdx];
    const baseDelay = Math.round(BASE_FRAME_INTERVAL_MS / speed);
    const delay =
      activeFrameIndex === loopScans.length - 1 ? Math.round(baseDelay * 1.4) : baseDelay;

    playbackTimer = setTimeout(async () => {
      if (destroyed || !isPlaying || loopScans.length <= 1) return;
      const nextIdx = (activeFrameIndex + 1) % loopScans.length;
      await showFrameAtIndex(nextIdx);
      if (destroyed || !isPlaying) return;
      scheduleNextPlaybackTick();
    }, delay);
  }

  /**
   * Decode a scan with adaptive Range continuation until target sweep is complete
   * or safety caps are reached.
   * @param {S3ScanEntry} scan
   * @param {NexradStation | null} station
   * @param {{
   *   product: RadarProduct,
   *   elevationNumber: number | null,
   *   clearAir: boolean,
   *   signal: AbortSignal,
   *   supersede?: boolean
   * }} opts
   * @returns {Promise<ProcessScanResult>}
   */
  async function decodeScanWithContinuation(scan, station, opts) {
    /** @type {Uint8Array} */
    let bytes;
    const cachedBytes = scanBufferCache.get(scan.key);
    if (cachedBytes) {
      bytes = cachedBytes;
    } else {
      const initialEnd = Math.min(INITIAL_RANGE_BYTES - 1, Math.max(0, scan.size - 1));
      bytes = await fetchRangeFn(scan, 0, initialEnd, {
        signal: opts.signal,
        fetchImpl: boundFetch
      });
      cacheScanBuffer(scan.key, bytes);
    }

    let result = await workerBridge.processScan({
      volumeKey: scan.key,
      bytes,
      icao: scan.icao,
      siteLat: station?.lat,
      siteLon: station?.lon,
      product: opts.product,
      elevationNumber: opts.elevationNumber,
      showClearAir: opts.clearAir,
      signal: opts.signal,
      supersede: opts.supersede
    });

    let chunks = 0;
    while (
      result.needsMoreBytes &&
      bytes.byteLength < scan.size &&
      bytes.byteLength < MAX_SCAN_FETCH_BYTES &&
      chunks < MAX_ADAPTIVE_CHUNKS
    ) {
      if (opts.signal.aborted) {
        const abortErr = new Error('Aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      }

      const nextStart = bytes.byteLength;
      const nextEnd = Math.min(scan.size - 1, nextStart + CONTINUATION_CHUNK_BYTES - 1);
      if (nextStart > nextEnd) break;

      const extra = await fetchRangeFn(scan, nextStart, nextEnd, {
        signal: opts.signal,
        fetchImpl: boundFetch
      });
      if (extra.byteLength === 0) break;

      /** @type {Uint8Array} */
      const merged = new Uint8Array(bytes.byteLength + extra.byteLength);
      merged.set(bytes, 0);
      merged.set(extra, bytes.byteLength);
      bytes = merged;
      cacheScanBuffer(scan.key, bytes);
      chunks += 1;

      result = await workerBridge.processScan({
        volumeKey: scan.key,
        bytes,
        icao: scan.icao,
        siteLat: station?.lat,
        siteLon: station?.lon,
        product: opts.product,
        elevationNumber: opts.elevationNumber,
        showClearAir: opts.clearAir,
        signal: opts.signal,
        supersede: opts.supersede
      });
    }

    return result;
  }

  /**
   * Apply a decoded ProcessScanResult to the map and HUD metadata.
   * @param {ProcessScanResult} result
   * @param {number} frameIndex
   * @param {{ gen: number, product: RadarProduct, elevationNumber: number | null, clearAir: boolean }} [meta]
   */
  function applyFrameResult(result, frameIndex, meta) {
    loopResults[frameIndex] = result;
    if (meta) {
      loopResultMeta[frameIndex] = meta;
    }
    vcp = result.vcp || vcp;
    scanTimeMs = result.sweep?.scanTimeMs ?? result.header.scanTimeMs ?? scanTimeMs;
    if (result.availableElevations.length > 0) {
      availableElevations = result.availableElevations;
    }
    if (result.availableProducts.length > 0) {
      availableProducts = result.availableProducts;
    }

    const state = store.getState();
    if (result.sweep) {
      radarMap.setRadarOverlay(result.sweep, state.radarOpacity);
      store.setState({
        radarLoading: false,
        radarError: null,
        radarElevationNumber:
          result.resolvedElevationNumber ?? state.radarElevationNumber
      });
    } else {
      radarMap.clearRadarOverlay();
      store.setState({
        radarLoading: false,
        radarError: null
      });
    }
    syncRadarControls();
  }

  /**
   * Display or decode-on-demand a specific frame index in the current loop.
   * @param {number} targetIdx
   */
  async function showFrameAtIndex(targetIdx) {
    if (destroyed || loopScans.length === 0) return;
    const token = ++frameRenderToken;
    const myLoadToken = activeLoadToken;
    const myGen = loopRenderGeneration;
    const clampedIdx = Math.max(0, Math.min(loopScans.length - 1, targetIdx));
    activeFrameIndex = clampedIdx;
    syncRadarControls();

    const currentState = store.getState();
    const mySite = currentState.radarSiteId;
    const myProd = currentState.radarProduct;
    const myElev = currentState.radarElevationNumber;
    const myClearAir = currentState.clearAir;

    const cachedResult = loopResults[clampedIdx];
    const cachedMeta = loopResultMeta[clampedIdx];
    if (
      cachedResult &&
      cachedResult.sweep &&
      cachedResult.sweep.product === myProd &&
      (!cachedMeta ||
        (cachedMeta.gen === myGen &&
          cachedMeta.product === myProd &&
          cachedMeta.clearAir === myClearAir &&
          (myElev === null || cachedMeta.elevationNumber === myElev)))
    ) {
      applyFrameResult(cachedResult, clampedIdx, {
        gen: myGen,
        product: myProd,
        elevationNumber:
          cachedResult.resolvedElevationNumber ?? cachedResult.sweep?.elevationNumber ?? myElev,
        clearAir: myClearAir
      });
      return;
    }

    const scan = loopScans[clampedIdx];
    const station = resolveStation(mySite);
    const signal = radarAbort?.signal ?? new AbortController().signal;

    try {
      const result = await decodeScanWithContinuation(scan, station, {
        product: myProd,
        elevationNumber: myElev,
        clearAir: myClearAir,
        signal,
        supersede: true
      });
      if (
        destroyed ||
        token !== frameRenderToken ||
        myLoadToken !== activeLoadToken ||
        myGen !== loopRenderGeneration ||
        activeFrameIndex !== clampedIdx
      ) {
        return;
      }
      const latest = store.getState();
      if (
        latest.radarSiteId !== mySite ||
        latest.radarProduct !== myProd ||
        !doesElevationMatchSnapshot(myElev, latest.radarElevationNumber, result) ||
        latest.clearAir !== myClearAir
      ) {
        return;
      }
      applyFrameResult(result, clampedIdx, {
        gen: myGen,
        product: myProd,
        elevationNumber: result.resolvedElevationNumber ?? result.sweep?.elevationNumber ?? myElev,
        clearAir: myClearAir
      });
    } catch (err) {
      if (
        isAbortError(err) ||
        destroyed ||
        token !== frameRenderToken ||
        myLoadToken !== activeLoadToken ||
        myGen !== loopRenderGeneration
      ) {
        return;
      }
      stopPlayback();
      store.setState({
        radarLoading: false,
        radarError: err instanceof Error ? err.message : 'Failed to decode radar sweep'
      });
    }
  }

  /**
   * Prefetch remaining loop frames (0..N-2) in background after latest frame paints.
   * @param {number} myLoadToken
   * @param {AbortSignal} signal
   * @param {number} myGen
   */
  async function prefetchRemainingFrames(myLoadToken, signal, myGen) {
    for (let idx = loopScans.length - 2; idx >= 0; idx--) {
      if (
        destroyed ||
        signal.aborted ||
        myLoadToken !== activeLoadToken ||
        myGen !== loopRenderGeneration
      ) {
        return;
      }
      if (loopResults[idx]) continue;

      const state = store.getState();
      const mySite = state.radarSiteId;
      const myProd = state.radarProduct;
      const myElev = state.radarElevationNumber;
      const myClearAir = state.clearAir;
      const station = resolveStation(mySite);
      const scan = loopScans[idx];
      if (!scan) continue;

      try {
        const result = await decodeScanWithContinuation(scan, station, {
          product: myProd,
          elevationNumber: myElev,
          clearAir: myClearAir,
          signal,
          supersede: false
        });
        if (
          destroyed ||
          signal.aborted ||
          myLoadToken !== activeLoadToken ||
          myGen !== loopRenderGeneration
        ) {
          return;
        }
        const latest = store.getState();
        if (
          latest.radarSiteId !== mySite ||
          latest.radarProduct !== myProd ||
          !doesElevationMatchSnapshot(myElev, latest.radarElevationNumber, result) ||
          latest.clearAir !== myClearAir
        ) {
          return;
        }
        loopResults[idx] = result;
        loopResultMeta[idx] = {
          gen: myGen,
          product: myProd,
          elevationNumber:
            result.resolvedElevationNumber ?? result.sweep?.elevationNumber ?? myElev,
          clearAir: myClearAir
        };
      } catch (err) {
        if (
          isAbortError(err) ||
          signal.aborted ||
          myLoadToken !== activeLoadToken ||
          myGen !== loopRenderGeneration
        ) {
          return;
        }
        // Non-fatal background prefetch error on older frame; keep going
      }
    }
  }

  /**
   * Load weather forecast and air quality in parallel with AbortController & fault isolation.
   * @param {WeatherLocation} location
   */
  async function loadWeatherForLocation(location) {
    weatherAbort?.abort();
    aqAbort?.abort();
    const controller = new AbortController();
    weatherAbort = controller;
    const { signal } = controller;

    store.setState({
      forecastLoading: true,
      forecastError: null,
      airQualityLoading: true,
      airQualityError: null
    });

    const [forecastOutcome, aqOutcome] = await Promise.allSettled([
      fetchForecastFn(location.lat, location.lon, { signal }),
      fetchAqFn(location.lat, location.lon, { signal })
    ]);

    if (destroyed || signal.aborted) return;

    if (forecastOutcome.status === 'fulfilled') {
      store.setState({
        forecast: forecastOutcome.value,
        forecastLoading: false,
        forecastError: null
      });
    } else if (!isAbortError(forecastOutcome.reason)) {
      store.setState({
        forecastLoading: false,
        forecastError:
          forecastOutcome.reason instanceof Error
            ? forecastOutcome.reason.message
            : 'Unable to load weather forecast'
      });
    }

    if (aqOutcome.status === 'fulfilled') {
      store.setState({
        airQuality: aqOutcome.value,
        airQualityLoading: false,
        airQualityError: null
      });
    } else if (!isAbortError(aqOutcome.reason)) {
      store.setState({
        airQuality: null,
        airQualityLoading: false,
        airQualityError:
          aqOutcome.reason instanceof Error
            ? aqOutcome.reason.message
            : 'Air quality unavailable'
      });
    }
  }

  /**
   * Retry only Air Quality without disturbing active Forecast.
   */
  async function retryAirQuality() {
    aqAbort?.abort();
    const controller = new AbortController();
    aqAbort = controller;
    const { signal } = controller;
    const loc = store.getState().location;

    store.setState({ airQualityLoading: true, airQualityError: null });
    try {
      const aq = await fetchAqFn(loc.lat, loc.lon, { signal });
      if (destroyed || signal.aborted) return;
      store.setState({ airQuality: aq, airQualityLoading: false, airQualityError: null });
    } catch (err) {
      if (destroyed || signal.aborted || isAbortError(err)) return;
      store.setState({
        airQualityLoading: false,
        airQualityError: err instanceof Error ? err.message : 'Air quality unavailable'
      });
    }
  }

  /**
   * Fetch recent scans for `icao`, decode newest scan first, and prefetch loop frames.
   * @param {string} icao
   * @param {{ preserveIfSameNewest?: boolean }} [opts]
   */
  async function loadRadarSite(icao, opts = {}) {
    radarPollAbort?.abort();
    radarPollAbort = null;

    const targetSite = icao.trim().toUpperCase();
    const canPreserveSameNewest =
      Boolean(opts.preserveIfSameNewest) &&
      loopScans.length > 0 &&
      targetSite === store.getState().radarSiteId.trim().toUpperCase() &&
      (loopScans[loopScans.length - 1]?.icao ?? '').trim().toUpperCase() === targetSite;

    /** @type {S3ScanEntry[] | null} */
    let prefetchedScans = null;

    if (canPreserveSameNewest) {
      const pollAbort = new AbortController();
      radarPollAbort = pollAbort;
      const observedLoadToken = activeLoadToken;
      const prevLastKey = loopScans[loopScans.length - 1]?.key;

      try {
        const polledScans = await listScansFn(targetSite, {
          limit: LOOP_SCAN_LIMIT,
          signal: pollAbort.signal,
          fetchImpl: boundFetch
        });
        if (radarPollAbort === pollAbort) {
          radarPollAbort = null;
        }
        if (
          destroyed ||
          pollAbort.signal.aborted ||
          observedLoadToken !== activeLoadToken ||
          store.getState().radarSiteId.trim().toUpperCase() !== targetSite
        ) {
          return;
        }
        if (
          polledScans &&
          polledScans.length > 0 &&
          polledScans[polledScans.length - 1]?.key === prevLastKey
        ) {
          return;
        }
        prefetchedScans = polledScans;
      } catch (err) {
        if (radarPollAbort === pollAbort) {
          radarPollAbort = null;
        }
        if (
          destroyed ||
          pollAbort.signal.aborted ||
          isAbortError(err) ||
          observedLoadToken !== activeLoadToken ||
          store.getState().radarSiteId.trim().toUpperCase() !== targetSite
        ) {
          return;
        }
        return;
      }
    }

    radarAbort?.abort();
    workerBridge.cancelPending('Superseded by new radar load');

    const controller = new AbortController();
    radarAbort = controller;
    const { signal } = controller;
    const myLoadToken = ++activeLoadToken;
    frameRenderToken += 1;
    loopRenderGeneration += 1;

    if (!opts.preserveIfSameNewest || loopScans.length === 0) {
      stopPlayback();
      loopScans = [];
      loopResults = [];
      loopResultMeta = [];
      activeFrameIndex = 0;
      vcp = null;
      scanTimeMs = null;
      availableElevations = [];
      availableProducts = ['REF', 'VEL', 'RHO', 'ZDR'];
      store.setState({ radarLoading: true, radarError: null });
    }

    const station = resolveStation(targetSite);

    try {
      const scans =
        prefetchedScans ??
        (await listScansFn(targetSite, {
          limit: LOOP_SCAN_LIMIT,
          signal,
          fetchImpl: boundFetch
        }));
      if (destroyed || signal.aborted || myLoadToken !== activeLoadToken) return;

      if (!scans || scans.length === 0) {
        stopPlayback();
        loopScans = [];
        loopResults = [];
        loopResultMeta = [];
        activeFrameIndex = 0;
        radarMap.clearRadarOverlay();
        store.setState({
          radarLoading: false,
          radarError: `No recent Level 2 radar scans found for ${targetSite}`
        });
        syncRadarControls();
        return;
      }

      if (scans.length <= 1 && isPlaying) {
        stopPlayback();
      }
      loopScans = scans;
      loopResults = new Array(scans.length).fill(null);
      loopResultMeta = new Array(scans.length).fill(null);
      const newestIdx = scans.length - 1;
      activeFrameIndex = newestIdx;
      syncRadarControls();

      const state = store.getState();
      const myGen = loopRenderGeneration;
      const myFrameToken = ++frameRenderToken;
      const newestScan = scans[newestIdx];
      const result = await decodeScanWithContinuation(newestScan, station, {
        product: state.radarProduct,
        elevationNumber: state.radarElevationNumber,
        clearAir: state.clearAir,
        signal,
        supersede: false
      });

      if (
        destroyed ||
        signal.aborted ||
        myLoadToken !== activeLoadToken ||
        myGen !== loopRenderGeneration
      ) {
        return;
      }
      const latest = store.getState();
      if (latest.radarSiteId.trim().toUpperCase() !== targetSite) {
        return;
      }
      if (
        latest.radarProduct !== state.radarProduct ||
        !doesElevationMatchSnapshot(
          state.radarElevationNumber,
          latest.radarElevationNumber,
          result
        ) ||
        latest.clearAir !== state.clearAir
      ) {
        if (frameRenderToken === myFrameToken && activeFrameIndex === newestIdx) {
          void showFrameAtIndex(activeFrameIndex);
        }
        return;
      }
      const resolvedMetaElev =
        result.resolvedElevationNumber ??
        result.sweep?.elevationNumber ??
        state.radarElevationNumber;
      if (activeFrameIndex !== newestIdx || frameRenderToken !== myFrameToken) {
        loopResults[newestIdx] = result;
        loopResultMeta[newestIdx] = {
          gen: myGen,
          product: state.radarProduct,
          elevationNumber: resolvedMetaElev,
          clearAir: state.clearAir
        };
        void prefetchRemainingFrames(myLoadToken, signal, myGen);
        return;
      }
      applyFrameResult(result, newestIdx, {
        gen: myGen,
        product: state.radarProduct,
        elevationNumber: resolvedMetaElev,
        clearAir: state.clearAir
      });

      void prefetchRemainingFrames(myLoadToken, signal, myGen);
    } catch (err) {
      if (destroyed || signal.aborted || isAbortError(err) || myLoadToken !== activeLoadToken) {
        return;
      }
      stopPlayback();
      radarMap.clearRadarOverlay();
      store.setState({
        radarLoading: false,
        radarError: err instanceof Error ? err.message : `Failed to load radar for ${targetSite}`
      });
      syncRadarControls();
    }
  }

  /**
   * Select a new city/weather location and synchronize nearest NEXRAD site.
   * @param {WeatherLocation} location
   */
  function selectLocation(location) {
    geolocationError = null;
    const prevState = store.getState();
    nearestStations =
      stations.length > 0
        ? findNearestStations(stations, location.lat, location.lon, 10)
        : [];
    const nextSiteId = nearestStations[0]?.station.id ?? prevState.radarSiteId;
    const siteChanged = nextSiteId !== prevState.radarSiteId;

    store.setState({
      location,
      radarSiteId: nextSiteId,
      recentSiteIds: prependRecentSite(prevState.recentSiteIds, nextSiteId),
      radarElevationNumber: siteChanged ? null : prevState.radarElevationNumber
    });

    const nextState = store.getState();
    persistPrefsFromState(nextState);
    syncUrlHash(nextState);

    const activeStation = resolveStation(nextState.radarSiteId);
    radarMap.setCityMarker(location);
    radarMap.setRangeRingsVisible(nextState.rangeRings, activeStation);
    if (activeStation) {
      radarMap.flyToStation(activeStation);
    }

    void loadWeatherForLocation(location);
    if (stations.length > 0) {
      void loadRadarSite(nextState.radarSiteId);
    } else if (!nextState.isOffline) {
      void ensureStationsLoaded();
    }
  }

  /**
   * Synchronize the weather panel to a radar station's coordinates without changing `radarSiteId`.
   * @param {NexradStation} station
   */
  function syncWeatherToStation(station) {
    geolocationError = null;
    /** @type {WeatherLocation} */
    const nextLocation = {
      name: station.name,
      admin1: station.state,
      country: 'United States',
      countryCode: 'US',
      lat: station.lat,
      lon: station.lon
    };
    nearestStations =
      stations.length > 0
        ? findNearestStations(stations, nextLocation.lat, nextLocation.lon, 10)
        : [];

    store.setState({ location: nextLocation });
    const nextState = store.getState();
    persistPrefsFromState(nextState);
    syncUrlHash(nextState);
    radarMap.setCityMarker(nextLocation);
    void loadWeatherForLocation(nextLocation);
  }

  /**
   * Switch active NEXRAD radar site (via map marker, quick-switch pill, popover, or weather link).
   * @param {string} icao
   */
  function selectRadarSite(icao) {
    const station = resolveStation(icao);
    if (!station) return;

    const prevState = store.getState();
    store.setState({
      radarSiteId: station.id,
      radarElevationNumber: null,
      recentSiteIds: prependRecentSite(prevState.recentSiteIds, station.id)
    });

    const nextState = store.getState();
    syncUrlHash(nextState);
    radarMap.flyToStation(station);
    radarMap.setRangeRingsVisible(nextState.rangeRings, station);
    void loadRadarSite(station.id);

    if (nextState.autoSync) {
      syncWeatherToStation(station);
    }
  }

  /**
   * Re-rasterize the current frame (and invalidate loop cache) on product/tilt/clear-air change.
   */
  function rerenderActiveLoopFrame() {
    loopResults.fill(null);
    loopResultMeta.fill(null);
    frameRenderToken += 1;
    loopRenderGeneration += 1;
    if (loopScans.length > 0) {
      void showFrameAtIndex(activeFrameIndex);
    } else {
      syncRadarControls();
    }
  }

  /**
   * Toggle between Imperial and Metric units without refetching APIs.
   * @param {UnitSystem} [explicitUnits]
   */
  function setUnits(explicitUnits) {
    const nextUnits =
      explicitUnits ?? (store.getState().units === 'imperial' ? 'metric' : 'imperial');
    if (nextUnits === store.getState().units) return;
    store.setState({ units: nextUnits });
    const nextState = store.getState();
    persistPrefsFromState(nextState);
    syncUrlHash(nextState);
  }

  /**
   * Toggle Dark/Light UI theme.
   * @param {ThemeMode} [explicitTheme]
   */
  function setTheme(explicitTheme) {
    const nextTheme =
      explicitTheme ?? (store.getState().theme === 'dark' ? 'light' : 'dark');
    if (nextTheme === store.getState().theme) return;
    store.setState({ theme: nextTheme });
    const nextState = store.getState();
    doc.documentElement.setAttribute('data-theme', nextTheme);
    persistPrefsFromState(nextState);
  }

  function handleTogglePlay() {
    if (loopScans.length <= 1) return;
    isPlaying = !isPlaying;
    syncRadarControls();
    if (isPlaying) {
      scheduleNextPlaybackTick();
    } else {
      stopPlaybackTimer();
    }
  }

  function handlePrevFrame() {
    if (loopScans.length === 0) return;
    stopPlayback();
    const prevIdx = (activeFrameIndex - 1 + loopScans.length) % loopScans.length;
    void showFrameAtIndex(prevIdx);
  }

  function handleNextFrame() {
    if (loopScans.length === 0) return;
    stopPlayback();
    const nextIdx = (activeFrameIndex + 1) % loopScans.length;
    void showFrameAtIndex(nextIdx);
  }

  /**
   * Toggle fullscreen map layout (CSS `.is-map-fullscreen` + best-effort native Fullscreen API).
   * @param {boolean} [forceState]
   */
  function setFullscreen(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !isFullscreen;
    if (next === isFullscreen) return;
    isFullscreen = next;

    appShellEl.classList.toggle('is-map-fullscreen', isFullscreen);
    mainEl?.classList.toggle('is-map-fullscreen', isFullscreen);

    if (isFullscreen) {
      if (mapStageEl && typeof mapStageEl.requestFullscreen === 'function') {
        void Promise.resolve(mapStageEl.requestFullscreen())
          .then(() => {
            if (
              (!isFullscreen || destroyed) &&
              (doc.fullscreenElement === mapStageEl || Boolean(doc.fullscreenElement)) &&
              typeof doc.exitFullscreen === 'function'
            ) {
              void Promise.resolve(doc.exitFullscreen())
                .then(() => {
                  if (!destroyed) radarMap.invalidateSize();
                })
                .catch(() => {});
              if (!destroyed) radarMap.invalidateSize();
            }
          })
          .catch(() => {});
      }
    } else if (
      (doc.fullscreenElement === mapStageEl || Boolean(doc.fullscreenElement)) &&
      typeof doc.exitFullscreen === 'function'
    ) {
      void Promise.resolve(doc.exitFullscreen())
        .then(() => {
          if (!destroyed) radarMap.invalidateSize();
        })
        .catch(() => {});
    }

    syncRadarControls();
    radarMap.invalidateSize();
    if (typeof win.requestAnimationFrame === 'function') {
      win.requestAnimationFrame(() => {
        if (!destroyed) radarMap.invalidateSize();
      });
    }
  }

  /**
   * Schedule or clear the 5-minute auto-refresh timer.
   */
  function scheduleAutoRefresh() {
    if (autoRefreshTimer !== null) {
      clearTimeout(autoRefreshTimer);
      autoRefreshTimer = null;
    }
    const state = store.getState();
    if (destroyed || !state.autoRefresh || state.isOffline) {
      autoRefreshNextMs = null;
      syncRadarControls();
      return;
    }

    autoRefreshNextMs = Date.now() + AUTO_REFRESH_INTERVAL_MS;
    syncRadarControls();

    autoRefreshTimer = setTimeout(() => {
      if (destroyed) return;
      const current = store.getState();
      if (current.autoRefresh && !current.isOffline) {
        void loadWeatherForLocation(current.location);
        if (stations.length > 0) {
          void loadRadarSite(current.radarSiteId, { preserveIfSameNewest: true });
        } else if (current.radarError) {
          void ensureStationsLoaded();
        }
      }
      scheduleAutoRefresh();
    }, AUTO_REFRESH_INTERVAL_MS);
  }

  // --- Mount UI & Map Components ---
  const statusBanner = createStatusBannerController(
    {
      bannerHostEl,
      weatherContainerEl: weatherPanelEl,
      radarStatusHostEl: null
    },
    {
      onRetryWeather: () => {
        void loadWeatherForLocation(store.getState().location);
      },
      onRetryRadar: () => {
        if (stations.length === 0) {
          void ensureStationsLoaded();
          return;
        }
        void loadRadarSite(store.getState().radarSiteId);
      },
      onSwitchNearestRadar: () => {
        const current = store.getState();
        const nextSiteId = selectAlternativeRadarSite({
          currentSiteId: current.radarSiteId,
          nearestStations,
          stations,
          location: current.location,
          liveStatuses
        });
        if (nextSiteId) {
          selectRadarSite(nextSiteId);
        }
      },
      onDismissGeolocationError: () => {
        geolocationError = null;
        syncAllViews(store.getState());
      }
    }
  );

  const searchHeader = createSearchHeader(headerEl, {
    onSelectLocation: (loc) => selectLocation(loc),
    onRequestGeolocation: async () => {
      try {
        const coords = await getGeolocationFn({ timeoutMs: 10_000 });
        if (destroyed) return;
        let resolvedName = 'Current Location';
        let admin1 = '';
        let country = '';
        let countryCode = '';
        // Best-effort reverse name lookup if nearby city exists isn't required; coordinates work directly with Open-Meteo
        selectLocation({
          name: resolvedName,
          admin1: admin1 || undefined,
          country: country || undefined,
          countryCode: countryCode || undefined,
          lat: coords.lat,
          lon: coords.lon
        });
      } catch (err) {
        if (destroyed) return;
        geolocationError =
          err instanceof Error ? err.message : 'Unable to determine browser location';
        syncAllViews(store.getState());
      }
    },
    onChangeUnits: (units) => setUnits(units),
    onToggleTheme: (theme) => setTheme(theme),
    onRemoveFavorite: (loc) => {
      const nextFavs = store.getState().favorites.filter((f) => !sameLocation(f, loc));
      store.setState({ favorites: nextFavs });
      persistPrefsFromState(store.getState());
    },
    searchLocationsFn: (query, signal) => searchLocationsFn(query, { signal }),
    fetchBatchWeatherFn: (locs, signal) => fetchBatchWeatherFn(locs, { signal })
  });

  const weatherPanel = createWeatherPanel(weatherPanelEl, {
    onToggleFavorite: (loc) => {
      const currentFavs = store.getState().favorites;
      const exists = currentFavs.some((f) => sameLocation(f, loc));
      const nextFavs = exists
        ? currentFavs.filter((f) => !sameLocation(f, loc))
        : [loc, ...currentFavs].slice(0, MAX_FAVORITES);
      store.setState({ favorites: nextFavs });
      persistPrefsFromState(store.getState());
    },
    onFocusRadarSite: (siteId) => {
      selectRadarSite(siteId);
    },
    onRetryAirQuality: () => {
      void retryAirQuality();
    }
  });

  const initialState = store.getState();
  const radarMap = createRadarMap(mapCanvasEl, {
    basemap: initialState.basemap,
    center: [initialState.location.lat, initialState.location.lon],
    zoom: 7,
    leaflet: options.leaflet
  });

  /** @type {ReturnType<typeof createSiteButtonsController> | null} */
  let siteButtons = null;

  const radarControls = createRadarControls(overlayHostEl, {
    onProductChange: (product) => {
      if (store.getState().radarProduct === product) return;
      store.setState({ radarProduct: product });
      syncUrlHash(store.getState());
      rerenderActiveLoopFrame();
    },
    onElevationChange: (elevationNumber) => {
      if (store.getState().radarElevationNumber === elevationNumber) return;
      store.setState({ radarElevationNumber: elevationNumber });
      rerenderActiveLoopFrame();
    },
    onTogglePlay: handleTogglePlay,
    onPrevFrame: handlePrevFrame,
    onNextFrame: handleNextFrame,
    onFrameScrub: (frameIndex) => {
      stopPlayback();
      void showFrameAtIndex(frameIndex);
    },
    onCycleSpeed: () => {
      speedIdx = (speedIdx + 1) % SPEED_OPTIONS.length;
      syncRadarControls();
    },
    onOpacityChange: (opacity) => {
      const clamped = Math.max(0.2, Math.min(1, opacity));
      store.setState({ radarOpacity: clamped });
      persistPrefsFromState(store.getState());
      radarMap.setOpacity(clamped);
      syncRadarControls();
    },
    onToggleClearAir: () => {
      store.setState((s) => ({ clearAir: !s.clearAir }));
      persistPrefsFromState(store.getState());
      rerenderActiveLoopFrame();
    },
    onToggleRangeRings: () => {
      const nextVisible = !store.getState().rangeRings;
      store.setState({ rangeRings: nextVisible });
      persistPrefsFromState(store.getState());
      radarMap.setRangeRingsVisible(nextVisible, resolveStation(store.getState().radarSiteId));
      syncRadarControls();
    },
    onBasemapChange: (basemap) => {
      // Validate basemap style through basemaps config
      getBasemapConfig(basemap);
      store.setState({ basemap });
      persistPrefsFromState(store.getState());
      radarMap.setBasemap(basemap);
      syncRadarControls();
    },
    onRefresh: () => {
      const current = store.getState();
      void loadWeatherForLocation(current.location);
      if (stations.length === 0) {
        void ensureStationsLoaded();
      } else {
        void loadRadarSite(current.radarSiteId);
      }
      scheduleAutoRefresh();
    },
    onToggleAutoRefresh: () => {
      store.setState((s) => ({ autoRefresh: !s.autoRefresh }));
      scheduleAutoRefresh();
    },
    onToggleFullscreen: () => {
      setFullscreen();
    }
  });

  // Subscribe UI render loop to store updates
  const unsubscribeStore = store.subscribe((nextState) => {
    syncAllViews(nextState);
  });

  // Render initial state immediately (shows shimmer skeleton while Open-Meteo fetches)
  syncAllViews(initialState);
  radarMap.setCityMarker(initialState.location);
  syncUrlHash(initialState);

  // --- Global Listeners (hashchange, online/offline, fullscreenchange, keydown) ---
  function handleHashChange() {
    if (destroyed || !win.location) return;
    if (win.location.hash === lastWrittenHash) return;

    const parsed = parseHashState(win.location.hash);
    const current = store.getState();
    /** @type {Partial<AppState>} */
    const patch = {};

    let locationChanged = false;
    let siteChanged = false;
    let productChanged = false;

    if (
      typeof parsed.lat === 'number' &&
      typeof parsed.lon === 'number' &&
      (Math.abs(parsed.lat - current.location.lat) >= 0.0001 ||
        Math.abs(parsed.lon - current.location.lon) >= 0.0001)
    ) {
      patch.location = {
        name: parsed.name || 'Custom Location',
        lat: parsed.lat,
        lon: parsed.lon
      };
      locationChanged = true;
    }

    if (parsed.units && parsed.units !== current.units) {
      patch.units = parsed.units;
    }

    if (parsed.prod && parsed.prod !== current.radarProduct) {
      patch.radarProduct = parsed.prod;
      productChanged = true;
    }

    if (parsed.site && parsed.site !== current.radarSiteId) {
      const validStation = stations.length > 0 ? resolveStation(parsed.site) : null;
      if (stations.length === 0 || validStation) {
        patch.radarSiteId = parsed.site;
        patch.radarElevationNumber = null;
        patch.recentSiteIds = prependRecentSite(current.recentSiteIds, parsed.site);
        siteChanged = true;
      }
    }

    if (Object.keys(patch).length > 0) {
      store.setState(patch);
      const updated = store.getState();
      persistPrefsFromState(updated);

      if (locationChanged) {
        nearestStations =
          stations.length > 0
            ? findNearestStations(stations, updated.location.lat, updated.location.lon, 10)
            : [];
        radarMap.setCityMarker(updated.location);
        void loadWeatherForLocation(updated.location);
      }

      if (siteChanged) {
        const station = resolveStation(updated.radarSiteId);
        if (station) {
          radarMap.flyToStation(station);
          radarMap.setRangeRingsVisible(updated.rangeRings, station);
        }
        if (stations.length > 0) {
          void loadRadarSite(updated.radarSiteId);
        }
      } else if (productChanged) {
        rerenderActiveLoopFrame();
      }
    }
  }

  function handleOffline() {
    store.setState({ isOffline: true });
    scheduleAutoRefresh();
  }

  function handleOnline() {
    store.setState({ isOffline: false });
    const current = store.getState();
    if (current.forecastError) {
      void loadWeatherForLocation(current.location);
    }
    if (stations.length === 0) {
      void ensureStationsLoaded();
    } else if (current.radarError) {
      void loadRadarSite(current.radarSiteId);
    }
    scheduleAutoRefresh();
  }

  function handleFullscreenChange() {
    if (!doc.fullscreenElement && isFullscreen) {
      setFullscreen(false);
    } else if (doc.fullscreenElement && !isFullscreen) {
      if (typeof doc.exitFullscreen === 'function') {
        void Promise.resolve(doc.exitFullscreen())
          .then(() => {
            if (!destroyed) radarMap.invalidateSize();
          })
          .catch(() => {});
      }
      if (!destroyed) {
        radarMap.invalidateSize();
        if (typeof win.requestAnimationFrame === 'function') {
          win.requestAnimationFrame(() => {
            if (!destroyed) radarMap.invalidateSize();
          });
        }
      }
    }
  }

  /**
   * @param {KeyboardEvent} e
   */
  function handleKeyDown(e) {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) {
      return;
    }

    if (e.key === 'Escape') {
      searchHeader.closePopovers();
      siteButtons?.closePopover({ restoreFocus: true });
      if (isFullscreen) {
        setFullscreen(false);
      } else if (doc.fullscreenElement === mapStageEl && typeof doc.exitFullscreen === 'function') {
        void Promise.resolve(doc.exitFullscreen())
          .then(() => {
            if (!destroyed) radarMap.invalidateSize();
          })
          .catch(() => {});
        radarMap.invalidateSize();
      }
      return;
    }

    if (isEditableTarget(e.target)) {
      return;
    }

    if (e.key === '/') {
      e.preventDefault();
      searchHeader.focusSearch();
      return;
    }

    if (e.key === ' ' || e.code === 'Space') {
      if (
        e.target &&
        typeof e.target === 'object' &&
        'tagName' in e.target &&
        (String(e.target.tagName).toUpperCase() === 'BUTTON' ||
          String(e.target.tagName).toUpperCase() === 'A')
      ) {
        return;
      }
      e.preventDefault();
      handleTogglePlay();
      return;
    }

    if (e.key === 'ArrowLeft') {
      if (
        e.target &&
        typeof e.target === 'object' &&
        'getAttribute' in e.target &&
        typeof e.target.getAttribute === 'function' &&
        e.target.getAttribute('role') === 'slider'
      ) {
        return;
      }
      e.preventDefault();
      handlePrevFrame();
      return;
    }

    if (e.key === 'ArrowRight') {
      if (
        e.target &&
        typeof e.target === 'object' &&
        'getAttribute' in e.target &&
        typeof e.target.getAttribute === 'function' &&
        e.target.getAttribute('role') === 'slider'
      ) {
        return;
      }
      e.preventDefault();
      handleNextFrame();
      return;
    }

    if (e.key === 'f' || e.key === 'F') {
      e.preventDefault();
      setFullscreen();
      return;
    }

    if (e.key === 'u' || e.key === 'U') {
      e.preventDefault();
      setUnits();
    }
  }

  win.addEventListener('hashchange', handleHashChange);
  win.addEventListener('offline', handleOffline);
  win.addEventListener('online', handleOnline);
  doc.addEventListener('fullscreenchange', handleFullscreenChange);
  win.addEventListener('keydown', handleKeyDown);

  // --- Timers ---
  scheduleAutoRefresh();
  scanAgeTimer = setInterval(() => {
    if (!destroyed && scanTimeMs !== null) {
      syncRadarControls(Date.now());
    }
  }, SCAN_AGE_TICK_MS);

  // --- Kick off Parallel Data Loads (Weather + Station Catalog + Live NWS Statuses) ---
  void loadWeatherForLocation(initialState.location);

  /** @type {Promise<boolean> | null} */
  let stationsLoadInFlight = null;

  /**
   * Idempotent, in-flight-deduplicated loader for the NEXRAD station catalog.
   * Mounts siteButtons and triggers initial radar load once stations succeed.
   * @returns {Promise<boolean>}
   */
  async function ensureStationsLoaded() {
    if (destroyed) return false;
    if (stations.length > 0 && siteButtons !== null) {
      return true;
    }
    if (stationsLoadInFlight) {
      return stationsLoadInFlight;
    }

    stationsLoadInFlight = (async () => {
      try {
        if (stations.length === 0) {
          const pre = store.getState();
          if (pre.radarError || !pre.radarLoading) {
            store.setState({ radarLoading: true, radarError: null });
          }
          const loaded = await loadStationsFn(stationsUrl, { fetchImpl: boundFetch });
          if (destroyed) return false;
          stations = loaded;
        }

        const current = store.getState();
        nearestStations = findNearestStations(
          stations,
          current.location.lat,
          current.location.lon,
          10
        );

        let activeSiteId = current.radarSiteId;
        const hashExplicitSite = Boolean(initialHashState.site);
        if (!hashExplicitSite) {
          activeSiteId = nearestStations[0]?.station.id ?? current.radarSiteId;
        } else if (!getStationById(stations, activeSiteId)) {
          activeSiteId = nearestStations[0]?.station.id ?? current.radarSiteId;
        }

        if (activeSiteId !== current.radarSiteId) {
          store.setState({
            radarSiteId: activeSiteId,
            recentSiteIds: prependRecentSite(current.recentSiteIds, activeSiteId)
          });
          syncUrlHash(store.getState());
        }

        if (!siteButtons) {
          siteButtons = createSiteButtonsController({
            map: radarMap.getMap(),
            overlayHostEl,
            stations,
            onSelectSite: (icao) => selectRadarSite(icao),
            onSyncWeather: (station) => syncWeatherToStation(station),
            onToggleAutoSync: (autoSync) => {
              store.setState({ autoSync });
              const next = store.getState();
              persistPrefsFromState(next);
              if (autoSync) {
                const activeStation = resolveStation(next.radarSiteId);
                const nearest = nearestStations[0];
                if (
                  activeStation &&
                  (!nearest ||
                    nearest.station.id !== activeStation.id ||
                    nearest.distanceKm > AUTO_SYNC_DISTANCE_KM)
                ) {
                  syncWeatherToStation(activeStation);
                }
              }
            },
            leaflet: options.leaflet
          });
        }

        const syncedState = store.getState();
        const activeStation = resolveStation(syncedState.radarSiteId);
        syncAllViews(syncedState);
        radarMap.setRangeRingsVisible(syncedState.rangeRings, activeStation);
        if (activeStation) {
          radarMap.flyToStation(activeStation, 7);
        }

        void loadRadarSite(syncedState.radarSiteId);

        // Non-blocking NWS radar operational status enrichment
        void fetchLiveStatusesFn({ fetchImpl: boundFetch })
          .then((statusMap) => {
            if (destroyed) return;
            /** @type {Map<string, LiveStationStatus>} */
            const normalized = new Map();
            for (const [id, info] of statusMap.entries()) {
              normalized.set(id, {
                status: info.status ?? undefined,
                vcp: info.vcp,
                lastReceived: info.lastReceived
              });
            }
            liveStatuses = normalized;
            const latestState = store.getState();
            if (latestState.radarError) {
              syncAllViews(latestState);
            } else {
              siteButtons?.update({
                activeSiteId: latestState.radarSiteId,
                location: latestState.location,
                nearestStations,
                recentSiteIds: latestState.recentSiteIds,
                autoSync: latestState.autoSync,
                units: latestState.units,
                liveStatuses
              });
            }
          })
          .catch(() => {});

        return true;
      } catch (err) {
        if (destroyed) return false;
        store.setState({
          radarLoading: false,
          radarError:
            err instanceof Error ? err.message : 'Failed to load NEXRAD station catalog'
        });
        return false;
      } finally {
        stationsLoadInFlight = null;
      }
    })();

    return stationsLoadInFlight;
  }

  const stationsReady = ensureStationsLoaded();

  function destroy() {
    if (destroyed) return;
    destroyed = true;

    weatherAbort?.abort();
    aqAbort?.abort();
    radarPollAbort?.abort();
    radarPollAbort = null;
    radarAbort?.abort();

    stopPlaybackTimer();
    if (autoRefreshTimer !== null) {
      clearTimeout(autoRefreshTimer);
      autoRefreshTimer = null;
    }
    if (scanAgeTimer !== null) {
      clearInterval(scanAgeTimer);
      scanAgeTimer = null;
    }

    win.removeEventListener('hashchange', handleHashChange);
    win.removeEventListener('offline', handleOffline);
    win.removeEventListener('online', handleOnline);
    doc.removeEventListener('fullscreenchange', handleFullscreenChange);
    win.removeEventListener('keydown', handleKeyDown);

    unsubscribeStore();
    workerBridge.destroy();
    siteButtons?.destroy();
    radarControls.destroy();
    radarMap.destroy();
    searchHeader.destroy();
    weatherPanel.destroy();
    statusBanner.destroy();
  }

  return {
    store,
    stationsReady,
    selectLocation,
    selectRadarSite,
    syncWeatherToStation,
    setUnits,
    setTheme,
    setFullscreen,
    destroy
  };
}

// Auto-boot in browser runtime when #app-shell is present
if (
  typeof document !== 'undefined' &&
  typeof window !== 'undefined' &&
  document.getElementById('app-shell')
) {
  createApp();
}
