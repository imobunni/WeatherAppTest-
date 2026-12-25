/**
 * @import {
 *   BasemapStyle,
 *   NexradStation,
 *   RasterizedSweep,
 *   WeatherLocation
 * } from '../state/types.js'
 */

import { getBasemapConfig } from './basemaps.js';

const NM_TO_METERS = 1852;
const EARTH_RADIUS_M = 6371008.8;
const RANGE_RING_NM = [50, 100, 150];
const DEFAULT_CENTER = /** @type {[number, number]} */ ([35.4676, -97.5164]);
const FALLBACK_TRANSPARENT_PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const OVERLAY_URL_CACHE_MAX = 8;

/**
 * Resolve Leaflet from injected options or global window.L without bare-specifier imports.
 * @param {typeof L} [injected]
 * @returns {typeof L}
 */
function resolveLeaflet(injected) {
  const candidate =
    injected ??
    (/** @type {{ L?: typeof L }} */ (/** @type {unknown} */ (globalThis))).L;
  if (!candidate) {
    throw new Error(
      'Leaflet (L) is not available. Load vendor/leaflet/leaflet.js or pass options.leaflet.'
    );
  }
  return candidate;
}

/**
 * Clamp overlay opacity to [0, 1].
 * @param {number} value
 * @returns {number}
 */
function clampOpacity(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return 0.8;
  }
  return Math.max(0, Math.min(1, value));
}

/**
 * Safely revoke a Blob object URL.
 * @param {string} url
 */
function safeRevokeObjectUrl(url) {
  if (!url || !url.startsWith('blob:')) return;
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    try {
      URL.revokeObjectURL(url);
    } catch {
      // Ignore already-revoked or invalid URLs
    }
  }
}

/**
 * Convert an HTMLCanvasElement to PNG data URL safely.
 * @param {HTMLCanvasElement} canvas
 * @returns {string}
 */
function safeCanvasToDataUrl(canvas) {
  if (typeof canvas.toDataURL === 'function') {
    try {
      const url = canvas.toDataURL('image/png');
      if (typeof url === 'string' && url.length > 0) {
        return url;
      }
    } catch {
      // Fall through to 1x1 transparent PNG
    }
  }
  return FALLBACK_TRANSPARENT_PNG;
}

/**
 * Remove a layer from a Leaflet map defensively across real and mock implementations.
 * @param {L.Map} map
 * @param {L.Layer | null} layer
 */
function removeLayerSafely(map, layer) {
  if (!layer) return;
  if (typeof map.removeLayer === 'function') {
    map.removeLayer(layer);
  } else if (typeof layer.remove === 'function') {
    layer.remove();
  }
}

/**
 * Check whether user prefers reduced motion safely (including bare jsdom).
 * @returns {boolean}
 */
function isReducedMotionPreferred() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/**
 * @typedef {Object} RadarMapOptions
 * @property {BasemapStyle} [basemap]
 * @property {[number, number]} [center]
 * @property {number} [zoom]
 * @property {typeof L} [leaflet]
 *
 * @typedef {Object} SetRadarOverlayOptions
 * @property {string} [cacheKey]
 *
 * @typedef {Object} RadarMapController
 * @property {(style: BasemapStyle) => void} setBasemap
 * @property {(rasterizedSweep: RasterizedSweep | null, opacity?: number, options?: SetRadarOverlayOptions) => void} setRadarOverlay
 * @property {() => void} clearRadarOverlay
 * @property {() => void} clearRadarOverlayCache
 * @property {(opacity: number) => void} setOpacity
 * @property {(visible: boolean, station: NexradStation | null) => void} setRangeRingsVisible
 * @property {(location: WeatherLocation | null) => void} setCityMarker
 * @property {(station: NexradStation | null, zoom?: number) => void} flyToStation
 * @property {() => void} invalidateSize
 * @property {() => L.Map} getMap
 * @property {() => void} destroy
 */

/**
 * Create and manage the interactive multi-pane Leaflet radar map.
 * @param {HTMLElement} containerEl
 * @param {RadarMapOptions} [options]
 * @returns {RadarMapController}
 */
export function createRadarMap(containerEl, options = {}) {
  if (!containerEl) {
    throw new Error('Radar map container element is required.');
  }

  const opts =
    options && typeof options === 'object' ? options : /** @type {RadarMapOptions} */ ({});

  const leaflet = resolveLeaflet(opts.leaflet);

  if (leaflet.Icon && leaflet.Icon.Default) {
    leaflet.Icon.Default.imagePath = './vendor/leaflet/images/';
  }

  const initialCenter =
    Array.isArray(opts.center) &&
    opts.center.length === 2 &&
    Number.isFinite(opts.center[0]) &&
    Number.isFinite(opts.center[1])
      ? opts.center
      : DEFAULT_CENTER;

  const initialZoom =
    typeof opts.zoom === 'number' && Number.isFinite(opts.zoom)
      ? Math.max(3, Math.min(18, opts.zoom))
      : 7;

  const map = leaflet.map(containerEl, {
    center: initialCenter,
    zoom: initialZoom,
    minZoom: 3,
    maxZoom: 18,
    zoomControl: true,
    preferCanvas: false
  });

  const radarPane = map.createPane('radarPane');
  radarPane.style.zIndex = '400';
  radarPane.style.pointerEvents = 'none';

  const rangeRingsPane = map.createPane('rangeRingsPane');
  rangeRingsPane.style.zIndex = '420';
  rangeRingsPane.style.pointerEvents = 'none';

  const labelsPane = map.createPane('labelsPane');
  labelsPane.style.zIndex = '450';
  labelsPane.style.pointerEvents = 'none';

  let destroyed = false;
  /** @type {BasemapStyle | null} */
  let currentBasemap = null;
  /** @type {L.TileLayer | null} */
  let baseLayer = null;
  /** @type {L.TileLayer | null} */
  let refLayer = null;

  /** @type {L.ImageOverlay | null} */
  let radarOverlay = null;
  let currentOpacity = 0.8;
  let overlayGeneration = 0;
  /** @type {HTMLCanvasElement | null} */
  let offscreenCanvas = null;
  /** @type {string | null} */
  let activeBlobUrl = null;
  /** @type {Set<string>} */
  const trackedBlobUrls = new Set();
  /** @type {Set<string>} */
  const pendingRevokeUrls = new Set();
  /** @type {Map<string, { url: string, isBlobUrl: boolean }>} */
  const overlayUrlCache = new Map();
  /** @type {Set<string>} */
  const cachedBlobUrls = new Set();
  let overlayCacheGeneration = 0;
  /** @type {(() => void) | null} */
  let cancelPendingListeners = null;

  const rangeRingsGroup = leaflet.layerGroup();
  const ringsSvgRenderer =
    typeof leaflet.svg === 'function' ? leaflet.svg({ pane: 'rangeRingsPane' }) : undefined;

  /** @type {L.Marker | null} */
  let cityMarker = null;

  /**
   * Revoke a tracked blob URL immediately and remove from tracking sets.
   * @param {string} url
   */
  function revokeTrackedUrl(url) {
    trackedBlobUrls.delete(url);
    pendingRevokeUrls.delete(url);
    safeRevokeObjectUrl(url);
  }

  /**
   * Revoke all currently pending-revocation blob URLs.
   */
  function flushPendingRevokes() {
    if (cancelPendingListeners) {
      cancelPendingListeners();
      cancelPendingListeners = null;
    }
    for (const url of Array.from(pendingRevokeUrls)) {
      revokeTrackedUrl(url);
    }
  }

  /**
   * Defer revoking a previous blob URL until the replacement image finishes loading.
   * @param {L.ImageOverlay} overlay
   * @param {string} urlToRevoke
   */
  function scheduleRevokeOnOverlayLoad(overlay, urlToRevoke) {
    // Any older pending URLs are no longer displayed once a newer swap begins.
    flushPendingRevokes();
    pendingRevokeUrls.add(urlToRevoke);

    if (typeof overlay.on !== 'function' && typeof overlay.once !== 'function') {
      revokeTrackedUrl(urlToRevoke);
      return;
    }

    let settled = false;
    const cleanup = () => {
      if (typeof overlay.off === 'function') {
        overlay.off('load', onDone);
        overlay.off('error', onDone);
      }
    };
    const onDone = () => {
      if (settled) return;
      settled = true;
      cleanup();
      if (cancelPendingListeners === cleanup) {
        cancelPendingListeners = null;
      }
      revokeTrackedUrl(urlToRevoke);
    };

    cancelPendingListeners = cleanup;
    if (typeof overlay.on === 'function' && typeof overlay.off === 'function') {
      overlay.on('load', onDone);
      overlay.on('error', onDone);
    } else if (typeof overlay.once === 'function') {
      overlay.once('load', onDone);
      overlay.once('error', onDone);
    } else if (typeof overlay.on === 'function') {
      overlay.on('load', onDone);
      overlay.on('error', onDone);
    }
  }

  /**
   * Store an encoded overlay URL in the bounded LRU cache and evict oldest entries.
   * @param {string} key
   * @param {string} url
   * @param {boolean} isBlobUrl
   */
  function cacheOverlayUrl(key, url, isBlobUrl) {
    const existing = overlayUrlCache.get(key);
    if (existing) {
      overlayUrlCache.delete(key);
      if (existing.isBlobUrl && existing.url !== url) {
        cachedBlobUrls.delete(existing.url);
        if (existing.url !== activeBlobUrl) {
          revokeTrackedUrl(existing.url);
        }
      }
    }

    overlayUrlCache.set(key, { url, isBlobUrl });
    if (isBlobUrl) {
      cachedBlobUrls.add(url);
    }

    while (overlayUrlCache.size > OVERLAY_URL_CACHE_MAX) {
      const oldestKey = overlayUrlCache.keys().next().value;
      if (oldestKey === undefined) break;
      const evicted = overlayUrlCache.get(oldestKey);
      overlayUrlCache.delete(oldestKey);
      if (evicted && evicted.isBlobUrl) {
        cachedBlobUrls.delete(evicted.url);
        if (evicted.url !== activeBlobUrl) {
          revokeTrackedUrl(evicted.url);
        }
      }
    }
  }

  /**
   * Apply a generated image URL to the radar overlay layer.
   * @param {string} url
   * @param {[[number, number], [number, number]]} bounds
   * @param {number} opacity
   * @param {boolean} isBlobUrl
   */
  function applyOverlayUrl(url, bounds, opacity, isBlobUrl) {
    if (destroyed) {
      if (isBlobUrl) revokeTrackedUrl(url);
      return;
    }

    const prevBlobUrl = activeBlobUrl;
    activeBlobUrl = isBlobUrl ? url : null;
    const shouldRevokePrev = Boolean(
      prevBlobUrl && prevBlobUrl !== url && !cachedBlobUrls.has(prevBlobUrl)
    );

    if (!radarOverlay) {
      radarOverlay = leaflet
        .imageOverlay(url, bounds, {
          pane: 'radarPane',
          opacity,
          interactive: false,
          className: 'radar-sweep-image'
        })
        .addTo(map);
      if (shouldRevokePrev) {
        scheduleRevokeOnOverlayLoad(radarOverlay, /** @type {string} */ (prevBlobUrl));
      }
      return;
    }

    if (shouldRevokePrev) {
      scheduleRevokeOnOverlayLoad(radarOverlay, /** @type {string} */ (prevBlobUrl));
    }
    if (typeof radarOverlay.setOpacity === 'function') {
      radarOverlay.setOpacity(opacity);
    }
    if (typeof radarOverlay.setBounds === 'function') {
      const nextBounds =
        typeof leaflet.latLngBounds === 'function'
          ? leaflet.latLngBounds(bounds)
          : /** @type {L.LatLngBounds} */ (/** @type {unknown} */ (bounds));
      radarOverlay.setBounds(nextBounds);
    }
    if (typeof radarOverlay.setUrl === 'function') {
      radarOverlay.setUrl(url);
    }
  }

  /**
   * Switch active ESRI basemap + reference labels layer.
   * @param {BasemapStyle} style
   */
  function setBasemap(style) {
    if (destroyed) return;
    const cfg = getBasemapConfig(style);
    if (currentBasemap === cfg.id && baseLayer) {
      return;
    }
    currentBasemap = cfg.id;

    removeLayerSafely(map, baseLayer);
    removeLayerSafely(map, refLayer);
    baseLayer = null;
    refLayer = null;

    baseLayer = leaflet
      .tileLayer(cfg.base.url, {
        maxNativeZoom: cfg.base.maxNativeZoom,
        maxZoom: cfg.base.maxZoom,
        crossOrigin: cfg.base.crossOrigin,
        attribution: cfg.base.attribution
      })
      .addTo(map);

    if (cfg.reference) {
      refLayer = leaflet
        .tileLayer(cfg.reference.url, {
          pane: 'labelsPane',
          maxNativeZoom: cfg.reference.maxNativeZoom,
          maxZoom: cfg.reference.maxZoom,
          crossOrigin: cfg.reference.crossOrigin,
          attribution: cfg.reference.attribution
        })
        .addTo(map);
    }
  }

  /**
   * Invalidate cached overlay URLs and revoke all cached Blob URLs except the currently displayed one.
   */
  function clearRadarOverlayCache() {
    overlayCacheGeneration += 1;
    const cachedUrls = Array.from(cachedBlobUrls);
    overlayUrlCache.clear();
    cachedBlobUrls.clear();
    for (const url of cachedUrls) {
      if (url !== activeBlobUrl) {
        revokeTrackedUrl(url);
      }
    }
  }

  /**
   * Remove active radar overlay and revoke all tracked Blob URLs.
   */
  function clearRadarOverlay() {
    overlayGeneration += 1;
    overlayCacheGeneration += 1;
    overlayUrlCache.clear();
    cachedBlobUrls.clear();
    if (cancelPendingListeners) {
      cancelPendingListeners();
      cancelPendingListeners = null;
    }
    removeLayerSafely(map, radarOverlay);
    radarOverlay = null;
    activeBlobUrl = null;
    pendingRevokeUrls.clear();
    for (const url of Array.from(trackedBlobUrls)) {
      safeRevokeObjectUrl(url);
    }
    trackedBlobUrls.clear();
  }

  /**
   * Validate a 2D LatLngBounds tuple [[south, west], [north, east]].
   * @param {unknown} bounds
   * @returns {bounds is [[number, number], [number, number]]}
   */
  function isValidBounds(bounds) {
    if (!Array.isArray(bounds) || bounds.length !== 2) return false;
    const sw = bounds[0];
    const ne = bounds[1];
    return (
      Array.isArray(sw) &&
      sw.length === 2 &&
      Array.isArray(ne) &&
      ne.length === 2 &&
      typeof sw[0] === 'number' &&
      Number.isFinite(sw[0]) &&
      typeof sw[1] === 'number' &&
      Number.isFinite(sw[1]) &&
      typeof ne[0] === 'number' &&
      Number.isFinite(ne[0]) &&
      typeof ne[1] === 'number' &&
      Number.isFinite(ne[1])
    );
  }

  /**
   * Render a RasterizedSweep RGBA buffer into radarPane via reusable canvas & Blob URLs.
   * @param {RasterizedSweep | null} rasterizedSweep
   * @param {number} [opacity]
   * @param {SetRadarOverlayOptions} [overlayOptions]
   */
  function setRadarOverlay(rasterizedSweep, opacity = currentOpacity, overlayOptions) {
    if (destroyed) return;
    if (!rasterizedSweep || !isValidBounds(rasterizedSweep.bounds)) {
      clearRadarOverlay();
      return;
    }

    const w = rasterizedSweep.width;
    const h = rasterizedSweep.height;
    if (!Number.isInteger(w) || !Number.isInteger(h) || w <= 0 || h <= 0) {
      clearRadarOverlay();
      return;
    }

    const rgba = /** @type {unknown} */ (rasterizedSweep.rgba);
    const expectedLen = w * h * 4;
    if (
      !(rgba instanceof Uint8ClampedArray || rgba instanceof Uint8Array) ||
      rgba.length !== expectedLen
    ) {
      clearRadarOverlay();
      return;
    }

    const validRgba = rgba;
    const validBounds = rasterizedSweep.bounds;
    const cacheKey =
      overlayOptions &&
      typeof overlayOptions.cacheKey === 'string' &&
      overlayOptions.cacheKey.length > 0
        ? overlayOptions.cacheKey
        : null;

    currentOpacity = clampOpacity(opacity);
    const gen = ++overlayGeneration;
    const cacheGen = overlayCacheGeneration;

    if (cacheKey) {
      const cached = overlayUrlCache.get(cacheKey);
      if (cached) {
        overlayUrlCache.delete(cacheKey);
        overlayUrlCache.set(cacheKey, cached);
        applyOverlayUrl(cached.url, validBounds, currentOpacity, cached.isBlobUrl);
        return;
      }
    }

    if (!offscreenCanvas) {
      offscreenCanvas = document.createElement('canvas');
    }
    if (offscreenCanvas.width !== w) offscreenCanvas.width = w;
    if (offscreenCanvas.height !== h) offscreenCanvas.height = h;

    const ctx =
      typeof offscreenCanvas.getContext === 'function'
        ? offscreenCanvas.getContext('2d')
        : null;

    if (!ctx) {
      // Bare jsdom without 2D canvas support: avoid jsdom stderr noise while keeping overlay functional
      applyOverlayUrl(FALLBACK_TRANSPARENT_PNG, validBounds, currentOpacity, false);
      return;
    }

    const imgData = ctx.createImageData(w, h);
    imgData.data.set(validRgba);
    ctx.putImageData(imgData, 0, 0);

    const canUseBlob =
      typeof offscreenCanvas.toBlob === 'function' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function';

    if (canUseBlob) {
      offscreenCanvas.toBlob((blob) => {
        if (!blob) {
          if (destroyed || gen !== overlayGeneration || cacheGen !== overlayCacheGeneration) {
            return;
          }
          const fallbackUrl = safeCanvasToDataUrl(
            /** @type {HTMLCanvasElement} */ (offscreenCanvas)
          );
          if (cacheKey) {
            cacheOverlayUrl(cacheKey, fallbackUrl, false);
          }
          applyOverlayUrl(fallbackUrl, validBounds, currentOpacity, false);
          return;
        }
        const objectUrl = URL.createObjectURL(blob);
        if (destroyed || gen !== overlayGeneration || cacheGen !== overlayCacheGeneration) {
          safeRevokeObjectUrl(objectUrl);
          return;
        }
        trackedBlobUrls.add(objectUrl);
        if (cacheKey) {
          cacheOverlayUrl(cacheKey, objectUrl, true);
        }
        applyOverlayUrl(objectUrl, validBounds, currentOpacity, true);
      }, 'image/png');
      return;
    }

    const dataUrl = safeCanvasToDataUrl(offscreenCanvas);
    if (cacheKey) {
      cacheOverlayUrl(cacheKey, dataUrl, false);
    }
    applyOverlayUrl(dataUrl, validBounds, currentOpacity, false);
  }

  /**
   * Update radar overlay opacity without re-rasterizing.
   * @param {number} opacity
   */
  function setOpacity(opacity) {
    if (destroyed) return;
    currentOpacity = clampOpacity(opacity);
    if (radarOverlay && typeof radarOverlay.setOpacity === 'function') {
      radarOverlay.setOpacity(currentOpacity);
    }
  }

  /**
   * Show or hide 50/100/150 nm geodesic SVG range rings centered on the active station.
   * @param {boolean} visible
   * @param {NexradStation | null} station
   */
  function setRangeRingsVisible(visible, station) {
    if (destroyed) return;
    rangeRingsGroup.clearLayers();

    if (
      !visible ||
      !station ||
      !Number.isFinite(station.lat) ||
      !Number.isFinite(station.lon)
    ) {
      removeLayerSafely(map, rangeRingsGroup);
      return;
    }

    for (let i = 0; i < RANGE_RING_NM.length; i++) {
      const nm = RANGE_RING_NM[i];
      const radiusM = nm * NM_TO_METERS;
      leaflet
        .circle([station.lat, station.lon], {
          radius: radiusM,
          pane: 'rangeRingsPane',
          ...(ringsSvgRenderer ? { renderer: ringsSvgRenderer } : {}),
          interactive: false,
          fill: false,
          color: 'rgba(148, 163, 184, 0.42)',
          weight: 1,
          dashArray: nm === 150 ? undefined : '4 4',
          className: `radar-range-ring radar-range-ring-${nm}`
        })
        .addTo(rangeRingsGroup);

      const labelLat = station.lat + (radiusM / EARTH_RADIUS_M) * (180 / Math.PI);
      const labelEl = document.createElement('span');
      labelEl.className = 'radar-range-ring-label__text';
      labelEl.textContent = `${nm} nm`;

      leaflet
        .marker([labelLat, station.lon], {
          pane: 'rangeRingsPane',
          interactive: false,
          keyboard: false,
          icon: leaflet.divIcon({
            className: 'radar-range-ring-label',
            html: labelEl,
            iconSize: [44, 16],
            iconAnchor: [22, 8]
          })
        })
        .addTo(rangeRingsGroup);
    }

    if (typeof map.hasLayer !== 'function' || !map.hasLayer(rangeRingsGroup)) {
      rangeRingsGroup.addTo(map);
    }
  }

  /**
   * Build safe DOM element for the city location pin.
   * @param {WeatherLocation} location
   * @returns {HTMLDivElement}
   */
  function createCityPinElement(location) {
    const pinEl = document.createElement('div');
    pinEl.className = 'radar-city-pin';
    const labelText = location.name
      ? `Weather location: ${location.name}`
      : 'Weather location';
    pinEl.setAttribute('aria-label', labelText);
    pinEl.setAttribute('title', location.name || 'Weather location');

    const dotEl = document.createElement('span');
    dotEl.className = 'radar-city-pin__dot';
    pinEl.appendChild(dotEl);
    return pinEl;
  }

  /**
   * Show, move, or clear the active weather city marker.
   * @param {WeatherLocation | null} location
   */
  function setCityMarker(location) {
    if (destroyed) return;
    if (
      !location ||
      !Number.isFinite(location.lat) ||
      !Number.isFinite(location.lon)
    ) {
      removeLayerSafely(map, cityMarker);
      cityMarker = null;
      return;
    }

    const icon = leaflet.divIcon({
      className: 'radar-city-marker-icon',
      html: createCityPinElement(location),
      iconSize: [16, 16],
      iconAnchor: [8, 8]
    });

    if (cityMarker) {
      cityMarker.setLatLng([location.lat, location.lon]);
      if (typeof cityMarker.setIcon === 'function') {
        cityMarker.setIcon(icon);
      }
      return;
    }

    cityMarker = leaflet
      .marker([location.lat, location.lon], {
        interactive: false,
        keyboard: false,
        zIndexOffset: 500,
        icon
      })
      .addTo(map);
  }

  /**
   * Pan/zoom smoothly to a station, respecting prefers-reduced-motion.
   * @param {NexradStation | null} station
   * @param {number} [zoom]
   */
  function flyToStation(station, zoom) {
    if (
      destroyed ||
      !station ||
      !Number.isFinite(station.lat) ||
      !Number.isFinite(station.lon)
    ) {
      return;
    }
    const currentZoom = typeof map.getZoom === 'function' ? map.getZoom() : 7;
    const rawTarget =
      typeof zoom === 'number' && Number.isFinite(zoom)
        ? zoom
        : Math.max(currentZoom, 7);
    const targetZoom = Math.max(3, Math.min(16, rawTarget));

    const mapSize = typeof map.getSize === 'function' ? map.getSize() : null;
    const hasZeroSize =
      mapSize != null &&
      (!Number.isFinite(mapSize.x) ||
        !Number.isFinite(mapSize.y) ||
        mapSize.x <= 0 ||
        mapSize.y <= 0);

    if (isReducedMotionPreferred() || typeof map.flyTo !== 'function' || hasZeroSize) {
      map.setView([station.lat, station.lon], targetZoom, { animate: false });
      return;
    }

    map.flyTo([station.lat, station.lon], targetZoom, {
      duration: 0.65,
      easeLinearity: 0.25
    });
  }

  /**
   * Recalculate Leaflet container dimensions after layout shifts or fullscreen toggles.
   */
  function invalidateSize() {
    if (!destroyed && typeof map.invalidateSize === 'function') {
      map.invalidateSize();
    }
  }

  /**
   * Return the underlying Leaflet map instance.
   * @returns {L.Map}
   */
  function getMap() {
    return map;
  }

  /**
   * Idempotently tear down all overlays, layers, Blob URLs, and map DOM bindings.
   */
  function destroy() {
    if (destroyed) return;
    destroyed = true;
    clearRadarOverlay();
    rangeRingsGroup.clearLayers();
    removeLayerSafely(map, rangeRingsGroup);
    removeLayerSafely(map, cityMarker);
    removeLayerSafely(map, baseLayer);
    removeLayerSafely(map, refLayer);
    cityMarker = null;
    baseLayer = null;
    refLayer = null;
    offscreenCanvas = null;
    if (typeof map.remove === 'function') {
      map.remove();
    }
  }

  setBasemap(opts.basemap ?? 'dark');

  return {
    setBasemap,
    setRadarOverlay,
    clearRadarOverlay,
    clearRadarOverlayCache,
    setOpacity,
    setRangeRingsVisible,
    setCityMarker,
    flyToStation,
    invalidateSize,
    getMap,
    destroy
  };
}
