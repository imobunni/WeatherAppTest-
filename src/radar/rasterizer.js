/**
 * @import {
 *   ElevationOption,
 *   RadarProduct,
 *   RasterizedSweep
 * } from '../state/types.js'
 * @import { DecodedSweep } from './archive2.js'
 */

import { getColorForPhysicalValue, getColorLut } from './colorTables.js';

export const EARTH_RADIUS_M = 6_371_008.8;
export const EFFECTIVE_EARTH_RADIUS_M = (4 / 3) * EARTH_RADIUS_M;

const DEG_TO_RAD = Math.PI / 180;
const RAD_TO_DEG = 180 / Math.PI;
const MAX_MERCATOR_LAT = 85.05112878;
const MAX_AZIMUTH_GAP_DEG = 2.0;

/**
 * Convert radar slant range (m) at elevation angle (rad) to surface ground arc distance (m)
 * using the 4/3 effective Earth radius refraction model.
 * @param {number} slantM
 * @param {number} elevRad
 * @returns {number}
 */
export function slantToGround(slantM, elevRad) {
  if (slantM <= 0) {
    return 0;
  }
  const rEff = EFFECTIVE_EARTH_RADIUS_M;
  const h =
    Math.sqrt(slantM * slantM + rEff * rEff + 2 * slantM * rEff * Math.sin(elevRad)) - rEff;
  const ratio = Math.min(1, Math.max(-1, (slantM * Math.cos(elevRad)) / (rEff + h)));
  return rEff * Math.asin(ratio);
}

/**
 * Convert surface ground arc distance (m) at elevation angle (rad) to radar slant range (m)
 * using the 4/3 effective Earth radius refraction model.
 * @param {number} groundM
 * @param {number} elevRad
 * @returns {number}
 */
export function groundToSlant(groundM, elevRad) {
  if (groundM <= 0) {
    return 0;
  }
  const rEff = EFFECTIVE_EARTH_RADIUS_M;
  const gamma = groundM / rEff;
  const denom = Math.cos(elevRad + gamma);
  if (denom <= 1e-12) {
    return Infinity;
  }
  return (rEff * Math.sin(gamma)) / denom;
}

/**
 * Forward Web Mercator Y projection from latitude in degrees.
 * @param {number} latDeg
 * @returns {number}
 */
export function mercatorY(latDeg) {
  const clamped = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, latDeg));
  return Math.log(Math.tan(Math.PI / 4 + (clamped * DEG_TO_RAD) / 2));
}

/**
 * Inverse Web Mercator Y projection to latitude in degrees.
 * @param {number} y
 * @returns {number}
 */
export function inverseMercatorY(y) {
  return (2 * Math.atan(Math.exp(y)) - Math.PI / 2) * RAD_TO_DEG;
}

/**
 * Compute Leaflet-compatible geographic bounding box [[southLat, westLon], [northLat, eastLon]]
 * for a radar disk centered at (siteLat, siteLon) with radius maxGroundM.
 * @param {number} siteLat
 * @param {number} siteLon
 * @param {number} maxGroundM
 * @returns {[[number, number], [number, number]]}
 */
export function computeSweepBounds(siteLat, siteLon, maxGroundM) {
  if (!Number.isFinite(siteLat) || !Number.isFinite(siteLon) || !Number.isFinite(maxGroundM)) {
    throw new RangeError(
      `Invalid computeSweepBounds arguments: siteLat=${siteLat}, siteLon=${siteLon}, maxGroundM=${maxGroundM}`
    );
  }
  const safeMaxGroundM = Math.max(0, maxGroundM);
  const angDist = safeMaxGroundM / EARTH_RADIUS_M;
  const dLat = angDist * RAD_TO_DEG;
  const cosSiteLat = Math.max(1e-6, Math.cos(siteLat * DEG_TO_RAD));
  const dLon = Math.asin(Math.min(1, Math.sin(angDist) / cosSiteLat)) * RAD_TO_DEG;

  let southLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, siteLat - dLat));
  let northLat = Math.max(-MAX_MERCATOR_LAT, Math.min(MAX_MERCATOR_LAT, siteLat + dLat));

  if (safeMaxGroundM > 0 && northLat - southLat < 1e-4) {
    const fallbackSpan = Math.min(Math.max(dLat, 1e-3), 1.0);
    if (southLat >= MAX_MERCATOR_LAT - 1e-4) {
      northLat = MAX_MERCATOR_LAT;
      southLat = MAX_MERCATOR_LAT - fallbackSpan;
    } else if (northLat <= -MAX_MERCATOR_LAT + 1e-4) {
      southLat = -MAX_MERCATOR_LAT;
      northLat = -MAX_MERCATOR_LAT + fallbackSpan;
    }
  }

  return [
    [southLat, siteLon - dLon],
    [northLat, siteLon + dLon]
  ];
}

/**
 * Compute shortest circular angular distance between two azimuths in [0, 360).
 * @param {number} a
 * @param {number} b
 * @returns {number}
 */
function circularAzimuthDiff(a, b) {
  const diff = Math.abs(a - b);
  return Math.min(diff, 360 - diff);
}

/**
 * Build a fast angular radial index lookup table (720 or 360 slots) handling 360->0 wrap-around
 * and leaving angular gaps > MAX_AZIMUTH_GAP_DEG unmapped (-1).
 * @param {DecodedSweep['radials']} radialsSorted
 * @returns {{ table: Int16Array, slots: number, slotStepDeg: number }}
 */
function buildAngularLookup(radialsSorted) {
  const n = radialsSorted.length;
  const slots = n <= 360 ? 360 : 720;
  const slotStepDeg = 360 / slots;
  const table = new Int16Array(slots).fill(-1);

  if (n === 0) {
    return { table, slots, slotStepDeg };
  }

  for (let k = 0; k < slots; k++) {
    const targetDeg = (k + 0.5) * slotStepDeg;

    // Binary search for first radial >= targetDeg
    let lo = 0;
    let hi = n;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (radialsSorted[mid].azimuthAngle < targetDeg) {
        lo = mid + 1;
      } else {
        hi = mid;
      }
    }

    const idxRight = lo % n;
    const idxLeft = (lo - 1 + n) % n;

    const diffRight = circularAzimuthDiff(radialsSorted[idxRight].azimuthAngle, targetDeg);
    const diffLeft = circularAzimuthDiff(radialsSorted[idxLeft].azimuthAngle, targetDeg);

    const bestIdx = diffLeft <= diffRight ? idxLeft : idxRight;
    const bestDiff = Math.min(diffLeft, diffRight);

    if (bestDiff <= MAX_AZIMUTH_GAP_DEG) {
      table[k] = bestIdx;
    }
  }

  return { table, slots, slotStepDeg };
}

/**
 * Rasterize a decoded NEXRAD sweep onto an inverse Web Mercator Y RGBA canvas buffer
 * with exact 4/3 Earth-radius slant/ground projection.
 * @param {DecodedSweep} decodedSweep
 * @param {{
 *   volumeKey?: string,
 *   icao?: string,
 *   product?: RadarProduct,
 *   siteLat: number,
 *   siteLon: number,
 *   size?: number,
 *   showClearAir?: boolean,
 *   availableElevations?: ElevationOption[],
 *   availableProducts?: RadarProduct[]
 * }} options
 * @returns {RasterizedSweep}
 */
export function rasterizeSweep(decodedSweep, options) {
  const product = options.product ?? 'REF';
  const rawSize = options.size;
  const size =
    typeof rawSize === 'number' && Number.isFinite(rawSize) && rawSize >= 1
      ? Math.floor(rawSize)
      : 1024;
  const showClearAir = options.showClearAir ?? false;
  const siteLat = options.siteLat;
  const siteLon = options.siteLon;
  if (!Number.isFinite(siteLat) || !Number.isFinite(siteLon)) {
    throw new RangeError(`Invalid radar site coordinates: siteLat=${siteLat}, siteLon=${siteLon}`);
  }

  const elevAngleDeg = Number.isFinite(decodedSweep.elevationAngleDeg)
    ? decodedSweep.elevationAngleDeg
    : 0.5;
  const elevRad = elevAngleDeg * DEG_TO_RAD;
  const firstGateRangeM = decodedSweep.firstGateRangeM;
  const gateIntervalM = decodedSweep.gateIntervalM;
  const gateCount = decodedSweep.gateCount;

  const maxSlantM =
    gateCount > 0 && gateIntervalM > 0
      ? firstGateRangeM + (gateCount - 1) * gateIntervalM
      : 0;
  const maxGroundM = maxSlantM > 0 ? slantToGround(maxSlantM, elevRad) : 0;
  const firstGateGroundM = firstGateRangeM > 0 ? slantToGround(firstGateRangeM, elevRad) : 0;

  const bounds = computeSweepBounds(siteLat, siteLon, maxGroundM);
  const [[southLat, westLon], [northLat, eastLon]] = bounds;

  const rgba = new Uint8ClampedArray(size * size * 4);
  const radials = decodedSweep.radials;

  const yN = mercatorY(northLat);
  const yS = mercatorY(southLat);
  const ySpan = yN - yS;
  const lonSpan = eastLon - westLon;

  if (
    radials.length === 0 ||
    gateCount === 0 ||
    gateIntervalM <= 0 ||
    maxGroundM <= 0 ||
    !(ySpan > 0 && lonSpan > 0 && Number.isFinite(ySpan) && Number.isFinite(lonSpan))
  ) {
    return {
      volumeKey: options.volumeKey ?? '',
      icao: options.icao ?? '',
      product,
      elevationNumber: decodedSweep.elevationNumber,
      elevationAngleDeg: elevAngleDeg,
      vcp: decodedSweep.vcp,
      scanTimeMs: decodedSweep.scanTimeMs,
      width: size,
      height: size,
      rgba,
      bounds,
      availableElevations: options.availableElevations ?? [],
      availableProducts: options.availableProducts ?? [product],
      maxRangeKm: decodedSweep.maxRangeKm,
      radialCount: radials.length
    };
  }

  const rgba32 = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >>> 2);
  const lut = getColorLut(product, {
    showClearAir,
    scale: decodedSweep.scale,
    offset: decodedSweep.offset
  });
  const lutLen = lut.length;
  const sweepScale = decodedSweep.scale;
  const sweepOffset = decodedSweep.offset;

  const { table: radialLut, slots, slotStepDeg } = buildAngularLookup(radials);
  const momentGates = radials.map((r) => r.moments[product]?.gates ?? null);

  const lat0Rad = siteLat * DEG_TO_RAD;
  const sinLat0 = Math.sin(lat0Rad);
  const cosLat0 = Math.cos(lat0Rad);

  // Precompute column delta-lon trigonometric quantities
  const dLonArr = new Float64Array(size);
  const sinDLonArr = new Float64Array(size);
  const cosDLonArr = new Float64Array(size);
  const sinHalfDLonSqArr = new Float64Array(size);

  for (let px = 0; px < size; px++) {
    const lonDeg = westLon + ((px + 0.5) / size) * lonSpan;
    const dLon = (lonDeg - siteLon) * DEG_TO_RAD;
    dLonArr[px] = dLon;
    sinDLonArr[px] = Math.sin(dLon);
    cosDLonArr[px] = Math.cos(dLon);
    const sHalf = Math.sin(dLon * 0.5);
    sinHalfDLonSqArr[px] = sHalf * sHalf;
  }

  for (let py = 0; py < size; py++) {
    const latDeg = inverseMercatorY(yN - ((py + 0.5) / size) * ySpan);
    const latRad = latDeg * DEG_TO_RAD;
    const sinLat = Math.sin(latRad);
    const cosLat = Math.cos(latRad);
    const dLat = latRad - lat0Rad;
    const sinHalfDLat = Math.sin(dLat * 0.5);
    const sinHalfDLatSq = sinHalfDLat * sinHalfDLat;
    const cosLat0CosLat = cosLat0 * cosLat;
    const rowOffset = py * size;

    for (let px = 0; px < size; px++) {
      const a = sinHalfDLatSq + cosLat0CosLat * sinHalfDLonSqArr[px];
      const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
      const groundM = EARTH_RADIUS_M * c;

      if (groundM > maxGroundM || groundM < firstGateGroundM) {
        continue;
      }

      const slantM = groundToSlant(groundM, elevRad);
      const gateIdx = Math.floor((slantM - firstGateRangeM) / gateIntervalM);
      if (gateIdx < 0 || gateIdx >= gateCount) {
        continue;
      }

      const thetaRad = Math.atan2(
        sinDLonArr[px] * cosLat,
        cosLat0 * sinLat - sinLat0 * cosLat * cosDLonArr[px]
      );
      const thetaDeg = ((thetaRad * RAD_TO_DEG) % 360 + 360) % 360;
      const slotIdx = Math.floor(thetaDeg / slotStepDeg) % slots;
      const radialIdx = radialLut[slotIdx];
      if (radialIdx < 0) {
        continue;
      }

      const gates = momentGates[radialIdx];
      if (!gates || gateIdx >= gates.length) {
        continue;
      }

      const raw = gates[gateIdx];
      if (raw === 0) {
        continue;
      }

      let color = 0;
      if (raw < lutLen) {
        color = lut[raw];
      } else {
        const physical = sweepScale === 0 ? raw : (raw - sweepOffset) / sweepScale;
        color = getColorForPhysicalValue(product, physical, { showClearAir });
      }

      if (color !== 0) {
        rgba32[rowOffset + px] = color;
      }
    }
  }

  return {
    volumeKey: options.volumeKey ?? '',
    icao: options.icao ?? '',
    product,
    elevationNumber: decodedSweep.elevationNumber,
    elevationAngleDeg: elevAngleDeg,
    vcp: decodedSweep.vcp,
    scanTimeMs: decodedSweep.scanTimeMs,
    width: size,
    height: size,
    rgba,
    bounds,
    availableElevations: options.availableElevations ?? [],
    availableProducts: options.availableProducts ?? [product],
    maxRangeKm: decodedSweep.maxRangeKm,
    radialCount: radials.length
  };
}
