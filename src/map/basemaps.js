/**
 * @import { BasemapStyle } from '../state/types.js'
 */

/**
 * @typedef {Object} BasemapTileSpec
 * @property {string} url
 * @property {string} attribution
 * @property {number} maxNativeZoom
 * @property {number} maxZoom
 * @property {boolean} crossOrigin
 *
 * @typedef {Object} BasemapConfig
 * @property {BasemapStyle} id
 * @property {string} label
 * @property {BasemapTileSpec} base
 * @property {BasemapTileSpec | null} reference
 */

const ESRI_GRAY_ATTRIBUTION =
  'Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS user community';
const ESRI_IMAGERY_ATTRIBUTION =
  'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community';

/**
 * Verified ESRI ArcGIS Online basemap configurations (zero CartoDB/OSM).
 * ESRI tiles use /tile/{z}/{y}/{x} order and cap native tiles at zoom 16.
 * @type {Readonly<Record<BasemapStyle, Readonly<BasemapConfig>>>}
 */
export const BASEMAPS = Object.freeze({
  dark: Object.freeze({
    id: 'dark',
    label: 'Dark',
    base: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_GRAY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    }),
    reference: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_GRAY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    })
  }),
  light: Object.freeze({
    id: 'light',
    label: 'Light',
    base: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_GRAY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    }),
    reference: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Reference/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_GRAY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    })
  }),
  satellite: Object.freeze({
    id: 'satellite',
    label: 'Satellite',
    base: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_IMAGERY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    }),
    reference: Object.freeze({
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}',
      attribution: ESRI_GRAY_ATTRIBUTION,
      maxNativeZoom: 16,
      maxZoom: 18,
      crossOrigin: true
    })
  })
});

/**
 * Resolve a basemap style to a verified configuration, defaulting to dark.
 * @param {BasemapStyle | string | null | undefined} style
 * @returns {Readonly<BasemapConfig>}
 */
export function getBasemapConfig(style) {
  if (typeof style === 'string' && Object.hasOwn(BASEMAPS, style)) {
    return BASEMAPS[/** @type {BasemapStyle} */ (style)];
  }
  return BASEMAPS.dark;
}
