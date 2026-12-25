/**
 * @import { AppState } from '../state/types.js'
 * @import { LiveAnnouncer } from './liveAnnouncer.js'
 */

import { clear, el } from './dom.js';
import { createUiIcon } from './icons.js';

/**
 * @typedef {Object} StatusBannerCallbacks
 * @property {() => void} onRetryWeather
 * @property {() => void} onRetryRadar
 * @property {() => void} [onSwitchNearestRadar]
 * @property {() => void} [onDismissGeolocationError]
 *
 * @typedef {'offline' | 'forecastError' | 'geolocationError' | 'radarError'} BannerKey
 *
 * @typedef {Object} MountedBanner
 * @property {HTMLElement} el
 * @property {HTMLElement} textEl
 * @property {string} text
 * @property {HTMLElement} host
 * @property {string} testId
 */

/** @type {ReadonlyArray<BannerKey>} */
const BANNER_ORDER = Object.freeze(['offline', 'forecastError', 'geolocationError', 'radarError']);

/**
 * Manage shimmer loading skeletons and fault-isolated error/offline banners.
 * @param {{
 *   bannerHostEl: HTMLElement,
 *   weatherContainerEl?: HTMLElement | null,
 *   radarStatusHostEl?: HTMLElement | null,
 *   announcer?: LiveAnnouncer | null
 * }} targets
 * @param {StatusBannerCallbacks} callbacks
 * @returns {{
 *   update: (state: AppState & { geolocationError?: string | null }) => void,
 *   showWeatherSkeleton: (containerEl: HTMLElement) => void,
 *   destroy: () => void
 * }}
 */
export function createStatusBannerController(targets, callbacks) {
  const {
    bannerHostEl,
    weatherContainerEl = null,
    radarStatusHostEl = null,
    announcer = null
  } = targets;

  /** @type {Map<BannerKey, MountedBanner>} */
  const mountedBanners = new Map();

  /**
   * Build layout-preserving shimmer skeleton for initial weather load.
   * @param {HTMLElement} containerEl
   */
  function showWeatherSkeleton(containerEl) {
    clear(containerEl);
    containerEl.appendChild(
      el(
        'div',
        {
          className: 'skeleton-wrap',
          role: 'status',
          'aria-busy': 'true',
          'aria-label': 'Loading weather forecast'
        },
        el('div', { className: 'skeleton-block skeleton-hero' }),
        el('div', { className: 'skeleton-block skeleton-hourly' }),
        el('div', { className: 'skeleton-block skeleton-daily' })
      )
    );
  }

  /**
   * Create a banner element for a given stable key.
   * @param {BannerKey} key
   * @param {string} text
   * @param {string} testId
   * @returns {{ el: HTMLElement, textEl: HTMLElement }}
   */
  function createBannerNode(key, text, testId) {
    const textEl = el('span', null, text);

    if (key === 'offline') {
      const node = el(
        'div',
        {
          className: 'status-banner status-banner--offline',
          'data-testid': testId,
          role: 'status'
        },
        el('div', { className: 'status-banner-content' }, createUiIcon('warning', { size: 16 }), textEl)
      );
      return { el: node, textEl };
    }

    if (key === 'forecastError') {
      const node = el(
        'div',
        {
          className: 'status-banner status-banner--error',
          'data-testid': testId,
          role: 'alert'
        },
        el('div', { className: 'status-banner-content' }, createUiIcon('warning', { size: 16 }), textEl),
        el(
          'div',
          { className: 'status-banner-actions' },
          el(
            'button',
            {
              type: 'button',
              className: 'status-banner-btn',
              onClick: () => callbacks.onRetryWeather()
            },
            'Retry'
          )
        )
      );
      return { el: node, textEl };
    }

    if (key === 'geolocationError') {
      const node = el(
        'div',
        {
          className: 'status-banner status-banner--offline',
          'data-testid': testId,
          role: 'status'
        },
        el('div', { className: 'status-banner-content' }, createUiIcon('warning', { size: 16 }), textEl),
        callbacks.onDismissGeolocationError
          ? el(
              'div',
              { className: 'status-banner-actions' },
              el(
                'button',
                {
                  type: 'button',
                  className: 'status-banner-btn',
                  'aria-label': 'Dismiss location notice',
                  onClick: () => callbacks.onDismissGeolocationError?.()
                },
                'Dismiss'
              )
            )
          : null
      );
      return { el: node, textEl };
    }

    const node = el(
      'div',
      {
        className: radarStatusHostEl
          ? 'status-banner status-banner--error status-banner--radar'
          : 'status-banner status-banner--error',
        'data-testid': testId,
        role: 'alert'
      },
      el('div', { className: 'status-banner-content' }, createUiIcon('warning', { size: 16 }), textEl),
      el(
        'div',
        { className: 'status-banner-actions' },
        el(
          'button',
          {
            type: 'button',
            className: 'status-banner-btn',
            onClick: () => callbacks.onRetryRadar()
          },
          'Retry'
        ),
        callbacks.onSwitchNearestRadar
          ? el(
              'button',
              {
                type: 'button',
                className: 'status-banner-btn',
                onClick: () => callbacks.onSwitchNearestRadar?.()
              },
              'Switch to nearest active site'
            )
          : null
      )
    );
    return { el: node, textEl };
  }

  /**
   * Reconcile a single banner by stable key without tearing down unchanged DOM nodes.
   * @param {BannerKey} key
   * @param {{
   *   active: boolean,
   *   text: string,
   *   testId: string,
   *   host: HTMLElement,
   *   politeness: 'polite' | 'assertive'
   * }} spec
   */
  function reconcileBanner(key, spec) {
    const existing = mountedBanners.get(key);
    const announcerKey = `banner:${key}`;

    if (!spec.active) {
      if (existing) {
        if (existing.el.parentNode) {
          existing.el.parentNode.removeChild(existing.el);
        }
        mountedBanners.delete(key);
        announcer?.clearKey(announcerKey);
      }
      return;
    }

    if (existing && existing.host === spec.host && existing.el.parentNode === spec.host) {
      if (existing.testId !== spec.testId) {
        existing.el.setAttribute('data-testid', spec.testId);
        existing.testId = spec.testId;
      }
      if (existing.text !== spec.text) {
        existing.textEl.textContent = spec.text;
        existing.text = spec.text;
        if (spec.politeness === 'assertive') {
          announcer?.announceAssertive(spec.text, { key: announcerKey });
        } else {
          announcer?.announcePolite(spec.text, { key: announcerKey });
        }
      }
      return;
    }

    if (existing) {
      if (existing.el.parentNode) {
        existing.el.parentNode.removeChild(existing.el);
      }
      mountedBanners.delete(key);
    }

    const { el: node, textEl } = createBannerNode(key, spec.text, spec.testId);

    // Insert in stable display order without moving existing sibling nodes
    const orderIdx = BANNER_ORDER.indexOf(key);
    /** @type {HTMLElement | null} */
    let anchor = null;
    for (let i = orderIdx + 1; i < BANNER_ORDER.length; i++) {
      const sibling = mountedBanners.get(BANNER_ORDER[i]);
      if (sibling && sibling.host === spec.host && sibling.el.parentNode === spec.host) {
        anchor = sibling.el;
        break;
      }
    }

    if (anchor) {
      spec.host.insertBefore(node, anchor);
    } else {
      spec.host.appendChild(node);
    }

    mountedBanners.set(key, {
      el: node,
      textEl,
      text: spec.text,
      host: spec.host,
      testId: spec.testId
    });

    if (spec.politeness === 'assertive') {
      announcer?.announceAssertive(spec.text, { key: announcerKey });
    } else {
      announcer?.announcePolite(spec.text, { key: announcerKey });
    }
  }

  /**
   * Render fault-isolated global and radar status banners.
   * @param {AppState & { geolocationError?: string | null }} state
   */
  function update(state) {
    reconcileBanner('offline', {
      active: Boolean(state.isOffline),
      text: 'Offline — showing last cached weather and radar data.',
      testId: 'offline-banner',
      host: bannerHostEl,
      politeness: 'polite'
    });

    reconcileBanner('forecastError', {
      active: Boolean(state.forecastError),
      text: state.forecastError ? `Weather forecast unavailable: ${state.forecastError}` : '',
      testId: 'weather-error-banner',
      host: bannerHostEl,
      politeness: 'assertive'
    });

    reconcileBanner('geolocationError', {
      active: Boolean(state.geolocationError),
      text: state.geolocationError ?? '',
      testId: state.forecastError ? 'geolocation-error-banner' : 'weather-error-banner',
      host: bannerHostEl,
      politeness: 'polite'
    });

    const radarHost = radarStatusHostEl ?? bannerHostEl;
    reconcileBanner('radarError', {
      active: Boolean(state.radarError),
      text: state.radarError ? `Radar data unavailable: ${state.radarError}` : '',
      testId: 'radar-error-banner',
      host: radarHost,
      politeness: 'assertive'
    });

    if (
      weatherContainerEl &&
      state.forecast === null &&
      state.forecastLoading &&
      !state.forecastError &&
      !weatherContainerEl.querySelector('.skeleton-wrap')
    ) {
      showWeatherSkeleton(weatherContainerEl);
    }
  }

  function destroy() {
    for (const [key, entry] of mountedBanners.entries()) {
      if (entry.el.parentNode) {
        entry.el.parentNode.removeChild(entry.el);
      }
      announcer?.clearKey(`banner:${key}`);
    }
    mountedBanners.clear();
    clear(bannerHostEl);
    if (radarStatusHostEl) {
      clear(radarStatusHostEl);
    }
  }

  return {
    update,
    showWeatherSkeleton,
    destroy
  };
}
