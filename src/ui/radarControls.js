/**
 * @import { BasemapStyle, ElevationOption, RadarProduct } from '../state/types.js'
 */

import { clear, el, formatLocalTime, formatScanAge } from './dom.js';
import { createUiIcon } from './icons.js';

export { formatScanAge };

/**
 * @typedef {Object} LegendStop
 * @property {number} value
 * @property {string} label
 * @property {string} color
 *
 * @typedef {Object} RadarLegendStops
 * @property {string} title
 * @property {string} unit
 * @property {LegendStop[]} stops
 * @property {string} [rangeFoldedColor]
 *
 * @typedef {Object} RadarControlsState
 * @property {string} siteId
 * @property {string} [siteName]
 * @property {string} [siteState]
 * @property {RadarProduct} product
 * @property {RadarProduct[]} [availableProducts]
 * @property {number | null} elevationNumber
 * @property {ElevationOption[]} availableElevations
 * @property {number | null} vcp
 * @property {number | null} scanTimeMs
 * @property {string} [timezone]
 * @property {number} frameIndex
 * @property {number} frameCount
 * @property {number[]} [frameTimesMs]
 * @property {boolean} isPlaying
 * @property {number} speedMultiplier
 * @property {number} opacity
 * @property {boolean} clearAir
 * @property {boolean} rangeRings
 * @property {BasemapStyle} basemap
 * @property {boolean} autoRefresh
 * @property {number | null} [autoRefreshNextMs]
 * @property {boolean} isFullscreen
 * @property {boolean} loading
 * @property {RadarLegendStops | null} legendStops
 * @property {number} [nowMs]
 *
 * @typedef {Object} RadarControlsCallbacks
 * @property {(product: RadarProduct) => void} onProductChange
 * @property {(elevationNumber: number) => void} onElevationChange
 * @property {() => void} onTogglePlay
 * @property {() => void} onPrevFrame
 * @property {() => void} onNextFrame
 * @property {(frameIndex: number) => void} onFrameScrub
 * @property {() => void} onCycleSpeed
 * @property {(opacity: number) => void} onOpacityChange
 * @property {() => void} onToggleClearAir
 * @property {() => void} onToggleRangeRings
 * @property {(basemap: BasemapStyle) => void} onBasemapChange
 * @property {() => void} onRefresh
 * @property {() => void} onToggleAutoRefresh
 * @property {() => void} onToggleFullscreen
 */

/** @type {ReadonlyArray<{ id: RadarProduct, label: string, title: string }>} */
const PRODUCTS = Object.freeze([
  { id: 'REF', label: 'REF', title: 'Base Reflectivity (dBZ)' },
  { id: 'VEL', label: 'VEL', title: 'Base Velocity (kt)' },
  { id: 'RHO', label: 'CC', title: 'Correlation Coefficient (CC)' },
  { id: 'ZDR', label: 'ZDR', title: 'Differential Reflectivity (dB)' }
]);

/** @type {Readonly<Record<RadarProduct, { title: string, unit: string }>>} */
const DEFAULT_LEGEND_META = Object.freeze({
  REF: { title: 'Reflectivity', unit: 'dBZ' },
  VEL: { title: 'Base Velocity', unit: 'kt' },
  RHO: { title: 'Correlation Coeff', unit: 'CC' },
  ZDR: { title: 'Diff. Reflectivity', unit: 'dB' }
});

/**
 * Format NEXRAD Volume Coverage Pattern (VCP) mode label.
 * @param {number | null | undefined} vcp
 * @returns {string}
 */
export function formatVcpLabel(vcp) {
  if (typeof vcp !== 'number' || !Number.isFinite(vcp) || vcp <= 0) {
    return 'VCP —';
  }
  const code = Math.trunc(vcp);
  if (code === 31 || code === 32 || code === 34 || code === 35) {
    return `Clear Air — VCP ${code}`;
  }
  if (code === 12 || code === 112 || code === 212 || code === 215) {
    return `Precipitation — VCP ${code}`;
  }
  if (code === 80 || code === 90) {
    return `TDWR — VCP ${code}`;
  }
  return `VCP ${code}`;
}

/**
 * Build a CSS linear-gradient string from NWS legend stops.
 * @param {LegendStop[] | null | undefined} stops
 * @returns {string}
 */
export function buildLegendGradient(stops) {
  if (!Array.isArray(stops) || stops.length === 0) {
    return 'linear-gradient(90deg, #1E293B 0%, #38BDF8 100%)';
  }
  if (stops.length === 1) {
    return `linear-gradient(90deg, ${stops[0].color} 0%, ${stops[0].color} 100%)`;
  }
  const denom = stops.length - 1;
  const parts = stops.map((s, i) => `${s.color} ${((i / denom) * 100).toFixed(1)}%`);
  return `linear-gradient(90deg, ${parts.join(', ')})`;
}

/**
 * Sample up to 7 evenly spaced stops for readable legend ticks.
 * @param {LegendStop[]} stops
 * @returns {LegendStop[]}
 */
function sampleLegendTicks(stops) {
  if (stops.length <= 7) return stops;
  /** @type {LegendStop[]} */
  const out = [];
  const count = 7;
  for (let i = 0; i < count; i++) {
    const idx = Math.round((i / (count - 1)) * (stops.length - 1));
    if (out.length === 0 || out[out.length - 1] !== stops[idx]) {
      out.push(stops[idx]);
    }
  }
  return out;
}

/**
 * Format UTC HH:MM time string from epoch ms.
 * @param {number} epochMs
 * @returns {string}
 */
function formatUtcHm(epochMs) {
  const d = new Date(epochMs);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm} UTC`;
}

/**
 * Build human-readable aria-valuetext for the frame scrubber slider.
 * @param {number} index
 * @param {number} count
 * @param {number[] | undefined} frameTimesMs
 * @param {string | undefined} timezone
 * @returns {string}
 */
function formatFrameValueText(index, count, frameTimesMs, timezone) {
  if (count <= 0) {
    return 'No frames';
  }
  const clampedIdx = Math.max(0, Math.min(count - 1, index));
  const base = `Frame ${clampedIdx + 1} of ${count}`;
  const frameTimeMs = Array.isArray(frameTimesMs) ? frameTimesMs[clampedIdx] : undefined;
  if (typeof frameTimeMs === 'number' && Number.isFinite(frameTimeMs)) {
    const utcStr = formatUtcHm(frameTimeMs);
    const localStr = timezone ? formatLocalTime(frameTimeMs, timezone, { includeZone: true }) : '';
    return localStr ? `${base}, ${utcStr} (${localStr})` : `${base}, ${utcStr}`;
  }
  return base;
}

/**
 * Mount the radar map top-right toolbar and bottom HUD deck + NWS legend.
 * @param {HTMLElement} overlayHostEl
 * @param {RadarControlsCallbacks} callbacks
 * @returns {{
 *   update: (nextState: RadarControlsState) => void,
 *   destroy: () => void
 * }}
 */
export function createRadarControls(overlayHostEl, callbacks) {
  let mobileControlsExpanded = false;
  let lastTiltSignature = '';
  /** @type {boolean | null} */
  let lastFullscreenState = null;
  /** @type {boolean | null} */
  let lastPlayingState = null;
  let lastFrameCount = 0;
  /** @type {number[] | undefined} */
  let lastFrameTimesMs;
  /** @type {string | undefined} */
  let lastTimezone;

  /**
   * @param {Event} e
   */
  function stopMapPropagation(e) {
    e.stopPropagation();
  }

  // --- Top-Right Map Toolbar ---
  const basemapSelect = el(
    'select',
    {
      className: 'radar-toolbar-select',
      'data-testid': 'radar-basemap-select',
      'aria-label': 'Map basemap',
      onChange: (/** @type {Event} */ e) => {
        if (e.target instanceof HTMLSelectElement) {
          callbacks.onBasemapChange(/** @type {BasemapStyle} */ (e.target.value));
        }
      }
    },
    el('option', { value: 'dark' }, 'Dark'),
    el('option', { value: 'light' }, 'Light'),
    el('option', { value: 'satellite' }, 'Satellite')
  );

  const rangeRingsBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-toolbar-btn',
      'data-testid': 'radar-range-rings-btn',
      'aria-pressed': 'true',
      title: 'Toggle 50/100/150 nm range rings',
      onClick: () => callbacks.onToggleRangeRings()
    },
    createUiIcon('rings', { size: 15 }),
    el('span', { className: 'radar-toolbar-btn-label' }, 'Rings')
  );

  const refreshBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-toolbar-btn',
      'data-testid': 'radar-refresh-btn',
      'aria-label': 'Refresh radar scan',
      title: 'Refresh radar scan',
      onClick: () => callbacks.onRefresh()
    },
    createUiIcon('refresh', { size: 15 })
  );

  const autoRefreshBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-toolbar-btn',
      'data-testid': 'radar-autorefresh-btn',
      'aria-pressed': 'true',
      title: 'Toggle 5-minute automatic refresh',
      onClick: () => callbacks.onToggleAutoRefresh()
    },
    el('span', null, 'Auto 5m')
  );

  const fullscreenBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-toolbar-btn',
      'data-testid': 'radar-fullscreen-btn',
      'aria-pressed': 'false',
      'aria-label': 'Toggle fullscreen map',
      title: 'Toggle fullscreen map',
      onClick: () => callbacks.onToggleFullscreen()
    },
    createUiIcon('fullscreen', { size: 15 })
  );

  const topToolbarEl = el(
    'div',
    { className: 'radar-top-toolbar' },
    basemapSelect,
    rangeRingsBtn,
    refreshBtn,
    autoRefreshBtn,
    fullscreenBtn
  );

  // --- Bottom HUD Deck ---
  const legendBarEl = el('div', {
    className: 'radar-legend-bar',
    'data-testid': 'radar-legend',
    role: 'region',
    'aria-label': 'Radar color legend'
  });

  const scanMetaEl = el('div', {
    className: 'radar-scan-meta',
    'data-testid': 'radar-scan-meta',
    'aria-live': 'polite'
  });

  const drawerToggleBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-hud-drawer-btn',
      'data-testid': 'radar-hud-drawer-btn',
      'aria-controls': 'radar-controls-drawer',
      'aria-expanded': 'false',
      onClick: () => {
        mobileControlsExpanded = !mobileControlsExpanded;
        drawerToggleBtn.setAttribute('aria-expanded', mobileControlsExpanded ? 'true' : 'false');
        collapsibleControlsEl.classList.toggle('is-expanded-mobile', mobileControlsExpanded);
      }
    },
    'Controls',
    createUiIcon('chevronDown', { size: 14 })
  );

  const metaRowEl = el('div', { className: 'radar-meta-row' }, scanMetaEl, drawerToggleBtn);

  // Product switcher
  const productButtons = /** @type {Record<RadarProduct, HTMLButtonElement>} */ ({
    REF: el('button', { type: 'button', className: 'radar-product-btn', 'data-testid': 'radar-product-REF', 'aria-pressed': 'true', title: PRODUCTS[0].title, onClick: () => callbacks.onProductChange('REF') }, 'REF'),
    VEL: el('button', { type: 'button', className: 'radar-product-btn', 'data-testid': 'radar-product-VEL', 'aria-pressed': 'false', title: PRODUCTS[1].title, onClick: () => callbacks.onProductChange('VEL') }, 'VEL'),
    RHO: el('button', { type: 'button', className: 'radar-product-btn', 'data-testid': 'radar-product-RHO', 'aria-pressed': 'false', title: PRODUCTS[2].title, onClick: () => callbacks.onProductChange('RHO') }, 'CC'),
    ZDR: el('button', { type: 'button', className: 'radar-product-btn', 'data-testid': 'radar-product-ZDR', 'aria-pressed': 'false', title: PRODUCTS[3].title, onClick: () => callbacks.onProductChange('ZDR') }, 'ZDR')
  });

  const productGroupEl = el(
    'div',
    { className: 'radar-product-group', role: 'group', 'aria-label': 'Radar product' },
    productButtons.REF,
    productButtons.VEL,
    productButtons.RHO,
    productButtons.ZDR
  );

  // Tilt selector
  const tiltSelect = el('select', {
    className: 'radar-tilt-select',
    'data-testid': 'radar-tilt-select',
    'aria-label': 'Elevation tilt',
    onChange: (/** @type {Event} */ e) => {
      if (e.target instanceof HTMLSelectElement) {
        const val = Number(e.target.value);
        if (Number.isFinite(val)) {
          callbacks.onElevationChange(val);
        }
      }
    }
  });

  // Playback controls
  const prevFrameBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-ctrl-btn',
      'data-testid': 'radar-prev-frame-btn',
      'aria-label': 'Previous frame',
      onClick: () => callbacks.onPrevFrame()
    },
    createUiIcon('prev', { size: 14 })
  );

  const playBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-ctrl-btn',
      'data-testid': 'radar-play-btn',
      'aria-pressed': 'false',
      'aria-label': 'Play radar loop',
      onClick: () => callbacks.onTogglePlay()
    },
    createUiIcon('play', { size: 14 })
  );

  const nextFrameBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-ctrl-btn',
      'data-testid': 'radar-next-frame-btn',
      'aria-label': 'Next frame',
      onClick: () => callbacks.onNextFrame()
    },
    createUiIcon('next', { size: 14 })
  );

  const frameSlider = el('input', {
    type: 'range',
    className: 'radar-frame-slider',
    'data-testid': 'radar-frame-slider',
    min: '0',
    max: '0',
    step: '1',
    value: '0',
    'aria-label': 'Radar animation frame',
    'aria-valuetext': 'No frames',
    onInput: (/** @type {Event} */ e) => {
      if (e.target instanceof HTMLInputElement) {
        const idx = Number.parseInt(e.target.value, 10);
        if (Number.isFinite(idx)) {
          frameSlider.setAttribute(
            'aria-valuetext',
            formatFrameValueText(idx, lastFrameCount, lastFrameTimesMs, lastTimezone)
          );
          callbacks.onFrameScrub(idx);
        }
      }
    }
  });

  const frameCounterEl = el('span', { className: 'radar-frame-counter' }, '0 / 0');

  const speedBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-ctrl-btn',
      'data-testid': 'radar-speed-btn',
      'aria-label': '1× playback speed',
      onClick: () => callbacks.onCycleSpeed()
    },
    '1×'
  );

  const playbackGroupEl = el(
    'div',
    { className: 'radar-playback-group' },
    prevFrameBtn,
    playBtn,
    nextFrameBtn,
    frameSlider,
    frameCounterEl,
    speedBtn
  );

  // Opacity & Clear-Air
  const opacitySlider = el('input', {
    type: 'range',
    className: 'radar-opacity-slider',
    'data-testid': 'radar-opacity-slider',
    min: '20',
    max: '100',
    step: '5',
    value: '80',
    'aria-label': 'Radar overlay opacity',
    'aria-valuetext': '80%',
    onInput: (/** @type {Event} */ e) => {
      if (e.target instanceof HTMLInputElement) {
        const pct = Number(e.target.value);
        if (Number.isFinite(pct)) {
          const roundedPct = Math.round(pct);
          opacityValueEl.textContent = `${roundedPct}%`;
          opacitySlider.setAttribute('aria-valuetext', `${roundedPct}%`);
          callbacks.onOpacityChange(Math.max(0.2, Math.min(1, pct / 100)));
        }
      }
    }
  });

  const opacityValueEl = el('span', { className: 'radar-opacity-value' }, '80%');

  const opacityGroupEl = el(
    'div',
    { className: 'radar-opacity-group' },
    el('span', { className: 'sr-only' }, 'Opacity'),
    opacitySlider,
    opacityValueEl
  );

  const clearAirBtn = el(
    'button',
    {
      type: 'button',
      className: 'radar-ctrl-btn',
      'data-testid': 'radar-clear-air-toggle',
      'aria-pressed': 'false',
      title: 'Include low-reflectivity echoes (<5 dBZ)',
      onClick: () => callbacks.onToggleClearAir()
    },
    'Clear-Air'
  );

  const collapsibleControlsEl = el(
    'div',
    { id: 'radar-controls-drawer', className: 'radar-controls-collapsible' },
    productGroupEl,
    tiltSelect,
    playbackGroupEl,
    opacityGroupEl,
    clearAirBtn
  );

  const hudPanelEl = el('div', { className: 'radar-hud-panel' }, metaRowEl, collapsibleControlsEl);
  const hudDeckEl = el('div', { className: 'radar-hud-deck' }, legendBarEl, hudPanelEl);

  const ISOLATED_EVENTS = ['pointerdown', 'mousedown', 'dblclick', 'wheel'];
  for (let i = 0; i < ISOLATED_EVENTS.length; i++) {
    topToolbarEl.addEventListener(ISOLATED_EVENTS[i], stopMapPropagation);
    hudDeckEl.addEventListener(ISOLATED_EVENTS[i], stopMapPropagation);
  }

  overlayHostEl.appendChild(topToolbarEl);
  overlayHostEl.appendChild(hudDeckEl);

  /**
   * @param {RadarControlsState} state
   */
  function renderLegend(state) {
    clear(legendBarEl);
    const meta = DEFAULT_LEGEND_META[state.product] ?? DEFAULT_LEGEND_META.REF;
    const legend = state.legendStops;
    const title = legend?.title || meta.title;
    const unit = legend?.unit || meta.unit;
    const stops = legend?.stops ?? [];

    legendBarEl.appendChild(
      el('span', { className: 'radar-legend-title' }, `${title} (${unit})`)
    );

    const sampled = sampleLegendTicks(stops);
    legendBarEl.appendChild(
      el(
        'div',
        { className: 'radar-legend-scale' },
        el('div', {
          className: 'radar-legend-gradient',
          style: { background: buildLegendGradient(stops) }
        }),
        sampled.length > 0
          ? el(
              'div',
              { className: 'radar-legend-ticks' },
              sampled.map((s) => el('span', null, s.label))
            )
          : null
      )
    );

    if (legend?.rangeFoldedColor) {
      legendBarEl.appendChild(
        el(
          'span',
          { className: 'radar-legend-rf', title: 'Range Folded' },
          el('span', {
            className: 'radar-legend-rf-swatch',
            style: { backgroundColor: legend.rangeFoldedColor }
          }),
          'RF'
        )
      );
    }
  }

  /**
   * @param {RadarControlsState} state
   */
  function renderScanMeta(state) {
    clear(scanMetaEl);
    const sitePart = state.siteName
      ? `${state.siteId} · ${state.siteName}${state.siteState ? `, ${state.siteState}` : ''}`
      : state.siteId;

    scanMetaEl.appendChild(el('strong', null, sitePart));

    if (typeof state.scanTimeMs === 'number' && Number.isFinite(state.scanTimeMs)) {
      const utcStr = formatUtcHm(state.scanTimeMs);
      const localStr = state.timezone ? formatLocalTime(state.scanTimeMs, state.timezone, { includeZone: true }) : '';
      const ageInfo = formatScanAge(state.scanTimeMs, state.nowMs ?? Date.now());

      scanMetaEl.appendChild(el('span', { className: 'radar-meta-sep', 'aria-hidden': 'true' }, '·'));
      scanMetaEl.appendChild(el('span', null, localStr ? `${utcStr} (${localStr})` : utcStr));
      scanMetaEl.appendChild(el('span', { className: 'radar-meta-sep', 'aria-hidden': 'true' }, '·'));
      scanMetaEl.appendChild(el('span', null, ageInfo.text));

      if (ageInfo.isStale) {
        scanMetaEl.appendChild(
          el('span', { className: 'radar-stale-badge' }, `Stale scan (${ageInfo.ageMinutes}m ago)`)
        );
      }
    }

    scanMetaEl.appendChild(el('span', { className: 'radar-meta-sep', 'aria-hidden': 'true' }, '·'));
    scanMetaEl.appendChild(el('span', { className: 'radar-vcp-badge' }, formatVcpLabel(state.vcp)));

    const activeElev = state.availableElevations.find((o) => o.elevationNumber === state.elevationNumber);
    if (activeElev) {
      scanMetaEl.appendChild(el('span', { className: 'radar-meta-sep', 'aria-hidden': 'true' }, '·'));
      scanMetaEl.appendChild(el('span', null, `Tilt ${activeElev.angleDeg.toFixed(1)}°`));
    }

    scanMetaEl.appendChild(el('span', { className: 'radar-meta-sep', 'aria-hidden': 'true' }, '·'));
    scanMetaEl.appendChild(el('span', null, 'AWS S3 Level 2'));

    if (state.loading) {
      scanMetaEl.appendChild(
        el(
          'span',
          { className: 'radar-decoding-indicator' },
          el('span', { className: 'radar-spinner', 'aria-hidden': 'true' }),
          `Decoding ${state.siteId}...`
        )
      );
    }
  }

  /**
   * @param {RadarControlsState} nextState
   */
  function update(nextState) {
    // Top-right toolbar
    basemapSelect.value = nextState.basemap;
    rangeRingsBtn.setAttribute('aria-pressed', nextState.rangeRings ? 'true' : 'false');
    autoRefreshBtn.setAttribute('aria-pressed', nextState.autoRefresh ? 'true' : 'false');

    fullscreenBtn.setAttribute('aria-pressed', nextState.isFullscreen ? 'true' : 'false');
    fullscreenBtn.setAttribute('aria-label', nextState.isFullscreen ? 'Exit fullscreen map' : 'Toggle fullscreen map');
    if (lastFullscreenState !== nextState.isFullscreen) {
      lastFullscreenState = nextState.isFullscreen;
      clear(fullscreenBtn);
      fullscreenBtn.appendChild(createUiIcon(nextState.isFullscreen ? 'exitFullscreen' : 'fullscreen', { size: 15 }));
    }

    // Product buttons
    for (let i = 0; i < PRODUCTS.length; i++) {
      const prodId = PRODUCTS[i].id;
      const btn = productButtons[prodId];
      const active = nextState.product === prodId;
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
      btn.classList.toggle('is-active', active);
    }

    // Tilt select (preserve <option> DOM identity unless availableElevations changes)
    const nextTiltSignature =
      nextState.availableElevations.length === 0
        ? '__empty__'
        : nextState.availableElevations
            .map((opt) => `${opt.elevationNumber}:${opt.label}`)
            .join('|');

    if (nextTiltSignature !== lastTiltSignature) {
      lastTiltSignature = nextTiltSignature;
      clear(tiltSelect);
      if (nextState.availableElevations.length === 0) {
        tiltSelect.appendChild(el('option', { value: '1' }, '0.5°'));
      } else {
        for (let i = 0; i < nextState.availableElevations.length; i++) {
          const opt = nextState.availableElevations[i];
          const optEl = el(
            'option',
            {
              value: String(opt.elevationNumber),
              selected: opt.elevationNumber === nextState.elevationNumber
            },
            opt.label
          );
          tiltSelect.appendChild(optEl);
        }
      }
    }
    if (nextState.availableElevations.length > 0 && nextState.elevationNumber !== null) {
      tiltSelect.value = String(nextState.elevationNumber);
    }

    // Playback
    const count = Math.max(0, nextState.frameCount);
    const maxIdx = Math.max(0, count - 1);
    const clampedIdx = count > 0 ? Math.max(0, Math.min(maxIdx, nextState.frameIndex)) : 0;
    lastFrameCount = count;
    lastFrameTimesMs = nextState.frameTimesMs;
    lastTimezone = nextState.timezone;
    frameSlider.min = '0';
    frameSlider.max = String(maxIdx);
    frameSlider.value = String(clampedIdx);
    frameSlider.disabled = count <= 1;
    frameSlider.setAttribute(
      'aria-valuetext',
      formatFrameValueText(clampedIdx, count, nextState.frameTimesMs, nextState.timezone)
    );
    frameCounterEl.textContent = count > 0 ? `${clampedIdx + 1} / ${count}` : '0 / 0';

    playBtn.setAttribute('aria-pressed', nextState.isPlaying ? 'true' : 'false');
    playBtn.setAttribute('aria-label', nextState.isPlaying ? 'Pause radar loop' : 'Play radar loop');
    if (lastPlayingState !== nextState.isPlaying) {
      lastPlayingState = nextState.isPlaying;
      clear(playBtn);
      playBtn.appendChild(createUiIcon(nextState.isPlaying ? 'pause' : 'play', { size: 14 }));
    }

    const speedLabel = `${nextState.speedMultiplier}×`;
    speedBtn.textContent = speedLabel;
    speedBtn.setAttribute('aria-label', `${speedLabel} playback speed`);

    // Opacity & Clear-Air
    const pct = Math.round(Math.max(0.2, Math.min(1, nextState.opacity)) * 100);
    opacitySlider.value = String(pct);
    opacitySlider.setAttribute('aria-valuetext', `${pct}%`);
    opacityValueEl.textContent = `${pct}%`;
    clearAirBtn.setAttribute('aria-pressed', nextState.clearAir ? 'true' : 'false');

    // Scan metadata & Legend
    renderScanMeta(nextState);
    renderLegend(nextState);
  }

  function destroy() {
    for (let i = 0; i < ISOLATED_EVENTS.length; i++) {
      topToolbarEl.removeEventListener(ISOLATED_EVENTS[i], stopMapPropagation);
      hudDeckEl.removeEventListener(ISOLATED_EVENTS[i], stopMapPropagation);
    }
    topToolbarEl.remove();
    hudDeckEl.remove();
  }

  return {
    update,
    destroy
  };
}
