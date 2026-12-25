/**
 * @import { RadarProduct, UnitSystem } from '../state/types.js'
 */

const MS_TO_KNOTS = 1.94384449;
const ZDR_LUT_LENGTH = 4096;

const IS_LITTLE_ENDIAN = (() => {
  const buf = new ArrayBuffer(4);
  new DataView(buf).setUint32(0, 0x01020304, true);
  return new Uint8Array(buf)[0] === 0x04;
})();

/**
 * @typedef {Object} LegendStop
 * @property {number} value
 * @property {string} label
 * @property {string} color
 */

/**
 * @typedef {Object} RadarLegend
 * @property {RadarProduct} product
 * @property {string} title
 * @property {string} unit
 * @property {LegendStop[]} stops
 * @property {string} [rangeFoldedColor]
 */

/**
 * @typedef {[number, number, number, number]} ColorStop
 */

/** @type {readonly ColorStop[]} */
const REF_CLEAR_AIR_STOPS = [
  [-20, 153, 102, 153], // #996699
  [-15, 102, 51, 102],  // #663366
  [-10, 204, 204, 153], // #cccc99
  [-5, 153, 153, 102],  // #999966
  [0, 100, 100, 100]    // #646464
];

/** @type {readonly ColorStop[]} */
const REF_PRECIP_STOPS = [
  [5, 4, 233, 231],     // #04e9e7
  [10, 1, 159, 244],    // #019ff4
  [15, 3, 0, 244],      // #0300f4
  [20, 2, 253, 2],      // #02fd02
  [25, 1, 197, 1],      // #01c501
  [30, 0, 142, 0],      // #008e00
  [35, 253, 248, 2],    // #fdf802
  [40, 229, 188, 0],    // #e5bc00
  [45, 253, 149, 0],    // #fd9500
  [50, 253, 0, 0],      // #fd0000
  [55, 212, 0, 0],      // #d40000
  [60, 188, 0, 0],      // #bc0000
  [65, 248, 0, 253],    // #f800fd
  [70, 152, 84, 198],   // #9854c6
  [75, 253, 253, 253]   // #fdfdfd
];

/** @type {readonly ColorStop[]} */
const VEL_KNOTS_STOPS = [
  [-80, 29, 87, 181],   // #1d57b5
  [-64, 71, 226, 229],  // #47e2e5
  [-50, 0, 255, 0],     // #00ff00
  [-36, 0, 232, 0],     // #00e800
  [-26, 0, 200, 0],     // #00c800
  [-18, 0, 176, 0],     // #00b000
  [-10, 0, 144, 0],     // #009000
  [-4, 0, 112, 0],      // #007000
  [-1, 119, 151, 119],  // #779777
  [1, 151, 119, 119],   // #977777
  [4, 128, 0, 0],       // #800000
  [10, 160, 0, 0],      // #a00000
  [18, 184, 0, 0],      // #b80000
  [26, 216, 0, 0],      // #d80000
  [36, 238, 0, 0],      // #ee0000
  [50, 255, 0, 0],      // #ff0000
  [64, 252, 93, 138],   // #fc5d8a
  [80, 255, 176, 108]   // #ffb06c
];

/** @type {readonly ColorStop[]} */
const RHO_STOPS = [
  [0.20, 15, 15, 140],   // #0f0f8c
  [0.45, 15, 15, 140],   // #0f0f8c
  [0.60, 10, 10, 190],   // #0a0abe
  [0.75, 120, 120, 255], // #7878ff
  [0.80, 95, 245, 100],  // #5ff564
  [0.85, 135, 215, 10],  // #87d70a
  [0.90, 255, 255, 0],   // #ffff00
  [0.95, 255, 140, 0],   // #ff8c00
  [0.97, 225, 0, 0],     // #e10000
  [0.99, 140, 30, 80],   // #8c1e50
  [1.00, 255, 180, 215], // #ffb4d7
  [1.05, 165, 55, 150]   // #a53796
];

/** @type {readonly ColorStop[]} */
const ZDR_STOPS = [
  [-2.0, 0, 0, 255],     // #0000ff
  [-1.0, 0, 170, 255],   // #00aaff
  [0.0, 0, 255, 255],    // #00ffff
  [1.0, 0, 170, 0],      // #00aa00
  [2.0, 0, 255, 0],      // #00ff00
  [3.0, 255, 255, 0],    // #ffff00
  [4.0, 255, 170, 0],    // #ffaa00
  [5.0, 255, 85, 0],     // #ff5500
  [6.0, 255, 0, 0],      // #ff0000
  [7.0, 255, 0, 255]     // #ff00ff
];

/** @type {Map<string, Uint32Array>} */
const lutCache = new Map();

/**
 * Pack 8-bit RGBA components into an endian-safe Uint32 value for Uint32Array
 * views backed by a Uint8ClampedArray ImageData buffer.
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @param {number} [a=255]
 * @returns {number}
 */
export function packAbgr(r, g, b, a = 255) {
  const cr = Math.max(0, Math.min(255, Math.round(r))) & 0xff;
  const cg = Math.max(0, Math.min(255, Math.round(g))) & 0xff;
  const cb = Math.max(0, Math.min(255, Math.round(b))) & 0xff;
  const ca = Math.max(0, Math.min(255, Math.round(a))) & 0xff;
  if (IS_LITTLE_ENDIAN) {
    return ((ca << 24) | (cb << 16) | (cg << 8) | cr) >>> 0;
  }
  return ((cr << 24) | (cg << 16) | (cb << 8) | ca) >>> 0;
}

/**
 * Convert RGB tuple to CSS hex color string.
 * @param {number} r
 * @param {number} g
 * @param {number} b
 * @returns {string}
 */
function rgbToHex(r, g, b) {
  return (
    '#' +
    r.toString(16).padStart(2, '0') +
    g.toString(16).padStart(2, '0') +
    b.toString(16).padStart(2, '0')
  );
}

/**
 * Piecewise-linearly interpolate an RGBA packed color along sorted stops.
 * @param {readonly ColorStop[]} stops
 * @param {number} value
 * @returns {number}
 */
function interpolateStops(stops, value) {
  if (value <= stops[0][0]) {
    const [, r, g, b] = stops[0];
    return packAbgr(r, g, b, 255);
  }
  const last = stops[stops.length - 1];
  if (value >= last[0]) {
    return packAbgr(last[1], last[2], last[3], 255);
  }
  for (let i = 0; i < stops.length - 1; i++) {
    const s0 = stops[i];
    const s1 = stops[i + 1];
    if (value >= s0[0] && value <= s1[0]) {
      const span = s1[0] - s0[0];
      const t = span === 0 ? 0 : (value - s0[0]) / span;
      const r = s0[1] + (s1[1] - s0[1]) * t;
      const g = s0[2] + (s1[2] - s0[2]) * t;
      const b = s0[3] + (s1[3] - s0[3]) * t;
      return packAbgr(r, g, b, 255);
    }
  }
  return packAbgr(last[1], last[2], last[3], 255);
}

/**
 * Step-match a reflectivity value in dBZ against NWS 5 dBZ bins.
 * @param {number} dbz
 * @param {boolean} showClearAir
 * @returns {number}
 */
function stepMatchRef(dbz, showClearAir) {
  if (dbz < 5) {
    if (!showClearAir || dbz < -20) {
      return 0x00000000;
    }
    for (let i = REF_CLEAR_AIR_STOPS.length - 1; i >= 0; i--) {
      if (dbz >= REF_CLEAR_AIR_STOPS[i][0]) {
        const [, r, g, b] = REF_CLEAR_AIR_STOPS[i];
        return packAbgr(r, g, b, 255);
      }
    }
    return 0x00000000;
  }
  for (let i = REF_PRECIP_STOPS.length - 1; i >= 0; i--) {
    if (dbz >= REF_PRECIP_STOPS[i][0]) {
      const [, r, g, b] = REF_PRECIP_STOPS[i];
      return packAbgr(r, g, b, 255);
    }
  }
  return 0x00000000;
}

/**
 * Get the packed ABGR uint32 color for a decoded physical value.
 * Note: For `VEL`, physical value is in m/s (decoded directly from Archive II `DVEL`)
 * and converted to knots internally (`* 1.94384449`).
 * @param {RadarProduct} product
 * @param {number | null} value
 * @param {{ showClearAir?: boolean }} [options]
 * @returns {number}
 */
export function getColorForPhysicalValue(product, value, options = {}) {
  if (value === null || !Number.isFinite(value)) {
    return 0x00000000;
  }
  const showClearAir = options.showClearAir ?? false;

  switch (product) {
    case 'REF':
      return stepMatchRef(value, showClearAir);
    case 'VEL':
      return interpolateStops(VEL_KNOTS_STOPS, value * MS_TO_KNOTS);
    case 'RHO':
      return interpolateStops(RHO_STOPS, value);
    case 'ZDR':
      return interpolateStops(ZDR_STOPS, value);
    default:
      return 0x00000000;
  }
}

/**
 * Default scale/offset parameters for Level 2 moments.
 * @param {RadarProduct} product
 * @returns {{ scale: number, offset: number, length: number, rfColor: number }}
 */
function getProductDefaults(product) {
  switch (product) {
    case 'REF':
      return { scale: 2.0, offset: 66.0, length: 256, rfColor: packAbgr(144, 0, 159, 255) };
    case 'VEL':
      return { scale: 2.0, offset: 129.0, length: 256, rfColor: packAbgr(144, 0, 159, 255) };
    case 'RHO':
      return { scale: 300.0, offset: -60.5, length: 256, rfColor: packAbgr(119, 0, 125, 255) };
    case 'ZDR':
      return { scale: 32.0, offset: 418.0, length: ZDR_LUT_LENGTH, rfColor: packAbgr(144, 0, 159, 255) };
  }
}

/**
 * Return a cached precomputed Uint32Array color LUT indexed by raw gate integer.
 * Index 0 is transparent (0x00000000); index 1 is Range Folded (RF).
 * @param {RadarProduct} product
 * @param {{ showClearAir?: boolean, scale?: number, offset?: number }} [options]
 * @returns {Uint32Array}
 */
export function getColorLut(product, options = {}) {
  const showClearAir = options.showClearAir ?? false;
  const defaults = getProductDefaults(product);
  const scale = typeof options.scale === 'number' && Number.isFinite(options.scale) ? options.scale : defaults.scale;
  const offset = typeof options.offset === 'number' && Number.isFinite(options.offset) ? options.offset : defaults.offset;

  const cacheKey = `${product}|${showClearAir ? 1 : 0}|${scale}|${offset}`;
  const cached = lutCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const lut = new Uint32Array(defaults.length);
  lut[0] = 0x00000000;
  lut[1] = defaults.rfColor;

  for (let raw = 2; raw < lut.length; raw++) {
    const physical = scale === 0 ? raw : (raw - offset) / scale;
    lut[raw] = getColorForPhysicalValue(product, physical, { showClearAir });
  }

  lutCache.set(cacheKey, lut);
  return lut;
}

/**
 * Return UI legend stops and metadata for a radar product.
 * @param {RadarProduct} product
 * @param {{ showClearAir?: boolean, unitSystem?: UnitSystem }} [options]
 * @returns {RadarLegend}
 */
export function getLegendStops(product, options = {}) {
  const showClearAir = options.showClearAir ?? false;
  const unitSystem = options.unitSystem ?? 'imperial';

  if (product === 'REF') {
    const rawStops = showClearAir
      ? [...REF_CLEAR_AIR_STOPS, ...REF_PRECIP_STOPS]
      : [...REF_PRECIP_STOPS];
    return {
      product: 'REF',
      title: 'Reflectivity',
      unit: 'dBZ',
      stops: rawStops.map(([value, r, g, b]) => ({
        value,
        label: String(value),
        color: rgbToHex(r, g, b)
      })),
      rangeFoldedColor: '#90009f'
    };
  }

  if (product === 'VEL') {
    const isMetric = unitSystem === 'metric';
    return {
      product: 'VEL',
      title: 'Base Velocity',
      unit: isMetric ? 'm/s' : 'kt',
      stops: VEL_KNOTS_STOPS.map(([kt, r, g, b]) => {
        const val = isMetric ? Math.round((kt / MS_TO_KNOTS) * 10) / 10 : kt;
        return {
          value: val,
          label: val > 0 ? `+${val}` : String(val),
          color: rgbToHex(r, g, b)
        };
      }),
      rangeFoldedColor: '#90009f'
    };
  }

  if (product === 'RHO') {
    return {
      product: 'RHO',
      title: 'Correlation Coefficient',
      unit: 'CC',
      stops: RHO_STOPS.map(([value, r, g, b]) => ({
        value,
        label: value.toFixed(2),
        color: rgbToHex(r, g, b)
      })),
      rangeFoldedColor: '#77007d'
    };
  }

  return {
    product: 'ZDR',
    title: 'Differential Reflectivity',
    unit: 'dB',
    stops: ZDR_STOPS.map(([value, r, g, b]) => ({
      value,
      label: value > 0 ? `+${value.toFixed(1)}` : value.toFixed(1),
      color: rgbToHex(r, g, b)
    })),
    rangeFoldedColor: '#90009f'
  };
}
