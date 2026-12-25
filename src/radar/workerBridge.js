/**
 * Main-thread bridge to the NEXRAD Module Web Worker (`src/workers/radar.worker.js`).
 * Provides Transferable input cloning (preserving caller buffers), monotonic `requestId`
 * stale-response cancellation, and automatic fallback to `createRadarPipeline()` in
 * Node/Vitest or environments where Web Workers fail or are unavailable.
 *
 * @import { ProcessScanParams, ProcessScanResult, RadarPipeline } from './pipeline.js'
 */

import { createRadarPipeline } from './pipeline.js';

/**
 * @typedef {Object} WorkerBridgeOptions
 * @property {string | URL} [workerUrl]
 * @property {boolean} [useWorker]
 * @property {() => Worker} [createWorker]
 * @property {number} [maxVolumes]
 * @property {number} [maxSweeps]
 *
 * @typedef {ProcessScanParams & {
 *   signal?: AbortSignal,
 *   supersede?: boolean
 * }} BridgeProcessScanParams
 *
 * @typedef {Object} RadarWorkerBridge
 * @property {(params: BridgeProcessScanParams) => Promise<ProcessScanResult>} processScan
 * @property {(reason?: string) => void} cancelPending
 * @property {() => Promise<void>} clearCache
 * @property {() => boolean} isUsingWorker
 * @property {() => void} destroy
 * @property {() => void} terminate
 */

/**
 * @typedef {Object} PendingProcessEntry
 * @property {'process'} kind
 * @property {number} requestId
 * @property {BridgeProcessScanParams} params
 * @property {boolean} supersede
 * @property {(result: ProcessScanResult) => void} resolve
 * @property {(err: Error) => void} reject
 * @property {(() => void) | null} abortCleanup
 *
 * @typedef {Object} PendingClearEntry
 * @property {'clearCache'} kind
 * @property {number} requestId
 * @property {() => void} resolve
 * @property {(err: Error) => void} reject
 *
 * @typedef {PendingProcessEntry | PendingClearEntry} PendingEntry
 */

/**
 * Create a standard AbortError instance.
 * @param {string} message
 * @returns {Error}
 */
function createAbortError(message) {
  const err = new Error(message || 'Aborted');
  err.name = 'AbortError';
  return err;
}

/**
 * Create a RadarWorkerBridge instance.
 * @param {WorkerBridgeOptions} [options]
 * @returns {RadarWorkerBridge}
 */
export function createRadarWorkerBridge(options = {}) {
  const maxVolumes = options.maxVolumes;
  const maxSweeps = options.maxSweeps;

  /** @type {Map<number, PendingEntry>} */
  const pending = new Map();

  let nextRequestId = 0;
  let destroyed = false;
  /** @type {'worker' | 'fallback'} */
  let mode = 'fallback';
  /** @type {Worker | null} */
  let worker = null;
  /** @type {RadarPipeline | null} */
  let fallbackPipeline = null;

  /**
   * Lazily instantiate in-process fallback pipeline.
   * @returns {RadarPipeline}
   */
  function getFallbackPipeline() {
    if (!fallbackPipeline) {
      fallbackPipeline = createRadarPipeline({ maxVolumes, maxSweeps });
    }
    return fallbackPipeline;
  }

  /**
   * Clean up a pending entry's AbortSignal listener if registered.
   * @param {PendingEntry} entry
   */
  function cleanupEntry(entry) {
    if (entry.kind === 'process' && entry.abortCleanup) {
      entry.abortCleanup();
      entry.abortCleanup = null;
    }
  }

  /**
   * Detach listeners and terminate active Worker instance.
   */
  function disposeWorker() {
    if (!worker) return;
    worker.removeEventListener('message', handleWorkerMessage);
    worker.removeEventListener('error', handleWorkerError);
    try {
      worker.terminate();
    } catch {
      // Ignore already-terminated worker
    }
    worker = null;
  }

  /**
   * Switch from Worker mode to in-process fallback and replay any still-pending requests.
   */
  function switchToFallbackAndReplay() {
    if (destroyed || mode === 'fallback') return;
    disposeWorker();
    mode = 'fallback';

    const pipeline = getFallbackPipeline();
    const entries = Array.from(pending.values());

    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      if (!pending.has(entry.requestId)) continue;

      if (entry.kind === 'clearCache') {
        pending.delete(entry.requestId);
        pipeline.clearCache();
        entry.resolve();
        continue;
      }

      if (entry.params.signal?.aborted) {
        pending.delete(entry.requestId);
        cleanupEntry(entry);
        entry.reject(createAbortError('Aborted'));
        continue;
      }

      Promise.resolve().then(() => {
        if (destroyed || !pending.has(entry.requestId)) return;
        if (entry.params.signal?.aborted) {
          pending.delete(entry.requestId);
          cleanupEntry(entry);
          entry.reject(createAbortError('Aborted'));
          return;
        }
        pending.delete(entry.requestId);
        cleanupEntry(entry);
        try {
          const result = pipeline.processScanBytes(entry.params);
          entry.resolve(result);
        } catch (err) {
          entry.reject(err instanceof Error ? err : new Error(String(err)));
        }
      });
    }
  }

  /**
   * @param {MessageEvent<any>} event
   */
  function handleWorkerMessage(event) {
    const msg = event.data;
    if (!msg || typeof msg !== 'object' || typeof msg.requestId !== 'number') {
      return;
    }

    const entry = pending.get(msg.requestId);
    if (!entry) {
      // Stale/cancelled request response — silently discard
      return;
    }

    pending.delete(msg.requestId);
    cleanupEntry(entry);

    if (msg.type === 'error') {
      const errInfo = msg.error ?? {};
      const err = new Error(errInfo.message || 'Radar worker processing error');
      err.name = errInfo.name || 'Error';
      if (typeof errInfo.stack === 'string') {
        err.stack = errInfo.stack;
      }
      entry.reject(err);
      return;
    }

    if (entry.kind === 'clearCache' && msg.type === 'cacheCleared') {
      entry.resolve();
      return;
    }

    if (entry.kind === 'process' && msg.type === 'result') {
      entry.resolve(msg.result);
    }
  }

  function handleWorkerError() {
    switchToFallbackAndReplay();
  }

  // Initialize Worker if allowed and supported
  const shouldUseWorker = options.createWorker
    ? true
    : (options.useWorker ?? typeof Worker !== 'undefined');

  if (shouldUseWorker) {
    try {
      const workerUrl =
        options.workerUrl ?? new URL('../workers/radar.worker.js', import.meta.url);
      worker = options.createWorker
        ? options.createWorker()
        : new Worker(workerUrl, { type: 'module' });
      worker.addEventListener('message', handleWorkerMessage);
      worker.addEventListener('error', handleWorkerError);
      mode = 'worker';
    } catch {
      disposeWorker();
      mode = 'fallback';
    }
  }

  /**
   * Cancel all currently in-flight requests with AbortError.
   * @param {string} [reason='Cancelled']
   */
  function cancelPending(reason = 'Cancelled') {
    const entries = Array.from(pending.values());
    pending.clear();
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i];
      cleanupEntry(entry);
      entry.reject(createAbortError(reason));
    }
  }

  /**
   * Cancel only previous superseded requests (used when `supersede: true`).
   */
  function cancelSuperseded() {
    for (const [reqId, entry] of pending.entries()) {
      if (entry.kind === 'process' && entry.supersede) {
        pending.delete(reqId);
        cleanupEntry(entry);
        entry.reject(createAbortError('Superseded by newer radar request'));
      }
    }
  }

  /**
   * Decode and rasterize a Level 2 scan buffer via the Web Worker or fallback pipeline.
   * @param {BridgeProcessScanParams} params
   * @returns {Promise<ProcessScanResult>}
   */
  function processScan(params) {
    if (destroyed) {
      return Promise.reject(createAbortError('Radar worker bridge is destroyed'));
    }
    if (params.signal?.aborted) {
      return Promise.reject(createAbortError('Aborted'));
    }

    if (params.supersede) {
      cancelSuperseded();
    }

    const requestId = ++nextRequestId;

    return new Promise((resolve, reject) => {
      /** @type {PendingProcessEntry} */
      const entry = {
        kind: 'process',
        requestId,
        params,
        supersede: Boolean(params.supersede),
        resolve,
        reject,
        abortCleanup: null
      };

      if (params.signal) {
        const signal = params.signal;
        const onAbort = () => {
          if (!pending.has(requestId)) return;
          pending.delete(requestId);
          cleanupEntry(entry);
          reject(createAbortError('Aborted'));
        };
        signal.addEventListener('abort', onAbort, { once: true });
        entry.abortCleanup = () => {
          signal.removeEventListener('abort', onAbort);
        };
      }

      pending.set(requestId, entry);

      if (mode === 'fallback' || !worker) {
        Promise.resolve().then(() => {
          if (destroyed || !pending.has(requestId)) return;
          if (params.signal?.aborted) {
            pending.delete(requestId);
            cleanupEntry(entry);
            reject(createAbortError('Aborted'));
            return;
          }
          pending.delete(requestId);
          cleanupEntry(entry);
          try {
            const result = getFallbackPipeline().processScanBytes(params);
            resolve(result);
          } catch (err) {
            reject(err instanceof Error ? err : new Error(String(err)));
          }
        });
        return;
      }

      try {
        // Clone input slice so caller's retained Uint8Array (for Range continuation) is never detached
        const transferCopy = params.bytes.slice();
        /** @type {Transferable[]} */
        const transfer =
          transferCopy.buffer instanceof ArrayBuffer ? [transferCopy.buffer] : [];

        worker.postMessage(
          {
            type: 'process',
            requestId,
            volumeKey: params.volumeKey,
            buffer: transferCopy.buffer,
            byteOffset: 0,
            byteLength: transferCopy.byteLength,
            icao: params.icao,
            siteLat: params.siteLat,
            siteLon: params.siteLon,
            product: params.product,
            elevationNumber: params.elevationNumber,
            targetElevationAngle: params.targetElevationAngle,
            showClearAir: params.showClearAir,
            size: params.size
          },
          transfer
        );
      } catch {
        // Worker postMessage threw (e.g., terminated externally); fall back transparently
        switchToFallbackAndReplay();
      }
    });
  }

  /**
   * Clear Worker and fallback LRU caches.
   * @returns {Promise<void>}
   */
  function clearCache() {
    if (destroyed) {
      return Promise.resolve();
    }
    const activeWorker = worker;
    if (mode === 'fallback' || !activeWorker) {
      fallbackPipeline?.clearCache();
      return Promise.resolve();
    }

    const requestId = ++nextRequestId;
    return new Promise((resolve, reject) => {
      /** @type {PendingClearEntry} */
      const entry = {
        kind: 'clearCache',
        requestId,
        resolve,
        reject
      };
      pending.set(requestId, entry);
      try {
        activeWorker.postMessage({ type: 'clearCache', requestId });
      } catch {
        switchToFallbackAndReplay();
      }
    });
  }

  /**
   * @returns {boolean}
   */
  function isUsingWorker() {
    return !destroyed && mode === 'worker' && worker !== null;
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;
    cancelPending('Radar worker bridge destroyed');
    disposeWorker();
    fallbackPipeline?.clearCache();
    fallbackPipeline = null;
  }

  return {
    processScan,
    cancelPending,
    clearCache,
    isUsingWorker,
    destroy,
    terminate: destroy
  };
}
