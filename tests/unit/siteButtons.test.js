import { afterEach, describe, expect, it, vi } from 'vitest';
import { createSiteButtonsController } from '../../src/map/siteButtons.js';

function createStationFixture() {
  /** @type {import('../../src/state/types.js').NexradStation[]} */
  const stations = [
    { id: 'KTLX', name: 'Oklahoma City', state: 'OK', county: 'Oklahoma', lat: 35.3331, lon: -97.2778, elevM: 370, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KVNX', name: 'Vance AFB', state: 'OK', county: 'Garfield', lat: 36.7406, lon: -98.1278, elevM: 369, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KFDR', name: 'Frederick', state: 'OK', county: 'Tillman', lat: 34.3622, lon: -98.9761, elevM: 386, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KINX', name: 'Tulsa', state: 'OK', county: 'Rogers', lat: 36.175, lon: -95.5647, elevM: 204, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KSRX', name: 'Fort Smith', state: 'AR', county: 'Sebastian', lat: 35.2906, lon: -94.3619, elevM: 195, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KFWS', name: 'Fort Worth', state: 'TX', county: 'Tarrant', lat: 32.5731, lon: -97.3031, elevM: 208, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KDYX', name: 'Dyess AFB', state: 'TX', county: 'Taylor', lat: 32.5383, lon: -99.2544, elevM: 462, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KAMA', name: 'Amarillo', state: 'TX', county: 'Potter', lat: 35.2333, lon: -101.7092, elevM: 1093, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KICT', name: 'Wichita', state: 'KS', county: 'Sedgwick', lat: 37.6544, lon: -97.4428, elevM: 407, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KDDC', name: 'Dodge City', state: 'KS', county: 'Ford', lat: 37.7608, lon: -99.9689, elevM: 789, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KSGF', name: 'Springfield', state: 'MO', county: 'Greene', lat: 37.2353, lon: -93.4006, elevM: 390, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KEAX', name: 'Kansas City', state: 'MO', county: 'Cass', lat: 38.8103, lon: -94.2644, elevM: 303, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KLZK', name: 'Little Rock', state: 'AR', county: 'Pulaski', lat: 34.8364, lon: -92.2622, elevM: 173, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KSHV', name: 'Shreveport', state: 'LA', county: 'Caddo', lat: 32.4508, lon: -93.8414, elevM: 83, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KFTG', name: 'Denver', state: 'CO', county: 'Adams', lat: 39.7867, lon: -104.5458, elevM: 1675, type: 'WSR-88D', region: 'CONUS' },
    // Beyond nearest 15 + clustered coordinates on the East Coast for decluttering tests
    { id: 'KAMX', name: 'Miami', state: 'FL', county: 'Miami-Dade', lat: 25.6111, lon: -80.4128, elevM: 4, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KIWA', name: 'Phoenix', state: 'AZ', county: 'Maricopa', lat: 33.2892, lon: -111.67, elevM: 412, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KHDC', name: 'Hammond', state: 'LA', county: 'Tangipahoa', lat: 30.5194, lon: -90.4072, elevM: 13, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KOKX', name: 'New York City', state: 'NY', county: 'Suffolk', lat: 40.8656, lon: -72.8639, elevM: 26, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KDIX', name: 'Philadelphia', state: 'NJ', county: 'Burlington', lat: 40.8601, lon: -72.8681, elevM: 45, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KDOX', name: 'Dover AFB', state: 'DE', county: 'Kent', lat: 40.855, lon: -72.872, elevM: 15, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KLWX', name: 'Sterling', state: 'VA', county: 'Loudoun', lat: 40.85, lon: -72.875, elevM: 83, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KAKQ', name: 'Wakefield', state: 'VA', county: 'Sussex', lat: 40.845, lon: -72.88, elevM: 34, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KLOT', name: 'Chicago', state: 'IL', county: 'Will', lat: 41.6044, lon: -88.0847, elevM: 202, type: 'WSR-88D', region: 'CONUS' },
    { id: 'KATX', name: 'Seattle', state: 'WA', county: 'Snohomish', lat: 48.1944, lon: -122.4958, elevM: 151, type: 'WSR-88D', region: 'CONUS' }
  ];
  return stations;
}

const OKC_LOCATION = {
  name: 'Oklahoma City',
  admin1: 'Oklahoma',
  country: 'United States',
  countryCode: 'US',
  lat: 35.4676,
  lon: -97.5164,
  timezone: 'America/Chicago'
};

function createMockLeafletHarness(initialZoom = 4) {
  let zoom = initialZoom;
  /** @type {Set<any>} */
  const activeMarkers = new Set();
  /** @type {Map<string, Set<Function>>} */
  const listeners = new Map();
  const stopPropagationSpy = vi.fn();
  const disableClickSpy = vi.fn();
  const disableScrollSpy = vi.fn();

  const map = {
    getZoom: () => zoom,
    setZoom(nextZoom) {
      zoom = nextZoom;
      const set = listeners.get('zoomend');
      if (set) {
        for (const fn of set) fn();
      }
    },
    latLngToLayerPoint: ([lat, lon]) => ({
      x: lon * 10,
      y: -lat * 10
    }),
    on: vi.fn((ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev)?.add(fn);
    }),
    off: vi.fn((ev, fn) => {
      listeners.get(ev)?.delete(fn);
    }),
    removeLayer: vi.fn((layer) => {
      activeMarkers.delete(layer);
      if (layer._icon?.html?.parentNode) {
        layer._icon.html.parentNode.removeChild(layer._icon.html);
      }
    })
  };

  const markerHostEl = document.createElement('div');
  document.body.appendChild(markerHostEl);

  const mockL = {
    DomEvent: {
      disableClickPropagation: disableClickSpy,
      disableScrollPropagation: disableScrollSpy,
      stopPropagation: stopPropagationSpy
    },
    divIcon: vi.fn((opts) => opts),
    marker: vi.fn((latlng, opts) => {
      const m = {
        _latlng: latlng,
        _opts: opts,
        _icon: opts.icon,
        _zIndexOffset: opts.zIndexOffset ?? 0,
        setZIndexOffset: vi.fn((z) => {
          m._zIndexOffset = z;
        }),
        addTo: vi.fn(() => {
          activeMarkers.add(m);
          if (opts.icon?.html instanceof HTMLElement) {
            markerHostEl.appendChild(opts.icon.html);
          }
          return m;
        }),
        remove: vi.fn(() => {
          activeMarkers.delete(m);
          if (opts.icon?.html?.parentNode) {
            opts.icon.html.parentNode.removeChild(opts.icon.html);
          }
        })
      };
      return m;
    })
  };

  return {
    mockL,
    map,
    activeMarkers,
    markerHostEl,
    listeners,
    stopPropagationSpy,
    disableClickSpy,
    disableScrollSpy
  };
}

describe('src/map/siteButtons.js', () => {
  /** @type {Array<{ destroy: () => void }>} */
  const controllers = [];
  /** @type {HTMLElement[]} */
  const domNodes = [];

  afterEach(() => {
    while (controllers.length > 0) {
      controllers.pop()?.destroy();
    }
    while (domNodes.length > 0) {
      domNodes.pop()?.remove();
    }
  });

  function setup(options = {}) {
    const stations = options.stations ?? createStationFixture();
    const harness = createMockLeafletHarness(options.zoom ?? 4);
    const overlayHostEl = document.createElement('div');
    document.body.appendChild(overlayHostEl);
    domNodes.push(overlayHostEl, harness.markerHostEl);

    const onSelectSite = vi.fn();
    const onSyncWeather = vi.fn();
    const onToggleAutoSync = vi.fn();

    const controller = createSiteButtonsController({
      map: /** @type {any} */ (harness.map),
      overlayHostEl,
      stations,
      onSelectSite,
      onSyncWeather,
      onToggleAutoSync,
      leaflet: /** @type {any} */ (harness.mockL)
    });
    controllers.push(controller);

    controller.update({
      activeSiteId: options.activeSiteId ?? 'KTLX',
      location: options.location ?? OKC_LOCATION,
      nearestStations: [],
      recentSiteIds: options.recentSiteIds ?? ['KTLX'],
      autoSync: options.autoSync ?? false,
      units: options.units ?? 'imperial',
      liveStatuses: options.liveStatuses
    });

    return {
      controller,
      stations,
      overlayHostEl,
      onSelectSite,
      onSyncWeather,
      onToggleAutoSync,
      ...harness
    };
  }

  it('renders always-visible nearest 15 + active sites and declutters overlapping distant sites at low zoom', () => {
    const ctx = setup({ zoom: 4 });
    const markerBtns = ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]');

    // All 25 stations have 5 tightly overlapping East Coast points; decluttering reduces count < 25
    expect(markerBtns.length).toBeGreaterThanOrEqual(15);
    expect(markerBtns.length).toBeLessThan(ctx.stations.length);

    const ktlxBtn = ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KTLX"]');
    expect(ktlxBtn?.tagName).toBe('BUTTON');
    expect(ktlxBtn?.getAttribute('aria-pressed')).toBe('true');
    expect(ktlxBtn?.classList.contains('is-active')).toBe(true);

    // Click marker -> selects site & stops propagation
    const kvnxBtn = /** @type {HTMLButtonElement} */ (
      ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KVNX"]')
    );
    kvnxBtn.click();
    expect(ctx.onSelectSite).toHaveBeenCalledWith('KVNX');
    expect(ctx.stopPropagationSpy).toHaveBeenCalled();

    // Toggle "Show all markers on map" -> renders all 25 stations
    const showAllCb = /** @type {HTMLInputElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-show-all-markers-checkbox"]')
    );
    showAllCb.checked = true;
    showAllCb.dispatchEvent(new Event('change'));
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBe(
      ctx.stations.length
    );

    // Uncheck and zoom in to zoom >= 6 -> renders all 25 stations via zoomend
    showAllCb.checked = false;
    showAllCb.dispatchEvent(new Event('change'));
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBeLessThan(
      ctx.stations.length
    );

    ctx.map.setZoom(7);
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBe(
      ctx.stations.length
    );
  });

  it('renders Quick-Switch Strip with Nearest button and 6 deduplicated valid WSR-88D pills', () => {
    const ctx = setup();
    const bar = ctx.overlayHostEl.querySelector('[data-testid="radar-site-switcher-bar"]');
    expect(bar).not.toBeNull();

    const nearestBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-nearest-site-btn"]')
    );
    expect(nearestBtn.textContent).toContain('KTLX');
    nearestBtn.click();
    expect(ctx.onSelectSite).toHaveBeenCalledWith('KTLX');

    const pills = Array.from(
      ctx.overlayHostEl.querySelectorAll('[data-testid^="radar-quick-site-"]')
    );
    expect(pills).toHaveLength(6);

    const icaos = pills.map((p) => p.getAttribute('data-icao'));
    expect(new Set(icaos).size).toBe(6);
    expect(icaos).not.toContain('KMIA');
    expect(icaos).not.toContain('KPHX');
    expect(icaos).not.toContain('KLIX');

    /** @type {HTMLButtonElement} */ (pills[1]).click();
    expect(ctx.onSelectSite).toHaveBeenCalledWith(icaos[1]);
  });

  it('supports searchable All-Sites popover, keyboard navigation, auto-sync, units, and live status badges', () => {
    const liveStatuses = new Map([['KIWA', { status: 'active', vcp: 212 }]]);
    const ctx = setup({ units: 'metric', liveStatuses });

    const allBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-all-sites-btn"]')
    );
    const popover = /** @type {HTMLElement} */ (
      ctx.overlayHostEl.querySelector('#radar-all-sites-popover')
    );
    const filterInput = /** @type {HTMLInputElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-site-filter-input"]')
    );

    expect(allBtn.getAttribute('aria-expanded')).toBe('false');
    expect(popover.hidden).toBe(true);

    allBtn.click();
    expect(allBtn.getAttribute('aria-expanded')).toBe('true');
    expect(popover.hidden).toBe(false);
    expect(document.activeElement).toBe(filterInput);

    // Distance formatting in metric + VCP badge
    const kiwaRow = ctx.overlayHostEl.querySelector('[data-testid="radar-site-option-KIWA"]');
    expect(kiwaRow?.textContent).toContain('km');
    expect(kiwaRow?.textContent).toContain('VCP 212');

    // Filter by KLIX -> 0 options
    filterInput.value = 'KLIX';
    filterInput.dispatchEvent(new Event('input'));
    expect(ctx.overlayHostEl.querySelector('[data-testid="radar-site-option-KLIX"]')).toBeNull();
    expect(ctx.overlayHostEl.querySelectorAll('[data-testid^="radar-site-option-"]').length).toBe(0);

    // Filter by Phoenix -> KIWA shown, keyboard Enter selects & closes popover immediately
    filterInput.value = 'Phoenix';
    filterInput.dispatchEvent(new Event('input'));
    expect(ctx.overlayHostEl.querySelectorAll('[data-testid^="radar-site-option-"]').length).toBe(1);

    filterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    expect(ctx.onSelectSite).toHaveBeenCalledWith('KIWA');
    expect(popover.hidden).toBe(true);
    expect(allBtn.getAttribute('aria-expanded')).toBe('false');

    // Reopen, ArrowDown/ArrowUp + Escape closes without selecting
    allBtn.click();
    expect(popover.hidden).toBe(false);
    filterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    filterInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true }));
    const escEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    const stopSpy = vi.spyOn(escEv, 'stopPropagation');
    filterInput.dispatchEvent(escEv);
    expect(popover.hidden).toBe(true);
    expect(stopSpy).toHaveBeenCalled();

    // Auto-sync checkbox
    const autoSyncCb = /** @type {HTMLInputElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-autosync-checkbox"]')
    );
    autoSyncCb.checked = true;
    autoSyncCb.dispatchEvent(new Event('change'));
    expect(ctx.onToggleAutoSync).toHaveBeenCalledWith(true);

    // Click outside closes popover
    allBtn.click();
    expect(popover.hidden).toBe(false);
    document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(popover.hidden).toBe(true);
  });

  it('shows Bidirectional Sync chip > 40 km when !autoSync, supports dismiss, and shows Out-of-Coverage > 400 km', () => {
    const ctx = setup({ activeSiteId: 'KAMX', autoSync: false });
    const syncBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-sync-weather-btn"]')
    );
    const syncChip = /** @type {HTMLElement} */ (syncBtn.parentElement);
    const dismissBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-sync-dismiss-btn"]')
    );
    const coverageNotice = /** @type {HTMLElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-out-of-coverage-notice"]')
    );

    expect(syncChip.hidden).toBe(false);
    expect(syncBtn.textContent).toContain('KAMX');
    expect(coverageNotice.hidden).toBe(true);

    syncBtn.click();
    expect(ctx.onSyncWeather).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'KAMX' })
    );

    // Dismiss hides for current site/location pair
    dismissBtn.click();
    expect(syncChip.hidden).toBe(true);

    // Switching to another distant site (KOKX) shows it again
    ctx.controller.update({
      activeSiteId: 'KOKX',
      location: OKC_LOCATION,
      nearestStations: [],
      autoSync: false
    });
    expect(syncChip.hidden).toBe(false);

    // Turning autoSync on hides sync chip
    ctx.controller.update({
      activeSiteId: 'KOKX',
      location: OKC_LOCATION,
      nearestStations: [],
      autoSync: true
    });
    expect(syncChip.hidden).toBe(true);

    // Non-US location (London) -> > 400 km out-of-coverage notice visible
    ctx.controller.update({
      activeSiteId: 'KOKX',
      location: { name: 'London', lat: 51.5074, lon: -0.1278 },
      nearestStations: [],
      autoSync: false,
      units: 'metric'
    });
    expect(coverageNotice.hidden).toBe(false);
    expect(coverageNotice.textContent).toMatch(/Outside US NEXRAD coverage/i);
  });

  it('escapes untrusted station names safely via textContent and removes listeners on destroy()', () => {
    const xssStations = [
      {
        id: 'KXSS',
        name: '<img src=x onerror=alert(1)>',
        state: 'OK',
        county: 'Test',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 300,
        type: /** @type {const} */ ('WSR-88D'),
        region: /** @type {const} */ ('CONUS')
      }
    ];
    const ctx = setup({ stations: xssStations, activeSiteId: 'KXSS' });

    const allBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-all-sites-btn"]')
    );
    allBtn.click();

    expect(ctx.overlayHostEl.querySelector('img')).toBeNull();
    expect(ctx.overlayHostEl.textContent).toContain('<img src=x onerror=alert(1)>');

    ctx.controller.destroy();
    expect(ctx.overlayHostEl.childElementCount).toBe(0);
    expect(ctx.map.off).toHaveBeenCalledWith('zoomend', expect.any(Function));
    expect(ctx.activeMarkers.size).toBe(0);
  });

  it('closes All-Sites popover on Escape even when focus moved outside #radar-all-sites-popover and via closePopover()', () => {
    const ctx = setup();
    const allBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-all-sites-btn"]')
    );
    const popover = /** @type {HTMLElement} */ (
      ctx.overlayHostEl.querySelector('#radar-all-sites-popover')
    );

    allBtn.click();
    expect(popover.hidden).toBe(false);

    // Move focus back onto allBtn (outside #radar-all-sites-popover) and press Escape
    allBtn.focus();
    const escEv = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true });
    allBtn.dispatchEvent(escEv);
    expect(popover.hidden).toBe(true);
    expect(allBtn.getAttribute('aria-expanded')).toBe('false');

    // Programmatic closePopover()
    allBtn.click();
    expect(popover.hidden).toBe(false);
    ctx.controller.closePopover({ restoreFocus: true });
    expect(popover.hidden).toBe(true);
    expect(document.activeElement).toBe(allBtn);
  });

  it('skips redundant sorts, marker writes, and popover rebuilds on unchanged updates', () => {
    const ctx = setup({ zoom: 7 });
    const allBtn = /** @type {HTMLButtonElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-all-sites-btn"]')
    );
    allBtn.click();

    const initialOption = ctx.overlayHostEl.querySelector('[data-testid="radar-site-option-KTLX"]');
    const markers = Array.from(ctx.activeMarkers);
    expect(markers).toHaveLength(ctx.stations.length);

    // Clear initial call counts
    for (const m of markers) {
      m.setZIndexOffset.mockClear();
    }
    const sortSpy = vi.spyOn(Array.prototype, 'sort');
    const attrSpies = markers.map((m) => vi.spyOn(m._icon.html, 'setAttribute'));

    const sameParams = {
      activeSiteId: 'KTLX',
      location: OKC_LOCATION,
      nearestStations: [],
      recentSiteIds: ['KTLX'],
      autoSync: false,
      units: /** @type {const} */ ('imperial')
    };

    for (let i = 0; i < 5; i++) {
      ctx.controller.update(sameParams);
    }

    expect(sortSpy).not.toHaveBeenCalled();
    for (const m of markers) {
      expect(m.setZIndexOffset).not.toHaveBeenCalled();
    }
    for (const spy of attrSpies) {
      expect(spy).not.toHaveBeenCalled();
    }
    // Popover option DOM node identity is preserved when open and inputs are unchanged
    expect(ctx.overlayHostEl.querySelector('[data-testid="radar-site-option-KTLX"]')).toBe(
      initialOption
    );

    // Switching only activeSiteId at zoom >= 6 updates only the previous (KTLX) and next (KVNX) markers
    ctx.controller.update({ ...sameParams, activeSiteId: 'KVNX' });
    expect(sortSpy).not.toHaveBeenCalled();

    const zIndexUpdated = markers.filter((m) => m.setZIndexOffset.mock.calls.length > 0);
    expect(zIndexUpdated).toHaveLength(2);
    const updatedIcaos = new Set(zIndexUpdated.map((m) => m._icon.html.getAttribute('data-icao')));
    expect(updatedIcaos).toEqual(new Set(['KTLX', 'KVNX']));
    expect(
      ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KTLX"]')?.getAttribute('aria-pressed')
    ).toBe('false');
    expect(
      ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KVNX"]')?.getAttribute('aria-pressed')
    ).toBe('true');

    // Changing units updates marker distance labels and rebuilds popover rows
    ctx.controller.update({ ...sameParams, activeSiteId: 'KVNX', units: 'metric' });
    expect(
      ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KVNX"]')?.getAttribute('aria-label')
    ).toContain('km');
    expect(ctx.overlayHostEl.querySelector('[data-testid="radar-site-option-KTLX"]')).not.toBe(
      initialOption
    );

    // Changing location re-sorts stations and updates marker distances
    ctx.controller.update({
      ...sameParams,
      activeSiteId: 'KVNX',
      units: 'metric',
      location: { name: 'Miami', lat: 25.7617, lon: -80.1918 }
    });
    expect(sortSpy).toHaveBeenCalledTimes(1);
    expect(
      ctx.overlayHostEl.querySelector('[data-testid="radar-nearest-site-btn"]')?.textContent
    ).toContain('KAMX');

    sortSpy.mockRestore();
    for (const spy of attrSpies) {
      spy.mockRestore();
    }
  });

  it('recomputes markers on zoomend, showAllMarkers, and low-zoom recentSiteIds changes', () => {
    const ctx = setup({ zoom: 4, activeSiteId: 'KTLX', recentSiteIds: ['KTLX'] });
    const countBefore = ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length;
    expect(countBefore).toBeLessThan(ctx.stations.length);

    // Adding a clustered East Coast station to recentSiteIds at zoom < 6 forces it visible
    ctx.controller.update({
      activeSiteId: 'KTLX',
      location: OKC_LOCATION,
      nearestStations: [],
      recentSiteIds: ['KTLX', 'KDOX', 'KLWX'],
      autoSync: false,
      units: 'imperial'
    });
    expect(ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KDOX"]')).not.toBeNull();
    expect(ctx.markerHostEl.querySelector('[data-testid="radar-site-marker-KLWX"]')).not.toBeNull();

    // Toggling showAllMarkers renders all stations
    const showAllCb = /** @type {HTMLInputElement} */ (
      ctx.overlayHostEl.querySelector('[data-testid="radar-show-all-markers-checkbox"]')
    );
    showAllCb.checked = true;
    showAllCb.dispatchEvent(new Event('change'));
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBe(
      ctx.stations.length
    );

    // Unchecking restores decluttering, then zoomend to zoom >= 6 restores all stations
    showAllCb.checked = false;
    showAllCb.dispatchEvent(new Event('change'));
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBeLessThan(
      ctx.stations.length
    );

    ctx.map.setZoom(7);
    expect(ctx.markerHostEl.querySelectorAll('button[data-testid^="radar-site-marker-"]').length).toBe(
      ctx.stations.length
    );
  });
});
