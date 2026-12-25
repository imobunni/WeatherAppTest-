/**
 * @import {
 *   AppState,
 *   BatchCurrentWeatherItem,
 *   ThemeMode,
 *   UnitSystem,
 *   WeatherLocation
 * } from '../state/types.js'
 */

import { searchLocations } from '../api/geocoding.js';
import { fetchBatchCurrentWeather } from '../api/openMeteo.js';
import { getWmoInfo } from '../api/wmoCodes.js';
import {
  createComboboxController,
  createListboxGroup,
  createPopoverFocusController
} from './ariaWidgets.js';
import { clear, el, formatTemp, svgEl } from './dom.js';
import { createUiIcon, createWeatherIcon } from './icons.js';

/** @type {ReadonlyArray<WeatherLocation & { radarSiteId: string }>} */
export const POPULAR_RADAR_CITIES = Object.freeze([
  { name: 'Oklahoma City', admin1: 'Oklahoma', country: 'United States', countryCode: 'US', lat: 35.4676, lon: -97.5164, timezone: 'America/Chicago', radarSiteId: 'KTLX' },
  { name: 'Miami', admin1: 'Florida', country: 'United States', countryCode: 'US', lat: 25.7617, lon: -80.1918, timezone: 'America/New_York', radarSiteId: 'KAMX' },
  { name: 'Seattle', admin1: 'Washington', country: 'United States', countryCode: 'US', lat: 47.6062, lon: -122.3321, timezone: 'America/Los_Angeles', radarSiteId: 'KATX' },
  { name: 'New York', admin1: 'New York', country: 'United States', countryCode: 'US', lat: 40.7128, lon: -74.0060, timezone: 'America/New_York', radarSiteId: 'KOKX' },
  { name: 'Chicago', admin1: 'Illinois', country: 'United States', countryCode: 'US', lat: 41.8781, lon: -87.6298, timezone: 'America/Chicago', radarSiteId: 'KLOT' },
  { name: 'Denver', admin1: 'Colorado', country: 'United States', countryCode: 'US', lat: 39.7392, lon: -104.9903, timezone: 'America/Denver', radarSiteId: 'KFTG' }
]);

/**
 * @typedef {Object} SearchHeaderCallbacks
 * @property {(location: WeatherLocation) => void} onSelectLocation
 * @property {() => Promise<void> | void} onRequestGeolocation
 * @property {(units: UnitSystem) => void} onChangeUnits
 * @property {(theme: ThemeMode) => void} onToggleTheme
 * @property {(location: WeatherLocation) => void} onRemoveFavorite
 * @property {(query: string, signal: AbortSignal) => Promise<WeatherLocation[]>} [searchLocationsFn]
 * @property {(locations: WeatherLocation[], signal: AbortSignal) => Promise<BatchCurrentWeatherItem[]>} [fetchBatchWeatherFn]
 */

/**
 * Build quiet brand radar-sweep emblem SVG (no pulsing dots).
 * @returns {SVGSVGElement}
 */
function createBrandGlyph() {
  return svgEl(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: '20',
      height: '20',
      fill: 'none',
      className: 'brand-mark-icon',
      'aria-hidden': 'true',
      focusable: 'false'
    },
    svgEl('circle', { cx: 12, cy: 12, r: 9, stroke: 'currentColor', 'stroke-width': '1.6' }),
    svgEl('circle', { cx: 12, cy: 12, r: 4.8, stroke: 'currentColor', 'stroke-width': '1.3', 'stroke-opacity': '0.55' }),
    svgEl('path', { d: 'M12 12L18.4 5.6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
    svgEl('circle', { cx: 12, cy: 12, r: 1.5, fill: 'currentColor' })
  );
}

/**
 * Format location subtitle parts cleanly.
 * @param {WeatherLocation} loc
 * @returns {string}
 */
function formatLocationSubtitle(loc) {
  const parts = [];
  if (loc.admin1) parts.push(loc.admin1);
  if (loc.countryCode) parts.push(loc.countryCode);
  else if (loc.country) parts.push(loc.country);
  return parts.join(', ');
}

/**
 * Mount the top utility bar (brand, ARIA search combobox, GPS, saved cities dropdown, unit & theme toggles).
 * @param {HTMLElement} containerEl
 * @param {SearchHeaderCallbacks} callbacks
 * @returns {{
 *   update: (state: AppState) => void,
 *   focusSearch: () => void,
 *   closePopovers: () => void,
 *   destroy: () => void
 * }}
 */
export function createSearchHeader(containerEl, callbacks) {
  const searchFn = callbacks.searchLocationsFn ?? ((q, signal) => searchLocations(q, { signal }));
  const batchWeatherFn =
    callbacks.fetchBatchWeatherFn ?? ((locs, signal) => fetchBatchCurrentWeather(locs, { signal }));

  /** @type {AppState | null} */
  let currentState = null;
  let listboxOpen = false;
  let favoritesOpen = false;
  /** @type {Array<{ location: WeatherLocation, tag?: string, group: 'saved' | 'popular' | 'search' }>} */
  let currentOptions = [];
  /** @type {Map<string, BatchCurrentWeatherItem>} */
  const batchWeatherMap = new Map();

  /** @type {ReturnType<typeof setTimeout> | null} */
  let debounceTimer = null;
  /** @type {AbortController | null} */
  let searchAbort = null;
  /** @type {AbortController | null} */
  let favoritesAbort = null;
  let geoPending = false;
  let searchLoading = false;
  let searchErrorMsg = '';
  let lastQueryText = '';

  const searchInput = el('input', {
    type: 'search',
    className: 'search-input',
    'data-testid': 'location-search-input',
    role: 'combobox',
    'aria-autocomplete': 'list',
    'aria-expanded': 'false',
    'aria-controls': 'location-search-listbox',
    'aria-label': 'Search city, state, or ZIP code',
    placeholder: 'Search city, state, or ZIP...',
    autocomplete: 'off',
    spellcheck: 'false'
  });

  const clearBtn = el(
    'button',
    {
      type: 'button',
      className: 'search-clear-btn',
      'aria-label': 'Clear search',
      hidden: true
    },
    createUiIcon('close', { size: 14 })
  );

  const shortcutHint = el('kbd', { className: 'search-shortcut-hint', 'aria-hidden': 'true' }, '/');

  const listboxEl = el('div', {
    id: 'location-search-listbox',
    className: 'search-results-listbox',
    'data-testid': 'location-search-results',
    role: 'listbox',
    'aria-label': 'Location suggestions',
    hidden: true
  });

  const searchStatusEl = el('div', {
    className: 'search-empty-state',
    role: 'status',
    'aria-live': 'polite',
    hidden: true
  });

  const searchPanelEl = el(
    'div',
    {
      className: 'search-results-panel',
      hidden: true
    },
    listboxEl,
    searchStatusEl
  );

  const combobox = createComboboxController({
    inputEl: searchInput,
    listboxEl,
    statusEl: searchStatusEl
  });

  const comboboxWrap = el(
    'div',
    { className: 'search-combobox' },
    el(
      'div',
      { className: 'search-input-wrap' },
      createUiIcon('search', { size: 16, className: 'search-input-icon' }),
      searchInput,
      clearBtn,
      shortcutHint
    ),
    searchPanelEl
  );

  const geoBtn = el(
    'button',
    {
      type: 'button',
      className: 'header-icon-btn',
      'data-testid': 'geolocation-btn',
      'aria-label': 'Use my current location',
      title: 'Use my current location'
    },
    createUiIcon('gps', { size: 16 }),
    el('span', { className: 'sr-only' }, 'Use my current location')
  );

  const searchGroupEl = el('div', { className: 'header-search-group' }, comboboxWrap, geoBtn);

  const favBtnLabel = el('span', { className: 'favorites-btn-label' }, 'Saved (0)');
  const favBtn = el(
    'button',
    {
      type: 'button',
      className: 'header-icon-btn',
      'data-testid': 'favorites-dropdown-btn',
      'aria-expanded': 'false',
      'aria-controls': 'favorites-popover'
    },
    createUiIcon('star', { size: 15 }),
    favBtnLabel
  );

  const favPopover = el('div', {
    id: 'favorites-popover',
    className: 'favorites-popover',
    role: 'region',
    'aria-label': 'Saved locations',
    hidden: true
  });

  const favoritesFocus = createPopoverFocusController({
    containerEl: favPopover,
    triggerEl: favBtn,
    trapFocus: false,
    modal: false,
    onEscape: () => setFavoritesOpen(false, { restoreFocus: true })
  });

  const favoritesWrap = el('div', { className: 'favorites-wrap' }, favBtn, favPopover);

  const unitImperialBtn = el(
    'button',
    {
      type: 'button',
      className: 'segmented-btn',
      'data-testid': 'unit-toggle-imperial',
      'aria-pressed': 'true'
    },
    '°F · mph'
  );

  const unitMetricBtn = el(
    'button',
    {
      type: 'button',
      className: 'segmented-btn',
      'data-testid': 'unit-toggle-metric',
      'aria-pressed': 'false'
    },
    '°C · km/h'
  );

  const unitToggleGroup = el(
    'div',
    {
      className: 'segmented-control',
      role: 'group',
      'aria-label': 'Temperature and measurement units'
    },
    unitImperialBtn,
    unitMetricBtn
  );

  const themeBtn = el(
    'button',
    {
      type: 'button',
      className: 'header-icon-btn',
      'data-testid': 'theme-toggle-btn',
      'aria-pressed': 'false',
      'aria-label': 'Switch color theme',
      title: 'Switch color theme'
    },
    createUiIcon('moon', { size: 16 })
  );

  const actionsEl = el('div', { className: 'header-actions' }, favoritesWrap, unitToggleGroup, themeBtn);

  const brandMark = el(
    'div',
    { className: 'brand-mark' },
    createBrandGlyph(),
    el('span', { className: 'brand-mark-text' }, 'ATMOS')
  );

  const headerInner = el('div', { className: 'header-inner' }, brandMark, searchGroupEl, actionsEl);

  const rootWrapper =
    containerEl.tagName === 'HEADER'
      ? headerInner
      : el('header', { className: 'top-bar' }, headerInner);

  clear(containerEl);
  containerEl.appendChild(rootWrapper);

  /**
   * @param {WeatherLocation} loc
   * @returns {string}
   */
  function favKey(loc) {
    return `${loc.lat.toFixed(4)},${loc.lon.toFixed(4)}`;
  }

  /**
   * @param {boolean} open
   */
  function setListboxOpen(open) {
    listboxOpen = open;
    searchPanelEl.hidden = !open;
    listboxEl.hidden = !open;
    combobox.setExpanded(open);
    if (!open) {
      combobox.setStatus('');
    }
  }

  /**
   * @param {boolean} open
   * @param {{ restoreFocus?: boolean }} [cfg]
   */
  function setFavoritesOpen(open, cfg = {}) {
    favoritesOpen = open;
    if (open) {
      renderFavoritesPopover();
      favoritesFocus.open();
      loadBatchWeatherForFavorites();
    } else {
      favoritesFocus.close({ restoreFocus: Boolean(cfg.restoreFocus) });
    }
  }

  /**
   * @param {WeatherLocation} loc
   */
  function handleSelectOption(loc) {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (searchAbort) {
      searchAbort.abort();
      searchAbort = null;
    }
    searchLoading = false;
    searchErrorMsg = '';
    lastSearchResults = [];
    setListboxOpen(false);
    searchInput.value = '';
    clearBtn.hidden = true;
    lastQueryText = '';
    searchInput.blur();
    callbacks.onSelectLocation(loc);
  }

  function renderListbox() {
    clear(listboxEl);
    currentOptions = [];
    combobox.clearActive();

    const trimmed = searchInput.value.trim();

    if (trimmed.length < 2) {
      combobox.setStatus('');
      const favorites = currentState?.favorites ?? [];
      if (favorites.length > 0) {
        /** @type {HTMLButtonElement[]} */
        const savedButtons = [];
        for (let i = 0; i < favorites.length; i++) {
          const fav = favorites[i];
          const optIdx = currentOptions.length;
          currentOptions.push({ location: fav, group: 'saved', tag: 'Saved' });
          savedButtons.push(buildOptionButton(fav, optIdx, 'Saved'));
        }
        listboxEl.appendChild(
          createListboxGroup('search-group-saved', 'Saved Cities', savedButtons)
        );
      }

      /** @type {HTMLButtonElement[]} */
      const popularButtons = [];
      for (let i = 0; i < POPULAR_RADAR_CITIES.length; i++) {
        const city = POPULAR_RADAR_CITIES[i];
        const optIdx = currentOptions.length;
        currentOptions.push({ location: city, group: 'popular', tag: city.radarSiteId });
        popularButtons.push(buildOptionButton(city, optIdx, city.radarSiteId));
      }
      listboxEl.appendChild(
        createListboxGroup('search-group-popular', 'Popular US Radar Cities', popularButtons)
      );
      return;
    }

    if (searchLoading) {
      combobox.setStatus('Searching locations...');
      return;
    }

    if (searchErrorMsg) {
      combobox.setStatus(searchErrorMsg);
      return;
    }

    // Search results rendered via currentSearchResults
    if (lastSearchResults.length === 0) {
      combobox.setStatus(
        `No locations found for '${trimmed}'. Try 'City, ST' or a 5-digit ZIP code.`
      );
      return;
    }

    combobox.setStatus('');
    for (let i = 0; i < lastSearchResults.length; i++) {
      const loc = lastSearchResults[i];
      const optIdx = currentOptions.length;
      currentOptions.push({ location: loc, group: 'search' });
      listboxEl.appendChild(buildOptionButton(loc, optIdx, loc.featureCode));
    }
  }

  /**
   * @param {WeatherLocation} loc
   * @param {number} idx
   * @param {string} [tag]
   * @returns {HTMLButtonElement}
   */
  function buildOptionButton(loc, idx, tag) {
    const subtitle = formatLocationSubtitle(loc);
    const btn = el(
      'button',
      {
        type: 'button',
        id: `search-opt-${idx}`,
        className: 'search-option',
        'data-testid': 'location-search-option',
        role: 'option',
        tabindex: '-1',
        'aria-selected': 'false',
        onClick: () => handleSelectOption(loc)
      },
      el(
        'span',
        { className: 'saved-city-meta' },
        el('span', { className: 'search-option-primary' }, loc.name),
        subtitle ? el('span', { className: 'search-option-sub' }, subtitle) : null
      ),
      tag ? el('span', { className: 'search-option-tag' }, tag) : null
    );
    combobox.prepareOption(btn);
    return btn;
  }

  /** @type {WeatherLocation[]} */
  let lastSearchResults = [];

  /**
   * @param {string} query
   */
  async function executeSearch(query) {
    if (searchAbort) {
      searchAbort.abort();
    }
    searchAbort = new AbortController();
    const signal = searchAbort.signal;

    searchLoading = true;
    searchErrorMsg = '';
    renderListbox();

    try {
      const results = await searchFn(query, signal);
      if (signal.aborted) return;
      lastSearchResults = Array.isArray(results) ? results : [];
      searchLoading = false;
      renderListbox();
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        return;
      }
      searchLoading = false;
      lastSearchResults = [];
      searchErrorMsg = 'Unable to search locations right now.';
      renderListbox();
    }
  }

  function renderFavoritesPopover() {
    const hadFocusInside =
      favoritesOpen &&
      document.activeElement instanceof Node &&
      favPopover.contains(document.activeElement);
    const prevButtons = hadFocusInside
      ? Array.from(favPopover.querySelectorAll('button'))
      : [];
    const prevFocusIdx =
      hadFocusInside && document.activeElement instanceof HTMLButtonElement
        ? prevButtons.indexOf(document.activeElement)
        : -1;

    clear(favPopover);
    const favorites = currentState?.favorites ?? [];
    const units = currentState?.units ?? 'imperial';

    if (favorites.length === 0) {
      favPopover.appendChild(
        el('div', { className: 'favorites-empty' }, 'No saved cities yet. Click the star next to a city to save it.')
      );
      if (hadFocusInside) {
        favoritesFocus.focusInitial();
      }
      return;
    }

    for (let i = 0; i < favorites.length; i++) {
      const fav = favorites[i];
      const wx = batchWeatherMap.get(favKey(fav));
      const tempText = wx ? formatTemp(wx.temperatureC, units) : '—';
      const wmo = wx ? getWmoInfo(wx.weatherCode, wx.isDay) : null;
      const subtitle = formatLocationSubtitle(fav);

      const chipBtn = el(
        'button',
        {
          type: 'button',
          className: 'saved-city-chip',
          'data-testid': 'saved-city-chip',
          onClick: () => {
            setFavoritesOpen(false);
            callbacks.onSelectLocation(fav);
          }
        },
        el(
          'span',
          { className: 'saved-city-meta' },
          el('span', { className: 'saved-city-name' }, fav.name),
          subtitle ? el('span', { className: 'saved-city-sub' }, subtitle) : null
        ),
        el(
          'span',
          { className: 'saved-city-weather tabular-nums' },
          wmo ? createWeatherIcon(wmo.iconKey, { size: 18 }) : null,
          el('span', null, tempText)
        )
      );

      const removeBtn = el(
        'button',
        {
          type: 'button',
          className: 'saved-city-remove',
          'aria-label': `Remove ${fav.name}`,
          title: `Remove ${fav.name}`,
          onClick: (/** @type {MouseEvent} */ e) => {
            e.stopPropagation();
            callbacks.onRemoveFavorite(fav);
          }
        },
        createUiIcon('close', { size: 14 })
      );

      favPopover.appendChild(el('div', { className: 'saved-city-row' }, chipBtn, removeBtn));
    }

    if (hadFocusInside) {
      const nextButtons = Array.from(favPopover.querySelectorAll('button'));
      if (prevFocusIdx >= 0 && nextButtons.length > 0) {
        nextButtons[Math.min(prevFocusIdx, nextButtons.length - 1)].focus();
      } else {
        favoritesFocus.focusInitial();
      }
    }
  }

  async function loadBatchWeatherForFavorites() {
    const favorites = currentState?.favorites ?? [];
    if (favorites.length === 0) return;

    if (favoritesAbort) {
      favoritesAbort.abort();
    }
    favoritesAbort = new AbortController();
    const signal = favoritesAbort.signal;

    try {
      const items = await batchWeatherFn(favorites, signal);
      if (signal.aborted) return;
      for (let i = 0; i < favorites.length && i < items.length; i++) {
        batchWeatherMap.set(favKey(favorites[i]), items[i]);
      }
      if (favoritesOpen) {
        renderFavoritesPopover();
      }
    } catch {
      // Fault-isolated: keep '—' temperatures cleanly
    }
  }

  // Event listeners
  function onSearchFocus() {
    setFavoritesOpen(false);
    const trimmed = searchInput.value.trim();
    if (trimmed.length >= 2 && (debounceTimer !== null || (trimmed !== lastQueryText && lastSearchResults.length === 0))) {
      searchLoading = true;
    }
    renderListbox();
    setListboxOpen(true);
  }

  function onSearchInput() {
    const rawVal = searchInput.value;
    const trimmed = rawVal.trim();
    clearBtn.hidden = rawVal.length === 0;
    setFavoritesOpen(false);

    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }

    if (trimmed.length < 2) {
      if (searchAbort) {
        searchAbort.abort();
        searchAbort = null;
      }
      searchLoading = false;
      searchErrorMsg = '';
      lastSearchResults = [];
      lastQueryText = trimmed;
      renderListbox();
      setListboxOpen(true);
      return;
    }

    if (trimmed === lastQueryText && lastSearchResults.length > 0 && !searchLoading) {
      setListboxOpen(true);
      return;
    }

    if (searchAbort) {
      searchAbort.abort();
      searchAbort = null;
    }

    lastQueryText = trimmed;
    lastSearchResults = [];
    searchLoading = true;
    searchErrorMsg = '';
    renderListbox();
    setListboxOpen(true);
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      executeSearch(trimmed);
    }, 250);
  }

  /**
   * @param {KeyboardEvent} e
   */
  function onSearchKeyDown(e) {
    if (e.key === 'Escape') {
      if (listboxOpen) {
        e.preventDefault();
        setListboxOpen(false);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!listboxOpen) {
        renderListbox();
        setListboxOpen(true);
      }
      if (currentOptions.length > 0) {
        combobox.moveActive(1);
      }
      return;
    }

    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!listboxOpen) {
        renderListbox();
        setListboxOpen(true);
      }
      if (currentOptions.length > 0) {
        combobox.moveActive(-1);
      }
      return;
    }

    if (e.key === 'Enter' && listboxOpen && currentOptions.length > 0) {
      e.preventDefault();
      const activeIdx = combobox.getActiveIndex();
      const idx = activeIdx >= 0 && activeIdx < currentOptions.length ? activeIdx : 0;
      handleSelectOption(currentOptions[idx].location);
    }
  }

  function onClearClick() {
    searchInput.value = '';
    clearBtn.hidden = true;
    lastQueryText = '';
    lastSearchResults = [];
    searchLoading = false;
    searchErrorMsg = '';
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (searchAbort) {
      searchAbort.abort();
      searchAbort = null;
    }
    renderListbox();
    setListboxOpen(true);
    searchInput.focus();
  }

  async function onGeoClick() {
    if (geoPending) return;
    geoPending = true;
    geoBtn.disabled = true;
    geoBtn.classList.add('is-loading');
    try {
      await callbacks.onRequestGeolocation();
    } finally {
      geoPending = false;
      geoBtn.disabled = false;
      geoBtn.classList.remove('is-loading');
    }
  }

  function onFavoritesBtnClick() {
    setListboxOpen(false);
    setFavoritesOpen(!favoritesOpen);
  }

  function onImperialClick() {
    callbacks.onChangeUnits('imperial');
  }

  function onMetricClick() {
    callbacks.onChangeUnits('metric');
  }

  function onThemeClick() {
    const nextTheme = currentState?.theme === 'light' ? 'dark' : 'light';
    callbacks.onToggleTheme(nextTheme);
  }

  /**
   * @param {MouseEvent} e
   */
  function onDocumentMouseDown(e) {
    const target = e.target;
    if (!(target instanceof Node)) return;
    if (listboxOpen && !comboboxWrap.contains(target)) {
      setListboxOpen(false);
    }
    if (favoritesOpen && !favoritesWrap.contains(target)) {
      setFavoritesOpen(false);
    }
  }

  /**
   * @param {KeyboardEvent} e
   */
  function onDocumentKeyDown(e) {
    if (e.key === 'Escape') {
      if (listboxOpen) setListboxOpen(false);
    }
  }

  searchInput.addEventListener('focus', onSearchFocus);
  searchInput.addEventListener('input', onSearchInput);
  searchInput.addEventListener('keydown', onSearchKeyDown);
  clearBtn.addEventListener('click', onClearClick);
  geoBtn.addEventListener('click', onGeoClick);
  favBtn.addEventListener('click', onFavoritesBtnClick);
  unitImperialBtn.addEventListener('click', onImperialClick);
  unitMetricBtn.addEventListener('click', onMetricClick);
  themeBtn.addEventListener('click', onThemeClick);
  document.addEventListener('mousedown', onDocumentMouseDown);
  document.addEventListener('keydown', onDocumentKeyDown);

  /**
   * @param {AppState} state
   */
  function update(state) {
    currentState = state;
    favBtnLabel.textContent = `Saved (${state.favorites.length})`;

    const isImperial = state.units === 'imperial';
    unitImperialBtn.setAttribute('aria-pressed', isImperial ? 'true' : 'false');
    unitMetricBtn.setAttribute('aria-pressed', isImperial ? 'false' : 'true');

    const isLight = state.theme === 'light';
    themeBtn.setAttribute('aria-pressed', isLight ? 'true' : 'false');
    themeBtn.setAttribute('aria-label', isLight ? 'Switch to dark theme' : 'Switch to light theme');
    clear(themeBtn);
    themeBtn.appendChild(createUiIcon(isLight ? 'sun' : 'moon', { size: 16 }));

    if (favoritesOpen) {
      renderFavoritesPopover();
    }
    if (listboxOpen && searchInput.value.trim().length < 2) {
      renderListbox();
    }
  }

  function focusSearch() {
    searchInput.focus();
    searchInput.select();
  }

  function closePopovers() {
    setListboxOpen(false);
    setFavoritesOpen(false);
  }

  function destroy() {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (searchAbort) {
      searchAbort.abort();
      searchAbort = null;
    }
    if (favoritesAbort) {
      favoritesAbort.abort();
      favoritesAbort = null;
    }
    searchInput.removeEventListener('focus', onSearchFocus);
    searchInput.removeEventListener('input', onSearchInput);
    searchInput.removeEventListener('keydown', onSearchKeyDown);
    clearBtn.removeEventListener('click', onClearClick);
    geoBtn.removeEventListener('click', onGeoClick);
    favBtn.removeEventListener('click', onFavoritesBtnClick);
    unitImperialBtn.removeEventListener('click', onImperialClick);
    unitMetricBtn.removeEventListener('click', onMetricClick);
    themeBtn.removeEventListener('click', onThemeClick);
    document.removeEventListener('mousedown', onDocumentMouseDown);
    document.removeEventListener('keydown', onDocumentKeyDown);
    favoritesFocus.destroy();
    clear(containerEl);
  }

  return {
    update,
    focusSearch,
    closePopovers,
    destroy
  };
}
