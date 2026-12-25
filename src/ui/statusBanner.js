/**
 * @import { AppState } from '../state/types.js'
 */

import { clear, el } from './dom.js';
import { createUiIcon } from './icons.js';

/**
 * @typedef {Object} StatusBannerCallbacks
 * @property {() => void} onRetryWeather
 * @property {() => void} onRetryRadar
 * @property {() => void} [onSwitchNearestRadar]
 * @property {() => void} [onDismissGeolocationError]
 */

/**
 * Manage shimmer loading skeletons and fault-isolated error/offline banners.
 * @param {{
 *   bannerHostEl: HTMLElement,
 *   weatherContainerEl?: HTMLElement | null,
 *   radarStatusHostEl?: HTMLElement | null
 * }} targets
 * @param {StatusBannerCallbacks} callbacks
 * @returns {{
 *   update: (state: AppState & { geolocationError?: string | null, canSwitchNearestRadar?: boolean }) => void,
 *   showWeatherSkeleton: (containerEl: HTMLElement) => void,
 *   destroy: () => void
 * }}
 */
export function createStatusBannerController(targets, callbacks) {
  const { bannerHostEl, weatherContainerEl = null, radarStatusHostEl = null } = targets;

  /**
   * Build layout-preserving shimmer skeleton for initial weather load.
   * @param {HTMLElement} containerEl
   */
  function showWeatherSkeleton(containerEl) {
    clear(containerEl);
    containerEl.appendChild(
      el(
        'div',
        { className: 'skeleton-wrap', 'aria-busy': 'true', 'aria-label': 'Loading weather forecast' },
        el('div', { className: 'skeleton-block skeleton-hero' }),
        el('div', { className: 'skeleton-block skeleton-hourly' }),
        el('div', { className: 'skeleton-block skeleton-daily' })
      )
    );
  }

  /**
   * Render fault-isolated global and radar status banners.
   * @param {AppState & { geolocationError?: string | null, canSwitchNearestRadar?: boolean }} state
   */
  function update(state) {
    clear(bannerHostEl);

    if (state.isOffline) {
      bannerHostEl.appendChild(
        el(
          'div',
          {
            className: 'status-banner status-banner--offline',
            'data-testid': 'offline-banner',
            role: 'status',
            'aria-live': 'polite'
          },
          el(
            'div',
            { className: 'status-banner-content' },
            createUiIcon('warning', { size: 16 }),
            el('span', null, 'Offline — showing last cached weather and radar data.')
          )
        )
      );
    }

    if (state.forecastError) {
      bannerHostEl.appendChild(
        el(
          'div',
          {
            className: 'status-banner status-banner--error',
            'data-testid': 'weather-error-banner',
            role: 'alert'
          },
          el(
            'div',
            { className: 'status-banner-content' },
            createUiIcon('warning', { size: 16 }),
            el('span', null, `Weather forecast unavailable: ${state.forecastError}`)
          ),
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
        )
      );
    }

    if (state.geolocationError) {
      bannerHostEl.appendChild(
        el(
          'div',
          {
            className: 'status-banner status-banner--offline',
            'data-testid': state.forecastError ? 'geolocation-error-banner' : 'weather-error-banner',
            role: 'status',
            'aria-live': 'polite'
          },
          el(
            'div',
            { className: 'status-banner-content' },
            createUiIcon('warning', { size: 16 }),
            el('span', null, state.geolocationError)
          ),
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
        )
      );
    }

    const radarHost = radarStatusHostEl ?? bannerHostEl;
    if (radarStatusHostEl) {
      clear(radarStatusHostEl);
    }

    if (state.radarError) {
      radarHost.appendChild(
        el(
          'div',
          {
            className: radarStatusHostEl
              ? 'status-banner status-banner--error status-banner--radar'
              : 'status-banner status-banner--error',
            'data-testid': 'radar-error-banner',
            role: 'alert'
          },
          el(
            'div',
            { className: 'status-banner-content' },
            createUiIcon('warning', { size: 16 }),
            el('span', null, `Radar data unavailable: ${state.radarError}`)
          ),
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
            callbacks.onSwitchNearestRadar && state.canSwitchNearestRadar !== false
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
        )
      );
    }

    if (weatherContainerEl && state.forecast === null && state.forecastLoading && !state.forecastError) {
      showWeatherSkeleton(weatherContainerEl);
    }
  }

  function destroy() {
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
