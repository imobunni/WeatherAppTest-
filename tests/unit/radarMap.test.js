import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BASEMAPS, getBasemapConfig } from '../../src/map/basemaps.js';
import { createRadarMap } from '../../src/map/radarMap.js';

const require = createRequire(import.meta.url);
require('../../vendor/leaflet/leaflet.js');
const RealLeaflet = /** @type {any} */ (window).L;

const KTLX_STATION = {
  id: 'KTLX',
  name: 'Oklahoma City',
  state: 'OK',
  county: 'Oklahoma',
  lat: 35.3331,
  lon: -97.2778,
  elevM: 370,
  type: 'WSR-88D',
  region: 'CONUS'
};

const OKC_LOCATION = {
  name: 'Oklahoma City',
  admin1: 'Oklahoma',
  country: 'United States',
  countryCode: 'US',
  lat: 35.4676,
  lon: -97.5164,
  timezone: 'America/Chicago'
};

function makeSweep(width = 4, height = 4, fillRgba = [0, 236, 236, 255]) {
  const rgba = new Uint8ClampedArray(width * height * 4);
  for (let i = 0; i < rgba.length; i += 4) {
    rgba[i] = fillRgba[0];
    rgba[i + 1] = fillRgba[1];
    rgba[i + 2] = fillRgba[2];
    rgba[i + 3] = fillRgba[3];
  }
  return {
    volumeKey: '2026/12/23/KTLX/KTLX20261223_223544_V06',
    icao: 'KTLX',
    product: /** @type {const} */ ('REF'),
    elevationNumber: 1,
    elevationAngleDeg: 0.5,
    vcp: 215,
    scanTimeMs: Date.UTC(2026, 11, 23, 22, 35, 44),
    width,
    height,
    rgba,
    bounds: /** @type {[[number, number], [number, number]]} */ ([
      [31.2, -101.8],
      [39.4, -92.7]
    ]),
    availableElevations: [],
    availableProducts: [/** @type {const} */ ('REF')],
    maxRangeKm: 460,
    radialCount: 720
  };
}

function createSizedContainer() {
  const el = document.createElement('div');
  el.setAttribute('data-testid', 'radar-map-container');
  Object.defineProperties(el, {
    clientWidth: { value: 800, configurable: true },
    clientHeight: { value: 600, configurable: true }
  });
  document.body.appendChild(el);
  return el;
}

describe('src/map/basemaps.js', () => {
  it('defines verified ESRI dark, light, and satellite configs with maxNativeZoom 16', () => {
    for (const style of /** @type {const} */ (['dark', 'light', 'satellite'])) {
      const cfg = BASEMAPS[style];
      expect(cfg.id).toBe(style);
      expect(cfg.base.url).toMatch(/^https:\/\/server\.arcgisonline\.com\/ArcGIS\/rest\/services\//);
      expect(cfg.base.url).toContain('/tile/{z}/{y}/{x}');
      expect(cfg.base.url).not.toMatch(/cartocdn|openstreetmap\.org/i);
      expect(cfg.base.maxNativeZoom).toBe(16);
      expect(cfg.base.maxZoom).toBe(18);
      expect(cfg.base.crossOrigin).toBe(true);
      expect(cfg.base.attribution).toContain('Esri');

      expect(cfg.reference).not.toBeNull();
      expect(cfg.reference?.url).toContain('/tile/{z}/{y}/{x}');
      expect(cfg.reference?.maxNativeZoom).toBe(16);
      expect(cfg.reference?.maxZoom).toBe(18);
      expect(cfg.reference?.crossOrigin).toBe(true);
    }
  });

  it('falls back to dark config for invalid basemap styles', () => {
    expect(getBasemapConfig('light')).toBe(BASEMAPS.light);
    expect(getBasemapConfig('satellite')).toBe(BASEMAPS.satellite);
    expect(getBasemapConfig('carto-invalid')).toBe(BASEMAPS.dark);
    expect(getBasemapConfig(null)).toBe(BASEMAPS.dark);
  });
});

describe('src/map/radarMap.js (real vendor/leaflet in jsdom)', () => {
  /** @type {HTMLElement[]} */
  const containers = [];
  /** @type {Array<{ destroy: () => void }>} */
  const maps = [];

  afterEach(() => {
    while (maps.length > 0) {
      maps.pop()?.destroy();
    }
    while (containers.length > 0) {
      containers.pop()?.remove();
    }
  });

  it('creates panes with strict z-index hierarchy and pointer-events: none', () => {
    const container = createSizedContainer();
    containers.push(container);
    const controller = createRadarMap(container, {
      leaflet: RealLeaflet,
      center: [35.4676, -97.5164],
      zoom: 7
    });
    maps.push(controller);

    const map = controller.getMap();
    expect(map.options.preferCanvas).toBe(false);

    const radarPane = map.getPane('radarPane');
    const ringsPane = map.getPane('rangeRingsPane');
    const labelsPane = map.getPane('labelsPane');
    const markerPane = map.getPane('markerPane');

    expect(radarPane?.classList.contains('leaflet-radar-pane')).toBe(true);
    expect(labelsPane?.classList.contains('leaflet-labels-pane')).toBe(true);
    expect(markerPane?.classList.contains('leaflet-marker-pane')).toBe(true);

    expect(radarPane?.style.zIndex).toBe('400');
    expect(ringsPane?.style.zIndex).toBe('420');
    expect(labelsPane?.style.zIndex).toBe('450');
    expect(Number(labelsPane?.style.zIndex)).toBeLessThan(600);

    expect(radarPane?.style.pointerEvents).toBe('none');
    expect(ringsPane?.style.pointerEvents).toBe('none');
    expect(labelsPane?.style.pointerEvents).toBe('none');
  });

  it('switches ESRI basemaps cleanly and avoids duplicate reloads', () => {
    const container = createSizedContainer();
    containers.push(container);
    const controller = createRadarMap(container, {
      leaflet: RealLeaflet,
      basemap: 'dark'
    });
    maps.push(controller);

    const collectTileUrls = () => {
      const urls = [];
      controller.getMap().eachLayer((layer) => {
        if (typeof layer._url === 'string') {
          urls.push({ url: layer._url, opts: layer.options });
        }
      });
      return urls;
    };

    let tiles = collectTileUrls();
    expect(tiles.some((t) => t.url.includes('World_Dark_Gray_Base'))).toBe(true);
    expect(tiles.some((t) => t.url.includes('World_Dark_Gray_Reference'))).toBe(true);
    expect(tiles.every((t) => t.opts.maxNativeZoom === 16 && t.opts.maxZoom === 18)).toBe(true);

    controller.setBasemap('light');
    tiles = collectTileUrls();
    expect(tiles.some((t) => t.url.includes('World_Light_Gray_Base'))).toBe(true);
    expect(tiles.some((t) => t.url.includes('World_Light_Gray_Reference'))).toBe(true);
    expect(tiles.some((t) => t.url.includes('World_Dark_Gray_Base'))).toBe(false);

    controller.setBasemap('satellite');
    tiles = collectTileUrls();
    expect(tiles.some((t) => t.url.includes('World_Imagery'))).toBe(true);
    expect(tiles.some((t) => t.url.includes('World_Boundaries_and_Places'))).toBe(true);
  });

  it('renders and toggles 50/100/150 nm SVG range rings and labels', () => {
    const container = createSizedContainer();
    containers.push(container);
    const controller = createRadarMap(container, { leaflet: RealLeaflet });
    maps.push(controller);

    controller.setRangeRingsVisible(true, KTLX_STATION);

    const svgPaths = container.querySelectorAll('.leaflet-rangeRings-pane svg path');
    expect(svgPaths.length).toBe(3);

    const ringLabels = Array.from(container.querySelectorAll('.radar-range-ring-label')).map(
      (el) => el.textContent
    );
    expect(ringLabels).toEqual(['50 nm', '100 nm', '150 nm']);

    controller.setRangeRingsVisible(false, KTLX_STATION);
    expect(container.querySelectorAll('.leaflet-rangeRings-pane svg path').length).toBe(0);
    expect(container.querySelectorAll('.radar-range-ring-label').length).toBe(0);
  });

  it('adds, moves, and clears the city marker safely', () => {
    const container = createSizedContainer();
    containers.push(container);
    const controller = createRadarMap(container, { leaflet: RealLeaflet });
    maps.push(controller);

    controller.setCityMarker(OKC_LOCATION);
    expect(container.querySelectorAll('.radar-city-pin').length).toBe(1);

    controller.setCityMarker({ ...OKC_LOCATION, name: 'Norman', lat: 35.2226, lon: -97.4395 });
    const pin = container.querySelector('.radar-city-pin');
    expect(pin?.getAttribute('title')).toBe('Norman');
    expect(container.querySelectorAll('.radar-city-pin').length).toBe(1);

    controller.setCityMarker(null);
    expect(container.querySelectorAll('.radar-city-pin').length).toBe(0);
  });

  it('handles setRadarOverlay gracefully in bare jsdom without 2D canvas and cleans up on destroy', () => {
    const container = createSizedContainer();
    containers.push(container);
    const controller = createRadarMap(container, { leaflet: RealLeaflet });
    maps.push(controller);

    controller.setRadarOverlay(makeSweep(), 0.75);
    const img = /** @type {HTMLImageElement | null} */ (
      container.querySelector('img.leaflet-image-layer.radar-sweep-image')
    );
    expect(img).not.toBeNull();
    expect(img?.src.startsWith('data:image/png;base64,')).toBe(true);
    expect(img?.style.opacity).toBe('0.75');

    controller.invalidateSize();
    controller.destroy();
    controller.destroy(); // idempotent
    expect(container.querySelector('.leaflet-radar-pane')).toBeNull();
  });

  it('accepts null options safely and falls back to default dark basemap/center/zoom', () => {
    const container = createSizedContainer();
    containers.push(container);
    // window.L is already populated by vendor/leaflet/leaflet.js
    const controller = createRadarMap(container, /** @type {any} */ (null));
    maps.push(controller);

    const map = controller.getMap();
    expect(map.getZoom()).toBe(7);
    expect(map.getCenter().lat).toBeCloseTo(35.4676, 3);
    expect(map.getCenter().lng).toBeCloseTo(-97.5164, 3);

    const urls = [];
    map.eachLayer((layer) => {
      if (typeof layer._url === 'string') urls.push(layer._url);
    });
    expect(urls.some((u) => u.includes('World_Dark_Gray_Base'))).toBe(true);
  });

  it('falls back to setView cleanly when flyToStation runs on a 0x0 container', () => {
    const el = document.createElement('div');
    Object.defineProperties(el, {
      clientWidth: { value: 0, configurable: true },
      clientHeight: { value: 0, configurable: true }
    });
    document.body.appendChild(el);
    containers.push(el);

    const controller = createRadarMap(el, { leaflet: RealLeaflet });
    maps.push(controller);

    expect(() => controller.flyToStation(KTLX_STATION, 10)).not.toThrow();

    const map = controller.getMap();
    expect(map.getZoom()).toBe(10);
    expect(map.getCenter().lat).toBeCloseTo(KTLX_STATION.lat, 3);
    expect(map.getCenter().lng).toBeCloseTo(KTLX_STATION.lon, 3);
  });
});

describe('src/map/radarMap.js (Blob URL lifecycle, race guards, fallbacks, reduced motion)', () => {
  function createMockLeaflet() {
    /** @type {Array<{ paneName: string, el: HTMLElement }>} */
    const panes = [];
    /** @type {Array<any>} */
    const overlays = [];
    const handlers = new Map();

    const map = {
      createPane: vi.fn((name) => {
        const el = document.createElement('div');
        panes.push({ paneName: name, el });
        return el;
      }),
      removeLayer: vi.fn((layer) => {
        layer._removed = true;
      }),
      hasLayer: vi.fn(() => false),
      getZoom: vi.fn(() => 6),
      flyTo: vi.fn(),
      setView: vi.fn(),
      invalidateSize: vi.fn(),
      remove: vi.fn(),
      on: vi.fn((ev, fn) => handlers.set(ev, fn)),
      off: vi.fn((ev) => handlers.delete(ev))
    };

    const mockL = {
      Icon: { Default: { imagePath: '' } },
      map: vi.fn(() => map),
      tileLayer: vi.fn(() => {
        const layer = { addTo: vi.fn(() => layer), remove: vi.fn() };
        return layer;
      }),
      layerGroup: vi.fn(() => {
        const grp = {
          clearLayers: vi.fn(),
          addTo: vi.fn(() => grp),
          remove: vi.fn()
        };
        return grp;
      }),
      svg: vi.fn((opts) => ({ _svgOpts: opts })),
      circle: vi.fn(() => ({ addTo: vi.fn() })),
      divIcon: vi.fn((opts) => opts),
      marker: vi.fn(() => {
        const m = { addTo: vi.fn(() => m), setLatLng: vi.fn(), setIcon: vi.fn(), remove: vi.fn() };
        return m;
      }),
      latLngBounds: vi.fn((b) => b),
      imageOverlay: vi.fn((url, bounds, opts) => {
        /** @type {Record<string, Function[]>} */
        const listeners = {};
        const overlay = {
          _url: url,
          _bounds: bounds,
          _opts: opts,
          addTo: vi.fn(() => overlay),
          setOpacity: vi.fn(),
          setBounds: vi.fn((b) => {
            overlay._bounds = b;
          }),
          setUrl: vi.fn((nextUrl) => {
            overlay._url = nextUrl;
          }),
          once: vi.fn((ev, fn) => {
            listeners[ev] = listeners[ev] || [];
            listeners[ev].push(fn);
          }),
          on: vi.fn((ev, fn) => {
            listeners[ev] = listeners[ev] || [];
            listeners[ev].push(fn);
          }),
          off: vi.fn((ev, fn) => {
            listeners[ev] = (listeners[ev] || []).filter((f) => f !== fn);
          }),
          emit(ev) {
            const list = (listeners[ev] || []).slice();
            for (const fn of list) fn();
          }
        };
        overlays.push(overlay);
        return overlay;
      })
    };

    return { mockL, map, overlays };
  }

  /** @type {any} */
  let originalCreateObjectURL;
  /** @type {any} */
  let originalRevokeObjectURL;
  /** @type {any} */
  let originalMatchMedia;
  /** @type {PropertyDescriptor | undefined} */
  let originalToBlobDescriptor;

  beforeEach(() => {
    originalCreateObjectURL = URL.createObjectURL;
    originalRevokeObjectURL = URL.revokeObjectURL;
    originalMatchMedia = window.matchMedia;
    originalToBlobDescriptor = Object.getOwnPropertyDescriptor(
      HTMLCanvasElement.prototype,
      'toBlob'
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
    URL.createObjectURL = originalCreateObjectURL;
    URL.revokeObjectURL = originalRevokeObjectURL;
    window.matchMedia = originalMatchMedia;
    if (originalToBlobDescriptor) {
      Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', originalToBlobDescriptor);
    } else {
      delete /** @type {any} */ (HTMLCanvasElement.prototype).toBlob;
    }
  });

  it('writes RGBA via putImageData, creates Blob URLs, and revokes old Blob URLs only after new load', () => {
    const { mockL, overlays } = createMockLeaflet();
    const putImageData = vi.fn();
    const createImageData = vi.fn((w, h) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4)
    }));

    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({ createImageData, putImageData })
    );

    /** @type {Array<(blob: Blob) => void>} */
    const blobCallbacks = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => {
        blobCallbacks.push(cb);
      })
    });

    let blobCounter = 0;
    const createdUrls = [];
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => {
      const u = `blob:radar-${++blobCounter}`;
      createdUrls.push(u);
      return u;
    });
    URL.revokeObjectURL = vi.fn((u) => {
      revokedUrls.push(u);
    });

    const container = document.createElement('div');
    const controller = createRadarMap(container, { leaflet: /** @type {any} */ (mockL) });

    controller.setRadarOverlay(makeSweep(4, 4, [144, 0, 159, 255]), 0.6);
    expect(putImageData).toHaveBeenCalledTimes(1);
    const writtenData = createImageData.mock.results[0].value.data;
    expect(Array.from(writtenData.slice(0, 4))).toEqual([144, 0, 159, 255]);

    blobCallbacks[0](new Blob(['frame1']));
    expect(overlays).toHaveLength(1);
    expect(overlays[0]._url).toBe('blob:radar-1');
    expect(overlays[0]._opts.pane).toBe('radarPane');
    expect(revokedUrls).toEqual([]);

    // Update overlay with second frame
    controller.setRadarOverlay(makeSweep(4, 4, [255, 0, 0, 255]), 0.9);
    blobCallbacks[1](new Blob(['frame2']));

    // Not revoked yet before load completes
    expect(overlays[0].setUrl).toHaveBeenCalledWith('blob:radar-2');
    expect(revokedUrls).toEqual([]);

    // Simulate Leaflet ImageOverlay load completion
    overlays[0].emit('load');
    expect(revokedUrls).toEqual(['blob:radar-1']);

    controller.setOpacity(1.5);
    expect(overlays[0].setOpacity).toHaveBeenLastCalledWith(1);
    controller.setOpacity(-0.2);
    expect(overlays[0].setOpacity).toHaveBeenLastCalledWith(0);

    controller.clearRadarOverlay();
    expect(revokedUrls).toEqual(['blob:radar-1', 'blob:radar-2']);
    controller.destroy();
  });

  it('discards stale async toBlob callbacks and revokes stale Blob URLs immediately', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );

    /** @type {Array<(blob: Blob) => void>} */
    const blobCallbacks = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => blobCallbacks.push(cb))
    });

    let seq = 0;
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => `blob:race-${++seq}`);
    URL.revokeObjectURL = vi.fn((u) => revokedUrls.push(u));

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    controller.setRadarOverlay(makeSweep(4, 4), 0.8);
    controller.setRadarOverlay(makeSweep(4, 4), 0.8);

    // Resolve frame 2 first, then stale frame 1
    blobCallbacks[1](new Blob(['new']));
    expect(overlays).toHaveLength(1);
    expect(overlays[0]._url).toBe('blob:race-1');

    blobCallbacks[0](new Blob(['stale']));
    expect(revokedUrls).toEqual(['blob:race-2']);
    expect(overlays[0]._url).toBe('blob:race-1');

    controller.destroy();
    expect(revokedUrls).toContain('blob:race-1');
  });

  it('falls back to canvas.toDataURL when toBlob is unavailable', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: undefined
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue('data:image/png;base64,MOCKDATA');

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });
    controller.setRadarOverlay(makeSweep(4, 4), 0.7);

    expect(overlays).toHaveLength(1);
    expect(overlays[0]._url).toBe('data:image/png;base64,MOCKDATA');
    controller.destroy();
  });

  it('uses setView(animate: false) when prefers-reduced-motion matches and flyTo otherwise', () => {
    const { mockL, map } = createMockLeaflet();
    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    window.matchMedia = vi.fn().mockReturnValue({ matches: false });
    controller.flyToStation(KTLX_STATION, 8);
    expect(map.flyTo).toHaveBeenCalledWith(
      [KTLX_STATION.lat, KTLX_STATION.lon],
      8,
      expect.objectContaining({ duration: 0.65 })
    );
    expect(map.setView).not.toHaveBeenCalled();

    window.matchMedia = vi.fn().mockReturnValue({ matches: true });
    controller.flyToStation(KTLX_STATION, 9);
    expect(map.setView).toHaveBeenCalledWith(
      [KTLX_STATION.lat, KTLX_STATION.lon],
      9,
      { animate: false }
    );

    // @ts-expect-error testing missing matchMedia in bare jsdom
    window.matchMedia = undefined;
    controller.flyToStation(KTLX_STATION);
    expect(map.flyTo).toHaveBeenCalledTimes(2);

    controller.destroy();
  });

  it('detaches both load and error listeners via overlay.off when load fires', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );
    /** @type {Array<(blob: Blob) => void>} */
    const blobCallbacks = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => blobCallbacks.push(cb))
    });
    let seq = 0;
    URL.createObjectURL = vi.fn(() => `blob:off-${++seq}`);
    URL.revokeObjectURL = vi.fn();

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });
    controller.setRadarOverlay(makeSweep(4, 4), 0.8);
    blobCallbacks[0](new Blob(['1']));
    controller.setRadarOverlay(makeSweep(4, 4), 0.8);
    blobCallbacks[1](new Blob(['2']));

    expect(overlays[0].on).toHaveBeenCalledWith('load', expect.any(Function));
    expect(overlays[0].on).toHaveBeenCalledWith('error', expect.any(Function));
    overlays[0].emit('load');
    expect(overlays[0].off).toHaveBeenCalledWith('load', expect.any(Function));
    expect(overlays[0].off).toHaveBeenCalledWith('error', expect.any(Function));
    controller.destroy();
  });

  it('clears overlay safely on non-finite/fractional dimensions, invalid rgba, and malformed bounds', () => {
    const { mockL, map } = createMockLeaflet();
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData
      })
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: undefined
    });
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,VALID'
    );

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    const invalidCases = [
      { ...makeSweep(4, 4), width: Number.NaN, height: 4 },
      { ...makeSweep(4, 4), width: 4, height: Number.POSITIVE_INFINITY },
      { ...makeSweep(4, 4), width: Number.NEGATIVE_INFINITY, height: 4 },
      { ...makeSweep(4, 4), width: 0.5, height: 0.5 },
      { ...makeSweep(4, 4), rgba: new Uint8ClampedArray(128) },
      { ...makeSweep(4, 4), rgba: new Uint8ClampedArray(4) },
      { ...makeSweep(4, 4), rgba: /** @type {any} */ ('bad') },
      { ...makeSweep(4, 4), rgba: /** @type {any} */ (new Uint16Array(64)) },
      { ...makeSweep(4, 4), rgba: /** @type {any} */ (new DataView(new ArrayBuffer(64))) },
      { ...makeSweep(4, 4), rgba: /** @type {any} */ (new Array(64).fill(255)) },
      { ...makeSweep(4, 4), bounds: /** @type {any} */ ([]) },
      {
        ...makeSweep(4, 4),
        bounds: /** @type {any} */ ([
          [Number.NaN, Number.NaN],
          [Number.NaN, Number.NaN]
        ])
      },
      { ...makeSweep(4, 4), bounds: /** @type {any} */ ([[31.2, -101.8]]) },
      {
        ...makeSweep(4, 4),
        bounds: /** @type {any} */ ([
          [31.2, -101.8],
          [39.4, Number.POSITIVE_INFINITY]
        ])
      }
    ];

    for (const invalidSweep of invalidCases) {
      // Seed a valid overlay first, then confirm invalid input clears it without throwing
      controller.setRadarOverlay(makeSweep(4, 4), 0.7);
      const callsBefore = putImageData.mock.calls.length;
      expect(() => controller.setRadarOverlay(invalidSweep, 0.7)).not.toThrow();
      expect(putImageData.mock.calls.length).toBe(callsBefore);
      expect(map.removeLayer).toHaveBeenCalled();
    }

    controller.destroy();
  });

  it('preserves setOpacity calls made while async toBlob is pending', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );

    /** @type {Array<(blob: Blob) => void>} */
    const blobCallbacks = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => blobCallbacks.push(cb))
    });

    let seq = 0;
    URL.createObjectURL = vi.fn(() => `blob:opacity-${++seq}`);
    URL.revokeObjectURL = vi.fn();

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    // Case 1: setOpacity while initial overlay toBlob is still pending
    controller.setRadarOverlay(makeSweep(4, 4), 0.5);
    controller.setOpacity(0.95);
    blobCallbacks[0](new Blob(['frame1']));

    expect(overlays).toHaveLength(1);
    expect(overlays[0]._opts.opacity).toBe(0.95);

    // Case 2: setOpacity while subsequent frame toBlob is pending
    controller.setRadarOverlay(makeSweep(4, 4), 0.4);
    controller.setOpacity(0.25);
    blobCallbacks[1](new Blob(['frame2']));

    expect(overlays[0].setOpacity).toHaveBeenLastCalledWith(0.25);

    controller.destroy();
  });

  it('reuses cached Blob URLs across repeated playback ticks without re-encoding or revoking', () => {
    const { mockL, overlays } = createMockLeaflet();
    const putImageData = vi.fn();
    const createImageData = vi.fn((w, h) => ({
      width: w,
      height: h,
      data: new Uint8ClampedArray(w * h * 4)
    }));
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({ createImageData, putImageData })
    );

    const toBlob = vi.fn((cb) => {
      cb(new Blob(['png']));
    });
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: toBlob
    });

    let seq = 0;
    const createdUrls = [];
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => {
      const url = `blob:loop-${++seq}`;
      createdUrls.push(url);
      return url;
    });
    URL.revokeObjectURL = vi.fn((url) => revokedUrls.push(url));

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    const frames = Array.from({ length: 6 }, (_, i) => ({
      sweep: makeSweep(4, 4, [i * 30, 100, 200, 255]),
      cacheKey: `1|scan-${i}|REF|1|0`
    }));

    // 5 full cycles of 6 frames = 30 playback ticks
    for (let cycle = 0; cycle < 5; cycle++) {
      for (let i = 0; i < frames.length; i++) {
        const opacity = cycle === 4 && i === 2 ? 0.55 : 0.8;
        controller.setRadarOverlay(frames[i].sweep, opacity, {
          cacheKey: frames[i].cacheKey
        });
        expect(overlays[0]._url).toBe(`blob:loop-${i + 1}`);
        if (cycle === 4 && i === 2) {
          expect(overlays[0].setOpacity).toHaveBeenLastCalledWith(0.55);
        }
      }
    }

    expect(createImageData).toHaveBeenCalledTimes(6);
    expect(putImageData).toHaveBeenCalledTimes(6);
    expect(toBlob).toHaveBeenCalledTimes(6);
    expect(createdUrls).toHaveLength(6);
    expect(revokedUrls).toEqual([]);

    controller.destroy();
    expect(revokedUrls.sort()).toEqual(createdUrls.sort());
  });

  it('evicts the least-recently-used cached Blob URL beyond 8 entries and protects activeBlobUrl until load', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => cb(new Blob(['png'])))
    });

    let seq = 0;
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => `blob:lru-${++seq}`);
    URL.revokeObjectURL = vi.fn((url) => revokedUrls.push(url));

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    // Populate 8 entries: blob:lru-1 .. blob:lru-8
    for (let i = 1; i <= 8; i++) {
      controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: `k-${i}` });
    }
    expect(revokedUrls).toEqual([]);

    // Touch k-1 so k-2 becomes the oldest entry
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'k-1' });
    expect(overlays[0]._url).toBe('blob:lru-1');

    // Insert k-9 -> evicts k-2 (not active) and revokes blob:lru-2 immediately
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'k-9' });
    expect(revokedUrls).toEqual(['blob:lru-2']);
    expect(overlays[0]._url).toBe('blob:lru-9');

    // Insert k-10 -> evicts k-3 (next oldest) and revokes blob:lru-3 immediately
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'k-10' });
    expect(revokedUrls).toEqual(['blob:lru-2', 'blob:lru-3']);

    // Verify k-1 is still cached (no new blob created)
    const seqBefore = seq;
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'k-1' });
    expect(seq).toBe(seqBefore);
    expect(overlays[0]._url).toBe('blob:lru-1');

    controller.destroy();
  });

  it('revokes stale in-flight toBlob results immediately and skips caching after clearRadarOverlayCache', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );

    /** @type {Array<(blob: Blob) => void>} */
    const blobCallbacks = [];
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => blobCallbacks.push(cb))
    });

    let seq = 0;
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => `blob:stale-${++seq}`);
    URL.revokeObjectURL = vi.fn((url) => revokedUrls.push(url));

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    // Start encoding frame A
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'gen1|A' });
    // Invalidate cache before toBlob resolves
    controller.clearRadarOverlayCache();

    // Stale toBlob finishes after cache invalidation
    blobCallbacks[0](new Blob(['stale-A']));
    expect(revokedUrls).toEqual(['blob:stale-1']);
    expect(overlays).toHaveLength(0);

    // Calling again with same key must miss cache and encode fresh
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'gen1|A' });
    expect(blobCallbacks).toHaveLength(2);
    blobCallbacks[1](new Blob(['fresh-A']));
    expect(overlays).toHaveLength(1);
    expect(overlays[0]._url).toBe('blob:stale-2');

    controller.destroy();
    expect(revokedUrls).toEqual(['blob:stale-1', 'blob:stale-2']);
  });

  it('keeps activeBlobUrl live across clearRadarOverlayCache until replacement loads, then revokes it', () => {
    const { mockL, overlays } = createMockLeaflet();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData: vi.fn()
      })
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: vi.fn((cb) => cb(new Blob(['png'])))
    });

    let seq = 0;
    const revokedUrls = [];
    URL.createObjectURL = vi.fn(() => `blob:inv-${++seq}`);
    URL.revokeObjectURL = vi.fn((url) => revokedUrls.push(url));

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'g1|f1' });
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'g1|f2' });
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'g1|f3' });
    expect(overlays[0]._url).toBe('blob:inv-3');
    expect(revokedUrls).toEqual([]);

    // Invalidate cache: non-active cached URLs revoked immediately, active URL stays live
    controller.clearRadarOverlayCache();
    expect(revokedUrls).toEqual(['blob:inv-1', 'blob:inv-2']);
    expect(overlays[0]._url).toBe('blob:inv-3');

    // Replacement frame arrives: active URL still not revoked until load completes
    controller.setRadarOverlay(makeSweep(4, 4), 0.8, { cacheKey: 'g2|f1' });
    expect(overlays[0]._url).toBe('blob:inv-4');
    expect(revokedUrls).toEqual(['blob:inv-1', 'blob:inv-2']);

    // Load completes -> previous active URL is now revoked
    overlays[0].emit('load');
    expect(revokedUrls).toEqual(['blob:inv-1', 'blob:inv-2', 'blob:inv-3']);

    // clearRadarOverlay revokes remaining cached & active URLs
    controller.clearRadarOverlay();
    expect(revokedUrls).toEqual(['blob:inv-1', 'blob:inv-2', 'blob:inv-3', 'blob:inv-4']);

    controller.destroy();
  });

  it('caches toDataURL fallback results by cacheKey when toBlob is unavailable', () => {
    const { mockL, overlays } = createMockLeaflet();
    const putImageData = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      /** @type {any} */ ({
        createImageData: (w, h) => ({ data: new Uint8ClampedArray(w * h * 4) }),
        putImageData
      })
    );
    Object.defineProperty(HTMLCanvasElement.prototype, 'toBlob', {
      configurable: true,
      value: undefined
    });
    const toDataURL = vi
      .spyOn(HTMLCanvasElement.prototype, 'toDataURL')
      .mockReturnValue('data:image/png;base64,CACHEDDATA');

    const controller = createRadarMap(document.createElement('div'), {
      leaflet: /** @type {any} */ (mockL)
    });

    controller.setRadarOverlay(makeSweep(4, 4), 0.7, { cacheKey: 'fallback-1' });
    controller.setRadarOverlay(makeSweep(4, 4), 0.9, { cacheKey: 'fallback-1' });

    expect(putImageData).toHaveBeenCalledTimes(1);
    expect(toDataURL).toHaveBeenCalledTimes(1);
    expect(overlays[0]._url).toBe('data:image/png;base64,CACHEDDATA');
    expect(overlays[0].setOpacity).toHaveBeenLastCalledWith(0.9);

    controller.destroy();
  });
});
