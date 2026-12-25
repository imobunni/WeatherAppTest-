import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRadarControls, formatVcpLabel } from '../../src/ui/radarControls.js';

function makeCallbacks() {
  return {
    onProductChange: vi.fn(),
    onElevationChange: vi.fn(),
    onTogglePlay: vi.fn(),
    onPrevFrame: vi.fn(),
    onNextFrame: vi.fn(),
    onFrameScrub: vi.fn(),
    onCycleSpeed: vi.fn(),
    onOpacityChange: vi.fn(),
    onToggleClearAir: vi.fn(),
    onToggleRangeRings: vi.fn(),
    onBasemapChange: vi.fn(),
    onRefresh: vi.fn(),
    onToggleAutoRefresh: vi.fn(),
    onToggleFullscreen: vi.fn()
  };
}

function makeRadarState(overrides = {}) {
  return {
    siteId: 'KTLX',
    siteName: 'Oklahoma City',
    siteState: 'OK',
    product: /** @type {const} */ ('REF'),
    availableProducts: /** @type {Array<'REF' | 'VEL' | 'RHO' | 'ZDR'>} */ (['REF', 'VEL', 'RHO', 'ZDR']),
    elevationNumber: 1,
    availableElevations: [
      { elevationNumber: 1, angleDeg: 0.5, label: '0.5°', products: /** @type {Array<'REF'>} */ (['REF']) },
      { elevationNumber: 2, angleDeg: 1.5, label: '1.5°', products: /** @type {Array<'REF'>} */ (['REF']) }
    ],
    vcp: 215,
    scanTimeMs: 1_766_500_000_000,
    nowMs: 1_766_500_000_000 + 15 * 60_000,
    timezone: 'America/Chicago',
    frameIndex: 3,
    frameCount: 6,
    isPlaying: false,
    speedMultiplier: 1,
    opacity: 0.8,
    clearAir: false,
    rangeRings: true,
    basemap: /** @type {const} */ ('dark'),
    autoRefresh: true,
    isFullscreen: false,
    loading: false,
    legendStops: {
      title: 'Reflectivity',
      unit: 'dBZ',
      stops: [
        { value: 5, label: '5', color: '#04e9e7' },
        { value: 20, label: '20', color: '#019ff4' },
        { value: 35, label: '35', color: '#00c800' },
        { value: 50, label: '50', color: '#ff0000' },
        { value: 65, label: '65', color: '#ff00ff' }
      ]
    },
    ...overrides
  };
}

describe('src/ui/radarControls.js', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  it('mounts all 19 required data-testid elements and updates product aria-pressed state', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const cb = makeCallbacks();
    const controls = createRadarControls(host, cb);
    controls.update(makeRadarState());

    const requiredIds = [
      'radar-basemap-select',
      'radar-range-rings-btn',
      'radar-refresh-btn',
      'radar-autorefresh-btn',
      'radar-fullscreen-btn',
      'radar-scan-meta',
      'radar-product-REF',
      'radar-product-VEL',
      'radar-product-RHO',
      'radar-product-ZDR',
      'radar-tilt-select',
      'radar-play-btn',
      'radar-prev-frame-btn',
      'radar-next-frame-btn',
      'radar-frame-slider',
      'radar-speed-btn',
      'radar-opacity-slider',
      'radar-clear-air-toggle',
      'radar-legend'
    ];

    for (const id of requiredIds) {
      expect(host.querySelector(`[data-testid="${id}"]`)).not.toBeNull();
    }

    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-product-VEL"]')).click();
    expect(cb.onProductChange).toHaveBeenCalledWith('VEL');
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-product-RHO"]')).click();
    expect(cb.onProductChange).toHaveBeenCalledWith('RHO');
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-product-ZDR"]')).click();
    expect(cb.onProductChange).toHaveBeenCalledWith('ZDR');
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-product-REF"]')).click();
    expect(cb.onProductChange).toHaveBeenCalledWith('REF');

    controls.update(makeRadarState({ product: 'VEL' }));
    expect(host.querySelector('[data-testid="radar-product-VEL"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(host.querySelector('[data-testid="radar-product-REF"]')?.getAttribute('aria-pressed')).toBe('false');

    controls.destroy();
  });

  it('renders NWS color legends including RF swatch for VEL and RHO', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const controls = createRadarControls(host, makeCallbacks());

    controls.update(makeRadarState());
    const refLegend = host.querySelector('[data-testid="radar-legend"]');
    expect(refLegend?.textContent).toContain('dBZ');
    expect(refLegend?.querySelector('.radar-legend-gradient')?.getAttribute('style')).toContain('linear-gradient');
    expect(refLegend?.querySelector('.radar-legend-rf')).toBeNull();

    controls.update(
      makeRadarState({
        product: 'VEL',
        legendStops: {
          title: 'Base Velocity',
          unit: 'kt',
          rangeFoldedColor: '#90009f',
          stops: [
            { value: -64, label: '-64', color: '#00ff00' },
            { value: 0, label: '0', color: '#888888' },
            { value: 64, label: '+64', color: '#ff0000' }
          ]
        }
      })
    );
    const velLegend = host.querySelector('[data-testid="radar-legend"]');
    expect(velLegend?.textContent).toContain('kt');
    expect(velLegend?.querySelector('.radar-legend-rf')?.textContent).toContain('RF');
    expect(velLegend?.querySelector('.radar-legend-rf-swatch')?.getAttribute('style')).toContain('rgb(144, 0, 159)');

    controls.destroy();
  });

  it('formats VCP modes, stale scan warning (>20 min), and non-blocking decoding spinner', () => {
    expect(formatVcpLabel(35)).toBe('Clear Air — VCP 35');
    expect(formatVcpLabel(215)).toBe('Precipitation — VCP 215');
    expect(formatVcpLabel(80)).toBe('TDWR — VCP 80');

    const host = document.createElement('div');
    document.body.appendChild(host);
    const cb = makeCallbacks();
    const controls = createRadarControls(host, cb);

    // 15m old -> not stale
    controls.update(makeRadarState({ vcp: 35 }));
    const meta = host.querySelector('[data-testid="radar-scan-meta"]');
    expect(meta?.textContent).toContain('Clear Air — VCP 35');
    expect(meta?.textContent).toContain('Tilt 0.5°');
    expect(meta?.querySelector('.radar-stale-badge')).toBeNull();

    // 35m old + loading -> stale badge AND non-blocking spinner while controls stay mounted
    const scanTimeMs = 1_766_500_000_000;
    controls.update(
      makeRadarState({
        scanTimeMs,
        nowMs: scanTimeMs + 35 * 60_000,
        loading: true
      })
    );
    expect(meta?.querySelector('.radar-stale-badge')?.textContent).toBe('Stale scan (35m ago)');
    expect(meta?.querySelector('.radar-decoding-indicator')?.textContent).toContain('Decoding KTLX');
    expect(host.querySelector('[data-testid="radar-product-REF"]')).not.toBeNull();

    // Tilt select change
    const tiltSelect = /** @type {HTMLSelectElement} */ (host.querySelector('[data-testid="radar-tilt-select"]'));
    tiltSelect.value = '2';
    tiltSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(cb.onElevationChange).toHaveBeenCalledWith(2);

    controls.destroy();
  });

  it('wires playback, opacity, clear-air, toolbar callbacks, and stops map event propagation', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const hostPointerListener = vi.fn();
    host.addEventListener('pointerdown', hostPointerListener);

    const cb = makeCallbacks();
    const controls = createRadarControls(host, cb);
    controls.update(makeRadarState());

    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-play-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-prev-frame-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-next-frame-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-speed-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-clear-air-toggle"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-range-rings-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-refresh-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-autorefresh-btn"]')).click();
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-fullscreen-btn"]')).click();

    expect(cb.onTogglePlay).toHaveBeenCalledTimes(1);
    expect(cb.onPrevFrame).toHaveBeenCalledTimes(1);
    expect(cb.onNextFrame).toHaveBeenCalledTimes(1);
    expect(cb.onCycleSpeed).toHaveBeenCalledTimes(1);
    expect(cb.onToggleClearAir).toHaveBeenCalledTimes(1);
    expect(cb.onToggleRangeRings).toHaveBeenCalledTimes(1);
    expect(cb.onRefresh).toHaveBeenCalledTimes(1);
    expect(cb.onToggleAutoRefresh).toHaveBeenCalledTimes(1);
    expect(cb.onToggleFullscreen).toHaveBeenCalledTimes(1);

    const frameSlider = /** @type {HTMLInputElement} */ (host.querySelector('[data-testid="radar-frame-slider"]'));
    frameSlider.value = '2';
    frameSlider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(cb.onFrameScrub).toHaveBeenCalledWith(2);

    const opacitySlider = /** @type {HTMLInputElement} */ (host.querySelector('[data-testid="radar-opacity-slider"]'));
    opacitySlider.value = '45';
    opacitySlider.dispatchEvent(new Event('input', { bubbles: true }));
    expect(cb.onOpacityChange).toHaveBeenCalledWith(0.45);
    expect(host.querySelector('.radar-opacity-value')?.textContent).toBe('45%');

    const basemapSelect = /** @type {HTMLSelectElement} */ (host.querySelector('[data-testid="radar-basemap-select"]'));
    basemapSelect.value = 'satellite';
    basemapSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(cb.onBasemapChange).toHaveBeenCalledWith('satellite');

    // Event propagation isolation
    host.querySelector('.radar-hud-deck')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    host.querySelector('.radar-top-toolbar')?.dispatchEvent(new Event('pointerdown', { bubbles: true }));
    expect(hostPointerListener).not.toHaveBeenCalled();

    controls.destroy();
    expect(host.children).toHaveLength(0);
  });

  it('preserves tilt <option> DOM node identity across HUD updates when availableElevations is unchanged', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const controls = createRadarControls(host, makeCallbacks());

    controls.update(makeRadarState({ elevationNumber: 1, opacity: 0.8, frameIndex: 0 }));
    const tiltSelect = /** @type {HTMLSelectElement} */ (host.querySelector('[data-testid="radar-tilt-select"]'));
    const initialOpt0 = tiltSelect.options[0];
    const initialOpt1 = tiltSelect.options[1];

    // Opacity, frameIndex, and elevationNumber change without changing availableElevations
    controls.update(makeRadarState({ elevationNumber: 2, opacity: 0.45, frameIndex: 2, isPlaying: true }));
    expect(tiltSelect.options[0]).toBe(initialOpt0);
    expect(tiltSelect.options[1]).toBe(initialOpt1);
    expect(tiltSelect.value).toBe('2');

    // Rebuilds only when availableElevations actually changes
    controls.update(
      makeRadarState({
        elevationNumber: 1,
        availableElevations: [
          { elevationNumber: 1, angleDeg: 0.5, label: '0.5°', products: ['REF'] },
          { elevationNumber: 3, angleDeg: 2.4, label: '2.4°', products: ['REF'] }
        ]
      })
    );
    expect(tiltSelect.options[1]).not.toBe(initialOpt1);
    expect(tiltSelect.options[1].textContent).toBe('2.4°');

    controls.destroy();
  });

  it('omits aria-live on scanMetaEl, stays silent on frame/age ticks, and announces user-initiated product, tilt, and play/pause actions', () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const announcePolite = vi.fn();
    const announcer = {
      announce: vi.fn(),
      announcePolite,
      announceAssertive: vi.fn(),
      clearKey: vi.fn(),
      cancelPending: vi.fn(),
      getRegions: vi.fn(),
      destroy: vi.fn()
    };

    const cb = makeCallbacks();
    const controls = createRadarControls(host, cb, { announcer: /** @type {any} */ (announcer) });
    const baseState = makeRadarState({ frameIndex: 0, frameCount: 6, isPlaying: false });
    controls.update(baseState);

    const meta = host.querySelector('[data-testid="radar-scan-meta"]');
    expect(meta?.hasAttribute('aria-live')).toBe(false);
    expect(announcePolite).not.toHaveBeenCalled();

    // Simulate rapid playback frame ticks and 30-second age ticks -> zero announcements
    for (let i = 1; i < 6; i++) {
      controls.update(
        makeRadarState({
          frameIndex: i,
          frameCount: 6,
          isPlaying: true,
          nowMs: baseState.nowMs + i * 30_000
        })
      );
    }
    expect(announcePolite).not.toHaveBeenCalled();

    // User-initiated product switch -> one polite announcement
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-product-VEL"]')).click();
    expect(announcePolite).toHaveBeenCalledTimes(1);
    expect(announcePolite).toHaveBeenLastCalledWith('Radar product: Base Velocity (kt)', { key: 'radar:product' });

    // User-initiated elevation tilt switch -> one polite announcement
    const tiltSelect = /** @type {HTMLSelectElement} */ (host.querySelector('[data-testid="radar-tilt-select"]'));
    tiltSelect.value = '2';
    tiltSelect.dispatchEvent(new Event('change', { bubbles: true }));
    expect(announcePolite).toHaveBeenCalledTimes(2);
    expect(announcePolite).toHaveBeenLastCalledWith('Radar elevation tilt: 1.5°', { key: 'radar:tilt' });

    // User-initiated pause & play -> one polite announcement each
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-play-btn"]')).click();
    expect(announcePolite).toHaveBeenCalledTimes(3);
    expect(announcePolite).toHaveBeenLastCalledWith('Radar loop paused', { key: 'radar:playback', force: true });

    controls.update(makeRadarState({ isPlaying: false, frameCount: 6 }));
    /** @type {HTMLButtonElement} */ (host.querySelector('[data-testid="radar-play-btn"]')).click();
    expect(announcePolite).toHaveBeenCalledTimes(4);
    expect(announcePolite).toHaveBeenLastCalledWith('Radar loop playing', { key: 'radar:playback', force: true });

    controls.destroy();
  });
});
