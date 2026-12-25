/**
 * @import { ElevationOption, RadarProduct } from '../state/types.js'
 */

import { decompress } from '../../vendor/bzip2/bzip2.esm.js';

const MS_PER_DAY = 86_400_000;
const LEGACY_MSG_STRIDE = 2432;

/** @type {readonly RadarProduct[]} */
const DISPLAY_PRODUCTS = ['REF', 'VEL', 'RHO', 'ZDR'];

/**
 * @typedef {'REF' | 'VEL' | 'SW ' | 'ZDR' | 'PHI' | 'RHO' | 'CFP'} MomentName
 */

/**
 * @typedef {Object} Archive2Header
 * @property {string} magic
 * @property {string} ext
 * @property {number} volumeSeq
 * @property {number} mjd
 * @property {number} msOfDay
 * @property {number} scanTimeMs
 * @property {string} icao
 */

/**
 * @typedef {Object} LdmBlockIndexEntry
 * @property {number} index
 * @property {number} offset
 * @property {number} compressedLength
 * @property {boolean} isLast
 * @property {boolean} isBzip2
 */

/**
 * @typedef {Object} LdmBlockIndexResult
 * @property {LdmBlockIndexEntry[]} blocks
 * @property {number} nextByteOffset
 * @property {boolean} truncated
 */

/**
 * @typedef {Object} DecodedMoment
 * @property {MomentName} name
 * @property {number} gateCount
 * @property {number} firstGateRangeM
 * @property {number} gateIntervalM
 * @property {number} dataWordSize
 * @property {number} scale
 * @property {number} offset
 * @property {Uint16Array | Uint8Array} gates
 */

/**
 * @typedef {Object} DecodedRadial
 * @property {number} azimuthNumber
 * @property {number} azimuthAngle
 * @property {number} elevationNumber
 * @property {number} elevationAngle
 * @property {number} cutSector
 * @property {number} azimuthResolution
 * @property {number} radialStatus
 * @property {number} collectionTimeMs
 * @property {number} nyquistVelocityMs
 * @property {number} unambigRangeKm
 * @property {Partial<Record<MomentName, DecodedMoment>>} moments
 */

/**
 * @typedef {Object} DecodedSweep
 * @property {number} elevationNumber
 * @property {number} elevationAngleDeg
 * @property {number} vcp
 * @property {number} scanTimeMs
 * @property {number} nyquistVelocityMs
 * @property {number} unambigRangeKm
 * @property {number} firstGateRangeM
 * @property {number} gateIntervalM
 * @property {number} gateCount
 * @property {number} maxRangeKm
 * @property {number} dataWordSize
 * @property {number} scale
 * @property {number} offset
 * @property {boolean} isComplete
 * @property {DecodedRadial[]} radials
 */

/**
 * @typedef {Object} DecodeVolumeSweepResult
 * @property {Archive2Header} header
 * @property {number} vcp
 * @property {number | null} siteLat
 * @property {number | null} siteLon
 * @property {DecodedSweep | null} sweep
 * @property {ElevationOption[]} availableElevations
 * @property {RadarProduct[]} availableProducts
 * @property {boolean} needsMoreBytes
 * @property {number} nextByteOffset
 */

/**
 * Lightweight descriptor pointing directly into a decompressed LDM block buffer
 * without allocating or copying gate arrays during volume indexing.
 * @typedef {Object} IndexedMomentDescriptor
 * @property {RadarProduct} name
 * @property {Uint8Array} dec
 * @property {DataView} view
 * @property {number} dataStart
 * @property {number} gateCount
 * @property {number} firstGateRangeM
 * @property {number} gateIntervalM
 * @property {number} dataWordSize
 * @property {number} scale
 * @property {number} offset
 */

/**
 * @typedef {Object} IndexedRadial
 * @property {number} azimuthNumber
 * @property {number} azimuthAngle
 * @property {number} elevationNumber
 * @property {number} elevationAngle
 * @property {number} cutSector
 * @property {number} azimuthResolution
 * @property {number} radialStatus
 * @property {number} collectionTimeMs
 * @property {number} nyquistVelocityMs
 * @property {number} unambigRangeKm
 * @property {Partial<Record<RadarProduct, IndexedMomentDescriptor>>} moments
 */

/**
 * @typedef {Object} IndexedElevationBucket
 * @property {number} elevationNumber
 * @property {IndexedRadial[]} radials
 * @property {number} angleSum
 * @property {number} angleCount
 * @property {boolean} hasEndStatus
 * @property {number} primaryAzRes
 * @property {Set<RadarProduct>} productSet
 * @property {Map<RadarProduct, number>} maxGateCountByProduct
 */

/**
 * @typedef {Object} IndexedElevationGroup
 * @property {number} elevationNumber
 * @property {number} angleDeg
 * @property {RadarProduct[]} products
 * @property {IndexedRadial[]} radials
 * @property {boolean} isComplete
 * @property {Map<RadarProduct, number>} maxGateCountByProduct
 */

/**
 * Incremental Archive II volume index holding lightweight radial headers,
 * moment descriptors, and precomputed elevation/product metadata.
 * @typedef {Object} Archive2VolumeIndex
 * @property {Archive2Header} header
 * @property {number} vcp
 * @property {number | null} siteLat
 * @property {number | null} siteLon
 * @property {number} nextBlockIndex
 * @property {boolean} block0Scanned
 * @property {boolean} truncated
 * @property {number} nextByteOffset
 * @property {Map<number, IndexedElevationBucket>} bucketsByEl
 * @property {Set<RadarProduct>} allProductSet
 * @property {IndexedElevationGroup[]} rawGroups
 * @property {Map<number, IndexedElevationGroup>} rawGroupByEl
 * @property {Map<number, number>} splitPartnerMap
 * @property {ElevationOption[]} availableElevations
 * @property {RadarProduct[]} availableProducts
 */

/**
 * Read an ASCII string slice from a Uint8Array.
 * @param {Uint8Array} bytes
 * @param {number} start
 * @param {number} length
 * @returns {string}
 */
function readAscii(bytes, start, length) {
  let out = '';
  const end = Math.min(bytes.length, start + length);
  for (let i = start; i < end; i++) {
    out += String.fromCharCode(bytes[i]);
  }
  return out;
}

/**
 * Convert raw gate value to physical units, returning null for special codes 0 (below threshold) and 1 (Range Folded).
 * @param {number} raw
 * @param {number} scale
 * @param {number} offset
 * @returns {number | null}
 */
export function decodePhysicalGateValue(raw, scale, offset) {
  if (raw === 0 || raw === 1) {
    return null;
  }
  return scale === 0 ? raw : (raw - offset) / scale;
}

/**
 * Parse the 24-byte NEXRAD Archive II volume header.
 * Rejects non-Archive-II payloads such as _MDM files.
 * @param {Uint8Array} bytes
 * @returns {Archive2Header}
 */
export function parseArchive2Header(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 24) {
    throw new Error('Invalid Archive II buffer: expected at least 24 bytes');
  }

  const magic = readAscii(bytes, 0, 9);
  if (!magic.startsWith('AR2V') && !magic.startsWith('ARCHIVE2')) {
    throw new Error(`Invalid Archive II magic header: "${magic}"`);
  }

  const ext = readAscii(bytes, 9, 3);
  const volumeSeq = Number.parseInt(ext, 10);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const mjd = view.getUint32(12, false);
  const msOfDay = view.getUint32(16, false);
  const scanTimeMs = (mjd - 1) * MS_PER_DAY + msOfDay;
  const icao = readAscii(bytes, 20, 4).replace(/\0/g, '').trim();

  return {
    magic,
    ext,
    volumeSeq,
    mjd,
    msOfDay,
    scanTimeMs,
    icao
  };
}

/**
 * Index LDM compressed/uncompressed blocks starting at byte 24.
 * Handles negative final block length and truncated Range buffers gracefully.
 * @param {Uint8Array} bytes
 * @returns {LdmBlockIndexResult}
 */
export function indexLdmBlocks(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length < 24) {
    return { blocks: [], nextByteOffset: 0, truncated: true };
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  /** @type {LdmBlockIndexEntry[]} */
  const blocks = [];
  let pos = 24;

  while (pos + 4 <= bytes.length) {
    const rawLen = view.getInt32(pos, false);
    if (rawLen === 0) {
      return { blocks, nextByteOffset: pos, truncated: true };
    }
    const compressedLength = Math.abs(rawLen);
    const isLast = rawLen < 0;
    const offset = pos + 4;

    if (offset + compressedLength > bytes.length) {
      return { blocks, nextByteOffset: pos, truncated: true };
    }

    const isBzip2 =
      compressedLength >= 3 &&
      bytes[offset] === 0x42 &&
      bytes[offset + 1] === 0x5a &&
      bytes[offset + 2] === 0x68;

    blocks.push({
      index: blocks.length,
      offset,
      compressedLength,
      isLast,
      isBzip2
    });

    pos = offset + compressedLength;
    if (isLast) {
      return { blocks, nextByteOffset: pos, truncated: false };
    }
  }

  return { blocks, nextByteOffset: pos, truncated: true };
}

/**
 * Parse a single Message Type 31 payload into a lightweight radial header with
 * moment descriptors (no gate array copies or allocations) and update volume metadata.
 * @param {Uint8Array} dec
 * @param {DataView} view
 * @param {number} dOff
 * @param {{ vcp: number, siteLat: number | null, siteLon: number | null }} volMeta
 * @param {number} [msgEnd=dec.length]
 * @returns {IndexedRadial | null}
 */
function parseMsg31Indexed(dec, view, dOff, volMeta, msgEnd = dec.length) {
  const limit = Math.min(dec.length, msgEnd);
  if (dOff + 32 > limit) {
    return null;
  }

  const collectionMs = view.getUint32(dOff + 4, false);
  const collectionMjd = view.getUint16(dOff + 8, false);
  const collectionTimeMs = (collectionMjd - 1) * MS_PER_DAY + collectionMs;
  const azimuthNumber = view.getUint16(dOff + 10, false);
  const rawAz = view.getFloat32(dOff + 12, false);
  const azimuthResolution = dec[dOff + 20];
  const radialStatus = dec[dOff + 21];
  const elevationNumber = dec[dOff + 22];
  const cutSector = dec[dOff + 23];
  const elevationAngle = view.getFloat32(dOff + 24, false);
  if (!Number.isFinite(rawAz) || !Number.isFinite(elevationAngle)) {
    return null;
  }
  const azimuthAngle = ((rawAz % 360) + 360) % 360;
  if (!Number.isFinite(azimuthAngle)) {
    return null;
  }
  const dbc = view.getUint16(dOff + 30, false);

  let nyquistVelocityMs = 0;
  let unambigRangeKm = 0;
  /** @type {Partial<Record<RadarProduct, IndexedMomentDescriptor>>} */
  const moments = {};

  const maxPtrs = Math.min(dbc, 10);
  for (let i = 0; i < maxPtrs; i++) {
    const ptrOff = dOff + 32 + i * 4;
    if (ptrOff + 4 > limit) {
      break;
    }
    const ptr = view.getUint32(ptrOff, false);
    if (ptr === 0) {
      continue;
    }
    const bOff = dOff + ptr;
    if (bOff + 4 > limit) {
      continue;
    }

    const b0 = dec[bOff];
    const b1 = dec[bOff + 1];
    const b2 = dec[bOff + 2];
    const b3 = dec[bOff + 3];

    if (b0 === 0x52) {
      // 'RVOL' (0x52 0x56 0x4f 0x4c)
      if (b1 === 0x56 && b2 === 0x4f && b3 === 0x4c) {
        if (bOff + 42 <= limit) {
          const lat = view.getFloat32(bOff + 8, false);
          const lon = view.getFloat32(bOff + 12, false);
          const vcpNum = view.getUint16(bOff + 40, false);
          if (Number.isFinite(lat) && Number.isFinite(lon) && (lat !== 0 || lon !== 0)) {
            volMeta.siteLat = lat;
            volMeta.siteLon = lon;
          }
          if (vcpNum > 0) {
            volMeta.vcp = vcpNum;
          }
        }
      } else if (b1 === 0x52 && b2 === 0x41 && b3 === 0x44) {
        // 'RRAD' (0x52 0x52 0x41 0x44)
        if (bOff + 18 <= limit) {
          unambigRangeKm = view.getUint16(bOff + 6, false) * 0.1;
          nyquistVelocityMs = view.getUint16(bOff + 16, false) * 0.01;
        }
      }
    } else if (b0 === 0x44 && bOff + 28 <= limit) {
      // Display moments only: 'DREF', 'DVEL', 'DRHO', 'DZDR' (skip DSW , DPHI, DCFP)
      /** @type {RadarProduct | null} */
      let product = null;
      if (b1 === 0x52) {
        if (b2 === 0x45 && b3 === 0x46) {
          product = 'REF';
        } else if (b2 === 0x48 && b3 === 0x4f) {
          product = 'RHO';
        }
      } else if (b1 === 0x56 && b2 === 0x45 && b3 === 0x4c) {
        product = 'VEL';
      } else if (b1 === 0x5a && b2 === 0x44 && b3 === 0x52) {
        product = 'ZDR';
      }
      if (product === null) {
        continue;
      }

      const rawGateCount = view.getUint16(bOff + 8, false);
      const firstGateRangeM = view.getUint16(bOff + 10, false);
      const gateIntervalM = view.getUint16(bOff + 12, false);
      const dataWordSize = dec[bOff + 19];
      const scale = view.getFloat32(bOff + 20, false);
      const offset = view.getFloat32(bOff + 24, false);
      const dataStart = bOff + 28;
      const gateCount =
        dataWordSize === 16
          ? Math.min(rawGateCount, Math.floor(Math.max(0, limit - dataStart) / 2))
          : Math.min(rawGateCount, Math.max(0, limit - dataStart));

      moments[product] = {
        name: product,
        dec,
        view,
        dataStart,
        gateCount,
        firstGateRangeM,
        gateIntervalM,
        dataWordSize,
        scale,
        offset
      };
    }
  }

  return {
    azimuthNumber,
    azimuthAngle,
    elevationNumber,
    elevationAngle,
    cutSector,
    azimuthResolution,
    radialStatus,
    collectionTimeMs,
    nyquistVelocityMs,
    unambigRangeKm,
    moments
  };
}

/**
 * Scan decompressed messages inside a single LDM block into lightweight indexed radials.
 * Message Type 31 advances by `12 + msizeHw * 2`; legacy types advance by fixed 2432 bytes.
 * @param {Uint8Array} dec
 * @param {IndexedRadial[]} outRadials
 * @param {{ vcp: number, siteLat: number | null, siteLon: number | null }} volMeta
 */
function parseDecompressedBlockIndexed(dec, outRadials, volMeta) {
  const view = new DataView(dec.buffer, dec.byteOffset, dec.byteLength);
  let mpos = 0;

  while (mpos + 28 <= dec.length) {
    const msizeHw = view.getUint16(mpos + 12, false);
    const mtype = dec[mpos + 15];

    if (mtype === 31) {
      const nextPos = mpos + 12 + msizeHw * 2;
      if (msizeHw === 0 || nextPos > dec.length) {
        break;
      }
      if (nextPos >= mpos + 60) {
        const radial = parseMsg31Indexed(dec, view, mpos + 28, volMeta, nextPos);
        if (radial) {
          outRadials.push(radial);
        }
      }
      mpos = nextPos;
    } else {
      if (mtype === 5 && volMeta.vcp === 0 && mpos + 32 <= dec.length) {
        const vcpNum = view.getUint16(mpos + 30, false);
        if (vcpNum > 0) {
          volMeta.vcp = vcpNum;
        }
      }
      mpos += LEGACY_MSG_STRIDE;
    }
  }
}

/**
 * Order RadarProduct array canonically: REF, VEL, RHO, ZDR.
 * @param {Iterable<RadarProduct>} products
 * @returns {RadarProduct[]}
 */
function sortProducts(products) {
  const set = new Set(products);
  /** @type {RadarProduct[]} */
  const ordered = [];
  for (const prod of DISPLAY_PRODUCTS) {
    if (set.has(prod)) {
      ordered.push(prod);
    }
  }
  return ordered;
}

/**
 * Derive elevation groups, split-cut partner pairs, and UI elevation/product summaries
 * from the indexed elevation buckets.
 * @param {Map<number, IndexedElevationBucket>} bucketsByEl
 * @param {Set<RadarProduct>} allProductSet
 * @returns {{
 *   rawGroups: IndexedElevationGroup[],
 *   rawGroupByEl: Map<number, IndexedElevationGroup>,
 *   splitPartnerMap: Map<number, number>,
 *   availableElevations: ElevationOption[],
 *   availableProducts: RadarProduct[]
 * }}
 */
function buildDerivedElevationMetadata(bucketsByEl, allProductSet) {
  const sortedElNums = Array.from(bucketsByEl.keys()).sort((a, b) => a - b);

  /** @type {IndexedElevationGroup[]} */
  const rawGroups = [];
  /** @type {Map<number, IndexedElevationGroup>} */
  const rawGroupByEl = new Map();

  for (const elNum of sortedElNums) {
    const bucket = bucketsByEl.get(elNum);
    if (!bucket) {
      continue;
    }
    const expectedMinRadials = bucket.primaryAzRes === 2 ? 350 : 700;
    const isComplete = bucket.hasEndStatus || bucket.radials.length >= expectedMinRadials;
    /** @type {IndexedElevationGroup} */
    const group = {
      elevationNumber: elNum,
      angleDeg: bucket.angleCount > 0 ? bucket.angleSum / bucket.angleCount : 0,
      products: sortProducts(bucket.productSet),
      radials: bucket.radials,
      isComplete,
      maxGateCountByProduct: bucket.maxGateCountByProduct
    };
    rawGroups.push(group);
    rawGroupByEl.set(elNum, group);
  }

  // Pair split-cut elevations by angle proximity (<= 0.15 deg) + product capability (CS vs CD/WO),
  // NEVER relying on cutSector === 2.
  /** @type {Map<number, number>} */
  const splitPartnerMap = new Map();
  /** @type {Set<number>} */
  const consumedAsPartner = new Set();
  /** @type {ElevationOption[]} */
  const availableElevations = [];

  for (let i = 0; i < rawGroups.length; i++) {
    const a = rawGroups[i];
    if (consumedAsPartner.has(a.elevationNumber)) {
      continue;
    }
    const b = i + 1 < rawGroups.length ? rawGroups[i + 1] : null;
    const isSplitCutPair =
      b !== null &&
      !consumedAsPartner.has(b.elevationNumber) &&
      Math.abs(a.angleDeg - b.angleDeg) <= 0.15 &&
      !a.products.includes('VEL') &&
      b.products.includes('VEL');

    if (isSplitCutPair && b !== null) {
      consumedAsPartner.add(b.elevationNumber);
      splitPartnerMap.set(a.elevationNumber, b.elevationNumber);
      splitPartnerMap.set(b.elevationNumber, a.elevationNumber);
      availableElevations.push({
        elevationNumber: a.elevationNumber,
        angleDeg: a.angleDeg,
        label: `${a.angleDeg.toFixed(1)}°`,
        products: sortProducts([...a.products, ...b.products])
      });
    } else {
      availableElevations.push({
        elevationNumber: a.elevationNumber,
        angleDeg: a.angleDeg,
        label: `${a.angleDeg.toFixed(1)}°`,
        products: a.products
      });
    }
  }

  return {
    rawGroups,
    rawGroupByEl,
    splitPartnerMap,
    availableElevations,
    availableProducts: sortProducts(allProductSet)
  };
}

/**
 * Incrementally index an Archive II volume (or partial Range prefix) without copying
 * moment gate arrays. When `existingIndex` is provided, only newly arrived complete
 * LDM blocks are decompressed and scanned, and `existingIndex` is never mutated.
 * @param {Uint8Array} bytes
 * @param {{
 *   existingIndex?: Archive2VolumeIndex | null,
 *   decompressBlock?: (blockBytes: Uint8Array) => Uint8Array
 * }} [options]
 * @returns {Archive2VolumeIndex}
 */
export function indexArchive2Volume(bytes, options = {}) {
  const existing = options.existingIndex ?? null;
  const decompressFn = options.decompressBlock ?? ((blockBytes) => decompress(blockBytes, false));

  const header = parseArchive2Header(bytes);
  const indexed = indexLdmBlocks(bytes);

  /** @type {{ vcp: number, siteLat: number | null, siteLon: number | null }} */
  const volMeta = existing
    ? { vcp: existing.vcp, siteLat: existing.siteLat, siteLon: existing.siteLon }
    : { vcp: 0, siteLat: null, siteLon: null };

  let nextBlockIndex = existing ? existing.nextBlockIndex : 0;
  let block0Scanned = existing ? existing.block0Scanned : false;
  /** @type {IndexedRadial[]} */
  const newRadials = [];

  for (let i = nextBlockIndex; i < indexed.blocks.length; i++) {
    const block = indexed.blocks[i];
    // Block 0 is legacy metadata (Msg 2/3/5/15/18/32); skip unless it is the only block present
    if (block.index === 0 && indexed.blocks.length > 1) {
      continue;
    }
    const payload = bytes.subarray(block.offset, block.offset + block.compressedLength);
    const dec = block.isBzip2 ? decompressFn(payload) : payload;
    parseDecompressedBlockIndexed(dec, newRadials, volMeta);
    if (block.index === 0) {
      block0Scanned = true;
    }
  }
  nextBlockIndex = indexed.blocks.length;

  if (
    volMeta.vcp === 0 &&
    !block0Scanned &&
    indexed.blocks.length > 1 &&
    indexed.blocks[0].index === 0
  ) {
    const b0 = indexed.blocks[0];
    const payload0 = bytes.subarray(b0.offset, b0.offset + b0.compressedLength);
    const dec0 = b0.isBzip2 ? decompressFn(payload0) : payload0;
    parseDecompressedBlockIndexed(dec0, newRadials, volMeta);
    block0Scanned = true;
  }

  // Fast path: existing index had no new radials and no metadata changes
  if (
    existing !== null &&
    newRadials.length === 0 &&
    volMeta.vcp === existing.vcp &&
    volMeta.siteLat === existing.siteLat &&
    volMeta.siteLon === existing.siteLon
  ) {
    if (
      existing.nextBlockIndex === nextBlockIndex &&
      existing.block0Scanned === block0Scanned &&
      existing.truncated === indexed.truncated &&
      existing.nextByteOffset === indexed.nextByteOffset
    ) {
      return existing;
    }
    return {
      ...existing,
      header,
      nextBlockIndex,
      block0Scanned,
      truncated: indexed.truncated,
      nextByteOffset: indexed.nextByteOffset
    };
  }

  /** @type {Map<number, IndexedElevationBucket>} */
  const bucketsByEl = existing ? new Map(existing.bucketsByEl) : new Map();
  /** @type {Set<RadarProduct>} */
  const allProductSet = existing ? new Set(existing.allProductSet) : new Set();
  /** @type {Set<number>} */
  const clonedBuckets = new Set();

  for (let i = 0; i < newRadials.length; i++) {
    const r = newRadials[i];
    const elNum = r.elevationNumber;
    let bucket = bucketsByEl.get(elNum);
    if (!bucket) {
      bucket = {
        elevationNumber: elNum,
        radials: [],
        angleSum: 0,
        angleCount: 0,
        hasEndStatus: false,
        primaryAzRes: 1,
        productSet: new Set(),
        maxGateCountByProduct: new Map()
      };
      bucketsByEl.set(elNum, bucket);
      clonedBuckets.add(elNum);
    } else if (existing && !clonedBuckets.has(elNum)) {
      // Copy-on-write only buckets touched by newly arrived radials so existingIndex remains immutable
      bucket = {
        elevationNumber: bucket.elevationNumber,
        radials: bucket.radials.slice(),
        angleSum: bucket.angleSum,
        angleCount: bucket.angleCount,
        hasEndStatus: bucket.hasEndStatus,
        primaryAzRes: bucket.primaryAzRes,
        productSet: new Set(bucket.productSet),
        maxGateCountByProduct: new Map(bucket.maxGateCountByProduct)
      };
      bucketsByEl.set(elNum, bucket);
      clonedBuckets.add(elNum);
    }

    bucket.radials.push(r);
    if (Number.isFinite(r.elevationAngle)) {
      bucket.angleSum += r.elevationAngle;
      bucket.angleCount += 1;
    }
    if (r.radialStatus === 2 || r.radialStatus === 4) {
      bucket.hasEndStatus = true;
    }
    bucket.primaryAzRes = r.azimuthResolution;

    for (let p = 0; p < DISPLAY_PRODUCTS.length; p++) {
      const prod = DISPLAY_PRODUCTS[p];
      const mom = r.moments[prod];
      if (mom) {
        bucket.productSet.add(prod);
        allProductSet.add(prod);
        const prev = bucket.maxGateCountByProduct.get(prod) ?? 0;
        if (mom.gateCount > prev) {
          bucket.maxGateCountByProduct.set(prod, mom.gateCount);
        }
      }
    }
  }

  const derived = buildDerivedElevationMetadata(bucketsByEl, allProductSet);

  return {
    header,
    vcp: volMeta.vcp,
    siteLat: volMeta.siteLat,
    siteLon: volMeta.siteLon,
    nextBlockIndex,
    block0Scanned,
    truncated: indexed.truncated,
    nextByteOffset: indexed.nextByteOffset,
    bucketsByEl,
    allProductSet,
    rawGroups: derived.rawGroups,
    rawGroupByEl: derived.rawGroupByEl,
    splitPartnerMap: derived.splitPartnerMap,
    availableElevations: derived.availableElevations,
    availableProducts: derived.availableProducts
  };
}

/**
 * Materialize gate values for a single moment descriptor.
 * 8-bit moments return a zero-copy subarray view into the decompressed block buffer
 * (callers must never mutate it); 16-bit moments decode big-endian Uint16 values.
 * @param {IndexedMomentDescriptor} desc
 * @returns {Uint16Array | Uint8Array}
 */
function materializeMomentGates(desc) {
  if (desc.dataWordSize === 16) {
    const u16 = new Uint16Array(desc.gateCount);
    const view = desc.view;
    const start = desc.dataStart;
    for (let g = 0; g < desc.gateCount; g++) {
      u16[g] = view.getUint16(start + g * 2, false);
    }
    return u16;
  }
  return desc.dec.subarray(desc.dataStart, desc.dataStart + desc.gateCount);
}

/**
 * Extract a single target sweep from a pre-indexed Archive II volume, materializing
 * `DecodedMoment` objects only for the selected elevation group and requested `product`.
 * @param {Archive2VolumeIndex} volumeIndex
 * @param {{
 *   product?: RadarProduct,
 *   targetElevationAngle?: number | null,
 *   elevationNumber?: number | null
 * }} [options]
 * @returns {DecodeVolumeSweepResult}
 */
export function extractSweepFromIndex(volumeIndex, options = {}) {
  const product = options.product ?? 'REF';
  const targetElevationAngle = options.targetElevationAngle ?? null;
  const elevationNumber = options.elevationNumber ?? null;

  const { rawGroups, rawGroupByEl, splitPartnerMap } = volumeIndex;

  // Select target IndexedElevationGroup
  /** @type {IndexedElevationGroup | null} */
  let selectedGroup = null;

  if (elevationNumber !== null) {
    const direct = rawGroupByEl.get(elevationNumber) ?? null;
    if (direct && direct.products.includes(product)) {
      selectedGroup = direct;
    } else {
      const partnerElNum = splitPartnerMap.get(elevationNumber);
      if (partnerElNum !== undefined) {
        const partner = rawGroupByEl.get(partnerElNum) ?? null;
        if (partner && partner.products.includes(product)) {
          selectedGroup = partner;
        }
      }
    }
  } else if (targetElevationAngle !== null) {
    const candidates = rawGroups.filter((g) => g.products.includes(product));
    if (candidates.length > 0) {
      let minDiff = Infinity;
      for (const candidate of candidates) {
        const diff = Math.abs(candidate.angleDeg - targetElevationAngle);
        if (diff < minDiff) {
          minDiff = diff;
        }
      }

      const bandLimit = minDiff + 0.15 + 1e-6;
      const bandCandidates = candidates.filter(
        (candidate) => Math.abs(candidate.angleDeg - targetElevationAngle) <= bandLimit
      );

      // Within the <= 0.15° split-cut / SAILS equivalence band around the closest angle:
      // 1. Complete sweep over incomplete
      // 2. For REF, larger gate count (CS 460 km 1832 gates over CD/WO 300 km 1192 gates)
      // 3. Lower elevationNumber (primary El#1 over later SAILS/MRLE repeat cuts)
      // 4. Smaller angle diff as final tie-breaker
      bandCandidates.sort((a, b) => {
        if (a.isComplete !== b.isComplete) {
          return a.isComplete ? -1 : 1;
        }
        if (product === 'REF') {
          const aGates = a.maxGateCountByProduct.get('REF') ?? 0;
          const bGates = b.maxGateCountByProduct.get('REF') ?? 0;
          if (aGates !== bGates) {
            return bGates - aGates;
          }
        }
        if (a.elevationNumber !== b.elevationNumber) {
          return a.elevationNumber - b.elevationNumber;
        }
        return Math.abs(a.angleDeg - targetElevationAngle) - Math.abs(b.angleDeg - targetElevationAngle);
      });

      selectedGroup = bandCandidates[0] ?? null;
    }
  } else {
    // Default lowest tilt: first (lowest elevationNumber) cut containing the requested product
    for (const candidate of rawGroups) {
      if (candidate.products.includes(product)) {
        selectedGroup = candidate;
        break;
      }
    }
  }

  /** @type {DecodedSweep | null} */
  let sweep = null;
  if (selectedGroup !== null) {
    const sortedIndexed = selectedGroup.radials
      .filter((r) => Number.isFinite(r.azimuthAngle) && Number.isFinite(r.elevationAngle))
      .sort((a, b) => a.azimuthAngle - b.azimuthAngle);

    let firstGateRangeM = 0;
    let gateIntervalM = 0;
    let gateCount = 0;
    let dataWordSize = 8;
    let scale = 1;
    let offset = 0;
    let nyquistVelocityMs = 0;
    let unambigRangeKm = 0;

    /** @type {DecodedRadial[]} */
    const sortedRadials = new Array(sortedIndexed.length);

    for (let i = 0; i < sortedIndexed.length; i++) {
      const r = sortedIndexed[i];
      if (nyquistVelocityMs === 0 && r.nyquistVelocityMs > 0) {
        nyquistVelocityMs = r.nyquistVelocityMs;
      }
      if (unambigRangeKm === 0 && r.unambigRangeKm > 0) {
        unambigRangeKm = r.unambigRangeKm;
      }

      /** @type {Partial<Record<MomentName, DecodedMoment>>} */
      const moments = {};
      const desc = r.moments[product];
      if (desc) {
        const gates = materializeMomentGates(desc);
        moments[product] = {
          name: desc.name,
          gateCount: desc.gateCount,
          firstGateRangeM: desc.firstGateRangeM,
          gateIntervalM: desc.gateIntervalM,
          dataWordSize: desc.dataWordSize,
          scale: desc.scale,
          offset: desc.offset,
          gates
        };
        if (gateIntervalM === 0) {
          firstGateRangeM = desc.firstGateRangeM;
          gateIntervalM = desc.gateIntervalM;
          dataWordSize = desc.dataWordSize;
          scale = desc.scale;
          offset = desc.offset;
        }
        if (desc.gateCount > gateCount) {
          gateCount = desc.gateCount;
        }
      }

      sortedRadials[i] = {
        azimuthNumber: r.azimuthNumber,
        azimuthAngle: r.azimuthAngle,
        elevationNumber: r.elevationNumber,
        elevationAngle: r.elevationAngle,
        cutSector: r.cutSector,
        azimuthResolution: r.azimuthResolution,
        radialStatus: r.radialStatus,
        collectionTimeMs: r.collectionTimeMs,
        nyquistVelocityMs: r.nyquistVelocityMs,
        unambigRangeKm: r.unambigRangeKm,
        moments
      };
    }

    const maxRangeKm =
      gateCount > 0 ? (firstGateRangeM + (gateCount - 1) * gateIntervalM) / 1000 : 0;

    sweep = {
      elevationNumber: selectedGroup.elevationNumber,
      elevationAngleDeg: selectedGroup.angleDeg,
      vcp: volumeIndex.vcp,
      scanTimeMs: volumeIndex.header.scanTimeMs,
      nyquistVelocityMs,
      unambigRangeKm,
      firstGateRangeM,
      gateIntervalM,
      gateCount,
      maxRangeKm,
      dataWordSize,
      scale,
      offset,
      isComplete: selectedGroup.isComplete,
      radials: sortedRadials
    };
  }

  const needsMoreBytes = volumeIndex.truncated && (sweep === null || !sweep.isComplete);

  return {
    header: volumeIndex.header,
    vcp: volumeIndex.vcp,
    siteLat: volumeIndex.siteLat,
    siteLon: volumeIndex.siteLon,
    sweep,
    availableElevations: volumeIndex.availableElevations,
    availableProducts: volumeIndex.availableProducts,
    needsMoreBytes,
    nextByteOffset: volumeIndex.nextByteOffset
  };
}

/**
 * Decode an Archive II volume (or partial Range prefix) and extract the target sweep
 * with automatic split-cut pairing, SAILS/MRLE preference, AVSET tolerance, and azimuth sorting.
 * @param {Uint8Array} bytes
 * @param {{
 *   product?: RadarProduct,
 *   targetElevationAngle?: number | null,
 *   elevationNumber?: number | null,
 *   decompressBlock?: (blockBytes: Uint8Array) => Uint8Array
 * }} [options]
 * @returns {DecodeVolumeSweepResult}
 */
export function decodeVolumeSweep(bytes, options = {}) {
  const volumeIndex = indexArchive2Volume(bytes, {
    decompressBlock: options.decompressBlock
  });
  return extractSweepFromIndex(volumeIndex, {
    product: options.product,
    targetElevationAngle: options.targetElevationAngle,
    elevationNumber: options.elevationNumber
  });
}
