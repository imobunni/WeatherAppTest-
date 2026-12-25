// @vitest-environment node
import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { decompress } from '../../vendor/bzip2/bzip2.esm.js';
import {
  decodePhysicalGateValue,
  decodeVolumeSweep,
  extractSweepFromIndex,
  indexArchive2Volume,
  indexLdmBlocks,
  parseArchive2Header
} from '../../src/radar/archive2.js';

const MS_PER_DAY = 86_400_000;

/**
 * Compress bytes with Python's stdlib bz2 to verify real BZh9 Archive II LDM blocks.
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
 * Write ASCII string into Uint8Array.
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
 * Build a 24-byte Archive II volume header.
 * @param {{ magic?: string, ext?: string, mjd?: number, msOfDay?: number, icao?: string }} [opts]
 * @returns {Uint8Array}
 */
function buildVolumeHeader(opts = {}) {
  const buf = new Uint8Array(24);
  const view = new DataView(buf.buffer);
  writeAscii(buf, 0, opts.magic ?? 'AR2V0006.');
  writeAscii(buf, 9, opts.ext ?? '668');
  view.setUint32(12, opts.mjd ?? 20812, false);
  view.setUint32(16, opts.msOfDay ?? 21_262_370, false);
  writeAscii(buf, 20, opts.icao ?? 'KTLX');
  return buf;
}

/**
 * Build a 2432-byte legacy message frame (e.g. Msg Type 2 or Msg Type 5).
 * @param {number} mtype
 * @param {number} [vcpForMsg5=0]
 * @returns {Uint8Array}
 */
function buildLegacyMessage(mtype, vcpForMsg5 = 0) {
  const msg = new Uint8Array(2432);
  const view = new DataView(msg.buffer);
  view.setUint16(12, 68, false);
  msg[14] = 8;
  msg[15] = mtype;
  if (mtype === 5 && vcpForMsg5 > 0) {
    view.setUint16(30, vcpForMsg5, false);
  }
  return msg;
}

/**
 * Build a Message Type 31 radial frame (12B CTM + 16B Msg Header + payload).
 * Supports 10-slot pointer table (`Ptr[0] = 72` WSR-88D or `68` TDWR) and 8-bit/16-bit moments.
 * @param {{
 *   icao?: string,
 *   mjd?: number,
 *   msOfDay?: number,
 *   azNum: number,
 *   azDeg: number,
 *   azRes?: number,
 *   radStatus?: number,
 *   elNum: number,
 *   cutSector?: number,
 *   elDeg: number,
 *   siteLat?: number,
 *   siteLon?: number,
 *   vcp?: number,
 *   unambigKm?: number,
 *   nyquistMs?: number,
 *   tdwr?: boolean,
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
  const ptr0 = spec.tdwr ? 68 : 72;
  const rvolSize = spec.tdwr ? 44 : 52;
  const relvSize = 12;
  const rradSize = spec.tdwr ? 20 : 28;

  let payloadLen = ptr0 + rvolSize + relvSize + rradSize;
  const momentOffsets = [];
  for (const m of spec.moments) {
    momentOffsets.push(payloadLen);
    const bytesPerGate = m.wordSize === 16 ? 2 : 1;
    payloadLen += 28 + m.gates.length * bytesPerGate;
  }

  // Ensure even length for halfword alignment
  if (payloadLen % 2 !== 0) {
    payloadLen += 1;
  }

  const totalLen = 28 + payloadLen;
  const buf = new Uint8Array(totalLen);
  const view = new DataView(buf.buffer);

  // 12B CTM = zeros; 16B Msg Header at offset 12
  const msizeHw = (16 + payloadLen) / 2;
  view.setUint16(12, msizeHw, false);
  buf[14] = 8;
  buf[15] = 31;

  const dOff = 28;
  writeAscii(buf, dOff, spec.icao ?? 'KTLX');
  view.setUint32(dOff + 4, spec.msOfDay ?? 21_262_370, false);
  view.setUint16(dOff + 8, spec.mjd ?? 20812, false);
  view.setUint16(dOff + 10, spec.azNum, false);
  view.setFloat32(dOff + 12, spec.azDeg, false);
  view.setUint16(dOff + 18, payloadLen, false);
  buf[dOff + 20] = spec.azRes ?? 1;
  buf[dOff + 21] = spec.radStatus ?? 1;
  buf[dOff + 22] = spec.elNum;
  buf[dOff + 23] = spec.cutSector ?? 1;
  view.setFloat32(dOff + 24, spec.elDeg, false);

  const dbc = 3 + spec.moments.length;
  view.setUint16(dOff + 30, dbc, false);

  const rvolPtr = ptr0;
  const relvPtr = rvolPtr + rvolSize;
  const rradPtr = relvPtr + relvSize;
  view.setUint32(dOff + 32, rvolPtr, false);
  view.setUint32(dOff + 36, relvPtr, false);
  view.setUint32(dOff + 40, rradPtr, false);
  for (let i = 0; i < spec.moments.length; i++) {
    view.setUint32(dOff + 44 + i * 4, momentOffsets[i], false);
  }

  // RVOL
  const rv = dOff + rvolPtr;
  writeAscii(buf, rv, 'RVOL');
  view.setUint16(rv + 4, rvolSize, false);
  buf[rv + 6] = spec.tdwr ? 1 : 3;
  view.setFloat32(rv + 8, spec.siteLat ?? 35.33336, false);
  view.setFloat32(rv + 12, spec.siteLon ?? -97.27776, false);
  view.setUint16(rv + 40, spec.vcp ?? 215, false);

  // RELV
  const re = dOff + relvPtr;
  writeAscii(buf, re, 'RELV');
  view.setUint16(re + 4, relvSize, false);

  // RRAD
  const rr = dOff + rradPtr;
  writeAscii(buf, rr, 'RRAD');
  view.setUint16(rr + 4, rradSize, false);
  view.setUint16(rr + 6, Math.round((spec.unambigKm ?? 467) * 10), false);
  view.setUint16(rr + 16, Math.round((spec.nyquistMs ?? 26.24) * 100), false);

  // Moments
  for (let i = 0; i < spec.moments.length; i++) {
    const m = spec.moments[i];
    const mo = dOff + momentOffsets[i];
    writeAscii(buf, mo, m.tag);
    view.setUint16(mo + 8, m.gates.length, false);
    view.setUint16(mo + 10, m.firstGateM ?? 2125, false);
    view.setUint16(mo + 12, m.gateIntervalM ?? 250, false);
    buf[mo + 19] = m.wordSize;
    view.setFloat32(mo + 20, m.scale, false);
    view.setFloat32(mo + 24, m.offset, false);
    for (let g = 0; g < m.gates.length; g++) {
      if (m.wordSize === 16) {
        view.setUint16(mo + 28 + g * 2, m.gates[g], false);
      } else {
        buf[mo + 28 + g] = m.gates[g];
      }
    }
  }

  return buf;
}

/**
 * Concatenate Uint8Arrays.
 * @param {Uint8Array[]} parts
 * @returns {Uint8Array}
 */
function concat(parts) {
  let total = 0;
  for (const p of parts) total += p.length;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

/**
 * Wrap block payloads as LDM records starting after a 24B volume header.
 * @param {Uint8Array} header
 * @param {Array<{ payload: Uint8Array, isLast?: boolean }>} blocks
 * @returns {Uint8Array}
 */
function buildArchive2File(header, blocks) {
  const parts = [header];
  for (let i = 0; i < blocks.length; i++) {
    const { payload, isLast } = blocks[i];
    const lenBuf = new Uint8Array(4);
    const lenView = new DataView(lenBuf.buffer);
    const signedLen = isLast ? -payload.length : payload.length;
    lenView.setInt32(0, signedLen, false);
    parts.push(lenBuf, payload);
  }
  return concat(parts);
}

describe('src/radar/archive2.js', () => {
  it('parses 24-byte Archive II headers and rejects non-Archive-II buffers (e.g. _MDM)', () => {
    const h = parseArchive2Header(
      buildVolumeHeader({ magic: 'AR2V0008.', ext: '347', mjd: 20812, msOfDay: 21_044_000, icao: 'TORD' })
    );
    expect(h.magic).toBe('AR2V0008.');
    expect(h.ext).toBe('347');
    expect(h.volumeSeq).toBe(347);
    expect(h.scanTimeMs).toBe((20812 - 1) * MS_PER_DAY + 21_044_000);
    expect(h.icao).toBe('TORD');

    const legacyH = parseArchive2Header(buildVolumeHeader({ magic: 'ARCHIVE2.', ext: '001', icao: 'KTLX' }));
    expect(legacyH.magic).toBe('ARCHIVE2.');

    expect(() => parseArchive2Header(new Uint8Array(10))).toThrow();
    // Simulate _MDM starting with 4B length + BZh9
    const mdm = new Uint8Array([0x00, 0x0b, 0xb1, 0x84, 0x42, 0x5a, 0x68, 0x39, ...new Uint8Array(20)]);
    expect(() => parseArchive2Header(mdm)).toThrow(/Invalid Archive II/);
  });

  it('indexes LDM blocks with negative EOF marker, BZh detection, and graceful Range truncation', () => {
    const b0 = compressBzip2(buildLegacyMessage(5, 215));
    const b1 = new Uint8Array([0, 1, 2, 3, 4]); // uncompressed payload
    const file = buildArchive2File(buildVolumeHeader(), [
      { payload: b0, isLast: false },
      { payload: b1, isLast: true }
    ]);

    const fullIdx = indexLdmBlocks(file);
    expect(fullIdx.truncated).toBe(false);
    expect(fullIdx.blocks).toHaveLength(2);
    expect(fullIdx.blocks[0].isBzip2).toBe(true);
    expect(fullIdx.blocks[0].isLast).toBe(false);
    expect(fullIdx.blocks[1].isBzip2).toBe(false);
    expect(fullIdx.blocks[1].isLast).toBe(true);
    expect(fullIdx.nextByteOffset).toBe(file.length);

    // Truncate mid-second block
    const truncatedBuf = file.subarray(0, file.length - 2);
    const truncIdx = indexLdmBlocks(truncatedBuf);
    expect(truncIdx.truncated).toBe(true);
    expect(truncIdx.blocks).toHaveLength(1);
    expect(truncIdx.nextByteOffset).toBe(24 + 4 + b0.length);
  });

  it('decodes physical gate values preserving special codes 0 and 1', () => {
    expect(decodePhysicalGateValue(0, 2, 66)).toBeNull();
    expect(decodePhysicalGateValue(1, 2, 66)).toBeNull();
    expect(decodePhysicalGateValue(136, 2, 66)).toBe(35);
    expect(decodePhysicalGateValue(482, 32, 418)).toBe(2);
    expect(decodePhysicalGateValue(10, 0, 5)).toBe(10);
  });

  it('decodes real bzip2 blocks, mid-volume Msg 2 (2432B stride), 16-bit ZDR, TDWR 68B ptrs, and split-cut pairing', () => {
    // Build Block 0 metadata (Msg 5 VCP 215)
    const block0 = compressBzip2(concat([buildLegacyMessage(15), buildLegacyMessage(5, 215)]));

    // El#1 (CS cut: 0.52 deg, REF + RHO + 16-bit ZDR), with mid-volume legacy Msg 2 interleaved!
    // Non-zero starting azimuth wrapping around 360 -> 0
    const el1Rad1 = buildMsg31({
      azNum: 1,
      azDeg: 250.5,
      radStatus: 3,
      elNum: 1,
      cutSector: 1,
      elDeg: 0.52,
      vcp: 215,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [0, 1, 136, 166] },
        { tag: 'DRHO', wordSize: 8, scale: 300, offset: -60.5, gates: [0, 1, 230, 240] },
        { tag: 'DZDR', wordSize: 16, scale: 32, offset: 418, gates: [0, 1, 482, 642] }
      ]
    });
    const el1Rad2 = buildMsg31({
      azNum: 2,
      azDeg: 10.25,
      radStatus: 2,
      elNum: 1,
      cutSector: 1,
      elDeg: 0.52,
      vcp: 215,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [100, 120] },
        { tag: 'DRHO', wordSize: 8, scale: 300, offset: -60.5, gates: [220, 235] },
        { tag: 'DZDR', wordSize: 16, scale: 32, offset: 418, gates: [418, 514] }
      ]
    });
    const block1 = compressBzip2(concat([el1Rad1, buildLegacyMessage(2), el1Rad2]));

    // El#2 (CD/WO cut: 0.53 deg, DELIBERATELY cutSector=1 like KATX! VEL + SW + short-range REF)
    const el2Rad1 = buildMsg31({
      azNum: 1,
      azDeg: 142.2,
      radStatus: 0,
      elNum: 2,
      cutSector: 1,
      elDeg: 0.53,
      vcp: 215,
      nyquistMs: 25.32,
      unambigKm: 162,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [1, 110] },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: [0, 1, 179] },
        { tag: 'DSW ', wordSize: 8, scale: 2, offset: 129, gates: [135, 140] }
      ]
    });
    const el2Rad2 = buildMsg31({
      azNum: 2,
      azDeg: 300.0,
      radStatus: 2,
      elNum: 2,
      cutSector: 1,
      elDeg: 0.53,
      vcp: 215,
      nyquistMs: 25.32,
      unambigKm: 162,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [90, 95] },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: [89, 129] }
      ]
    });

    // SAILS repeated cut later in volume (El#9 at 0.48 deg) + AVSET early end (radStatus = 4)
    const el9Rad1 = buildMsg31({
      azNum: 1,
      azDeg: 5.0,
      radStatus: 5,
      elNum: 9,
      cutSector: 1,
      elDeg: 0.48,
      vcp: 215,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [80, 90] }]
    });
    const el9Rad2 = buildMsg31({
      azNum: 2,
      azDeg: 185.0,
      radStatus: 4,
      elNum: 9,
      cutSector: 1,
      elDeg: 0.48,
      vcp: 215,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [85, 95] }]
    });

    const block2 = compressBzip2(concat([el2Rad1, el2Rad2, el9Rad1, el9Rad2]));

    const archive = buildArchive2File(buildVolumeHeader({ icao: 'KATX' }), [
      { payload: block0 },
      { payload: block1 },
      { payload: block2, isLast: true }
    ]);

    // 1. Default REF -> picks El#1 (not SAILS El#9), radials sorted ascending by azimuthAngle
    const refRes = decodeVolumeSweep(archive, { product: 'REF' });
    expect(refRes.vcp).toBe(215);
    expect(refRes.siteLat).toBeCloseTo(35.33336, 4);
    expect(refRes.sweep?.elevationNumber).toBe(1);
    expect(refRes.sweep?.isComplete).toBe(true);
    expect(refRes.needsMoreBytes).toBe(false);
    expect(refRes.sweep?.radials.map((r) => r.azimuthAngle)).toEqual([10.25, 250.5]);
    expect(refRes.availableProducts).toEqual(['REF', 'VEL', 'RHO', 'ZDR']);
    // Split-cut El#1 & El#2 collapsed into one ElevationOption at 0.5° with all 4 products
    expect(refRes.availableElevations[0].elevationNumber).toBe(1);
    expect(refRes.availableElevations[0].products).toEqual(['REF', 'VEL', 'RHO', 'ZDR']);

    // 2. VEL with default elevation -> picks El#2 even though cutSector === 1!
    const velDefault = decodeVolumeSweep(archive, { product: 'VEL' });
    expect(velDefault.sweep?.elevationNumber).toBe(2);
    expect(velDefault.sweep?.nyquistVelocityMs).toBeCloseTo(25.32, 2);
    expect(velDefault.sweep?.unambigRangeKm).toBeCloseTo(162, 1);

    // 3. VEL requesting paired elevationNumber: 1 -> resolves seamlessly to El#2!
    const velPaired = decodeVolumeSweep(archive, { product: 'VEL', elevationNumber: 1 });
    expect(velPaired.sweep?.elevationNumber).toBe(2);

    // 4. 16-bit ZDR decoded big-endian properly
    const zdrRes = decodeVolumeSweep(archive, { product: 'ZDR' });
    expect(zdrRes.sweep?.elevationNumber).toBe(1);
    expect(zdrRes.sweep?.dataWordSize).toBe(16);
    expect(zdrRes.sweep?.scale).toBe(32);
    expect(zdrRes.sweep?.offset).toBe(418);
    const zdrGates = Array.from(zdrRes.sweep?.radials[1].moments.ZDR?.gates ?? []);
    expect(zdrGates).toEqual([0, 1, 482, 642]);
    expect(decodePhysicalGateValue(zdrGates[2], 32, 418)).toBe(2);
    expect(decodePhysicalGateValue(zdrGates[3], 32, 418)).toBe(7);

    // 5. Truncated Range test: truncate before block2 -> REF (El#1 complete) needsMoreBytes=false, VEL needsMoreBytes=true
    const partialArchive = archive.subarray(0, 24 + 4 + block0.length + 4 + block1.length + 10);
    const partialRef = decodeVolumeSweep(partialArchive, { product: 'REF' });
    expect(partialRef.sweep?.isComplete).toBe(true);
    expect(partialRef.needsMoreBytes).toBe(false);

    const partialVel = decodeVolumeSweep(partialArchive, { product: 'VEL' });
    expect(partialVel.sweep).toBeNull();
    expect(partialVel.needsMoreBytes).toBe(true);
  });

  it('supports TDWR 68-byte pointer offset, 360-radial standard resolution, and uncompressed LDM fallback', () => {
    const radials = [];
    for (let i = 0; i < 360; i++) {
      radials.push(
        buildMsg31({
          icao: 'TORD',
          tdwr: true,
          azNum: i + 1,
          azDeg: (i + 180) % 360,
          azRes: 2,
          radStatus: i === 359 ? 4 : 1,
          elNum: 1,
          elDeg: 0.26,
          vcp: 80,
          nyquistMs: 0,
          unambigKm: 135,
          moments: [
            { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, firstGateM: 0, gateIntervalM: 150, gates: [110, 120] }
          ]
        })
      );
    }

    const rawPayload = concat(radials); // uncompressed (not BZh9)
    const tdwrArchive = buildArchive2File(
      buildVolumeHeader({ magic: 'AR2V0008.', icao: 'TORD' }),
      [{ payload: rawPayload, isLast: true }]
    );

    const res = decodeVolumeSweep(tdwrArchive, { product: 'REF' });
    expect(res.header.magic).toBe('AR2V0008.');
    expect(res.vcp).toBe(80);
    expect(res.sweep?.radials).toHaveLength(360);
    expect(res.sweep?.radials[0].azimuthAngle).toBe(0);
    expect(res.sweep?.radials[359].azimuthAngle).toBe(359);
    expect(res.sweep?.isComplete).toBe(true);
    expect(res.sweep?.firstGateRangeM).toBe(0);
    expect(res.sweep?.gateIntervalM).toBe(150);
  });

  it('selects 460 km CS El#1 (1832 gates) over closer 300 km CD/WO El#2 (1192 gates) for targetElevationAngle=0.5', () => {
    const gates1832 = new Array(1832).fill(120);
    const gates1192 = new Array(1192).fill(110);

    // KATX-like split-cut: El#1 at 0.4833° (1832 gates), El#2 at 0.4834° (1192 gates, closer to 0.5°)
    const el1 = buildMsg31({
      icao: 'KATX',
      azNum: 1,
      azDeg: 10.0,
      radStatus: 2,
      elNum: 1,
      cutSector: 1,
      elDeg: 0.4833,
      vcp: 215,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1832 }]
    });
    const el2 = buildMsg31({
      icao: 'KATX',
      azNum: 1,
      azDeg: 10.0,
      radStatus: 4,
      elNum: 2,
      cutSector: 1,
      elDeg: 0.4834,
      vcp: 215,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1192 },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: gates1192 }
      ]
    });

    const archive = buildArchive2File(buildVolumeHeader({ icao: 'KATX' }), [
      { payload: concat([el1, el2]), isLast: true }
    ]);

    const refRes = decodeVolumeSweep(archive, { product: 'REF', targetElevationAngle: 0.5 });
    expect(refRes.sweep?.elevationNumber).toBe(1);
    expect(refRes.sweep?.gateCount).toBe(1832);
    expect(refRes.sweep?.maxRangeKm).toBeCloseTo(459.875, 2);

    const velRes = decodeVolumeSweep(archive, { product: 'VEL', targetElevationAngle: 0.5 });
    expect(velRes.sweep?.elevationNumber).toBe(2);
    expect(velRes.sweep?.gateCount).toBe(1192);
  });

  it('prefers primary El#1 (REF) and El#2 (VEL) over closer SAILS repeat cuts and selects higher 1.5° tilt cleanly', () => {
    const gates1832 = new Array(1832).fill(118);
    const gates1192 = new Array(1192).fill(105);

    // KBMX-like VCP 212 with SAILS repeat cut + higher 1.5° tilt
    const el1 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 2,
      elNum: 1,
      cutSector: 1,
      elDeg: 0.36,
      vcp: 212,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1832 }]
    });
    const el2 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 2,
      elNum: 2,
      cutSector: 1,
      elDeg: 0.35,
      vcp: 212,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1192 },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: gates1192 }
      ]
    });
    const el3 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 2,
      elNum: 3,
      cutSector: 1,
      elDeg: 0.44,
      vcp: 212,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1832 }]
    });
    const el4 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 2,
      elNum: 4,
      cutSector: 1,
      elDeg: 0.44,
      vcp: 212,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1192 },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: gates1192 }
      ]
    });
    const el5 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 2,
      elNum: 5,
      cutSector: 1,
      elDeg: 0.9,
      vcp: 212,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1192 }]
    });
    const el6 = buildMsg31({
      icao: 'KBMX',
      azNum: 1,
      azDeg: 20.0,
      radStatus: 4,
      elNum: 6,
      cutSector: 1,
      elDeg: 1.5,
      vcp: 212,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: gates1192 },
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: gates1192 }
      ]
    });

    const archive = buildArchive2File(buildVolumeHeader({ icao: 'KBMX' }), [
      { payload: concat([el1, el2, el3, el4, el5, el6]), isLast: true }
    ]);

    const refLow = decodeVolumeSweep(archive, { product: 'REF', targetElevationAngle: 0.5 });
    expect(refLow.sweep?.elevationNumber).toBe(1);
    expect(refLow.sweep?.elevationAngleDeg).toBeCloseTo(0.36, 2);
    expect(refLow.sweep?.gateCount).toBe(1832);

    const velLow = decodeVolumeSweep(archive, { product: 'VEL', targetElevationAngle: 0.5 });
    expect(velLow.sweep?.elevationNumber).toBe(2);
    expect(velLow.sweep?.elevationAngleDeg).toBeCloseTo(0.35, 2);
    expect(velLow.sweep?.gateCount).toBe(1192);

    const refHigh = decodeVolumeSweep(archive, { product: 'REF', targetElevationAngle: 1.5 });
    expect(refHigh.sweep?.elevationNumber).toBe(6);
    expect(refHigh.sweep?.elevationAngleDeg).toBeCloseTo(1.5, 2);

    const velHigh = decodeVolumeSweep(archive, { product: 'VEL', targetElevationAngle: 1.5 });
    expect(velHigh.sweep?.elevationNumber).toBe(6);
    expect(velHigh.sweep?.elevationAngleDeg).toBeCloseTo(1.5, 2);
  });

  it('rejects NaN/Infinity azimuth and elevation radials without poisoning sweep angleDeg or sorting', () => {
    const good1 = buildMsg31({
      azNum: 1,
      azDeg: 10.0,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [120, 130] }]
    });
    const nanEl = buildMsg31({
      azNum: 2,
      azDeg: 20.0,
      elNum: 1,
      elDeg: Number.NaN,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [120, 130] }]
    });
    const infAz = buildMsg31({
      azNum: 3,
      azDeg: Number.POSITIVE_INFINITY,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [120, 130] }]
    });
    const good2 = buildMsg31({
      azNum: 4,
      azDeg: 350.0,
      radStatus: 2,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [140, 150] }]
    });

    const archive = buildArchive2File(buildVolumeHeader({ icao: 'KTLX' }), [
      { payload: concat([good1, nanEl, infAz, good2]), isLast: true }
    ]);

    const res = decodeVolumeSweep(archive, { product: 'REF' });
    expect(res.sweep).not.toBeNull();
    expect(Number.isFinite(res.sweep?.elevationAngleDeg)).toBe(true);
    expect(res.sweep?.elevationAngleDeg).toBeCloseTo(0.5, 4);
    expect(res.availableElevations[0].label).toBe('0.5°');
    expect(res.sweep?.radials.map((r) => r.azimuthAngle)).toEqual([10, 350]);
  });

  it('enforces Msg 31 nextPos boundary against tiny msizeHw and inflated gateCount', () => {
    // Case A: tiny msizeHw=1 (nextPos = mpos + 14 < mpos + 60) must not parse bytes beyond nextPos
    const badTiny = new Uint8Array(14);
    const badView = new DataView(badTiny.buffer);
    badView.setUint16(12, 1, false); // msizeHw = 1 => nextPos = 14
    // Note: byte 15 is 31? Wait: mpos+15 is out of 14B! Use msizeHw=2 (nextPos=16) so byte 15 is 31
    const badSmall = new Uint8Array(16);
    new DataView(badSmall.buffer).setUint16(12, 2, false);
    badSmall[14] = 8;
    badSmall[15] = 31;

    const validNext = buildMsg31({
      azNum: 1,
      azDeg: 45.0,
      radStatus: 2,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [110, 120, 130, 140] }]
    });

    const archiveTiny = buildArchive2File(buildVolumeHeader({ icao: 'KTLX' }), [
      { payload: concat([badSmall, validNext]), isLast: true }
    ]);
    const resTiny = decodeVolumeSweep(archiveTiny, { product: 'REF' });
    expect(resTiny.sweep?.radials).toHaveLength(1);
    expect(resTiny.sweep?.radials[0].azimuthAngle).toBeCloseTo(45, 4);

    // Case B: corrupt gateCount=5000 inside first Msg 31 must clamp to nextPos, not bleed into second Msg 31
    const msg1 = buildMsg31({
      azNum: 1,
      azDeg: 15.0,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [100, 105, 110, 115] }]
    });
    // Corrupt DREF gateCount at moment offset (dOff=28, ptr[3] at 28+44)
    const msg1View = new DataView(msg1.buffer);
    const drefPtr = msg1View.getUint32(28 + 44, false);
    msg1View.setUint16(28 + drefPtr + 8, 5000, false);

    const msg2 = buildMsg31({
      azNum: 2,
      azDeg: 90.0,
      radStatus: 2,
      elNum: 1,
      elDeg: 0.5,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [120, 125] }]
    });

    const archiveInflated = buildArchive2File(buildVolumeHeader({ icao: 'KTLX' }), [
      { payload: concat([msg1, msg2]), isLast: true }
    ]);
    const resInflated = decodeVolumeSweep(archiveInflated, { product: 'REF' });
    expect(resInflated.sweep?.radials).toHaveLength(2);
    // Clamped to remaining bytes in msg1 (4 gates + 0 or 1 halfword pad = <= 5), NOT consuming msg2!
    expect(resInflated.sweep?.radials[0].moments.REF?.gateCount).toBeLessThanOrEqual(5);
    expect(resInflated.sweep?.gateCount).toBeLessThanOrEqual(5);
  });

  it('populates only the requested product moment, skips unselected moment allocations, and returns zero-copy 8-bit views', () => {
    const rad1 = buildMsg31({
      azNum: 1,
      azDeg: 12.5,
      radStatus: 0,
      elNum: 1,
      elDeg: 0.5,
      vcp: 215,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [100, 120, 140] },
        { tag: 'DRHO', wordSize: 8, scale: 300, offset: -60.5, gates: [220, 230, 240] },
        { tag: 'DZDR', wordSize: 16, scale: 32, offset: 418, gates: [482, 514, 642] },
        { tag: 'DPHI', wordSize: 16, scale: 2.8, offset: 2, gates: [500, 600, 700] },
        { tag: 'DSW ', wordSize: 8, scale: 2, offset: 129, gates: [130, 135, 140] },
        { tag: 'DCFP', wordSize: 8, scale: 1, offset: 0, gates: [10, 20, 30] }
      ]
    });
    const rad2 = buildMsg31({
      azNum: 2,
      azDeg: 180.0,
      radStatus: 2,
      elNum: 1,
      elDeg: 0.5,
      vcp: 215,
      moments: [
        { tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [110, 130, 150] },
        { tag: 'DRHO', wordSize: 8, scale: 300, offset: -60.5, gates: [225, 235, 245] },
        { tag: 'DZDR', wordSize: 16, scale: 32, offset: 418, gates: [450, 500, 550] }
      ]
    });
    const el2Rad = buildMsg31({
      azNum: 1,
      azDeg: 90.0,
      radStatus: 4,
      elNum: 2,
      elDeg: 0.5,
      vcp: 215,
      moments: [
        { tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: [120, 140, 160] },
        { tag: 'DZDR', wordSize: 16, scale: 32, offset: 418, gates: [400, 450, 500] }
      ]
    });

    const archive = buildArchive2File(buildVolumeHeader({ icao: 'KTLX' }), [
      { payload: concat([rad1, rad2, el2Rad]), isLast: true }
    ]);

    const OrigUint16Array = globalThis.Uint16Array;
    let uint16AllocCount = 0;
    const TrackedUint16Array = new Proxy(OrigUint16Array, {
      construct(target, args, newTarget) {
        uint16AllocCount += 1;
        return Reflect.construct(target, args, newTarget);
      }
    });
    globalThis.Uint16Array = TrackedUint16Array;

    try {
      // Requesting 8-bit REF must populate ONLY REF, allocate zero Uint16Arrays, and return zero-copy subarray views
      const refRes = decodeVolumeSweep(archive, { product: 'REF' });
      expect(uint16AllocCount).toBe(0);
      expect(refRes.availableProducts).toEqual(['REF', 'VEL', 'RHO', 'ZDR']);
      expect(refRes.sweep?.radials).toHaveLength(2);
      for (const r of refRes.sweep?.radials ?? []) {
        expect(Object.keys(r.moments)).toEqual(['REF']);
        expect(r.moments.RHO).toBeUndefined();
        expect(r.moments.ZDR).toBeUndefined();
        expect(r.moments['SW ']).toBeUndefined();
        expect(r.moments.PHI).toBeUndefined();
        expect(r.moments.CFP).toBeUndefined();
        // Zero-copy subarray into the uncompressed archive buffer
        expect(r.moments.REF?.gates.buffer).toBe(archive.buffer);
      }

      // Requesting 16-bit ZDR allocates Uint16Array ONLY for the 2 selected El#1 radials (not El#2 or PHI)
      const zdrRes = decodeVolumeSweep(archive, { product: 'ZDR' });
      expect(uint16AllocCount).toBe(2);
      expect(zdrRes.sweep?.radials).toHaveLength(2);
      for (const r of zdrRes.sweep?.radials ?? []) {
        expect(Object.keys(r.moments)).toEqual(['ZDR']);
        expect(r.moments.ZDR?.gates).toBeInstanceOf(OrigUint16Array);
      }
      expect(Array.from(zdrRes.sweep?.radials[0].moments.ZDR?.gates ?? [])).toEqual([482, 514, 642]);
    } finally {
      globalThis.Uint16Array = OrigUint16Array;
    }
  });

  it('incrementally indexes multi-block elevations and preserves Block 0 legacy VCP fallback across continuations', () => {
    // Block 0: Legacy Msg 5 carrying VCP 12 (Msg 31 radials intentionally have vcp=0 to exercise Block 0 fallback)
    const block0 = compressBzip2(buildLegacyMessage(5, 12));

    // El#1 split across Block 1 (incomplete) and Block 2 (completes El#1 with radStatus=2)
    const el1Part1 = buildMsg31({
      azNum: 1,
      azDeg: 20.0,
      radStatus: 3,
      elNum: 1,
      elDeg: 0.5,
      vcp: 0,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [110, 120] }]
    });
    const el1Part2 = buildMsg31({
      azNum: 2,
      azDeg: 200.0,
      radStatus: 2,
      elNum: 1,
      elDeg: 0.5,
      vcp: 0,
      moments: [{ tag: 'DREF', wordSize: 8, scale: 2, offset: 66, gates: [130, 140] }]
    });
    const el2Vel = buildMsg31({
      azNum: 1,
      azDeg: 90.0,
      radStatus: 4,
      elNum: 2,
      elDeg: 0.5,
      vcp: 0,
      moments: [{ tag: 'DVEL', wordSize: 8, scale: 2, offset: 129, gates: [150, 160] }]
    });

    const b1Payload = compressBzip2(el1Part1);
    const b2Payload = compressBzip2(concat([el1Part2, el2Vel]));

    const fullArchive = buildArchive2File(buildVolumeHeader({ icao: 'KTLX' }), [
      { payload: block0, isLast: false },
      { payload: b1Payload, isLast: false },
      { payload: b2Payload, isLast: true }
    ]);

    // Step 1: Truncated after Block 1 (El#1 incomplete; Block 0 fallback fills VCP 12)
    const prefix1 = fullArchive.subarray(0, 24 + 4 + block0.length + 4 + b1Payload.length + 5);
    const idx1 = indexArchive2Volume(prefix1);
    expect(idx1.vcp).toBe(12);
    expect(idx1.block0Scanned).toBe(true);
    expect(idx1.nextBlockIndex).toBe(2);

    const sweep1 = extractSweepFromIndex(idx1, { product: 'REF' });
    expect(sweep1.sweep?.isComplete).toBe(false);
    expect(sweep1.sweep?.radials).toHaveLength(1);
    expect(sweep1.needsMoreBytes).toBe(true);

    // Step 2: Continuation with full archive -> scans ONLY Block 2, merges into El#1, pairs El#2, and leaves idx1 immutable
    let continuationDecompressCalls = 0;
    const idx2 = indexArchive2Volume(fullArchive, {
      existingIndex: idx1,
      decompressBlock: (blockBytes) => {
        continuationDecompressCalls += 1;
        return decompress(blockBytes, false);
      }
    });
    expect(continuationDecompressCalls).toBe(1);
    expect(idx2.vcp).toBe(12);
    expect(idx2.nextBlockIndex).toBe(3);

    // idx1 was not mutated by extending into idx2
    expect(extractSweepFromIndex(idx1, { product: 'REF' }).sweep?.radials).toHaveLength(1);

    const refSweep2 = extractSweepFromIndex(idx2, { product: 'REF' });
    expect(refSweep2.sweep?.isComplete).toBe(true);
    expect(refSweep2.sweep?.radials).toHaveLength(2);
    expect(refSweep2.sweep?.radials.map((r) => r.azimuthAngle)).toEqual([20, 200]);
    expect(refSweep2.needsMoreBytes).toBe(false);
    expect(refSweep2.availableElevations).toHaveLength(1);
    expect(refSweep2.availableElevations[0].products).toEqual(['REF', 'VEL']);

    const velSweep2 = extractSweepFromIndex(idx2, { product: 'VEL', elevationNumber: 1 });
    expect(velSweep2.sweep?.elevationNumber).toBe(2);
    expect(velSweep2.sweep?.radials).toHaveLength(1);
    expect(Object.keys(velSweep2.sweep?.radials[0].moments ?? {})).toEqual(['VEL']);
  });
});

