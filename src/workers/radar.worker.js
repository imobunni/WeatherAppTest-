/**
 * Dedicated Module Web Worker for off-main-thread NEXRAD Level 2 bzip2 decompression,
 * Archive II decoding, and Web Mercator rasterization.
 *
 * Clones outbound `rgba` buffers before Transferable postMessage so the Worker's
 * internal LRU sweepCache never holds a detached 0-byte ArrayBuffer.
 *
 * @import { RadarProduct } from '../state/types.js'
 * @import { ProcessScanResult } from '../radar/pipeline.js'
 */

import { createRadarPipeline } from '../radar/pipeline.js';

/**
 * @typedef {Object} WorkerProcessMessage
 * @property {'process'} type
 * @property {number} requestId
 * @property {string} volumeKey
 * @property {ArrayBuffer} buffer
 * @property {number} [byteOffset]
 * @property {number} [byteLength]
 * @property {string} [icao]
 * @property {number} [siteLat]
 * @property {number} [siteLon]
 * @property {RadarProduct} [product]
 * @property {number | null} [elevationNumber]
 * @property {number | null} [targetElevationAngle]
 * @property {boolean} [showClearAir]
 * @property {number} [size]
 *
 * @typedef {Object} WorkerClearCacheMessage
 * @property {'clearCache'} type
 * @property {number} [requestId]
 *
 * @typedef {WorkerProcessMessage | WorkerClearCacheMessage} WorkerRequest
 */

const workerScope = /** @type {DedicatedWorkerGlobalScope} */ (/** @type {unknown} */ (self));
const pipeline = createRadarPipeline();

/**
 * Serialize any thrown value cleanly across the Worker boundary.
 * @param {unknown} err
 * @returns {{ name: string, message: string, stack?: string }}
 */
function serializeError(err) {
  if (err instanceof Error) {
    return {
      name: err.name || 'Error',
      message: err.message || 'Unknown worker error',
      stack: err.stack
    };
  }
  return {
    name: 'Error',
    message: typeof err === 'string' ? err : 'Unknown worker error'
  };
}

workerScope.addEventListener('message', (/** @type {MessageEvent<WorkerRequest>} */ event) => {
  const msg = event.data;
  if (!msg || typeof msg !== 'object') {
    return;
  }

  if (msg.type === 'clearCache') {
    try {
      pipeline.clearCache();
      if (typeof msg.requestId === 'number') {
        workerScope.postMessage({
          type: 'cacheCleared',
          requestId: msg.requestId
        });
      }
    } catch (err) {
      if (typeof msg.requestId === 'number') {
        workerScope.postMessage({
          type: 'error',
          requestId: msg.requestId,
          error: serializeError(err)
        });
      }
    }
    return;
  }

  if (msg.type === 'process') {
    try {
      const byteOffset = typeof msg.byteOffset === 'number' ? msg.byteOffset : 0;
      const byteLength =
        typeof msg.byteLength === 'number' ? msg.byteLength : msg.buffer.byteLength;
      const bytes = new Uint8Array(msg.buffer, byteOffset, byteLength);

      /** @type {ProcessScanResult} */
      const result = pipeline.processScanBytes({
        volumeKey: msg.volumeKey,
        bytes,
        icao: msg.icao,
        siteLat: msg.siteLat,
        siteLon: msg.siteLon,
        product: msg.product,
        elevationNumber: msg.elevationNumber,
        targetElevationAngle: msg.targetElevationAngle,
        showClearAir: msg.showClearAir,
        size: msg.size
      });

      let outSweep = result.sweep;
      /** @type {Transferable[]} */
      const transfer = [];

      if (result.sweep) {
        // Clone outbound pixel buffer so the cached sweep inside pipeline keeps its intact ArrayBuffer
        const clonedRgba = new Uint8ClampedArray(result.sweep.rgba);
        outSweep = {
          ...result.sweep,
          rgba: clonedRgba
        };
        if (clonedRgba.buffer instanceof ArrayBuffer) {
          transfer.push(clonedRgba.buffer);
        }
      }

      workerScope.postMessage(
        {
          type: 'result',
          requestId: msg.requestId,
          result: {
            ...result,
            sweep: outSweep
          }
        },
        transfer
      );
    } catch (err) {
      workerScope.postMessage({
        type: 'error',
        requestId: msg.requestId,
        error: serializeError(err)
      });
    }
  }
});
