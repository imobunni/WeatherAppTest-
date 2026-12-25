import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decompress } from '../../vendor/bzip2/bzip2.esm.js';
import { createRadarPipeline, processScanBytes } from '../../src/radar/pipeline.js';
import { createRadarWorkerBridge } from '../../src/radar/workerBridge.js';
import { PREFS_STORAGE_KEY } from '../../src/state/store.js';
import { createApp, isEditableTarget } from '../../src/main.js';

const require = createRequire(import.meta.url);
require('../../vendor/leaflet/leaflet.js');
const RealLeaflet = /** @type {any} */ (window).L;

/**
 * Compress bytes with Python's stdlib bz2 to create real BZh9 Archive II LDM blocks.
 * @param {Uint8Array} bytes
 * @returns {Uint8Array}
 */
function compressBzip2(bytes) {
  const out = execFileSync(
    'python3',
    ['-c', 'import bz2, sys; sys.stdout.buffer.write(bz2.compress(sys.stdin.buffer.read()))'],
    { input: bytes, maxBuffer: 16 * 1024 * 1024 }
  );
  return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
}

/**
 * @param {Uint8Array} buf
 * @param {number} offset
 * @param {string} str
 */
function writeAscii(buf, offset, str) {
  for (let i = 0; i < str.length; i++) {
    buf[offset + i] = str.charCodeAt(i) & 0xff;
  }
}

/**
 * @param {{ icao?: string, mjd?: number, msOfDay?: number }} [opts]
 * @returns {Uint8Array}
 */
function buildVolumeHeader(opts = {}) {
  const buf = new Uint8Array(24);
  const view = new DataView(buf.buffer);
  writeAscii(buf, 0, 'AR2V0006.');
  writeAscii(buf, 9, '668');
  view.setUint32(12, opts.mjd ?? 20812, false);
  view.setUint32(16, opts.msOfDay ?? 21_262_370, false);
  writeAscii(buf, 20, opts.icao ?? 'KTLX');
  return buf;
}

/**
 * Build a Message Type 31 radial frame matching the 2026 Archive II spec.
 * @param {{
 *   icao?: string,
 *   azNum: number,
 *   azDeg: number,
 *   radStatus?: number,
 *   elNum: number,
 *   elDeg: number,
 *   siteLat?: number,
 *   siteLon?: number,
 *   vcp?: number,
 *   moments: Array<{
 *     tag: string,
 *     wordSize: 8 | 16,
 *     scale: number,
 *     offset: number,
 *     firstGateM?: number,
 *     gateIntervalM?: number,
 *     gates: number[]
 *   }>
 * }} spec
 * @returns {Uint8Array}
 */
function buildMsg31(spec) {
  const ptr0 = 72;
  const rvolSize = 52;
  const relvSize = 12;
  const rradSize = 28;

  let payloadLen = ptr0 + rvolSize + relvSize + rradSize;
  const momentOffsets = [];
  for (const m of spec.moments) {
    momentOffsets.push(payloadLen);
    const bytesPerGate = m.wordSize === 16 ? 2 : 1;
    payloadLen += 28 + m.gates.length * bytesPerGate;
  }
  if (payloadLen % 2 !== 0) payloadLen += 1;

  const totalLen = 28 + payloadLen;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);

  // Message header (offset 12..27)
  view.setUint16(12, (16 + payloadLen) / 2, false);
  buf[14] = 8;
  buf[15] = 31;

  const base = 28;
  writeAscii(buf, base, spec.icao ?? 'KTLX');
  view.setUint32(base + 4, 21_262_370, false);
  view.setUint16(base + 8, 20812, false);
  view.setUint16(base + 10, spec.azNum, false);
  view.setFloat32(base + 12, spec.azDeg, false);
  buf[base + 20] = 1;
  buf[base + 21] = spec.radStatus ?? 1;
  buf[base + 22] = spec.elNum;
  buf[base + 23] = 0;
  view.setFloat32(base + 24, spec.elDeg, false);

  const dataBlockCount = 3 + spec.moments.length;
  view.setUint16(base + 30, dataBlockCount, false);

  const ptrTable = [ptr0, ptr0 + rvolSize, ptr0 + rvolSize + relvSize, ...momentOffsets];
  for (let i = 0; i < ptrTable.length && i < 10; i++) {
    view.setUint32(base + 32 + i * 4, ptrTable[i], false);
  }

  // RVOL
  const rvolPos = base + ptr0;
  writeAscii(buf, rvolPos, 'RVOL');
  view.setFloat32(rvolPos + 8, spec.siteLat ?? 35.3331, false);
  view.setFloat32(rvolPos + 12, spec.siteLon ?? -97.2778, false);
  view.setUint16(rvolPos + 40, spec.vcp ?? 215, false);

  // RELV
  const relvPos = base + ptr0 + rvolSize;
  writeAscii(buf, relvPos, 'RELV');

  // RRAD
  const rradPos = base + ptr0 + rvolSize + relvSize;
  writeAscii(buf, rradPos, 'RRAD');
  view.setUint16(rradPos + 16, 150, false);
  view.setUint16(rradPos + 18, 3200, false);

  // Moment blocks
  for (let i = 0; i < spec.moments.length; i++) {
    const m = spec.moments[i];
    const mPos = base + momentOffsets[i];
    writeAscii(buf, mPos, 'D');
    writeAscii(buf, mPos + 1, m.tag.padEnd(3, ' ').slice(0, 3));
    view.setUint16(mPos + 8, m.gates.length, false);
    view.setUint16(mPos + 10, m.firstGateM ?? 2125, false);
    view.setUint16(mPos + 12, m.gateIntervalM ?? 250, false);
    buf[mPos + 18] = 1;
    buf[mPos + 19] = m.wordSize;
    view.setFloat32(mPos + 20, m.scale, false);
    view.setFloat32(mPos + 24, m.offset, false);

    const dataStart = mPos + 28;
    for (let g = 0; g < m.gates.length; g++) {
      if (m.wordSize === 16) {
        view.setUint16(dataStart + g * 2, m.gates[g], false);
      } else {
        buf[dataStart + g] = m.gates[g] & 0xff;
      }
    }
  }

  return buf;
}

/**
 * @param {Uint8Array[]} frames
 * @returns {Uint8Array}
 */
function concatFrames(frames) {
  let total = 0;
  for (const f of frames) total += f.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const f of frames) {
    out.set(f, pos);
    pos += f.length;
  }
  return out;
}

/**
 * @param {Uint8Array} rawPayload
 * @param {boolean} isLast
 * @returns {Uint8Array}
 */
function buildLdmBlock(rawPayload, isLast) {
  const compressed = compressBzip2(rawPayload);
  const block = new Uint8Array(4 + compressed.length);
  const view = new DataView(block.buffer);
  view.setInt32(0, isLast ? -compressed.length : compressed.length, false);
  block.set(compressed, 4);
  return block;
}

/**
 * @param {number} vcp
 * @returns {Uint8Array}
 */
function buildLegacyMetaMsg5(vcp) {
  const msg = new Uint8Array(2432);
  const view = new DataView(msg.buffer);
  view.setUint16(12, 68, false);
  msg[14] = 8;
  msg[15] = 5;
  view.setUint16(30, vcp, false);
  return msg;
}

/**
 * Build a multi-block synthetic Archive II volume with:
 * - Block 0: Legacy metadata (Msg 5, VCP 215)
 * - Block 1: El#1 CS cut (0.50°) with REF, RHO, 16-bit ZDR
 * - Block 2: El#2 CD/WO cut (0.50°) with VEL (split-cut partner!)
 * - Block 3 (final): El#3 (1.45°) with REF only
 * @param {string} [icao='KTLX']
 */
function buildSyntheticSplitCutVolume(icao = 'KTLX') {
  const header = buildVolumeHeader({ icao });
  const gates20 = new Array(20).fill(140);
  const zdrGates = new Array(20).fill(546);
  const velGates = new Array(20).fill(150);
  const rhoGates = new Array(20).fill(290);

  /** @type {Uint8Array[]} */
  const el1Frames = [];
  /** @type {Uint8Array[]} */
  const el2Frames = [];
  /** @type {Uint8Array[]} */
  const el3Frames = [];

  for (let i = 0; i < 12; i++) {
    const azDeg = i * 30;
    const isStart = i === 0;
    const isEnd = i === 11;
    el1Frames.push(
      buildMsg31({
        icao,
        azNum: i + 1,
        azDeg,
        radStatus: isStart ? 3 : isEnd ? 2 : 1,
        elNum: 1,
        elDeg: 0.5,
        moments: [
          { tag: 'REF', wordSize: 8, scale: 2, offset: 66, gates: gates20 },
          { tag: 'RHO', wordSize: 8, scale: 300, offset: -60, gates: rhoGates },
          { tag: 'ZDR', wordSize: 16, scale: 32, offset: 418, gates: zdrGates }
        ]
      })
    );
    el2Frames.push(
      buildMsg31({
        icao,
        azNum: i + 1,
        azDeg,
        radStatus: isStart ? 0 : isEnd ? 2 : 1,
        elNum: 2,
        elDeg: 0.5,
        moments: [{ tag: 'VEL', wordSize: 8, scale: 2, offset: 129, gates: velGates }]
      })
    );
    el3Frames.push(
      buildMsg31({
        icao,
        azNum: i + 1,
        azDeg,
        radStatus: isStart ? 0 : isEnd ? 4 : 1,
        elNum: 3,
        elDeg: 1.45,
        moments: [{ tag: 'REF', wordSize: 8, scale: 2, offset: 66, gates: gates20 }]
      })
    );
  }

  const block0 = buildLdmBlock(buildLegacyMetaMsg5(215), false);
  const block1 = buildLdmBlock(concatFrames(el1Frames), false);
  const block2 = buildLdmBlock(concatFrames(el2Frames), false);
  const block3 = buildLdmBlock(concatFrames(el3Frames), true);

  const fullBytes = concatFrames([header, block0, block1, block2, block3]);
  return {
    fullBytes,
    prefixThroughBlock1: fullBytes.subarray(0, header.length + block0.length + block1.length + 10)
  };
}

describe('src/radar/pipeline.js', () => {
  const synth = buildSyntheticSplitCutVolume('KTLX');

  it('decodes split-cut REF (El#1), 16-bit ZDR (El#1), RHO (El#1), and VEL (El#2 -> resolvedElevationNumber 1)', () => {
    const pipeline = createRadarPipeline();

    const refRes = pipeline.processScanBytes({
      volumeKey: '2026/12/24/KTLX/KTLX20261224_120000_V06',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 64
    });

    expect(refRes.needsMoreBytes).toBe(false);
    expect(refRes.vcp).toBe(215);
    expect(refRes.resolvedElevationNumber).toBe(1);
    expect(refRes.sweep).not.toBeNull();
    expect(refRes.sweep?.elevationNumber).toBe(1);
    expect(refRes.sweep?.rgba).toBeInstanceOf(Uint8ClampedArray);
    expect(refRes.sweep?.rgba.length).toBe(64 * 64 * 4);
    expect(refRes.sweep?.rgba.some((v) => v > 0)).toBe(true);
    expect(refRes.availableProducts).toEqual(['REF', 'VEL', 'RHO', 'ZDR']);
    expect(refRes.availableElevations.length).toBe(2); // El#1+El#2 collapsed + El#3

    const velRes = pipeline.processScanBytes({
      volumeKey: '2026/12/24/KTLX/KTLX20261224_120000_V06',
      bytes: synth.fullBytes,
      product: 'VEL',
      elevationNumber: 1,
      size: 64
    });
    expect(velRes.sweep?.elevationNumber).toBe(2);
    expect(velRes.resolvedElevationNumber).toBe(1);
    expect(velRes.sweep?.rgba.some((v) => v > 0)).toBe(true);

    const zdrRes = pipeline.processScanBytes({
      volumeKey: '2026/12/24/KTLX/KTLX20261224_120000_V06',
      bytes: synth.fullBytes,
      product: 'ZDR',
      elevationNumber: 1,
      size: 64
    });
    expect(zdrRes.sweep?.product).toBe('ZDR');
    expect(zdrRes.sweep?.rgba.some((v) => v > 0)).toBe(true);

    // Fallback when REF-only elevationNumber=3 is active and user switches to VEL
    const fallbackVel = pipeline.processScanBytes({
      volumeKey: '2026/12/24/KTLX/KTLX20261224_120000_V06',
      bytes: synth.fullBytes,
      product: 'VEL',
      elevationNumber: 3,
      size: 64
    });
    expect(fallbackVel.sweep).not.toBeNull();
    expect(fallbackVel.sweep?.elevationNumber).toBe(2);
    expect(fallbackVel.resolvedElevationNumber).toBe(1);
  });

  it('preserves per-block BZh9 decompression cache across product/Clear-Air changes and continuation appends', () => {
    let decompressCount = 0;
    const pipeline = createRadarPipeline({
      decompressBlock: (blockBytes) => {
        decompressCount += 1;
        return decompress(blockBytes, false);
      }
    });

    const key = '2026/12/24/KTLX/KTLX20261224_120500_V06';

    // Step 1: Partial prefix covering Block 1 + truncated Block 2
    const partial = pipeline.processScanBytes({
      volumeKey: key,
      bytes: synth.prefixThroughBlock1,
      product: 'VEL',
      size: 64
    });
    expect(partial.needsMoreBytes).toBe(true);
    expect(partial.sweep).toBeNull();
    expect(decompressCount).toBe(1); // Only Block 1 decompressed

    // Step 2: Continuation append with full buffer — Block 1 MUST NOT be re-decompressed!
    const fullVel = pipeline.processScanBytes({
      volumeKey: key,
      bytes: synth.fullBytes,
      product: 'VEL',
      size: 64
    });
    expect(fullVel.needsMoreBytes).toBe(false);
    expect(fullVel.sweep).not.toBeNull();
    expect(decompressCount).toBe(3); // Block 2 & Block 3 only (+2)

    // Step 3: Product switch REF + Clear-Air toggle -> 0 additional bzip2 decompressions!
    const refDefault = pipeline.processScanBytes({
      volumeKey: key,
      bytes: synth.fullBytes,
      product: 'REF',
      showClearAir: false,
      size: 64
    });
    expect(refDefault.cacheHit).toBe(false);
    expect(decompressCount).toBe(3);

    const refClearAir = pipeline.processScanBytes({
      volumeKey: key,
      bytes: synth.fullBytes,
      product: 'REF',
      showClearAir: true,
      size: 64
    });
    expect(refClearAir.cacheHit).toBe(false);
    expect(decompressCount).toBe(3);

    // Step 4: Sweep cache hit
    const hit = pipeline.processScanBytes({
      volumeKey: key,
      bytes: synth.fullBytes,
      product: 'REF',
      showClearAir: true,
      size: 64
    });
    expect(hit.cacheHit).toBe(true);
    expect(pipeline.getStats().sweepHits).toBe(1);
    expect(decompressCount).toBe(3);
  });

  it('enforces 8-volume LRU eviction and exports convenience processScanBytes', () => {
    const pipeline = createRadarPipeline({ maxVolumes: 8, maxSweeps: 24 });
    for (let i = 1; i <= 8; i++) {
      pipeline.processScanBytes({
        volumeKey: `vol-${i}`,
        bytes: synth.fullBytes,
        product: 'REF',
        size: 32
      });
    }
    expect(pipeline.hasVolume('vol-1')).toBe(true);
    expect(pipeline.getStats().volumeCount).toBe(8);

    // Touch vol-1 so vol-2 becomes oldest
    pipeline.processScanBytes({
      volumeKey: 'vol-1',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });

    // Add 9th volume -> evicts vol-2, retains vol-1
    pipeline.processScanBytes({
      volumeKey: 'vol-9',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });

    expect(pipeline.getStats().volumeCount).toBe(8);
    expect(pipeline.hasVolume('vol-1')).toBe(true);
    expect(pipeline.hasVolume('vol-2')).toBe(false);
    expect(pipeline.hasVolume('vol-9')).toBe(true);

    const direct = processScanBytes({
      volumeKey: 'shared-vol',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });
    expect(direct.sweep?.icao).toBe('KTLX');
  });

  it('does not poison volumeCache or evict valid cached volumes when decodeVolumeSweep throws on corrupt bytes', () => {
    const pipeline = createRadarPipeline({ maxVolumes: 1, maxSweeps: 4 });
    pipeline.processScanBytes({
      volumeKey: 'GOOD',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });
    expect(pipeline.hasVolume('GOOD')).toBe(true);

    expect(() =>
      pipeline.processScanBytes({
        volumeKey: 'CORRUPT',
        bytes: new Uint8Array(10),
        product: 'REF',
        size: 32
      })
    ).toThrow(/Invalid Archive II/);

    expect(pipeline.hasVolume('GOOD')).toBe(true);
    expect(pipeline.hasVolume('CORRUPT')).toBe(false);
    expect(pipeline.getStats().volumeCount).toBe(1);
  });
});

describe('src/radar/workerBridge.js', () => {
  const synth = buildSyntheticSplitCutVolume('KTLX');

  it('falls back transparently to in-process pipeline when Worker is unavailable and handles AbortSignal/destroy', async () => {
    const bridge = createRadarWorkerBridge({ useWorker: false });
    expect(bridge.isUsingWorker()).toBe(false);

    const res = await bridge.processScan({
      volumeKey: 'fallback-1',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });
    expect(res.sweep?.icao).toBe('KTLX');
    expect(res.sweep?.rgba.length).toBe(32 * 32 * 4);

    // Pre-aborted signal rejects immediately
    const ac = new AbortController();
    ac.abort();
    await expect(
      bridge.processScan({
        volumeKey: 'fallback-2',
        bytes: synth.fullBytes,
        signal: ac.signal,
        size: 32
      })
    ).rejects.toMatchObject({ name: 'AbortError' });

    bridge.destroy();
    bridge.terminate(); // idempotent
    await expect(
      bridge.processScan({
        volumeKey: 'after-destroy',
        bytes: synth.fullBytes,
        size: 32
      })
    ).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('clones input Transferables without detaching caller buffers and cancels stale/superseded requestIds', async () => {
    /** @type {Array<{ msg: any, transfer: Transferable[] }>} */
    const posted = [];
    /** @type {Set<(e: any) => void>} */
    const msgListeners = new Set();
    /** @type {Set<(e: any) => void>} */
    const errListeners = new Set();
    let terminated = false;

    const mockWorker = /** @type {any} */ ({
      addEventListener(type, fn) {
        if (type === 'message') msgListeners.add(fn);
        if (type === 'error') errListeners.add(fn);
      },
      removeEventListener(type, fn) {
        if (type === 'message') msgListeners.delete(fn);
        if (type === 'error') errListeners.delete(fn);
      },
      postMessage(msg, transfer = []) {
        posted.push({ msg, transfer });
      },
      terminate() {
        terminated = true;
      }
    });

    const bridge = createRadarWorkerBridge({
      createWorker: () => mockWorker
    });
    expect(bridge.isUsingWorker()).toBe(true);

    const callerBytes = synth.prefixThroughBlock1.slice();
    const p1 = bridge.processScan({
      volumeKey: 'k1',
      bytes: callerBytes,
      product: 'REF',
      supersede: true,
      size: 32
    });
    // Caller's buffer was NOT detached!
    expect(callerBytes.byteLength).toBe(synth.prefixThroughBlock1.byteLength);
    expect(posted[0].transfer.length).toBe(1);
    expect(posted[0].transfer[0]).not.toBe(callerBytes.buffer);

    // Background non-superseded frame prefetch should survive supersede: true
    const pBg = bridge.processScan({
      volumeKey: 'k-bg',
      bytes: callerBytes,
      product: 'REF',
      supersede: false,
      size: 32
    });

    // Request #2 with supersede: true cancels #1 but NOT #bg
    const p2 = bridge.processScan({
      volumeKey: 'k2',
      bytes: callerBytes,
      product: 'VEL',
      supersede: true,
      size: 32
    });

    await expect(p1).rejects.toMatchObject({ name: 'AbortError' });

    // Stale response for requestId 1 is silently ignored; requestId 3 resolves p2; requestId 2 resolves pBg
    for (const fn of msgListeners) {
      fn({ data: { type: 'result', requestId: posted[0].msg.requestId, result: { stale: true } } });
      fn({ data: { type: 'result', requestId: posted[2].msg.requestId, result: { volumeKey: 'k2', sweep: null } } });
      fn({ data: { type: 'result', requestId: posted[1].msg.requestId, result: { volumeKey: 'k-bg', sweep: null } } });
    }

    await expect(p2).resolves.toMatchObject({ volumeKey: 'k2' });
    await expect(pBg).resolves.toMatchObject({ volumeKey: 'k-bg' });

    // Worker serialized error response
    const pErr = bridge.processScan({
      volumeKey: 'k-err',
      bytes: callerBytes,
      size: 32
    });
    for (const fn of msgListeners) {
      fn({
        data: {
          type: 'error',
          requestId: posted[3].msg.requestId,
          error: { name: 'DecodeError', message: 'Corrupt LDM header' }
        }
      });
    }
    await expect(pErr).rejects.toMatchObject({
      name: 'DecodeError',
      message: 'Corrupt LDM header'
    });

    // Fatal worker error triggers seamless fallback & replays pending request
    const pFallback = bridge.processScan({
      volumeKey: 'k-replay',
      bytes: synth.fullBytes,
      product: 'REF',
      size: 32
    });
    for (const fn of errListeners) {
      fn(new Error('Worker crashed'));
    }
    expect(terminated).toBe(true);
    expect(bridge.isUsingWorker()).toBe(false);
    const replayRes = await pFallback;
    expect(replayRes.sweep?.icao).toBe('KTLX');

    bridge.destroy();
  });
});

describe('src/main.js app integration & keyboard shortcuts', () => {
  beforeEach(() => {
    document.body.innerHTML = `
      <a class="skip-link" href="#main-content">Skip</a>
      <div id="app-shell" class="app-shell">
        <header id="app-header" class="top-bar"></header>
        <div id="global-banners" class="global-banners"></div>
        <main id="main-content" class="observatory-main">
          <section class="map-stage">
            <div id="radar-map-container" class="radar-map-container" data-testid="radar-map-container">
              <div id="radar-map-canvas" class="radar-map-canvas" style="width: 800px; height: 600px;"></div>
              <div id="radar-overlay-host" class="radar-overlay-host"></div>
            </div>
          </section>
          <aside id="weather-panel" class="weather-column"></aside>
        </main>
      </div>
    `;
    const canvas = /** @type {HTMLElement} */ (document.getElementById('radar-map-canvas'));
    Object.defineProperties(canvas, {
      clientWidth: { value: 800, configurable: true },
      clientHeight: { value: 600, configurable: true }
    });
    window.localStorage.clear();
    window.location.hash = '';
  });

  afterEach(() => {
    document.body.innerHTML = '';
    vi.restoreAllMocks();
  });

  it('guards editable elements in isEditableTarget', () => {
    const input = document.createElement('input');
    const select = document.createElement('select');
    const textarea = document.createElement('textarea');
    const div = document.createElement('div');
    const editable = document.createElement('div');
    editable.isContentEditable = true;

    expect(isEditableTarget(input)).toBe(true);
    expect(isEditableTarget(select)).toBe(true);
    expect(isEditableTarget(textarea)).toBe(true);
    expect(isEditableTarget(editable)).toBe(true);
    expect(isEditableTarget(div)).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });

  it('wires Open-Meteo, adaptive NEXRAD worker loop, bidirectional sync, prefs, hash & shortcuts', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      },
      {
        id: 'KAMX',
        name: 'Miami',
        state: 'FL',
        county: 'Miami-Dade',
        lat: 25.6111,
        lon: -80.4128,
        elevM: 4,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];

    const fakeForecast = {
      latitude: 35.4676,
      longitude: -97.5164,
      elevation: 365,
      timezone: 'America/Chicago',
      utcOffsetSeconds: -21600,
      pressureTrend3h: { deltaHpa: 1.2, direction: /** @type {const} */ ('rising') },
      fetchedAtMs: Date.now(),
      current: {
        time: '2026-12-24T12:00',
        interval: 900,
        temperatureC: 18,
        relativeHumidity: 52,
        apparentTemperatureC: 18,
        isDay: true,
        precipitationMm: 0,
        rainMm: 0,
        showersMm: 0,
        snowfallCm: 0,
        weatherCode: 1,
        cloudCover: 20,
        pressureMslHpa: 1018,
        surfacePressureHpa: 974,
        windSpeedKmh: 16,
        windDirectionDeg: 180,
        windGustsKmh: 24,
        dewPointC: 8,
        visibilityM: 16090,
        uvIndex: 4,
        precipitationProbability: 10
      },
      hourly: {
        time: ['2026-12-24T12:00', '2026-12-24T13:00'],
        temperatureC: [18, 19],
        apparentTemperatureC: [18, 19],
        relativeHumidity: [52, 50],
        dewPointC: [8, 8],
        precipitationProbability: [10, 15],
        precipitationMm: [0, 0],
        weatherCode: [1, 2],
        windSpeedKmh: [16, 18],
        windDirectionDeg: [180, 190],
        windGustsKmh: [24, 26],
        visibilityM: [16090, 16090],
        uvIndex: [4, 5],
        cloudCover: [20, 30],
        pressureMslHpa: [1018, 1019],
        isDay: [true, true]
      },
      daily: {
        time: ['2026-12-24'],
        weatherCode: [1],
        temperatureMaxC: [21],
        temperatureMinC: [9],
        apparentTemperatureMaxC: [21],
        apparentTemperatureMinC: [8],
        sunrise: ['2026-12-24T07:35'],
        sunset: ['2026-12-24T17:25'],
        daylightDurationS: [35400],
        uvIndexMax: [5],
        precipitationSumMm: [0],
        precipitationProbabilityMax: [10],
        windSpeedMaxKmh: [20],
        windGustsMaxKmh: [28],
        windDirectionDominantDeg: [180]
      }
    };

    const rangeFetchCalls = [];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const mockWorkerBridge = createRadarWorkerBridge({ useWorker: false });

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: mockWorkerBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => /** @type {any} */ (fakeForecast),
      fetchAirQualityFn: async () => {
        throw new Error('AQ temporarily offline');
      },
      listRecentScansFn: async (icao) => [
        {
          key: `2026/12/24/${icao}/${icao}20261224_115000_V06`,
          url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/${icao}/${icao}20261224_115000_V06`,
          icao,
          size: synth.fullBytes.byteLength,
          lastModifiedIso: '2026-12-24T11:51:00Z',
          scanTimeMs: Date.UTC(2026, 11, 24, 11, 50, 0)
        },
        {
          key: `2026/12/24/${icao}/${icao}20261224_120000_V06`,
          url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/${icao}/${icao}20261224_120000_V06`,
          icao,
          size: synth.fullBytes.byteLength,
          lastModifiedIso: '2026-12-24T12:01:00Z',
          scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
        }
      ],
      fetchScanRangeFn: async (scan, start, end) => {
        rangeFetchCalls.push([scan.key, start, end]);
        // Return partial prefix (< Block 1) on initial fetch so adaptive continuation triggers!
        if (start === 0) {
          return synth.fullBytes.subarray(0, 120);
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    await new Promise((r) => setTimeout(r, 40));

    // Weather forecast rendered despite fault-isolated AQ failure
    expect(document.querySelector('[data-testid="current-location-name"]')?.textContent).toContain(
      'Oklahoma City'
    );
    expect(document.querySelector('[data-testid="weather-error-banner"]')).toBeNull();
    expect(app.store.getState().airQualityError).toBe('AQ temporarily offline');

    // Adaptive continuation fetched chunk 0.. and then continuation starting at 120
    expect(
      rangeFetchCalls.some(([, start]) => start === 120)
    ).toBe(true);

    // Hash synced with site & units
    expect(window.location.hash).toContain('site=KTLX');

    // Keyboard shortcut 'u' toggles units and updates all 9 persisted prefs
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true }));
    expect(app.store.getState().units).toBe('metric');
    const saved = JSON.parse(window.localStorage.getItem(PREFS_STORAGE_KEY) || '{}');
    expect(Object.keys(saved).sort()).toEqual([
      'autoSync',
      'basemap',
      'clearAir',
      'favorites',
      'lastLocation',
      'opacity',
      'rangeRings',
      'theme',
      'units'
    ]);
    expect(saved.units).toBe('metric');

    // Keyboard shortcut 'f' toggles .is-map-fullscreen on #app-shell; 'Escape' exits
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', bubbles: true }));
    expect(document.getElementById('app-shell')?.classList.contains('is-map-fullscreen')).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(document.getElementById('app-shell')?.classList.contains('is-map-fullscreen')).toBe(false);

    // Typing 'u' inside search input must NOT toggle units
    const searchInput = /** @type {HTMLInputElement} */ (
      document.querySelector('[data-testid="location-search-input"]')
    );
    searchInput.dispatchEvent(new KeyboardEvent('keydown', { key: 'u', bubbles: true }));
    expect(app.store.getState().units).toBe('metric');

    // Bidirectional Radar -> City sync
    app.selectRadarSite('KAMX');
    expect(app.store.getState().radarSiteId).toBe('KAMX');
    expect(app.store.getState().location.name).toBe('Oklahoma City');
    app.syncWeatherToStation(/** @type {any} */ (stations[1]));
    expect(app.store.getState().location.name).toBe('Miami');
    expect(app.store.getState().radarSiteId).toBe('KAMX');

    app.destroy();
  });

  it('recovers from boot-time loadStations() failure on Retry click and mounts siteButtons', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    let failStations = true;

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: createRadarWorkerBridge({ useWorker: false }),
      loadStationsFn: async () => {
        if (failStations) {
          throw new Error('Failed to fetch stations');
        }
        return /** @type {any} */ (stations);
      },
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async (icao) => [
        {
          key: `2026/12/24/${icao}/${icao}20261224_120000_V06`,
          url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/${icao}/${icao}20261224_120000_V06`,
          icao,
          size: synth.fullBytes.byteLength,
          lastModifiedIso: '2026-12-24T12:01:00Z',
          scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
        }
      ],
      fetchScanRangeFn: async (scan, start, end) => synth.fullBytes.subarray(start, end + 1)
    });

    await app.stationsReady;
    expect(document.querySelector('[data-testid="radar-error-banner"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="radar-site-switcher-bar"]')).toBeNull();

    // Clear failure and click Retry on radar-error-banner
    failStations = false;
    const retryBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-error-banner"] button')
    );
    retryBtn.click();

    await new Promise((r) => setTimeout(r, 60));
    expect(document.querySelector('[data-testid="radar-site-switcher-bar"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="radar-error-banner"]')).toBeNull();
    expect(app.store.getState().radarError).toBeNull();

    app.destroy();
  });

  it('autoRefresh (preserveIfSameNewest) preserves cached loopResults and in-flight decodes when newest scan key is unchanged', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');

    /** @type {Array<() => void>} */
    const autoRefreshCallbacks = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(
      /** @type {any} */ ((fn, delay, ...args) => {
        if (delay === 5 * 60 * 1000 && typeof fn === 'function') {
          autoRefreshCallbacks.push(() => fn(...args));
          return /** @type {any} */ (999000 + autoRefreshCallbacks.length);
        }
        return realSetTimeout(fn, delay, ...args);
      })
    );

    const baseScans = [
      {
        key: '2026/12/24/KTLX/KTLX20261224_114000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_114000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:41:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 40, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_115000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_115000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:51:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 50, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_120000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_120000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:01:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
      }
    ];
    let currentScans = [...baseScans];
    let listCalls = 0;

    /** @type {() => void} */
    let resolveSlowFrame0 = () => {};
    let slowFrame0Aborted = false;
    let gateSlowFrame0 = true;

    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    let processCalls = 0;
    let cancelPendingCalls = 0;
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      cancelPending(reason) {
        cancelPendingCalls += 1;
        return baseBridge.cancelPending(reason);
      },
      async processScan(params) {
        processCalls += 1;
        const res = await baseBridge.processScan(params);
        const match = currentScans.find((s) => s.key === params.volumeKey);
        if (match && res.sweep) {
          res.sweep.scanTimeMs = match.scanTimeMs;
        }
        return res;
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => {
        listCalls += 1;
        return currentScans;
      },
      fetchScanRangeFn: async (scan, start, end, opts) => {
        if (gateSlowFrame0 && scan.key.includes('114000')) {
          await new Promise((resolve, reject) => {
            resolveSlowFrame0 = resolve;
            opts?.signal?.addEventListener('abort', () => {
              slowFrame0Aborted = true;
              const err = new Error('Aborted');
              err.name = 'AbortError';
              reject(err);
            });
          });
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    // Wait until frame 2 (newest) and frame 1 (prefetched) finish, while frame 0 prefetch is still in flight
    await vi.waitFor(() => {
      expect(processCalls).toBe(2);
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('12:00 UTC');
    });

    const cancelCountBeforeRefresh = cancelPendingCalls;
    expect(autoRefreshCallbacks.length).toBeGreaterThanOrEqual(1);

    // Fire 5-min autoRefresh while frame 0 prefetch is in-flight and newest scan key is unchanged
    autoRefreshCallbacks[0]();
    await vi.waitFor(() => {
      expect(listCalls).toBe(2);
    });
    await new Promise((r) => realSetTimeout(r, 20));

    expect(cancelPendingCalls).toBe(cancelCountBeforeRefresh);
    expect(slowFrame0Aborted).toBe(false);

    // Finish frame 0 prefetch -> now all 3 frames are cached
    gateSlowFrame0 = false;
    resolveSlowFrame0();
    await vi.waitFor(() => {
      expect(processCalls).toBe(3);
    });

    // Fire autoRefresh again with same newest scan key
    autoRefreshCallbacks[autoRefreshCallbacks.length - 1]();
    await vi.waitFor(() => {
      expect(listCalls).toBe(3);
    });
    await new Promise((r) => realSetTimeout(r, 20));
    expect(cancelPendingCalls).toBe(cancelCountBeforeRefresh);

    // Stepping back through cached frames must use zero extra worker decodes
    const prevBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-prev-frame-btn"]')
    );
    prevBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:50 UTC');
    });
    prevBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:40 UTC');
    });
    expect(processCalls).toBe(3);

    // When a genuinely new scan arrives, autoRefresh commits the update and decodes it
    currentScans = [
      ...baseScans.slice(1),
      {
        key: '2026/12/24/KTLX/KTLX20261224_121000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_121000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:11:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 10, 0)
      }
    ];
    autoRefreshCallbacks[autoRefreshCallbacks.length - 1]();
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('12:10 UTC');
    });
    expect(cancelPendingCalls).toBe(cancelCountBeforeRefresh + 1);
    expect(processCalls).toBeGreaterThan(3);

    app.destroy();
  });

  it('does not overwrite active frame when user steps during initial newest-scan decode', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const scans = [
      {
        key: '2026/12/24/KTLX/KTLX20261224_115000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_115000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:51:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 50, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_120000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_120000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:01:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
      }
    ];

    /** @type {() => void} */
    let resolveNewestFetch = () => {};
    let newestFetchStarted = false;

    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      async processScan(params) {
        const res = await baseBridge.processScan(params);
        const match = scans.find((s) => s.key === params.volumeKey);
        if (match && res.sweep) {
          res.sweep.scanTimeMs = match.scanTimeMs;
        }
        return res;
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => scans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key.includes('120000')) {
          newestFetchStarted = true;
          await new Promise((resolve) => {
            resolveNewestFetch = resolve;
          });
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    await vi.waitFor(() => {
      expect(newestFetchStarted).toBe(true);
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('2 / 2');
    });

    // User steps back to frame 0 (11:50 UTC) while initial newest scan (12:00 UTC) is still fetching/decoding
    const prevBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-prev-frame-btn"]')
    );
    prevBtn.click();

    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('1 / 2');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:50 UTC');
    });

    // Resolve the delayed initial newest-scan fetch and let it settle
    resolveNewestFetch();
    await new Promise((r) => setTimeout(r, 40));

    expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('1 / 2');
    expect(/** @type {HTMLInputElement} */ (document.querySelector('[data-testid="radar-frame-slider"]')).value).toBe('0');
    expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:50 UTC');

    app.destroy();
  });

  it('stops active playback cleanly when autoRefresh encounters a new-scan 503 error or empty scan list', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');

    /** @type {Array<() => void>} */
    const autoRefreshCallbacks = [];
    const realSetTimeout = globalThis.setTimeout;
    vi.spyOn(globalThis, 'setTimeout').mockImplementation(
      /** @type {any} */ ((fn, delay, ...args) => {
        if (delay === 5 * 60 * 1000 && typeof fn === 'function') {
          autoRefreshCallbacks.push(() => fn(...args));
          return /** @type {any} */ (888000 + autoRefreshCallbacks.length);
        }
        return realSetTimeout(fn, delay, ...args);
      })
    );

    const baseScans = [
      {
        key: '2026/12/24/KTLX/KTLX20261224_115000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_115000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:51:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 50, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_120000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_120000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:01:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
      }
    ];
    let activeScans = [...baseScans];
    let failingScanRangeAttempts = 0;

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: createRadarWorkerBridge({ useWorker: false }),
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => activeScans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key.includes('120500')) {
          failingScanRangeAttempts += 1;
          throw new Error('S3 503 on new scan');
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    const playBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-play-btn"]')
    );
    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('KTLX');
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('2 / 2');
      expect(playBtn.disabled).toBe(false);
    });
    playBtn.click();
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');

    // Case 1: autoRefresh receives a new scan whose S3 Range fetch fails with 503
    activeScans = [
      ...baseScans,
      {
        key: '2026/12/24/KTLX/KTLX20261224_120500_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_120500_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:06:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 5, 0)
      }
    ];
    autoRefreshCallbacks[autoRefreshCallbacks.length - 1]();

    await vi.waitFor(() => {
      expect(app.store.getState().radarError).toContain('S3 503 on new scan');
    });
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');
    expect(failingScanRangeAttempts).toBe(1);

    // Wait > 1.5x playback interval to verify playback timer stopped (no retries, no error clearing)
    await new Promise((r) => realSetTimeout(r, 1100));
    expect(failingScanRangeAttempts).toBe(1);
    expect(app.store.getState().radarError).toContain('S3 503 on new scan');
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');

    // Case 2: recover with valid scans, start playback, then autoRefresh receives [] empty scan list
    activeScans = [...baseScans];
    /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-refresh-btn"]')
    ).click();
    await vi.waitFor(() => {
      expect(app.store.getState().radarError).toBeNull();
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('2 / 2');
    });

    playBtn.click();
    expect(playBtn.getAttribute('aria-pressed')).toBe('true');

    activeScans = [];
    autoRefreshCallbacks[autoRefreshCallbacks.length - 1]();

    await vi.waitFor(() => {
      expect(app.store.getState().radarError).toContain('No recent Level 2 radar scans found');
    });
    const frameSlider = /** @type {HTMLInputElement} */ (
      document.querySelector('[data-testid="radar-frame-slider"]')
    );
    expect(frameSlider.disabled).toBe(true);
    expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('0 / 0');
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');
    playBtn.click();
    expect(playBtn.getAttribute('aria-pressed')).toBe('false');

    app.destroy();
  });

  it('caches newestIdx and completes prefetchRemainingFrames across null->resolved elevation transition during pending-load Prev scrub', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const scans = [
      {
        key: '2026/12/24/KTLX/KTLX20261224_114000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_114000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:41:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 40, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_115000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_115000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T11:51:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 50, 0)
      },
      {
        key: '2026/12/24/KTLX/KTLX20261224_120000_V06',
        url: 'https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_120000_V06',
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: '2026-12-24T12:01:00Z',
        scanTimeMs: Date.UTC(2026, 11, 24, 12, 0, 0)
      }
    ];

    /** @type {() => void} */
    let resolveNewestFetch = () => {};
    let newestFetchStarted = false;
    let processCalls = 0;

    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      async processScan(params) {
        processCalls += 1;
        const res = await baseBridge.processScan(params);
        const match = scans.find((s) => s.key === params.volumeKey);
        if (match && res.sweep) {
          res.sweep.scanTimeMs = match.scanTimeMs;
        }
        return res;
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => scans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key.includes('120000')) {
          newestFetchStarted = true;
          await new Promise((resolve) => {
            resolveNewestFetch = resolve;
          });
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    await vi.waitFor(() => {
      expect(newestFetchStarted).toBe(true);
      expect(app.store.getState().radarElevationNumber).toBeNull();
    });

    // User scrubs Prev to frame 1 (11:50 UTC) while newest (12:00 UTC) is pending; frame 1 resolves radarElevationNumber = 1
    const prevBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-prev-frame-btn"]')
    );
    const nextBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-next-frame-btn"]')
    );
    prevBtn.click();

    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('2 / 3');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:50 UTC');
      expect(app.store.getState().radarElevationNumber).toBe(1);
    });

    // Release delayed newest scan -> must cache newestIdx (frame 2) and prefetch frame 0 (total 3 process calls)
    resolveNewestFetch();
    await vi.waitFor(() => {
      expect(processCalls).toBe(3);
    });
    expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('2 / 3');
    expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:50 UTC');

    // Stepping Next to newestIdx and Prev to frame 0 must hit cache with zero extra Worker decodes
    nextBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('3 / 3');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('12:00 UTC');
    });
    prevBtn.click();
    prevBtn.click();
    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('1 / 3');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:40 UTC');
    });
    expect(processCalls).toBe(3);

    app.destroy();
  });

  it('prefetches historical radar frames with bounded concurrency (2..3 in-flight) and caches all frames', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const minutes = [10, 20, 30, 40, 50, 60];
    const scans = minutes.map((m, i) => {
      const hh = m === 60 ? '12' : '11';
      const mm = m === 60 ? '00' : String(m).padStart(2, '0');
      return {
        key: `2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: `2026-12-24T${hh}:${mm}:30Z`,
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 10 + i * 10, 0)
      };
    });

    let inFlightPrefetches = 0;
    let peakInFlightPrefetches = 0;
    /** @type {string[]} */
    const prefetchStartOrder = [];
    /** @type {Map<string, () => void>} */
    const deferredByKey = new Map();
    let processCalls = 0;

    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      async processScan(params) {
        processCalls += 1;
        const res = await baseBridge.processScan(params);
        const match = scans.find((s) => s.key === params.volumeKey);
        if (match && res.sweep) {
          res.sweep.scanTimeMs = match.scanTimeMs;
        }
        return res;
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => scans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key === scans[5].key) {
          return synth.fullBytes.subarray(start, end + 1);
        }
        prefetchStartOrder.push(scan.key);
        inFlightPrefetches += 1;
        peakInFlightPrefetches = Math.max(peakInFlightPrefetches, inFlightPrefetches);
        try {
          await new Promise((resolve) => {
            deferredByKey.set(scan.key, () => resolve(undefined));
          });
          return synth.fullBytes.subarray(start, end + 1);
        } finally {
          inFlightPrefetches -= 1;
        }
      }
    });

    await app.stationsReady;

    // Wait for initial batch of bounded concurrent prefetches (indices 4, 3, 2)
    await vi.waitFor(() => {
      expect(deferredByKey.size).toBe(3);
    });
    expect(peakInFlightPrefetches).toBeGreaterThanOrEqual(2);
    expect(peakInFlightPrefetches).toBeLessThanOrEqual(3);
    expect(prefetchStartOrder).toEqual([scans[4].key, scans[3].key, scans[2].key]);

    // Release frame 4 -> frame 1 should start while frames 3 and 2 remain in-flight
    deferredByKey.get(scans[4].key)?.();
    await vi.waitFor(() => {
      expect(deferredByKey.has(scans[1].key)).toBe(true);
    });
    expect(peakInFlightPrefetches).toBeLessThanOrEqual(3);

    // Release frame 3 -> frame 0 should start
    deferredByKey.get(scans[3].key)?.();
    await vi.waitFor(() => {
      expect(deferredByKey.has(scans[0].key)).toBe(true);
    });
    expect(peakInFlightPrefetches).toBeLessThanOrEqual(3);

    // Release remaining in-flight frames
    deferredByKey.get(scans[2].key)?.();
    deferredByKey.get(scans[1].key)?.();
    deferredByKey.get(scans[0].key)?.();

    await vi.waitFor(() => {
      expect(processCalls).toBe(6);
    });

    // Stepping backward through all 5 historical frames must hit cache with zero extra decodes
    const prevBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-prev-frame-btn"]')
    );
    for (let step = 0; step < 5; step++) {
      prevBtn.click();
    }
    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('1 / 6');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:10 UTC');
    });
    expect(processCalls).toBe(6);

    app.destroy();
  });

  it('cancels concurrent prefetches on site switch via activeLoadToken and AbortSignal', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      },
      {
        id: 'KAMX',
        name: 'Miami',
        state: 'FL',
        county: 'Miami-Dade',
        lat: 25.6111,
        lon: -80.4128,
        elevM: 4,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synthKtlx = buildSyntheticSplitCutVolume('KTLX');
    const synthKamx = buildSyntheticSplitCutVolume('KAMX');

    const makeScans = (/** @type {string} */ icao, /** @type {number} */ size) =>
      [10, 20, 30, 40, 50, 60].map((m, i) => {
        const hh = m === 60 ? '12' : '11';
        const mm = m === 60 ? '00' : String(m).padStart(2, '0');
        return {
          key: `2026/12/24/${icao}/${icao}20261224_${hh}${mm}00_V06`,
          url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/${icao}/${icao}20261224_${hh}${mm}00_V06`,
          icao,
          size,
          lastModifiedIso: `2026-12-24T${hh}:${mm}:30Z`,
          scanTimeMs: Date.UTC(2026, 11, 24, 11, 10 + i * 10, 0)
        };
      });

    const ktlxScans = makeScans('KTLX', synthKtlx.fullBytes.byteLength);
    const kamxScans = makeScans('KAMX', synthKamx.fullBytes.byteLength);

    /** @type {string[]} */
    const ktlxPrefetchRequested = [];
    /** @type {AbortSignal[]} */
    const ktlxPrefetchSignals = [];
    /** @type {Map<string, () => void>} */
    const ktlxDeferred = new Map();

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: createRadarWorkerBridge({ useWorker: false }),
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async (icao) => (icao === 'KAMX' ? kamxScans : ktlxScans),
      fetchScanRangeFn: async (scan, start, end, opts) => {
        if (scan.icao === 'KAMX') {
          return synthKamx.fullBytes.subarray(start, end + 1);
        }
        if (scan.key === ktlxScans[5].key) {
          return synthKtlx.fullBytes.subarray(start, end + 1);
        }
        ktlxPrefetchRequested.push(scan.key);
        if (opts?.signal) {
          ktlxPrefetchSignals.push(opts.signal);
        }
        await new Promise((resolve) => {
          ktlxDeferred.set(scan.key, () => resolve(undefined));
        });
        return synthKtlx.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    await vi.waitFor(() => {
      expect(ktlxDeferred.size).toBe(3);
    });

    // Switch radar site while 3 KTLX prefetches are in-flight
    app.selectRadarSite('KAMX');

    await vi.waitFor(() => {
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('KAMX');
    });

    // Every in-flight KTLX prefetch signal must be aborted
    expect(ktlxPrefetchSignals.length).toBe(3);
    expect(ktlxPrefetchSignals.every((s) => s.aborted)).toBe(true);

    // Even if those stale KTLX promises resolve late, no further KTLX frames (indices 1, 0) are requested
    for (const resolve of ktlxDeferred.values()) {
      resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(ktlxPrefetchRequested).toEqual([ktlxScans[4].key, ktlxScans[3].key, ktlxScans[2].key]);
    expect(app.store.getState().radarSiteId).toBe('KAMX');
    expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('KAMX');

    app.destroy();
  });

  it('stops concurrent prefetches and discards stale results on product change via loopRenderGeneration', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const scans = [10, 20, 30, 40, 50, 60].map((m, i) => {
      const hh = m === 60 ? '12' : '11';
      const mm = m === 60 ? '00' : String(m).padStart(2, '0');
      return {
        key: `2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: `2026-12-24T${hh}:${mm}:30Z`,
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 10 + i * 10, 0)
      };
    });

    /** @type {string[]} */
    const prefetchFetched = [];
    /** @type {Map<string, () => void>} */
    const deferredByKey = new Map();
    /** @type {Array<{ volumeKey: string, product: string }>} */
    const processHistory = [];

    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      async processScan(params) {
        processHistory.push({ volumeKey: params.volumeKey, product: params.product });
        return baseBridge.processScan(params);
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => scans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key === scans[5].key) {
          return synth.fullBytes.subarray(start, end + 1);
        }
        prefetchFetched.push(scan.key);
        await new Promise((resolve) => {
          deferredByKey.set(scan.key, () => resolve(undefined));
        });
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;
    await vi.waitFor(() => {
      expect(deferredByKey.size).toBe(3);
    });

    // Switch product from REF -> VEL while 3 REF prefetches are in-flight
    const velBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-product-VEL"]')
    );
    velBtn.click();

    await vi.waitFor(() => {
      expect(app.store.getState().radarProduct).toBe('VEL');
      expect(
        processHistory.some((p) => p.volumeKey === scans[5].key && p.product === 'VEL')
      ).toBe(true);
    });

    // Release the 3 stale REF fetches -> workers must stop without pulling indices 1 or 0
    for (const resolve of deferredByKey.values()) {
      resolve();
    }
    await new Promise((resolve) => setTimeout(resolve, 25));

    expect(prefetchFetched).toEqual([scans[4].key, scans[3].key, scans[2].key]);

    // Stepping Prev to frame 4 must decode VEL on demand rather than serving stale REF from cache
    const prevBtn = /** @type {HTMLButtonElement} */ (
      document.querySelector('[data-testid="radar-prev-frame-btn"]')
    );
    prevBtn.click();

    await vi.waitFor(() => {
      expect(
        processHistory.some((p) => p.volumeKey === scans[4].key && p.product === 'VEL')
      ).toBe(true);
    });

    app.destroy();
  });

  it('tolerates a non-fatal single-frame fetch failure without interrupting sibling prefetch workers', async () => {
    const stations = [
      {
        id: 'KTLX',
        name: 'Oklahoma City',
        state: 'OK',
        county: 'Oklahoma',
        lat: 35.3331,
        lon: -97.2778,
        elevM: 370,
        type: 'WSR-88D',
        region: 'CONUS'
      }
    ];
    const synth = buildSyntheticSplitCutVolume('KTLX');
    const scans = [10, 20, 30, 40, 50, 60].map((m, i) => {
      const hh = m === 60 ? '12' : '11';
      const mm = m === 60 ? '00' : String(m).padStart(2, '0');
      return {
        key: `2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        url: `https://unidata-nexrad-level2.s3.amazonaws.com/2026/12/24/KTLX/KTLX20261224_${hh}${mm}00_V06`,
        icao: 'KTLX',
        size: synth.fullBytes.byteLength,
        lastModifiedIso: `2026-12-24T${hh}:${mm}:30Z`,
        scanTimeMs: Date.UTC(2026, 11, 24, 11, 10 + i * 10, 0)
      };
    });

    let processCalls = 0;
    const baseBridge = createRadarWorkerBridge({ useWorker: false });
    /** @type {typeof baseBridge} */
    const trackedBridge = {
      ...baseBridge,
      async processScan(params) {
        processCalls += 1;
        const res = await baseBridge.processScan(params);
        const match = scans.find((s) => s.key === params.volumeKey);
        if (match && res.sweep) {
          res.sweep.scanTimeMs = match.scanTimeMs;
        }
        return res;
      }
    };

    const app = createApp({
      leaflet: RealLeaflet,
      workerBridge: trackedBridge,
      loadStationsFn: async () => /** @type {any} */ (stations),
      fetchLiveRadarStatusesFn: async () => new Map(),
      fetchWeatherForecastFn: async () => {
        throw new Error('Weather offline');
      },
      fetchAirQualityFn: async () => {
        throw new Error('AQ offline');
      },
      listRecentScansFn: async () => scans,
      fetchScanRangeFn: async (scan, start, end) => {
        if (scan.key === scans[3].key) {
          throw new Error('HTTP 503 Service Unavailable');
        }
        return synth.fullBytes.subarray(start, end + 1);
      }
    });

    await app.stationsReady;

    // Frame 5 (newest) + frames 4, 2, 1, 0 must all decode (5 total) despite frame 3 failing
    await vi.waitFor(() => {
      expect(processCalls).toBe(5);
    });
    expect(app.store.getState().radarError).toBeNull();

    // Stepping to frame 0 via slider must hit cache with zero extra decodes
    const slider = /** @type {HTMLInputElement} */ (
      document.querySelector('[data-testid="radar-frame-slider"]')
    );
    slider.value = '0';
    slider.dispatchEvent(new Event('input', { bubbles: true }));

    await vi.waitFor(() => {
      expect(document.querySelector('.radar-frame-counter')?.textContent).toBe('1 / 6');
      expect(document.querySelector('[data-testid="radar-scan-meta"]')?.textContent).toContain('11:10 UTC');
    });
    expect(processCalls).toBe(5);

    app.destroy();
  });
});
