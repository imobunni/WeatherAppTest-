/**
 * @import {
 *   NexradStation,
 *   NexradStationWithDistance,
 *   UnitSystem,
 *   WeatherLocation
 * } from '../state/types.js'
 */

const EARTH_RADIUS_KM = 6371.0088;
const KM_TO_MILES = 0.621371;
const ALWAYS_VISIBLE_NEAREST_COUNT = 15;
const QUICK_PILL_LIMIT = 6;
const SYNC_PROMPT_DISTANCE_KM = 40;
const OUT_OF_COVERAGE_DISTANCE_KM = 400;

/**
 * Verified live WSR-88D hub fallback pool (never KMIA, KPHX, or decommissioned KLIX).
 */
const MAJOR_QUICK_HUBS = [
  'KTLX',
  'KAMX',
  'KOKX',
  'KLOT',
  'KATX',
  'KVTX',
  'KFTG',
  'KFWS',
  'KFFC',
  'KIWA',
  'KHDC'
];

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
      'Leaflet (L) is not available. Load vendor/leaflet/leaflet.js or pass opts.leaflet.'
    );
  }
  return candidate;
}

/**
 * Self-contained Haversine great-circle distance in kilometers.
 * @param {number} lat1
 * @param {number} lon1
 * @param {number} lat2
 * @param {number} lon2
 * @returns {number}
 */
function haversineKm(lat1, lon1, lat2, lon2) {
  const toRad = Math.PI / 180;
  const dLat = (lat2 - lat1) * toRad;
  const dLon = (lon2 - lon1) * toRad;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * toRad) *
      Math.cos(lat2 * toRad) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
  return EARTH_RADIUS_KM * c;
}

/**
 * Format distance in miles or kilometers based on active UnitSystem.
 * @param {number} km
 * @param {UnitSystem} units
 * @returns {string}
 */
function formatDistance(km, units) {
  if (!Number.isFinite(km)) return '';
  if (units === 'metric') {
    return `${km < 10 ? km.toFixed(1) : Math.round(km)} km`;
  }
  const mi = km * KM_TO_MILES;
  return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
}

/**
 * @typedef {Object} LiveStationStatus
 * @property {string} [status]
 * @property {number | null} [vcp]
 * @property {string | null} [lastReceived]
 *
 * @typedef {Object} SiteButtonsUpdateParams
 * @property {string} activeSiteId
 * @property {WeatherLocation} location
 * @property {NexradStationWithDistance[]} nearestStations
 * @property {string[]} [recentSiteIds]
 * @property {boolean} autoSync
 * @property {UnitSystem} [units]
 * @property {Map<string, LiveStationStatus>} [liveStatuses]
 *
 * @typedef {Object} SiteButtonsControllerOptions
 * @property {L.Map} map
 * @property {HTMLElement} overlayHostEl
 * @property {NexradStation[]} stations
 * @property {(icao: string) => void} onSelectSite
 * @property {(station: NexradStation) => void} onSyncWeather
 * @property {(autoSync: boolean) => void} onToggleAutoSync
 * @property {typeof L} [leaflet]
 *
 * @typedef {Object} SiteButtonsController
 * @property {(params: SiteButtonsUpdateParams) => void} update
 * @property {(cfg?: { restoreFocus?: boolean }) => void} closePopover
 * @property {() => void} destroy
 */

/**
 * Create and manage on-map clickable ICAO markers, top-left Quick-Switch Strip,
 * searchable All-Sites popover, Bidirectional Sync chip, and Out-of-Coverage notice.
 * @param {SiteButtonsControllerOptions} opts
 * @returns {SiteButtonsController}
 */
export function createSiteButtonsController(opts) {
  if (!opts || !opts.map) {
    throw new Error('SiteButtonsController requires a Leaflet map instance.');
  }
  if (!opts.overlayHostEl) {
    throw new Error('SiteButtonsController requires an overlayHostEl.');
  }

  const {
    map,
    overlayHostEl,
    stations = [],
    onSelectSite,
    onSyncWeather,
    onToggleAutoSync
  } = opts;
  const leaflet = resolveLeaflet(opts.leaflet);

  /** @type {Map<string, NexradStation>} */
  const stationById = new Map();
  for (let i = 0; i < stations.length; i++) {
    const s = stations[i];
    if (s && s.id) {
      stationById.set(s.id, s);
    }
  }

  let destroyed = false;
  let popoverOpen = false;
  let filterQuery = '';
  let highlightedIndex = 0;
  let showAllMarkers = false;
  let dismissedSyncKey = '';
  /** @type {SiteButtonsUpdateParams | null} */
  let lastParams = null;
  /** @type {Array<{ station: NexradStation, distanceKm: number }>} */
  let sortedStations = [];
  /** @type {string | null} */
  let lastSortKey = null;
  let sortedStationsVersion = 0;
  /** @type {Array<{ station: NexradStation, distanceKm: number }>} */
  let filteredRows = [];
  /** @type {string[]} */
  let currentQuickIds = [];
  /**
   * @type {Map<string, {
   *   marker: L.Marker,
   *   button: HTMLButtonElement,
   *   isActive: boolean,
   *   ariaLabel: string,
   *   titleText: string
   * }>}
   */
  const markerEntries = new Map();
  /** @type {number | null} */
  let lastMarkerZoom = null;
  /** @type {boolean | null} */
  let lastMarkerShowAll = null;
  let lastMarkerAllVisibleMode = false;
  let lastMarkerSortVersion = -1;
  /** @type {UnitSystem | null} */
  let lastMarkerUnits = null;
  let lastMarkerActiveSiteId = '';
  let lastMarkerRecentKey = '';
  /** @type {string | null} */
  let lastPopoverKey = null;

  // --- Root overlay host DOM (strictly createElement/textContent, zero innerHTML) ---
  const rootEl = document.createElement('div');
  rootEl.className = 'radar-site-controls';

  const barEl = document.createElement('div');
  barEl.className = 'radar-site-switcher-bar';
  barEl.setAttribute('data-testid', 'radar-site-switcher-bar');

  const nearestBtn = document.createElement('button');
  nearestBtn.type = 'button';
  nearestBtn.className = 'radar-nearest-site-btn';
  nearestBtn.setAttribute('data-testid', 'radar-nearest-site-btn');
  nearestBtn.setAttribute('aria-pressed', 'false');
  nearestBtn.textContent = 'Nearest · —';

  const quickPillsWrap = document.createElement('div');
  quickPillsWrap.className = 'radar-quick-sites';

  const allSitesBtn = document.createElement('button');
  allSitesBtn.type = 'button';
  allSitesBtn.className = 'radar-all-sites-btn';
  allSitesBtn.setAttribute('data-testid', 'radar-all-sites-btn');
  allSitesBtn.setAttribute('aria-expanded', 'false');
  allSitesBtn.setAttribute('aria-haspopup', 'dialog');
  allSitesBtn.setAttribute('aria-controls', 'radar-all-sites-popover');
  allSitesBtn.textContent = `All Sites (${stations.length})`;

  barEl.appendChild(nearestBtn);
  barEl.appendChild(quickPillsWrap);
  barEl.appendChild(allSitesBtn);

  // --- Searchable All-Sites Popover ---
  const popoverEl = document.createElement('div');
  popoverEl.id = 'radar-all-sites-popover';
  popoverEl.className = 'radar-all-sites-popover';
  popoverEl.setAttribute('role', 'dialog');
  popoverEl.setAttribute('aria-label', 'NEXRAD radar sites');
  popoverEl.hidden = true;

  const popoverHeaderEl = document.createElement('div');
  popoverHeaderEl.className = 'radar-popover-header';

  const filterInput = document.createElement('input');
  filterInput.type = 'search';
  filterInput.className = 'radar-site-filter-input';
  filterInput.setAttribute('data-testid', 'radar-site-filter-input');
  filterInput.setAttribute('placeholder', 'Filter ICAO, city, or state...');
  filterInput.setAttribute('aria-label', 'Filter radar sites');
  filterInput.setAttribute('aria-controls', 'radar-site-listbox');
  filterInput.setAttribute('autocomplete', 'off');

  const togglesRowEl = document.createElement('div');
  togglesRowEl.className = 'radar-popover-toggles';

  const autoSyncLabelEl = document.createElement('label');
  autoSyncLabelEl.className = 'radar-popover-toggle';
  const autoSyncCheckbox = document.createElement('input');
  autoSyncCheckbox.type = 'checkbox';
  autoSyncCheckbox.setAttribute('data-testid', 'radar-autosync-checkbox');
  const autoSyncTextEl = document.createElement('span');
  autoSyncTextEl.textContent = 'Auto-sync weather with radar';
  autoSyncLabelEl.appendChild(autoSyncCheckbox);
  autoSyncLabelEl.appendChild(autoSyncTextEl);

  const showAllLabelEl = document.createElement('label');
  showAllLabelEl.className = 'radar-popover-toggle';
  const showAllCheckbox = document.createElement('input');
  showAllCheckbox.type = 'checkbox';
  showAllCheckbox.setAttribute('data-testid', 'radar-show-all-markers-checkbox');
  const showAllTextEl = document.createElement('span');
  showAllTextEl.textContent = 'Show all markers on map';
  showAllLabelEl.appendChild(showAllCheckbox);
  showAllLabelEl.appendChild(showAllTextEl);

  togglesRowEl.appendChild(autoSyncLabelEl);
  togglesRowEl.appendChild(showAllLabelEl);

  popoverHeaderEl.appendChild(filterInput);
  popoverHeaderEl.appendChild(togglesRowEl);

  const listboxEl = document.createElement('div');
  listboxEl.id = 'radar-site-listbox';
  listboxEl.className = 'radar-site-listbox';
  listboxEl.setAttribute('role', 'listbox');
  listboxEl.setAttribute('aria-label', 'NEXRAD station list');

  popoverEl.appendChild(popoverHeaderEl);
  popoverEl.appendChild(listboxEl);

  // --- Bidirectional City <-> Radar Sync Chip ---
  const syncChipEl = document.createElement('div');
  syncChipEl.className = 'radar-sync-chip';
  syncChipEl.hidden = true;

  const syncBtn = document.createElement('button');
  syncBtn.type = 'button';
  syncBtn.className = 'radar-sync-weather-btn';
  syncBtn.setAttribute('data-testid', 'radar-sync-weather-btn');

  const syncDismissBtn = document.createElement('button');
  syncDismissBtn.type = 'button';
  syncDismissBtn.className = 'radar-sync-dismiss-btn';
  syncDismissBtn.setAttribute('data-testid', 'radar-sync-dismiss-btn');
  syncDismissBtn.setAttribute('aria-label', 'Dismiss weather sync prompt');
  syncDismissBtn.textContent = '×';

  syncChipEl.appendChild(syncBtn);
  syncChipEl.appendChild(syncDismissBtn);

  // --- Out-of-Coverage Notice (> 400 km) ---
  const coverageNoticeEl = document.createElement('div');
  coverageNoticeEl.className = 'radar-out-of-coverage-notice';
  coverageNoticeEl.setAttribute('data-testid', 'radar-out-of-coverage-notice');
  coverageNoticeEl.setAttribute('role', 'status');
  coverageNoticeEl.hidden = true;

  rootEl.appendChild(barEl);
  rootEl.appendChild(popoverEl);
  rootEl.appendChild(syncChipEl);
  rootEl.appendChild(coverageNoticeEl);
  overlayHostEl.appendChild(rootEl);

  leaflet.DomEvent?.disableClickPropagation?.(rootEl);
  leaflet.DomEvent?.disableScrollPropagation?.(rootEl);

  /**
   * Compute distance-sorted stations list for the current location.
   * Memoized by location coordinates and valid nearestStations entries.
   * @param {SiteButtonsUpdateParams} params
   * @returns {Array<{ station: NexradStation, distanceKm: number }>}
   */
  function computeSortedStations(params) {
    const lat = params.location?.lat ?? 35.4676;
    const lon = params.location?.lon ?? -97.5164;

    /** @type {Map<string, number>} */
    const providedDist = new Map();
    let nearestKey = '';
    if (Array.isArray(params.nearestStations) && params.nearestStations.length > 0) {
      /** @type {string[]} */
      const parts = [];
      for (let i = 0; i < params.nearestStations.length; i++) {
        const entry = params.nearestStations[i];
        if (entry?.station?.id && Number.isFinite(entry.distanceKm)) {
          providedDist.set(entry.station.id, entry.distanceKm);
          parts.push(`${entry.station.id}:${entry.distanceKm}`);
        }
      }
      nearestKey = parts.join(',');
    }

    const sortKey = `${lat},${lon}|${nearestKey}`;
    if (sortKey === lastSortKey) {
      return sortedStations;
    }

    /** @type {Array<{ station: NexradStation, distanceKm: number }>} */
    const rows = [];
    for (let i = 0; i < stations.length; i++) {
      const s = stations[i];
      const known = providedDist.get(s.id);
      const distanceKm =
        known !== undefined ? known : haversineKm(lat, lon, s.lat, s.lon);
      rows.push({ station: s, distanceKm });
    }
    rows.sort((a, b) => a.distanceKm - b.distanceKm || a.station.id.localeCompare(b.station.id));
    lastSortKey = sortKey;
    sortedStationsVersion += 1;
    return rows;
  }

  /**
   * Build 6 deduplicated quick-switch ICAO IDs (nearest 3 + recent + verified major hubs).
   * @param {SiteButtonsUpdateParams} params
   * @returns {string[]}
   */
  function buildQuickSiteIds(params) {
    /** @type {string[]} */
    const result = [];
    const seen = new Set();

    /** @param {string | undefined | null} id */
    const pushIfValid = (id) => {
      if (!id || seen.has(id) || !stationById.has(id)) return false;
      seen.add(id);
      result.push(id);
      return result.length >= QUICK_PILL_LIMIT;
    };

    const nearestLimit = Math.min(3, sortedStations.length);
    for (let i = 0; i < nearestLimit; i++) {
      if (pushIfValid(sortedStations[i].station.id)) return result;
    }

    if (Array.isArray(params.recentSiteIds)) {
      for (let i = 0; i < params.recentSiteIds.length; i++) {
        if (pushIfValid(params.recentSiteIds[i])) return result;
      }
    }

    for (let i = 0; i < MAJOR_QUICK_HUBS.length; i++) {
      if (pushIfValid(MAJOR_QUICK_HUBS[i])) return result;
    }

    for (let i = 0; i < sortedStations.length; i++) {
      if (pushIfValid(sortedStations[i].station.id)) return result;
    }

    return result;
  }

  /**
   * Render or update the 6 quick-switch ICAO pills.
   * @param {string[]} quickIds
   * @param {string} activeSiteId
   */
  function renderQuickPills(quickIds, activeSiteId) {
    const listChanged =
      quickIds.length !== currentQuickIds.length ||
      quickIds.some((id, idx) => id !== currentQuickIds[idx]);

    if (listChanged) {
      currentQuickIds = quickIds.slice();
      quickPillsWrap.replaceChildren();
      for (let i = 0; i < currentQuickIds.length; i++) {
        const icao = currentQuickIds[i];
        const station = stationById.get(icao);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'radar-quick-site-btn';
        btn.setAttribute('data-testid', `radar-quick-site-${icao}`);
        btn.setAttribute('data-icao', icao);
        if (station) {
          btn.setAttribute('title', `${station.id} — ${station.name}, ${station.state}`);
        }
        btn.textContent = icao;
        btn.addEventListener('click', (ev) => {
          ev.stopPropagation();
          onSelectSite(icao);
        });
        quickPillsWrap.appendChild(btn);
      }
    }

    const buttons = quickPillsWrap.querySelectorAll('button[data-icao]');
    for (let i = 0; i < buttons.length; i++) {
      const btn = /** @type {HTMLButtonElement} */ (buttons[i]);
      const isActive = btn.getAttribute('data-icao') === activeSiteId;
      btn.classList.toggle('is-active', isActive);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    }
  }

  /**
   * Project station coordinates into screen pixels for zoom decluttering.
   * @param {NexradStation} station
   * @returns {{ x: number, y: number }}
   */
  function projectStationPoint(station) {
    if (typeof map.latLngToLayerPoint === 'function') {
      const pt = map.latLngToLayerPoint([station.lat, station.lon]);
      return { x: pt.x, y: pt.y };
    }
    return { x: station.lon * 18, y: station.lat * 18 };
  }

  /**
   * Synchronize a marker's active visual/ARIA state and z-index only when changed.
   * @param {{ marker: L.Marker, button: HTMLButtonElement, isActive: boolean, ariaLabel: string, titleText: string }} entry
   * @param {boolean} isActive
   */
  function syncMarkerActiveState(entry, isActive) {
    if (entry.isActive === isActive) return;
    entry.isActive = isActive;
    entry.button.classList.toggle('is-active', isActive);
    entry.button.setAttribute('aria-pressed', isActive ? 'true' : 'false');
    if (typeof entry.marker.setZIndexOffset === 'function') {
      entry.marker.setZIndexOffset(isActive ? 1000 : 0);
    }
  }

  /**
   * Update on-map ICAO <button> markers with zoom-based screen-pixel decluttering.
   * @param {SiteButtonsUpdateParams} params
   */
  function updateMarkers(params) {
    if (destroyed) return;

    const units = params.units ?? 'imperial';
    const activeSiteId = params.activeSiteId;
    const zoom = typeof map.getZoom === 'function' ? map.getZoom() : 7;
    const allVisibleMode = showAllMarkers || zoom >= 6;
    const recentKey =
      !allVisibleMode && Array.isArray(params.recentSiteIds)
        ? params.recentSiteIds.join(',')
        : '';

    // Fast path: nothing relevant to marker visibility or attributes changed
    if (
      lastMarkerSortVersion === sortedStationsVersion &&
      lastMarkerUnits === units &&
      lastMarkerActiveSiteId === activeSiteId
    ) {
      if (allVisibleMode && lastMarkerAllVisibleMode) {
        lastMarkerZoom = zoom;
        lastMarkerShowAll = showAllMarkers;
        return;
      }
      if (
        !allVisibleMode &&
        lastMarkerZoom === zoom &&
        lastMarkerShowAll === showAllMarkers &&
        lastMarkerRecentKey === recentKey
      ) {
        return;
      }
    }

    // Fast path: at zoom >= 6 or showAllMarkers, all stations are already mounted;
    // when only activeSiteId changes, update just the previous and next active markers.
    if (
      allVisibleMode &&
      lastMarkerAllVisibleMode &&
      lastMarkerSortVersion === sortedStationsVersion &&
      lastMarkerUnits === units &&
      lastMarkerActiveSiteId !== activeSiteId
    ) {
      const prevEntry = lastMarkerActiveSiteId ? markerEntries.get(lastMarkerActiveSiteId) : null;
      if (prevEntry) {
        syncMarkerActiveState(prevEntry, false);
      }
      const nextEntry = activeSiteId ? markerEntries.get(activeSiteId) : null;
      if (nextEntry) {
        syncMarkerActiveState(nextEntry, true);
      }
      lastMarkerZoom = zoom;
      lastMarkerShowAll = showAllMarkers;
      lastMarkerActiveSiteId = activeSiteId;
      return;
    }

    /** @type {Set<string>} */
    const alwaysVisibleIds = new Set();
    if (activeSiteId && stationById.has(activeSiteId)) {
      alwaysVisibleIds.add(activeSiteId);
    }
    const nearestGuarantee = Math.min(ALWAYS_VISIBLE_NEAREST_COUNT, sortedStations.length);
    for (let i = 0; i < nearestGuarantee; i++) {
      alwaysVisibleIds.add(sortedStations[i].station.id);
    }
    if (Array.isArray(params.recentSiteIds)) {
      for (let i = 0; i < params.recentSiteIds.length; i++) {
        const id = params.recentSiteIds[i];
        if (stationById.has(id)) {
          alwaysVisibleIds.add(id);
        }
      }
    }

    /** @type {Array<{ station: NexradStation, distanceKm: number }>} */
    let visibleRows;

    if (allVisibleMode) {
      visibleRows = sortedStations;
    } else {
      const minPx = zoom <= 4 ? 54 : 40;
      const minPxSq = minPx * minPx;
      /** @type {Array<{ x: number, y: number }>} */
      const placedPoints = [];
      visibleRows = [];

      // Seed guaranteed visible sites first
      for (let i = 0; i < sortedStations.length; i++) {
        const row = sortedStations[i];
        if (alwaysVisibleIds.has(row.station.id)) {
          visibleRows.push(row);
          placedPoints.push(projectStationPoint(row.station));
        }
      }

      // Declutter remaining sites by pixel separation
      for (let i = 0; i < sortedStations.length; i++) {
        const row = sortedStations[i];
        if (alwaysVisibleIds.has(row.station.id)) continue;
        const pt = projectStationPoint(row.station);
        let collides = false;
        for (let j = 0; j < placedPoints.length; j++) {
          const dx = pt.x - placedPoints[j].x;
          const dy = pt.y - placedPoints[j].y;
          if (dx * dx + dy * dy < minPxSq) {
            collides = true;
            break;
          }
        }
        if (!collides) {
          placedPoints.push(pt);
          visibleRows.push(row);
        }
      }
    }

    /** @type {Set<string>} */
    const visibleIds = new Set();
    for (let i = 0; i < visibleRows.length; i++) {
      visibleIds.add(visibleRows[i].station.id);
    }

    for (const [icao, entry] of Array.from(markerEntries.entries())) {
      if (!visibleIds.has(icao)) {
        if (typeof map.removeLayer === 'function') {
          map.removeLayer(entry.marker);
        } else if (typeof entry.marker.remove === 'function') {
          entry.marker.remove();
        }
        markerEntries.delete(icao);
      }
    }

    for (let i = 0; i < visibleRows.length; i++) {
      const { station, distanceKm } = visibleRows[i];
      const isActive = station.id === activeSiteId;
      const distText = formatDistance(distanceKm, units);
      const ariaLabel = `${station.id} — ${station.name}, ${station.state} (${distText})`;
      const titleText = `${station.id} — ${station.name}, ${station.state} · ${distText}`;

      const existing = markerEntries.get(station.id);
      if (existing) {
        syncMarkerActiveState(existing, isActive);
        if (existing.ariaLabel !== ariaLabel) {
          existing.ariaLabel = ariaLabel;
          existing.button.setAttribute('aria-label', ariaLabel);
        }
        if (existing.titleText !== titleText) {
          existing.titleText = titleText;
          existing.button.setAttribute('title', titleText);
        }
        continue;
      }

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = isActive ? 'nexrad-site-marker is-active' : 'nexrad-site-marker';
      btn.setAttribute('data-testid', `radar-site-marker-${station.id}`);
      btn.setAttribute('data-icao', station.id);
      btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
      btn.setAttribute('aria-label', ariaLabel);
      btn.setAttribute('title', titleText);

      const dotEl = document.createElement('span');
      dotEl.className = 'nexrad-site-marker__dot';
      const icaoEl = document.createElement('span');
      icaoEl.className = 'nexrad-site-marker__icao';
      icaoEl.textContent = station.id;

      btn.appendChild(dotEl);
      btn.appendChild(icaoEl);

      btn.addEventListener('click', (ev) => {
        leaflet.DomEvent?.stopPropagation?.(ev);
        ev.stopPropagation();
        onSelectSite(station.id);
      });
      leaflet.DomEvent?.disableClickPropagation?.(btn);

      const marker = leaflet
        .marker([station.lat, station.lon], {
          keyboard: false,
          zIndexOffset: isActive ? 1000 : 0,
          icon: leaflet.divIcon({
            className: 'nexrad-site-marker-wrapper',
            html: btn,
            iconSize: [48, 22],
            iconAnchor: [24, 11]
          })
        })
        .addTo(map);

      markerEntries.set(station.id, {
        marker,
        button: btn,
        isActive,
        ariaLabel,
        titleText
      });
    }

    lastMarkerZoom = zoom;
    lastMarkerShowAll = showAllMarkers;
    lastMarkerAllVisibleMode = allVisibleMode;
    lastMarkerSortVersion = sortedStationsVersion;
    lastMarkerUnits = units;
    lastMarkerActiveSiteId = activeSiteId;
    lastMarkerRecentKey = recentKey;
  }

  /**
   * Apply highlight class and aria-activedescendant to the active keyboard row.
   */
  function syncPopoverHighlight() {
    const optionEls = listboxEl.querySelectorAll('[role="option"]');
    if (optionEls.length === 0) {
      filterInput.removeAttribute('aria-activedescendant');
      return;
    }
    const clamped = Math.max(0, Math.min(optionEls.length - 1, highlightedIndex));
    highlightedIndex = clamped;

    for (let i = 0; i < optionEls.length; i++) {
      const opt = /** @type {HTMLButtonElement} */ (optionEls[i]);
      const isHighlighted = i === clamped;
      opt.classList.toggle('is-highlighted', isHighlighted);
      if (isHighlighted) {
        filterInput.setAttribute('aria-activedescendant', opt.id);
        opt.scrollIntoView?.({ block: 'nearest' });
      }
    }
  }

  /**
   * Build a stable signature for live station status badges rendered in the popover.
   * @param {Map<string, LiveStationStatus> | undefined} liveStatuses
   * @returns {string}
   */
  function buildLiveStatusesSignature(liveStatuses) {
    if (!liveStatuses || liveStatuses.size === 0) return '';
    let sig = '';
    for (const [id, info] of liveStatuses.entries()) {
      if (info && (info.vcp != null || info.status)) {
        sig += `${id}:${info.vcp ?? ''}:${info.status ?? ''};`;
      }
    }
    return sig;
  }

  /**
   * Render filtered station rows inside the All-Sites popover listbox.
   * @param {boolean} [force]
   */
  function renderPopoverList(force = false) {
    const q = filterQuery.trim().toLowerCase();
    const units = lastParams?.units ?? 'imperial';
    const activeSiteId = lastParams?.activeSiteId ?? '';
    const liveStatuses = lastParams?.liveStatuses;

    const nextPopoverKey = `${sortedStationsVersion}\0${q}\0${units}\0${activeSiteId}\0${buildLiveStatusesSignature(liveStatuses)}`;
    if (!force && nextPopoverKey === lastPopoverKey) {
      return;
    }
    lastPopoverKey = nextPopoverKey;

    filteredRows = sortedStations.filter(({ station }) => {
      if (!q) return true;
      const haystack = `${station.id} ${station.name} ${station.state} ${station.county} ${station.name}, ${station.state}`.toLowerCase();
      return haystack.includes(q);
    });

    listboxEl.replaceChildren();

    if (filteredRows.length === 0) {
      const emptyEl = document.createElement('div');
      emptyEl.className = 'radar-site-empty';
      emptyEl.textContent = 'No matching NEXRAD stations';
      listboxEl.appendChild(emptyEl);
      filterInput.removeAttribute('aria-activedescendant');
      return;
    }

    for (let i = 0; i < filteredRows.length; i++) {
      const { station, distanceKm } = filteredRows[i];
      const isSelected = station.id === activeSiteId;

      const rowBtn = document.createElement('button');
      rowBtn.type = 'button';
      rowBtn.id = `radar-site-option-${station.id}`;
      rowBtn.className = isSelected ? 'radar-site-option is-selected' : 'radar-site-option';
      rowBtn.setAttribute('role', 'option');
      rowBtn.setAttribute('data-testid', `radar-site-option-${station.id}`);
      rowBtn.setAttribute('aria-selected', isSelected ? 'true' : 'false');

      const icaoSpan = document.createElement('span');
      icaoSpan.className = 'radar-site-option__icao';
      icaoSpan.textContent = station.id;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'radar-site-option__name';
      nameSpan.textContent = `${station.name}, ${station.state}`;

      const metaSpan = document.createElement('span');
      metaSpan.className = 'radar-site-option__meta';

      const distSpan = document.createElement('span');
      distSpan.className = 'radar-site-option__dist';
      distSpan.textContent = formatDistance(distanceKm, units);
      metaSpan.appendChild(distSpan);

      const live = liveStatuses?.get(station.id);
      if (live && (live.vcp != null || live.status)) {
        const badgeSpan = document.createElement('span');
        badgeSpan.className = 'radar-site-option__badge';
        badgeSpan.textContent =
          live.vcp != null ? `VCP ${live.vcp}` : String(live.status);
        metaSpan.appendChild(badgeSpan);
      }

      rowBtn.appendChild(icaoSpan);
      rowBtn.appendChild(nameSpan);
      rowBtn.appendChild(metaSpan);

      rowBtn.addEventListener('click', (ev) => {
        ev.stopPropagation();
        selectStationFromPopover(station.id);
      });

      listboxEl.appendChild(rowBtn);
    }

    if (highlightedIndex >= filteredRows.length) {
      highlightedIndex = 0;
    }
    syncPopoverHighlight();
  }

  /**
   * Open or close the All-Sites popover.
   * @param {boolean} open
   * @param {{ restoreFocus?: boolean }} [cfg]
   */
  function setPopoverOpen(open, cfg = {}) {
    if (destroyed) return;
    popoverOpen = open;
    popoverEl.hidden = !open;
    allSitesBtn.setAttribute('aria-expanded', open ? 'true' : 'false');

    if (open) {
      filterQuery = '';
      filterInput.value = '';
      highlightedIndex = 0;
      renderPopoverList(true);
      filterInput.focus();
    } else {
      filterQuery = '';
      filterInput.value = '';
      lastPopoverKey = null;
      filterInput.removeAttribute('aria-activedescendant');
      if (cfg.restoreFocus) {
        allSitesBtn.focus();
      }
    }
  }

  /**
   * Close the All-Sites popover if currently open.
   * @param {{ restoreFocus?: boolean }} [cfg]
   */
  function closePopover(cfg = {}) {
    if (!popoverOpen || destroyed) return;
    setPopoverOpen(false, cfg);
  }

  /**
   * Select a station from the popover and immediately close/reset the popover.
   * @param {string} icao
   */
  function selectStationFromPopover(icao) {
    setPopoverOpen(false);
    onSelectSite(icao);
  }

  /**
   * Update Bidirectional Sync chip and Out-of-Coverage notice.
   * @param {SiteButtonsUpdateParams} params
   */
  function updateBanners(params) {
    const units = params.units ?? 'imperial';
    const activeStation = params.activeSiteId
      ? stationById.get(params.activeSiteId) ?? null
      : null;

    const lat = params.location?.lat ?? 35.4676;
    const lon = params.location?.lon ?? -97.5164;

    if (activeStation) {
      const activeDistKm = haversineKm(lat, lon, activeStation.lat, activeStation.lon);
      const pairKey = `${activeStation.id}:${lat.toFixed(3)},${lon.toFixed(3)}`;
      const isDismissed = dismissedSyncKey === pairKey;
      const shouldShowSync =
        !params.autoSync &&
        activeDistKm > SYNC_PROMPT_DISTANCE_KM &&
        !isDismissed;

      if (shouldShowSync) {
        syncBtn.textContent = `Radar: ${activeStation.id} (${activeStation.name}, ${activeStation.state}) · Load weather here`;
        syncChipEl.hidden = false;
      } else {
        syncChipEl.hidden = true;
      }
    } else {
      syncChipEl.hidden = true;
    }

    const nearestRow = sortedStations[0] ?? null;
    if (nearestRow && nearestRow.distanceKm > OUT_OF_COVERAGE_DISTANCE_KM) {
      const shownId = activeStation?.id ?? nearestRow.station.id;
      coverageNoticeEl.textContent = `Outside US NEXRAD coverage (${formatDistance(nearestRow.distanceKm, units)} from nearest station ${nearestRow.station.id}) — showing ${shownId}`;
      coverageNoticeEl.hidden = false;
    } else {
      coverageNoticeEl.hidden = true;
      coverageNoticeEl.textContent = '';
    }
  }

  // --- Event Listeners ---
  const handleNearestClick = (/** @type {MouseEvent} */ ev) => {
    ev.stopPropagation();
    const nearest = sortedStations[0]?.station;
    if (nearest) {
      onSelectSite(nearest.id);
    }
  };

  const handleAllSitesClick = (/** @type {MouseEvent} */ ev) => {
    ev.stopPropagation();
    setPopoverOpen(!popoverOpen);
  };

  const handleFilterInput = () => {
    filterQuery = filterInput.value;
    highlightedIndex = 0;
    renderPopoverList(true);
  };

  const handlePopoverKeydown = (/** @type {KeyboardEvent} */ ev) => {
    if (!popoverOpen) return;

    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setPopoverOpen(false, { restoreFocus: true });
      return;
    }

    if (ev.key === 'ArrowDown') {
      if (filteredRows.length === 0) return;
      ev.preventDefault();
      highlightedIndex = (highlightedIndex + 1) % filteredRows.length;
      syncPopoverHighlight();
      return;
    }

    if (ev.key === 'ArrowUp') {
      if (filteredRows.length === 0) return;
      ev.preventDefault();
      highlightedIndex =
        (highlightedIndex - 1 + filteredRows.length) % filteredRows.length;
      syncPopoverHighlight();
      return;
    }

    if (ev.key === 'Enter' && document.activeElement === filterInput) {
      if (filteredRows.length === 0) return;
      ev.preventDefault();
      const target = filteredRows[highlightedIndex] ?? filteredRows[0];
      if (target) {
        selectStationFromPopover(target.station.id);
      }
    }
  };

  const handleAutoSyncChange = () => {
    onToggleAutoSync(autoSyncCheckbox.checked);
  };

  const handleShowAllChange = () => {
    showAllMarkers = showAllCheckbox.checked;
    if (lastParams) {
      updateMarkers(lastParams);
    }
  };

  const handleSyncClick = (/** @type {MouseEvent} */ ev) => {
    ev.stopPropagation();
    if (!lastParams) return;
    const activeStation = stationById.get(lastParams.activeSiteId);
    if (activeStation) {
      onSyncWeather(activeStation);
    }
  };

  const handleSyncDismissClick = (/** @type {MouseEvent} */ ev) => {
    ev.stopPropagation();
    if (!lastParams) return;
    const lat = lastParams.location?.lat ?? 35.4676;
    const lon = lastParams.location?.lon ?? -97.5164;
    dismissedSyncKey = `${lastParams.activeSiteId}:${lat.toFixed(3)},${lon.toFixed(3)}`;
    syncChipEl.hidden = true;
  };

  const handleDocumentPointerDown = (/** @type {Event} */ ev) => {
    if (!popoverOpen || destroyed) return;
    const target = /** @type {Node | null} */ (ev.target);
    if (target && !barEl.contains(target) && !popoverEl.contains(target)) {
      setPopoverOpen(false);
    }
  };

  const handleDocumentKeydown = (/** @type {KeyboardEvent} */ ev) => {
    if (!popoverOpen || destroyed) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      setPopoverOpen(false, { restoreFocus: true });
    }
  };

  const handleZoomEnd = () => {
    if (!destroyed && lastParams) {
      updateMarkers(lastParams);
    }
  };

  nearestBtn.addEventListener('click', handleNearestClick);
  allSitesBtn.addEventListener('click', handleAllSitesClick);
  filterInput.addEventListener('input', handleFilterInput);
  popoverEl.addEventListener('keydown', handlePopoverKeydown);
  autoSyncCheckbox.addEventListener('change', handleAutoSyncChange);
  showAllCheckbox.addEventListener('change', handleShowAllChange);
  syncBtn.addEventListener('click', handleSyncClick);
  syncDismissBtn.addEventListener('click', handleSyncDismissClick);
  document.addEventListener('pointerdown', handleDocumentPointerDown);
  document.addEventListener('keydown', handleDocumentKeydown);
  if (typeof map.on === 'function') {
    map.on('zoomend', handleZoomEnd);
  }

  /**
   * Synchronize markers, quick-switch strip, popover, and sync/coverage banners with store state.
   * @param {SiteButtonsUpdateParams} params
   */
  function update(params) {
    if (destroyed) return;
    lastParams = params;
    sortedStations = computeSortedStations(params);

    const nearest = sortedStations[0]?.station ?? null;
    if (nearest) {
      nearestBtn.textContent = `Nearest · ${nearest.id}`;
      nearestBtn.disabled = false;
      const isNearestActive = params.activeSiteId === nearest.id;
      nearestBtn.classList.toggle('is-active', isNearestActive);
      nearestBtn.setAttribute('aria-pressed', isNearestActive ? 'true' : 'false');
    } else {
      nearestBtn.textContent = 'Nearest · —';
      nearestBtn.disabled = true;
      nearestBtn.classList.remove('is-active');
      nearestBtn.setAttribute('aria-pressed', 'false');
    }

    const quickIds = buildQuickSiteIds(params);
    renderQuickPills(quickIds, params.activeSiteId);

    autoSyncCheckbox.checked = Boolean(params.autoSync);
    showAllCheckbox.checked = showAllMarkers;

    updateMarkers(params);
    updateBanners(params);

    if (popoverOpen) {
      renderPopoverList();
    }
  }

  /**
   * Cleanly remove all event listeners, Leaflet markers, and overlay DOM elements.
   */
  function destroy() {
    if (destroyed) return;
    destroyed = true;

    nearestBtn.removeEventListener('click', handleNearestClick);
    allSitesBtn.removeEventListener('click', handleAllSitesClick);
    filterInput.removeEventListener('input', handleFilterInput);
    popoverEl.removeEventListener('keydown', handlePopoverKeydown);
    autoSyncCheckbox.removeEventListener('change', handleAutoSyncChange);
    showAllCheckbox.removeEventListener('change', handleShowAllChange);
    syncBtn.removeEventListener('click', handleSyncClick);
    syncDismissBtn.removeEventListener('click', handleSyncDismissClick);
    document.removeEventListener('pointerdown', handleDocumentPointerDown);
    document.removeEventListener('keydown', handleDocumentKeydown);

    if (typeof map.off === 'function') {
      map.off('zoomend', handleZoomEnd);
    }

    for (const entry of markerEntries.values()) {
      if (typeof map.removeLayer === 'function') {
        map.removeLayer(entry.marker);
      } else if (typeof entry.marker.remove === 'function') {
        entry.marker.remove();
      }
    }
    markerEntries.clear();

    if (rootEl.parentNode) {
      rootEl.parentNode.removeChild(rootEl);
    }
    lastParams = null;
  }

  return {
    update,
    closePopover,
    destroy
  };
}
