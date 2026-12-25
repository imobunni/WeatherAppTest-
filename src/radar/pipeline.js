/**
 * Pure ES2022 radar decoding, split-cut resolution, rasterization, and two-tier
 * LRU caching orchestrator. Zero DOM, Worker, or Node globals so it typechecks
 * cleanly under both DOM (`tsconfig.json`) and WebWorker (`tsconfig.worker.json`).
 *
 * @import {
 *   ElevationOption,
 *   RadarProduct,
 *   RasterizedSweep
 * } from '../state/types.js'
 * @import { Archive2Header, Archive2VolumeIndex } from './archive2.js'
 */

import { decompress } from '../../vendor/bzip2/bzip2.esm.js';
import { extractSweepFromIndex, indexArchive2Volume } from './archive2.js';
import { rasterizeSweep } from './rasterizer.js';

const DEFAULT_MAX_VOLUMES = 8;
const DEFAULT_MAX_SWEEPS = 24;
const DEFAULT_RASTER_SIZE = 1024;
const SPLIT_CUT_ANGLE_TOLERANCE_DEG = 0.151;

/**
 * @typedef {Object} ProcessScanParams
 * @property {string} volumeKey
 * @property {Uint8Array} bytes
 * @property {string} [icao]
 * @property {number} [siteLat]
 * @property {number} [siteLon]
 * @property {RadarProduct} [product]
 * @property {number | null} [elevationNumber]
 * @property {number | null} [targetElevationAngle]
 * @property {boolean} [showClearAir]
 * @property {number} [size]
 *
 * @typedef {Object} ProcessScanResult
 * @property {string} volumeKey
 * @property {Archive2Header} header
 * @property {number} vcp
 * @property {number | null} siteLat
 * @property {number | null} siteLon
 * @property {RasterizedSweep | null} sweep
 * @property {ElevationOption[]} availableElevations
 * @property {RadarProduct[]} availableProducts
 * @property {number | null} resolvedElevationNumber
 * @property {boolean} needsMoreBytes
 * @property {number} nextByteOffset
 * @property {number} receivedBytes
 * @property {boolean} cacheHit
 *
 * @typedef {Object} PipelineOptions
 * @property {number} [maxVolumes]
 * @property {number} [maxSweeps]
 * @property {(blockBytes: Uint8Array) => Uint8Array} [decompressBlock]
 *
 * @typedef {Object} PipelineStats
 * @property {number} volumeCount
 * @property {number} sweepCount
 * @property {number} volumeHits
 * @property {number} sweepHits
 *
 * @typedef {Object} VolumeCacheEntry
 * @property {string} volumeKey
 * @property {Uint8Array} bytes
 * @property {Map<string, Uint8Array>} decompressedBlocks
 * @property {Archive2VolumeIndex | null} volumeIndex
 *
 * @typedef {Object} RadarPipeline
 * @property {(params: ProcessScanParams) => ProcessScanResult} processScanBytes
 * @property {(volumeKey: string) => boolean} hasVolume
 * @property {() => void} clearCache
 * @property {() => PipelineStats} getStats
 */

/**
 * Promote an existing entry to MRU in an insertion-ordered Map.
 * @template K, V
 * @param {Map<K, V>} map
 * @param {K} key
 * @param {V} value
 */
function touchMap(map, key, value) {
  map.delete(key);
  map.set(key, value);
}

/**
 * Evict oldest entries while map exceeds capacity.
 * @template K, V
 * @param {Map<K, V>} map
 * @param {number} maxEntries
 */
function evictOldest(map, maxEntries) {
  while (map.size > maxEntries) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

/**
 * Resolve the canonical UI elevation option number matching the decoded sweep
 * (mapping split-cut partner El#2 VEL back to El#1 option when applicable).
 * @param {ElevationOption[]} availableElevations
 * @param {number} sweepElevationNumber
 * @param {number} sweepAngleDeg
 * @param {RadarProduct} product
 * @returns {number}
 */
function resolveUiElevationNumber(
  availableElevations,
  sweepElevationNumber,
  sweepAngleDeg,
  product
) {
  const direct = availableElevations.find(
    (opt) => opt.elevationNumber === sweepElevationNumber
  );
  if (direct) {
    return direct.elevationNumber;
  }

  /** @type {ElevationOption | null} */
  let bestPartner = null;
  let bestDiff = Infinity;
  for (let i = 0; i < availableElevations.length; i++) {
    const opt = availableElevations[i];
    if (!opt.products.includes(product)) continue;
    const diff = Math.abs(opt.angleDeg - sweepAngleDeg);
    if (diff <= SPLIT_CUT_ANGLE_TOLERANCE_DEG && diff < bestDiff) {
      bestDiff = diff;
      bestPartner = opt;
    }
  }

  return bestPartner ? bestPartner.elevationNumber : sweepElevationNumber;
}

/**
 * Create an isolated radar decode + rasterize pipeline with two-tier LRU caches.
 * @param {PipelineOptions} [options]
 * @returns {RadarPipeline}
 */
export function createRadarPipeline(options = {}) {
  const maxVolumes =
    typeof options.maxVolumes === 'number' && options.maxVolumes >= 1
      ? Math.floor(options.maxVolumes)
      : DEFAULT_MAX_VOLUMES;
  const maxSweeps =
    typeof options.maxSweeps === 'number' && options.maxSweeps >= 1
      ? Math.floor(options.maxSweeps)
      : DEFAULT_MAX_SWEEPS;
  const decompressFn =
    options.decompressBlock ??
    ((/** @type {Uint8Array} */ blockBytes) => decompress(blockBytes, false));

  /** @type {Map<string, VolumeCacheEntry>} */
  const volumeCache = new Map();
  /** @type {Map<string, ProcessScanResult>} */
  const sweepCache = new Map();

  let volumeHits = 0;
  let sweepHits = 0;

  /**
   * Remove all cached sweeps belonging to a specific volumeKey (e.g. after continuation append).
   * @param {string} volumeKey
   */
  function invalidateVolumeSweeps(volumeKey) {
    const prefix = `${volumeKey}|`;
    for (const key of sweepCache.keys()) {
      if (key.startsWith(prefix)) {
        sweepCache.delete(key);
      }
    }
  }

  /**
   * Decode and rasterize a NEXRAD Level 2 scan buffer.
   * @param {ProcessScanParams} params
   * @returns {ProcessScanResult}
   */
  function processScanBytes(params) {
    if (!params || typeof params.volumeKey !== 'string' || !params.volumeKey) {
      throw new TypeError('processScanBytes requires a non-empty volumeKey');
    }
    if (!(params.bytes instanceof Uint8Array)) {
      throw new TypeError('processScanBytes requires a Uint8Array bytes buffer');
    }

    const volumeKey = params.volumeKey;
    const product = params.product ?? 'REF';
    const elevationNumber =
      typeof params.elevationNumber === 'number' && Number.isFinite(params.elevationNumber)
        ? params.elevationNumber
        : null;
    const targetElevationAngle =
      typeof params.targetElevationAngle === 'number' &&
      Number.isFinite(params.targetElevationAngle)
        ? params.targetElevationAngle
        : null;
    const showClearAir = Boolean(params.showClearAir);
    const size =
      typeof params.size === 'number' && Number.isFinite(params.size) && params.size >= 1
        ? Math.floor(params.size)
        : DEFAULT_RASTER_SIZE;

    const existingEntry = volumeCache.get(volumeKey);
    const isNewVolume = !existingEntry;
    /** @type {VolumeCacheEntry} */
    const volEntry = existingEntry ?? {
      volumeKey,
      bytes: params.bytes,
      decompressedBlocks: new Map(),
      volumeIndex: null
    };
    const isContinuationAppend =
      existingEntry !== undefined && params.bytes.byteLength > existingEntry.bytes.byteLength;
    const activeBytes =
      existingEntry && !isContinuationAppend ? existingEntry.bytes : params.bytes;

    if (existingEntry) {
      volumeHits += 1;
    }

    const angleKey =
      targetElevationAngle !== null ? targetElevationAngle.toFixed(3) : 'auto';
    const sweepKey = [
      volumeKey,
      activeBytes.byteLength,
      product,
      elevationNumber ?? 'auto',
      angleKey,
      showClearAir ? 1 : 0,
      size
    ].join('|');

    const cachedSweepResult = sweepCache.get(sweepKey);
    if (cachedSweepResult) {
      sweepHits += 1;
      if (isNewVolume) {
        volumeCache.set(volumeKey, volEntry);
        evictOldest(volumeCache, maxVolumes);
      } else {
        touchMap(volumeCache, volumeKey, volEntry);
      }
      touchMap(sweepCache, sweepKey, cachedSweepResult);
      return {
        ...cachedSweepResult,
        cacheHit: true
      };
    }

    const activeEntry = volEntry;
    /** @type {Map<string, Uint8Array>} */
    const stagedDecompressedBlocks = new Map();
    /**
     * Per-volume memoized BZh9 block decompressor so product/tilt switches and
     * continuation appends never re-decompress previously decoded blocks.
     * Newly decompressed blocks are staged locally and committed only after
     * decoding and rasterization succeed.
     * @param {Uint8Array} blockBytes
     * @returns {Uint8Array}
     */
    const cachedDecompressBlock = (blockBytes) => {
      const relOffset = blockBytes.byteOffset - activeBytes.byteOffset;
      const blockCacheKey = `${relOffset}:${blockBytes.byteLength}`;
      const existing =
        activeEntry.decompressedBlocks.get(blockCacheKey) ??
        stagedDecompressedBlocks.get(blockCacheKey);
      if (existing) {
        return existing;
      }
      const decompressed = decompressFn(blockBytes);
      stagedDecompressedBlocks.set(blockCacheKey, decompressed);
      return decompressed;
    };

    const nextVolumeIndex =
      activeEntry.volumeIndex === null || isContinuationAppend
        ? indexArchive2Volume(activeBytes, {
            existingIndex: activeEntry.volumeIndex,
            decompressBlock: cachedDecompressBlock
          })
        : activeEntry.volumeIndex;

    let decoded = extractSweepFromIndex(nextVolumeIndex, {
      product,
      targetElevationAngle,
      elevationNumber
    });

    // Fallback if a product-incompatible elevationNumber (e.g. REF-only tilt + VEL product)
    // returned sweep: null while the volume does contain the requested product.
    if (
      decoded.sweep === null &&
      !decoded.needsMoreBytes &&
      elevationNumber !== null &&
      decoded.availableProducts.includes(product)
    ) {
      decoded = extractSweepFromIndex(nextVolumeIndex, {
        product,
        targetElevationAngle,
        elevationNumber: null
      });
      if (
        decoded.sweep === null &&
        !decoded.needsMoreBytes &&
        targetElevationAngle !== null
      ) {
        decoded = extractSweepFromIndex(nextVolumeIndex, {
          product,
          targetElevationAngle: null,
          elevationNumber: null
        });
      }
    }

    const paramLat =
      typeof params.siteLat === 'number' && Number.isFinite(params.siteLat)
        ? params.siteLat
        : null;
    const paramLon =
      typeof params.siteLon === 'number' && Number.isFinite(params.siteLon)
        ? params.siteLon
        : null;
    const resolvedLat = decoded.siteLat ?? paramLat;
    const resolvedLon = decoded.siteLon ?? paramLon;

    const resolvedElevationNumber = decoded.sweep
      ? resolveUiElevationNumber(
          decoded.availableElevations,
          decoded.sweep.elevationNumber,
          decoded.sweep.elevationAngleDeg,
          product
        )
      : null;

    /** @type {RasterizedSweep | null} */
    let sweep = null;
    if (decoded.sweep !== null) {
      if (
        typeof resolvedLat !== 'number' ||
        !Number.isFinite(resolvedLat) ||
        typeof resolvedLon !== 'number' ||
        !Number.isFinite(resolvedLon)
      ) {
        throw new Error(
          `Missing site coordinates (siteLat/siteLon) for radar volume "${volumeKey}"`
        );
      }

      sweep = rasterizeSweep(decoded.sweep, {
        volumeKey,
        icao: params.icao ?? decoded.header.icao,
        product,
        siteLat: resolvedLat,
        siteLon: resolvedLon,
        size,
        showClearAir,
        availableElevations: decoded.availableElevations,
        availableProducts: decoded.availableProducts
      });
    }

    /** @type {ProcessScanResult} */
    const result = {
      volumeKey,
      header: decoded.header,
      vcp: decoded.vcp,
      siteLat: resolvedLat,
      siteLon: resolvedLon,
      sweep,
      availableElevations: decoded.availableElevations,
      availableProducts: decoded.availableProducts,
      resolvedElevationNumber,
      needsMoreBytes: decoded.needsMoreBytes,
      nextByteOffset: decoded.nextByteOffset,
      receivedBytes: activeBytes.byteLength,
      cacheHit: false
    };

    for (const [blockCacheKey, decompressed] of stagedDecompressedBlocks) {
      volEntry.decompressedBlocks.set(blockCacheKey, decompressed);
    }
    volEntry.volumeIndex = nextVolumeIndex;

    if (isNewVolume) {
      volumeCache.set(volumeKey, volEntry);
      evictOldest(volumeCache, maxVolumes);
    } else {
      if (isContinuationAppend) {
        volEntry.bytes = activeBytes;
        invalidateVolumeSweeps(volumeKey);
      }
      touchMap(volumeCache, volumeKey, volEntry);
    }

    sweepCache.set(sweepKey, result);
    evictOldest(sweepCache, maxSweeps);

    return result;
  }

  /**
   * @param {string} volumeKey
   * @returns {boolean}
   */
  function hasVolume(volumeKey) {
    return volumeCache.has(volumeKey);
  }

  function clearCache() {
    volumeCache.clear();
    sweepCache.clear();
  }

  /**
   * @returns {PipelineStats}
   */
  function getStats() {
    return {
      volumeCount: volumeCache.size,
      sweepCount: sweepCache.size,
      volumeHits,
      sweepHits
    };
  }

  return {
    processScanBytes,
    hasVolume,
    clearCache,
    getStats
  };
}

const defaultPipeline = createRadarPipeline();

/**
 * Process a scan using the module's shared default radar pipeline instance.
 * @param {ProcessScanParams} params
 * @returns {ProcessScanResult}
 */
export function processScanBytes(params) {
  return defaultPipeline.processScanBytes(params);
}
