import { execFileSync } from 'node:child_process';

// ---------------------------------------------------------------------------
// 1. Valid 1x1 PNG Generator for Deterministic ESRI Tile Mocks
// ---------------------------------------------------------------------------
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

// Precomputed zlib deflate stream for 1x1 RGBA pixels (uncompressed deflate block)
export function makeSolidPngBuffer(r = 18, g = 24, b = 33, a = 255) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(1, 0);
  ihdr.writeUInt32BE(1, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  // 1 scanline: filter=0 + RGBA
  const raw = Buffer.from([0, r & 255, g & 255, b & 255, a & 255]);
  // Zlib wrapper (0x78 0x01) + stored deflate block (0x01, len=5, ~len, raw) + adler32
  let s1 = 1;
  let s2 = 0;
  for (const byte of raw) {
    s1 = (s1 + byte) % 65521;
    s2 = (s2 + s1) % 65521;
  }
  const adler = ((s2 << 16) | s1) >>> 0;
  const zlibBuf = Buffer.alloc(2 + 5 + raw.length + 4);
  zlibBuf[0] = 0x78;
  zlibBuf[1] = 0x01;
  zlibBuf[2] = 0x01; // final stored block
  zlibBuf.writeUInt16LE(raw.length, 3);
  zlibBuf.writeUInt16LE((~raw.length) & 0xffff, 5);
  raw.copy(zlibBuf, 7);
  zlibBuf.writeUInt32BE(adler, 7 + raw.length);
  return Buffer.concat([sig, pngChunk('IHDR', ihdr), pngChunk('IDAT', zlibBuf), pngChunk('IEND', Buffer.alloc(0))]);
}

const TILE_PNG_DARK = makeSolidPngBuffer(13, 19, 26, 255);
const TILE_PNG_LIGHT = makeSolidPngBuffer(238, 242, 246, 255);
const TILE_PNG_SATELLITE = makeSolidPngBuffer(22, 42, 34, 255);
const TILE_PNG_TRANSPARENT = makeSolidPngBuffer(0, 0, 0, 0);

// ---------------------------------------------------------------------------
// 2. Real Synthetic NEXRAD Archive II (_V06) Binary Generator (bzip2 -9 -c)
// ---------------------------------------------------------------------------
const archiveCache = new Map();
const archiveBlockMetaCache = new WeakMap();

const STATION_COORDS = {
  KTLX: { lat: 35.3331, lon: -97.2778, elevM: 370 },
  KFWS: { lat: 32.5731, lon: -97.3031, elevM: 208 },
  KVNX: { lat: 36.7408, lon: -98.1275, elevM: 369 },
  KAMX: { lat: 25.6111, lon: -80.4128, elevM: 4 },
  KMLB: { lat: 28.1133, lon: -80.6542, elevM: 11 },
  KDTX: { lat: 42.6997, lon: -83.4717, elevM: 327 },
  KIWA: { lat: 33.2892, lon: -111.67, elevM: 412 },
  KHDC: { lat: 30.5194, lon: -90.4072, elevM: 14 },
  KATX: { lat: 48.1947, lon: -122.4958, elevM: 151 },
  KLOT: { lat: 41.6044, lon: -88.0847, elevM: 202 },
  KOKX: { lat: 40.8656, lon: -72.8639, elevM: 26 },
  PAHG: { lat: 60.7258, lon: -151.3514, elevM: 74 },
  PGUA: { lat: 13.4558, lon: 144.8111, elevM: 80 },
};

function buildMomentBlock(name, gateCount, firstGateM, gateIntervalM, wordSize, scale, offset, gateSampler) {
  const bytesPerGate = wordSize === 16 ? 2 : 1;
  const totalLen = 28 + gateCount * bytesPerGate;
  const buf = Buffer.alloc(totalLen);
  buf.write(name.padEnd(4, ' ').slice(0, 4), 0, 4, 'ascii');
  buf.writeUInt16BE(gateCount, 8);
  buf.writeUInt16BE(firstGateM, 10);
  buf.writeUInt16BE(gateIntervalM, 12);
  buf.writeUInt16BE(50, 14); // tover
  buf.writeUInt16BE(16, 16); // snr threshold
  buf[18] = 0; // controlFlags
  buf[19] = wordSize;
  buf.writeFloatBE(scale, 20);
  buf.writeFloatBE(offset, 24);

  for (let g = 0; g < gateCount; g++) {
    const raw = gateSampler(g);
    if (wordSize === 16) {
      buf.writeUInt16BE(raw & 0xffff, 28 + g * 2);
    } else {
      buf[28 + g] = raw & 0xff;
    }
  }
  return buf;
}

function buildMsg31Radial({
  icao,
  mjd,
  msOfDay,
  azNumber,
  azAngle,
  azRes,
  radStatus,
  elNumber,
  cutSector,
  elAngle,
  siteLat,
  siteLon,
  siteHeightM,
  feedhornHeightM,
  vcp,
  unambigRangeTenthsKm,
  nyquistVelHundredths,
  moments,
}) {
  const d = 28; // 12B CTM + 16B MsgHdr
  const ptr0 = 72;
  const rvolOffset = ptr0;
  const relvOffset = rvolOffset + 52;
  const rradOffset = relvOffset + 12;
  let cursor = rradOffset + 28;

  const momentOffsets = [];
  for (const m of moments) {
    momentOffsets.push(cursor);
    cursor += m.length;
  }

  // Ensure radialLength (from byte d to end) is even so messageSizeHalfwords is exact
  const radialLength = cursor % 2 === 0 ? cursor : cursor + 1;
  const totalLen = d + radialLength;
  const buf = Buffer.alloc(totalLen);

  // CTM (0..11) stays 0
  // Message Header (12..27)
  const msgSizeHalfwords = (16 + radialLength) / 2;
  buf.writeUInt16BE(msgSizeHalfwords, 12);
  buf[14] = 8; // rda_channel
  buf[15] = 31; // message_type = 31
  buf.writeUInt16BE(azNumber, 16);
  buf.writeUInt16BE(mjd, 18);
  buf.writeUInt32BE(msOfDay >>> 0, 20);
  buf.writeUInt16BE(1, 24);
  buf.writeUInt16BE(1, 26);

  // Msg 31 Header (d..d+71)
  buf.write(icao.slice(0, 4).padEnd(4, ' '), d + 0, 4, 'ascii');
  buf.writeUInt32BE(msOfDay >>> 0, d + 4);
  buf.writeUInt16BE(mjd, d + 8);
  buf.writeUInt16BE(azNumber, d + 10);
  buf.writeFloatBE(azAngle, d + 12);
  buf[d + 16] = 0; // uncompressed
  buf[d + 17] = 0;
  buf.writeUInt16BE(radialLength, d + 18);
  buf[d + 20] = azRes;
  buf[d + 21] = radStatus;
  buf[d + 22] = elNumber;
  buf[d + 23] = cutSector;
  buf.writeFloatBE(elAngle, d + 24);
  buf[d + 28] = 0;
  buf[d + 29] = azRes === 1 ? 50 : 0;
  buf.writeUInt16BE(3 + moments.length, d + 30);

  // 10-slot pointer table (d+32..d+71)
  buf.writeUInt32BE(rvolOffset, d + 32);
  buf.writeUInt32BE(relvOffset, d + 36);
  buf.writeUInt32BE(rradOffset, d + 40);
  for (let i = 0; i < momentOffsets.length && i < 7; i++) {
    buf.writeUInt32BE(momentOffsets[i], d + 44 + i * 4);
  }

  // RVOL (52 bytes at d + rvolOffset)
  const rvolPos = d + rvolOffset;
  buf.write('RVOL', rvolPos, 4, 'ascii');
  buf.writeUInt16BE(52, rvolPos + 4);
  buf[rvolPos + 6] = 3;
  buf[rvolPos + 7] = 0;
  buf.writeFloatBE(siteLat, rvolPos + 8);
  buf.writeFloatBE(siteLon, rvolPos + 12);
  buf.writeInt16BE(siteHeightM, rvolPos + 16);
  buf.writeUInt16BE(feedhornHeightM, rvolPos + 18);
  buf.writeUInt16BE(vcp, rvolPos + 40);

  // RELV (12 bytes at d + relvOffset)
  const relvPos = d + relvOffset;
  buf.write('RELV', relvPos, 4, 'ascii');
  buf.writeUInt16BE(12, relvPos + 4);

  // RRAD (28 bytes at d + rradOffset)
  const rradPos = d + rradOffset;
  buf.write('RRAD', rradPos, 4, 'ascii');
  buf.writeUInt16BE(28, rradPos + 4);
  buf.writeUInt16BE(unambigRangeTenthsKm, rradPos + 6);
  buf.writeUInt16BE(nyquistVelHundredths, rradPos + 16);

  // Moments
  for (let i = 0; i < moments.length; i++) {
    moments[i].copy(buf, d + momentOffsets[i]);
  }

  return buf;
}

function encodePhys(val, scale, offset, wordSize = 8) {
  const raw = Math.round(val * scale + offset);
  const max = wordSize === 16 ? 65535 : 255;
  return Math.max(2, Math.min(max, raw));
}

/**
 * Generates a real bzip2-compressed NEXRAD Archive II (_V06) volume.
 * Memoized by normalized options so repeated E2E invocations complete in < 1 ms.
 * @returns {Uint8Array}
 */
export function buildSyntheticArchive2Volume(options = {}) {
  const icao = (options.icao || 'KTLX').toUpperCase();
  const coords = STATION_COORDS[icao] || STATION_COORDS.KTLX;
  const norm = {
    icao,
    siteLat: options.siteLat ?? coords.lat,
    siteLon: options.siteLon ?? coords.lon,
    siteHeightM: options.siteHeightM ?? coords.elevM,
    feedhornHeightM: options.feedhornHeightM ?? 25,
    vcp: options.vcp ?? (options.clearAir ? 35 : 215),
    scanTimeMs: options.scanTimeMs ?? Date.UTC(2026, 11, 23, 22, 35, 0),
    volumeSeq: String(options.volumeSeq ?? '001').padStart(3, '0').slice(0, 3),
    numRadials: options.numRadials ?? 360,
    startAzimuth: options.startAzimuth ?? 204.25,
    clearAir: Boolean(options.clearAir),
    includeRangeFolded: options.includeRangeFolded ?? true,
    includeEl3: options.includeEl3 ?? true,
    el3Angle: options.el3Angle ?? 1.8,
    frameIndex: options.frameIndex ?? 0,
    gateCount: options.gateCount ?? 400,
    radialsPerLdmBlock: options.singleLdmBlock ? 99999 : (options.radialsPerLdmBlock ?? 120),
    singleLdmBlock: Boolean(options.singleLdmBlock),
  };

  const cacheKey = JSON.stringify(norm);
  if (archiveCache.has(cacheKey)) {
    return archiveCache.get(cacheKey);
  }

  const mjd = Math.floor(norm.scanTimeMs / 86400000) + 1;
  const msOfDay = ((norm.scanTimeMs % 86400000) + 86400000) % 86400000;

  // 24-byte Archive II Header
  const header = Buffer.alloc(24);
  header.write(`AR2V0006.${norm.volumeSeq}`, 0, 12, 'ascii');
  header.writeUInt32BE(mjd, 12);
  header.writeUInt32BE(msOfDay, 16);
  header.write(norm.icao, 20, 4, 'ascii');

  const rawBlocks = [];

  if (!norm.singleLdmBlock) {
    // Block 0: 134 * 2432 = 325,888 bytes legacy metadata (Msg Type 5)
    const metaBuf = Buffer.alloc(134 * 2432);
    metaBuf.writeUInt16BE(1210, 12);
    metaBuf[14] = 8;
    metaBuf[15] = 5; // VCP data
    metaBuf.writeUInt16BE(1, 16);
    metaBuf.writeUInt16BE(mjd, 18);
    metaBuf.writeUInt32BE(msOfDay, 20);
    metaBuf.writeUInt16BE(1, 24);
    metaBuf.writeUInt16BE(1, 26);
    rawBlocks.push(metaBuf);
  }

  const azStep = 360 / norm.numRadials;
  const azRes = norm.numRadials >= 720 ? 1 : 2;
  const shiftAz = (norm.frameIndex * 18) % 360;
  const shiftGate = norm.frameIndex * 6;

  function makeStormMask(azDeg, g) {
    const coreAz = (45 + shiftAz) % 360;
    const dAz = Math.min(Math.abs(azDeg - coreAz), 360 - Math.abs(azDeg - coreAz));
    const coreGate = 95 + shiftGate;
    const dGate = Math.abs(g - coreGate);
    if (dAz <= 26 && dGate <= 55) {
      return { inStorm: true, intensity: Math.max(0, 1 - Math.hypot(dAz / 26, dGate / 55)) };
    }
    // Secondary clear-air annulus / echo band
    if (azDeg >= 165 && azDeg <= 245 && g >= 35 && g <= 165) {
      return { inStorm: false, inClearAirBand: true, intensity: 0.4 };
    }
    return { inStorm: false, inClearAirBand: false, intensity: 0 };
  }

  const sweeps = [
    { elNumber: 1, cutSector: 1, elAngle: 0.50, unambigRange: 4670, kind: 'CS' },
    { elNumber: 2, cutSector: 2, elAngle: 0.50, unambigRange: 1480, kind: 'CD' },
  ];
  if (norm.includeEl3) {
    sweeps.push({ elNumber: 3, cutSector: 1, elAngle: norm.el3Angle, unambigRange: 2300, kind: 'BOTH' });
  }

  const allRadials = [];
  for (let sIdx = 0; sIdx < sweeps.length; sIdx++) {
    const sw = sweeps[sIdx];
    const isFirstSweep = sIdx === 0;
    const isLastSweep = sIdx === sweeps.length - 1;

    for (let r = 0; r < norm.numRadials; r++) {
      const azAngle = (norm.startAzimuth + r * azStep) % 360;
      let radStatus = 1; // Intermediate
      if (r === 0) {
        radStatus = isFirstSweep ? 3 : 0; // 3 = Start Vol, 0 = Start Elev
      } else if (r === norm.numRadials - 1) {
        radStatus = isLastSweep ? 4 : 2; // 4 = End Vol, 2 = End Elev
      }

      const moments = [];
      if (sw.kind === 'CS' || sw.kind === 'BOTH') {
        moments.push(
          buildMomentBlock('DREF', norm.gateCount, 2125, 250, 8, 2.0, 66.0, (g) => {
            const m = makeStormMask(azAngle, g);
            if (norm.clearAir) {
              if (m.inStorm || m.inClearAirBand) {
                return encodePhys(-8 + m.intensity * 10, 2.0, 66.0, 8); // -8 to +2 dBZ (< 5 dBZ)
              }
              return 0;
            }
            if (m.inStorm) {
              return encodePhys(18 + m.intensity * 42, 2.0, 66.0, 8); // 18..60 dBZ
            }
            if (m.inClearAirBand) {
              return encodePhys(-6, 2.0, 66.0, 8);
            }
            return 0;
          }),
          buildMomentBlock('DRHO', norm.gateCount, 2125, 250, 8, 300.0, -60.5, (g) => {
            const m = makeStormMask(azAngle, g);
            if (!m.inStorm) return 0;
            const cc = 0.72 + m.intensity * 0.27;
            return encodePhys(cc, 300.0, -60.5, 8);
          }),
          buildMomentBlock('DZDR', norm.gateCount, 2125, 250, 16, 32.0, 418.0, (g) => {
            const m = makeStormMask(azAngle, g);
            if (!m.inStorm) return 0;
            const zdr = -0.5 + m.intensity * 4.2;
            return encodePhys(zdr, 32.0, 418.0, 16);
          })
        );
      }

      if (sw.kind === 'CD' || sw.kind === 'BOTH') {
        moments.push(
          buildMomentBlock('DREF', norm.gateCount, 2125, 250, 8, 2.0, 66.0, (g) => {
            if (norm.includeRangeFolded && azAngle >= 100 && azAngle <= 145 && g >= 28 && g <= 46) {
              return 1; // Range Folded
            }
            const m = makeStormMask(azAngle, g);
            return m.inStorm ? encodePhys(15 + m.intensity * 35, 2.0, 66.0, 8) : 0;
          }),
          buildMomentBlock('DVEL', norm.gateCount, 2125, 250, 8, 2.0, 129.0, (g) => {
            if (norm.includeRangeFolded && azAngle >= 100 && azAngle <= 145 && g >= 28 && g <= 46) {
              return 1; // Range Folded (#90009f)
            }
            const m = makeStormMask(azAngle, g);
            if (!m.inStorm) return 0;
            const coreAz = (45 + shiftAz) % 360;
            const signedAz = ((azAngle - coreAz + 540) % 360) - 180;
            const vel = signedAz >= 0 ? 12 + m.intensity * 18 : -(12 + m.intensity * 18);
            return encodePhys(vel, 2.0, 129.0, 8);
          }),
          buildMomentBlock('DSW ', norm.gateCount, 2125, 250, 8, 2.0, 129.0, (g) => {
            const m = makeStormMask(azAngle, g);
            return m.inStorm ? encodePhys(3 + m.intensity * 6, 2.0, 129.0, 8) : 0;
          })
        );
      }

      allRadials.push(
        buildMsg31Radial({
          icao: norm.icao,
          mjd,
          msOfDay,
          azNumber: r + 1,
          azAngle,
          azRes,
          radStatus,
          elNumber: sw.elNumber,
          cutSector: sw.cutSector,
          elAngle: sw.elAngle + norm.frameIndex * 0.0,
          siteLat: norm.siteLat,
          siteLon: norm.siteLon,
          siteHeightM: norm.siteHeightM,
          feedhornHeightM: norm.feedhornHeightM,
          vcp: norm.vcp,
          unambigRangeTenthsKm: sw.unambigRange,
          nyquistVelHundredths: 2624,
          moments,
        })
      );
    }
  }

  if (norm.singleLdmBlock) {
    rawBlocks.push(Buffer.concat(allRadials));
  } else {
    for (let i = 0; i < allRadials.length; i += norm.radialsPerLdmBlock) {
      rawBlocks.push(Buffer.concat(allRadials.slice(i, i + norm.radialsPerLdmBlock)));
    }
  }

  const ldmParts = [header];
  const ldmMeta = [];
  let byteCursor = header.length;

  for (let i = 0; i < rawBlocks.length; i++) {
    const compressed = execFileSync('bzip2', ['-9', '-c'], {
      input: rawBlocks[i],
      maxBuffer: 64 * 1024 * 1024,
    });
    const isLast = i === rawBlocks.length - 1;
    const lenPrefix = Buffer.alloc(4);
    lenPrefix.writeInt32BE(isLast ? -compressed.length : compressed.length, 0);
    ldmParts.push(lenPrefix, compressed);
    ldmMeta.push({
      index: i,
      offset: byteCursor,
      endOffset: byteCursor + 4 + compressed.length,
      compressedLength: compressed.length,
      isLast,
    });
    byteCursor += 4 + compressed.length;
  }

  const out = new Uint8Array(Buffer.concat(ldmParts));
  archiveBlockMetaCache.set(out, ldmMeta);
  archiveCache.set(cacheKey, out);
  return out;
}

export function getArchiveLdmMetadata(volumeBytes) {
  return archiveBlockMetaCache.get(volumeBytes) || [];
}

function formatS3DateParts(ms) {
  const d = new Date(ms);
  const yyyy = String(d.getUTCFullYear());
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mi = String(d.getUTCMinutes()).padStart(2, '0');
  const ss = String(d.getUTCSeconds()).padStart(2, '0');
  return { yyyy, mm, dd, hh, mi, ss, ymd: `${yyyy}-${mm}-${dd}` };
}

export function buildS3ScanSeries({
  icao = 'KTLX',
  count = 4,
  endDate = new Date(),
  vcp = 215,
  siteLat,
  siteLon,
  clearAir = false,
  includeEl3 = true,
  el3Angle = 1.8,
  includeRangeFolded = true,
} = {}) {
  const upperIcao = icao.toUpperCase();
  const endMs = endDate instanceof Date ? endDate.getTime() : Number(endDate);
  const series = [];
  for (let i = 0; i < count; i++) {
    const scanTimeMs = endMs - (count - 1 - i) * 5 * 60_000;
    const p = formatS3DateParts(scanTimeMs);
    const key = `${p.yyyy}/${p.mm}/${p.dd}/${upperIcao}/${upperIcao}${p.yyyy}${p.mm}${p.dd}_${p.hh}${p.mi}${p.ss}_V06`;
    const buffer = buildSyntheticArchive2Volume({
      icao: upperIcao,
      siteLat,
      siteLon,
      vcp,
      scanTimeMs,
      volumeSeq: String(600 + i).slice(0, 3),
      clearAir,
      includeEl3,
      el3Angle,
      includeRangeFolded,
      frameIndex: i,
    });
    series.push({
      key,
      size: buffer.byteLength,
      lastModifiedIso: new Date(scanTimeMs + 15_000).toISOString(),
      scanTimeMs,
      buffer,
    });
  }
  return series;
}

export function buildListObjectsV2Xml({ prefix, entries, isTruncated = false, includeMdm = true }) {
  const items = [...entries];
  if (includeMdm && entries.length > 0) {
    const latest = entries[entries.length - 1];
    items.push({
      key: `${latest.key}_MDM`,
      size: 4096,
      lastModifiedIso: new Date(new Date(latest.lastModifiedIso).getTime() + 5000).toISOString(),
    });
  }
  const contentsXml = items
    .map(
      (e) => `<Contents>
    <Key>${e.key}</Key>
    <LastModified>${e.lastModifiedIso}</LastModified>
    <ETag>"00000000000000000000000000000000"</ETag>
    <Size>${e.size}</Size>
    <StorageClass>STANDARD</StorageClass>
  </Contents>`
    )
    .join('\n  ');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>unidata-nexrad-level2</Name>
  <Prefix>${prefix}</Prefix>
  <KeyCount>${items.length}</KeyCount>
  <MaxKeys>1000</MaxKeys>
  <IsTruncated>${isTruncated ? 'true' : 'false'}</IsTruncated>
  ${contentsXml}
</ListBucketResult>`;
}

// ---------------------------------------------------------------------------
// 3. Deterministic Open-Meteo Forecast, AQ & Geocoding Fixtures
// ---------------------------------------------------------------------------
const LOCATION_PROFILES = {
  okc: {
    name: 'Oklahoma City',
    lat: 35.4676,
    lon: -97.5164,
    timezone: 'America/Chicago',
    timezoneAbbreviation: 'CST',
    utcOffsetSeconds: -21600,
    elevation: 366,
    temperature_2m: 1.7,
    apparent_temperature: -5.2,
    relative_humidity_2m: 44,
    dew_point_2m: -9.3,
    wind_speed_10m: 25.2,
    wind_gusts_10m: 48.2,
    wind_direction_10m: 337,
    pressure_msl: 1016.0,
    pressure_minus_3h: 1012.5,
    visibility: 42900,
    uv_index: 6.4,
    uv_index_max: 7.2,
    precipitation: 2.5,
    precipitation_sum: 12.7,
    cloud_cover: 82,
    weather_code: 3,
    is_day: 1,
    daylight_duration: 35100,
  },
  miami: {
    name: 'Miami',
    lat: 25.7617,
    lon: -80.1918,
    timezone: 'America/New_York',
    timezoneAbbreviation: 'EST',
    utcOffsetSeconds: -18000,
    elevation: 2,
    temperature_2m: 26.5,
    apparent_temperature: 28.4,
    relative_humidity_2m: 72,
    dew_point_2m: 21.1,
    wind_speed_10m: 18.0,
    wind_gusts_10m: 29.0,
    wind_direction_10m: 115,
    pressure_msl: 1018.2,
    pressure_minus_3h: 1018.4,
    visibility: 16093,
    uv_index: 7.8,
    uv_index_max: 8.5,
    precipitation: 0.0,
    precipitation_sum: 1.2,
    cloud_cover: 35,
    weather_code: 2,
    is_day: 1,
    daylight_duration: 37800,
  },
  seattle: {
    name: 'Seattle',
    lat: 47.6062,
    lon: -122.3321,
    timezone: 'America/Los_Angeles',
    timezoneAbbreviation: 'PST',
    utcOffsetSeconds: -28800,
    elevation: 56,
    temperature_2m: 8.4,
    apparent_temperature: 5.9,
    relative_humidity_2m: 88,
    dew_point_2m: 6.5,
    wind_speed_10m: 14.5,
    wind_gusts_10m: 26.0,
    wind_direction_10m: 195,
    pressure_msl: 1004.5,
    pressure_minus_3h: 1008.0,
    visibility: 11200,
    uv_index: 1.4,
    uv_index_max: 2.1,
    precipitation: 4.2,
    precipitation_sum: 18.4,
    cloud_cover: 95,
    weather_code: 63,
    is_day: 1,
    daylight_duration: 30600,
  },
  detroit: {
    name: 'Detroit',
    lat: 42.3314,
    lon: -83.0458,
    timezone: 'America/Detroit',
    timezoneAbbreviation: 'EST',
    utcOffsetSeconds: -18000,
    elevation: 183,
    temperature_2m: -2.0,
    apparent_temperature: -7.5,
    relative_humidity_2m: 68,
    dew_point_2m: -7.1,
    wind_speed_10m: 20.0,
    wind_gusts_10m: 34.0,
    wind_direction_10m: 280,
    pressure_msl: 1015.0,
    pressure_minus_3h: 1014.8,
    visibility: 16093,
    uv_index: 2.0,
    uv_index_max: 2.5,
    precipitation: 0.0,
    precipitation_sum: 2.0,
    cloud_cover: 60,
    weather_code: 73,
    is_day: 1,
    daylight_duration: 32400,
  },
  chicago: {
    name: 'Chicago',
    lat: 41.8781,
    lon: -87.6298,
    timezone: 'America/Chicago',
    timezoneAbbreviation: 'CST',
    utcOffsetSeconds: -21600,
    elevation: 182,
    temperature_2m: -1.1,
    apparent_temperature: -6.8,
    relative_humidity_2m: 62,
    dew_point_2m: -7.5,
    wind_speed_10m: 24.0,
    wind_gusts_10m: 40.0,
    wind_direction_10m: 300,
    pressure_msl: 1014.2,
    pressure_minus_3h: 1013.0,
    visibility: 24140,
    uv_index: 2.2,
    uv_index_max: 2.8,
    precipitation: 0.0,
    precipitation_sum: 0.0,
    cloud_cover: 45,
    weather_code: 2,
    is_day: 1,
    daylight_duration: 32800,
  },
  hammond: {
    name: 'Hammond',
    lat: 30.5044,
    lon: -90.4612,
    timezone: 'America/Chicago',
    timezoneAbbreviation: 'CST',
    utcOffsetSeconds: -21600,
    elevation: 13,
    temperature_2m: 17.8,
    apparent_temperature: 17.8,
    relative_humidity_2m: 76,
    dew_point_2m: 13.4,
    wind_speed_10m: 11.2,
    wind_gusts_10m: 19.0,
    wind_direction_10m: 150,
    pressure_msl: 1019.0,
    pressure_minus_3h: 1018.8,
    visibility: 16093,
    uv_index: 4.5,
    uv_index_max: 5.5,
    precipitation: 0.0,
    precipitation_sum: 0.5,
    cloud_cover: 40,
    weather_code: 1,
    is_day: 1,
    daylight_duration: 36500,
  },
  anchorage: {
    name: 'Anchorage',
    lat: 61.2181,
    lon: -149.9003,
    timezone: 'America/Anchorage',
    timezoneAbbreviation: 'AKST',
    utcOffsetSeconds: -32400,
    elevation: 31,
    temperature_2m: -8.5,
    apparent_temperature: -14.0,
    relative_humidity_2m: 79,
    dew_point_2m: -11.4,
    wind_speed_10m: 12.0,
    wind_gusts_10m: 20.0,
    wind_direction_10m: 35,
    pressure_msl: 1009.0,
    pressure_minus_3h: 1008.2,
    visibility: 16093,
    uv_index: 0.4,
    uv_index_max: 0.6,
    precipitation: 0.0,
    precipitation_sum: 1.5,
    cloud_cover: 70,
    weather_code: 3,
    is_day: 0,
    daylight_duration: 19800,
  },
  polarNight: {
    name: 'Utqiagvik',
    lat: 71.2906,
    lon: -156.7886,
    timezone: 'America/Anchorage',
    timezoneAbbreviation: 'AKST',
    utcOffsetSeconds: -32400,
    elevation: 5,
    temperature_2m: -24.5,
    apparent_temperature: -33.2,
    relative_humidity_2m: 81,
    dew_point_2m: -26.8,
    wind_speed_10m: 19.0,
    wind_gusts_10m: 31.0,
    wind_direction_10m: 70,
    pressure_msl: 1022.0,
    pressure_minus_3h: 1021.0,
    visibility: 8000,
    uv_index: 0.0,
    uv_index_max: 0.0,
    precipitation: 0.0,
    precipitation_sum: 0.0,
    cloud_cover: 50,
    weather_code: 3,
    is_day: 0,
    daylight_duration: 0,
    polarEqualSun: true,
  },
  midnightSun: {
    name: 'Utqiagvik',
    lat: 71.2906,
    lon: -156.7886,
    timezone: 'America/Anchorage',
    timezoneAbbreviation: 'AKDT',
    utcOffsetSeconds: -28800,
    elevation: 5,
    temperature_2m: 4.0,
    apparent_temperature: 0.5,
    relative_humidity_2m: 85,
    dew_point_2m: 1.8,
    wind_speed_10m: 15.0,
    wind_gusts_10m: 22.0,
    wind_direction_10m: 85,
    pressure_msl: 1016.0,
    pressure_minus_3h: 1016.0,
    visibility: 16093,
    uv_index: 3.1,
    uv_index_max: 3.8,
    precipitation: 0.0,
    precipitation_sum: 0.0,
    cloud_cover: 30,
    weather_code: 1,
    is_day: 1,
    daylight_duration: 86400,
    polarEqualSun: true,
  },
  london: {
    name: 'London',
    lat: 51.5072,
    lon: -0.1276,
    timezone: 'Europe/London',
    timezoneAbbreviation: 'GMT',
    utcOffsetSeconds: 0,
    elevation: 25,
    temperature_2m: 9.0,
    apparent_temperature: 6.8,
    relative_humidity_2m: 82,
    dew_point_2m: 6.1,
    wind_speed_10m: 16.0,
    wind_gusts_10m: 28.0,
    wind_direction_10m: 240,
    pressure_msl: 1011.0,
    pressure_minus_3h: 1012.0,
    visibility: 14000,
    uv_index: 1.2,
    uv_index_max: 1.8,
    precipitation: 0.4,
    precipitation_sum: 3.2,
    cloud_cover: 75,
    weather_code: 61,
    is_day: 1,
    daylight_duration: 28200,
  },
  tokyo: {
    name: 'Tokyo',
    lat: 35.6762,
    lon: 139.6503,
    timezone: 'Asia/Tokyo',
    timezoneAbbreviation: 'JST',
    utcOffsetSeconds: 32400,
    elevation: 40,
    temperature_2m: 11.2,
    apparent_temperature: 9.5,
    relative_humidity_2m: 52,
    dew_point_2m: 1.7,
    wind_speed_10m: 12.0,
    wind_gusts_10m: 21.0,
    wind_direction_10m: 340,
    pressure_msl: 1020.4,
    pressure_minus_3h: 1019.8,
    visibility: 24000,
    uv_index: 3.5,
    uv_index_max: 4.2,
    precipitation: 0.0,
    precipitation_sum: 0.0,
    cloud_cover: 20,
    weather_code: 1,
    is_day: 1,
    daylight_duration: 35400,
  },
  truthOrConsequences: {
    name: 'Truth or Consequences',
    lat: 33.1284,
    lon: -107.2528,
    timezone: 'America/Denver',
    timezoneAbbreviation: 'MST',
    utcOffsetSeconds: -25200,
    elevation: 1294,
    temperature_2m: 14.5,
    apparent_temperature: 12.9,
    relative_humidity_2m: 28,
    dew_point_2m: -3.5,
    wind_speed_10m: 13.0,
    wind_gusts_10m: 24.0,
    wind_direction_10m: 230,
    pressure_msl: 1021.0,
    pressure_minus_3h: 1020.2,
    visibility: 32000,
    uv_index: 5.5,
    uv_index_max: 6.4,
    precipitation: 0.0,
    precipitation_sum: 0.0,
    cloud_cover: 10,
    weather_code: 0,
    is_day: 1,
    daylight_duration: 35800,
  },
};

function fmtLocalIsoHour(utcMs, offsetSeconds) {
  const d = new Date(utcMs + offsetSeconds * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  const h = String(d.getUTCHours()).padStart(2, '0');
  return `${y}-${m}-${day}T${h}:00`;
}

function fmtLocalIsoDate(utcMs, offsetSeconds) {
  return fmtLocalIsoHour(utcMs, offsetSeconds).slice(0, 10);
}

export function buildOpenMeteoForecastFixture(overrides = {}) {
  const profileName = typeof overrides === 'string' ? overrides : (overrides.profile || 'okc');
  const p = { ...(LOCATION_PROFILES[profileName] || LOCATION_PROFILES.okc), ...(typeof overrides === 'object' ? overrides : {}) };

  const nowAnchor = new Date();
  nowAnchor.setUTCMinutes(0, 0, 0);
  const nowMs = nowAnchor.getTime();
  const currentTimeStr = fmtLocalIsoHour(nowMs, p.utcOffsetSeconds);

  // 54 hourly entries: 6 past (-6..-1) + 48 forecast (0..47)
  const hourlyTimes = [];
  const hourlyTemp = [];
  const hourlyRh = [];
  const hourlyDew = [];
  const hourlyApp = [];
  const hourlyPop = [];
  const hourlyPrecip = [];
  const hourlyWmo = [];
  const hourlyPressure = [];
  const hourlyCloud = [];
  const hourlyVis = [];
  const hourlyWind = [];
  const hourlyDir = [];
  const hourlyGusts = [];
  const hourlyUv = [];
  const hourlyIsDay = [];

  for (let i = 0; i < 54; i++) {
    const offsetH = i - 6;
    const tStr = fmtLocalIsoHour(nowMs + offsetH * 3600_000, p.utcOffsetSeconds);
    hourlyTimes.push(tStr);
    const wave = Math.sin((i / 24) * Math.PI * 2) * 3.5;
    hourlyTemp.push(Number((p.temperature_2m + wave).toFixed(1)));
    hourlyRh.push(p.relative_humidity_2m);
    hourlyDew.push(p.dew_point_2m);
    hourlyApp.push(Number((p.apparent_temperature + wave).toFixed(1)));
    // Deterministic precip prob: hour index 7 (offset +1) = 5%, hour index 8 (offset +2) = 75% by default
    let pop = i % 5 === 0 ? 35 : 5;
    if (i === 7) pop = 5;
    if (i === 8) pop = 75;
    hourlyPop.push(pop);
    hourlyPrecip.push(pop >= 50 ? 2.4 : 0.0);
    hourlyWmo.push(i === 6 ? p.weather_code : (pop >= 50 ? 63 : 2));
    hourlyPressure.push(i === 3 ? p.pressure_minus_3h : p.pressure_msl);
    hourlyCloud.push(p.cloud_cover);
    hourlyVis.push(p.visibility);
    hourlyWind.push(Number((p.wind_speed_10m + (i % 4)).toFixed(1)));
    hourlyDir.push((p.wind_direction_10m + i * 5) % 360);
    hourlyGusts.push(p.wind_gusts_10m);
    hourlyUv.push(p.uv_index);
    hourlyIsDay.push(p.is_day);
  }

  // Apply explicit hourly overrides if provided
  if (p.hourlyOverrides) {
    for (const [k, arr] of Object.entries(p.hourlyOverrides)) {
      if (k === 'temperature_2m') arr.forEach((v, idx) => { hourlyTemp[idx] = v; });
      if (k === 'precipitation_probability') arr.forEach((v, idx) => { hourlyPop[idx] = v; });
      if (k === 'weather_code') arr.forEach((v, idx) => { hourlyWmo[idx] = v; });
      if (k === 'pressure_msl') arr.forEach((v, idx) => { hourlyPressure[idx] = v; });
    }
  }

  // 10 daily entries
  const dailyTime = [];
  const dailyWmo = [];
  const dailyMax = [];
  const dailyMin = [];
  const dailyAppMax = [];
  const dailyAppMin = [];
  const dailySunrise = [];
  const dailySunset = [];
  const dailyDaylight = [];
  const dailySunshine = [];
  const dailyUvMax = [];
  const dailyPrecipSum = [];
  const dailyPopMax = [];
  const dailyWindMax = [];
  const dailyGustMax = [];
  const dailyWindDir = [];

  for (let d = 0; d < 10; d++) {
    const dayStr = fmtLocalIsoDate(nowMs + d * 86400_000, p.utcOffsetSeconds);
    dailyTime.push(dayStr);
    dailyWmo.push(d === 0 ? p.weather_code : (d === 1 ? 63 : 2));
    // Day 1 has narrow span (10..12°C) vs Day 2 wide span (0..25°C) for range bar tests
    if (d === 0) {
      dailyMax.push(Number((p.temperature_2m + 5.0).toFixed(1)));
      dailyMin.push(Number((p.temperature_2m - 6.0).toFixed(1)));
    } else if (d === 1) {
      dailyMax.push(12.0);
      dailyMin.push(10.0);
    } else if (d === 2) {
      dailyMax.push(25.0);
      dailyMin.push(0.0);
    } else {
      dailyMax.push(Number((p.temperature_2m + 6.0 - (d % 3)).toFixed(1)));
      dailyMin.push(Number((p.temperature_2m - 5.0 - (d % 2)).toFixed(1)));
    }
    dailyAppMax.push(Number((dailyMax[d] - 2).toFixed(1)));
    dailyAppMin.push(Number((dailyMin[d] - 4).toFixed(1)));

    if (p.polarEqualSun) {
      dailySunrise.push(`${dayStr}T00:00`);
      dailySunset.push(`${dayStr}T00:00`);
    } else {
      dailySunrise.push(`${dayStr}T07:22`);
      dailySunset.push(`${dayStr}T17:07`);
    }
    dailyDaylight.push(p.daylight_duration);
    dailySunshine.push(Math.max(0, Math.round(p.daylight_duration * 0.7)));
    dailyUvMax.push(p.uv_index_max);
    dailyPrecipSum.push(d === 0 ? p.precipitation_sum : (d === 1 ? 8.4 : 0.0));
    dailyPopMax.push(d === 1 ? 80 : (d === 0 ? 45 : 15));
    dailyWindMax.push(p.wind_speed_10m + 4);
    dailyGustMax.push(p.wind_gusts_10m);
    dailyWindDir.push(p.wind_direction_10m);
  }

  if (p.dailyOverrides) {
    for (const [k, arr] of Object.entries(p.dailyOverrides)) {
      if (k === 'temperature_2m_max') arr.forEach((v, idx) => { dailyMax[idx] = v; });
      if (k === 'temperature_2m_min') arr.forEach((v, idx) => { dailyMin[idx] = v; });
      if (k === 'precipitation_probability_max') arr.forEach((v, idx) => { dailyPopMax[idx] = v; });
      if (k === 'weather_code') arr.forEach((v, idx) => { dailyWmo[idx] = v; });
    }
  }

  return {
    latitude: p.lat,
    longitude: p.lon,
    generationtime_ms: 0.42,
    utc_offset_seconds: p.utcOffsetSeconds,
    timezone: p.timezone,
    timezone_abbreviation: p.timezoneAbbreviation,
    elevation: p.elevation,
    current_units: {
      time: 'iso8601',
      interval: 'seconds',
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      apparent_temperature: '°C',
      is_day: '',
      precipitation: 'mm',
      rain: 'mm',
      showers: 'mm',
      snowfall: 'cm',
      weather_code: 'wmo code',
      cloud_cover: '%',
      pressure_msl: 'hPa',
      surface_pressure: 'hPa',
      wind_speed_10m: 'km/h',
      wind_direction_10m: '°',
      wind_gusts_10m: 'km/h',
      dew_point_2m: '°C',
      visibility: 'm',
      uv_index: '',
      precipitation_probability: '%',
    },
    current: {
      time: currentTimeStr,
      interval: 900,
      temperature_2m: p.temperature_2m,
      relative_humidity_2m: p.relative_humidity_2m,
      apparent_temperature: p.apparent_temperature,
      is_day: p.is_day,
      precipitation: p.precipitation,
      rain: p.precipitation,
      showers: 0.0,
      snowfall: 0.0,
      weather_code: p.weather_code,
      cloud_cover: p.cloud_cover,
      pressure_msl: p.pressure_msl,
      surface_pressure: Number((p.pressure_msl - 38).toFixed(1)),
      wind_speed_10m: p.wind_speed_10m,
      wind_direction_10m: p.wind_direction_10m,
      wind_gusts_10m: p.wind_gusts_10m,
      dew_point_2m: p.dew_point_2m,
      visibility: p.visibility,
      uv_index: p.uv_index,
      precipitation_probability: 40,
    },
    hourly_units: {
      time: 'iso8601',
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      dew_point_2m: '°C',
      apparent_temperature: '°C',
      precipitation_probability: '%',
      precipitation: 'mm',
      weather_code: 'wmo code',
      pressure_msl: 'hPa',
      cloud_cover: '%',
      visibility: 'm',
      wind_speed_10m: 'km/h',
      wind_direction_10m: '°',
      wind_gusts_10m: 'km/h',
      uv_index: '',
      is_day: '',
    },
    hourly: {
      time: hourlyTimes,
      temperature_2m: hourlyTemp,
      relative_humidity_2m: hourlyRh,
      dew_point_2m: hourlyDew,
      apparent_temperature: hourlyApp,
      precipitation_probability: hourlyPop,
      precipitation: hourlyPrecip,
      weather_code: hourlyWmo,
      pressure_msl: hourlyPressure,
      cloud_cover: hourlyCloud,
      visibility: hourlyVis,
      wind_speed_10m: hourlyWind,
      wind_direction_10m: hourlyDir,
      wind_gusts_10m: hourlyGusts,
      uv_index: hourlyUv,
      is_day: hourlyIsDay,
    },
    daily_units: {
      time: 'iso8601',
      weather_code: 'wmo code',
      temperature_2m_max: '°C',
      temperature_2m_min: '°C',
      apparent_temperature_max: '°C',
      apparent_temperature_min: '°C',
      sunrise: 'iso8601',
      sunset: 'iso8601',
      daylight_duration: 's',
      sunshine_duration: 's',
      uv_index_max: '',
      precipitation_sum: 'mm',
      precipitation_probability_max: '%',
      wind_speed_10m_max: 'km/h',
      wind_gusts_10m_max: 'km/h',
      wind_direction_10m_dominant: '°',
    },
    daily: {
      time: dailyTime,
      weather_code: dailyWmo,
      temperature_2m_max: dailyMax,
      temperature_2m_min: dailyMin,
      apparent_temperature_max: dailyAppMax,
      apparent_temperature_min: dailyAppMin,
      sunrise: dailySunrise,
      sunset: dailySunset,
      daylight_duration: dailyDaylight,
      sunshine_duration: dailySunshine,
      uv_index_max: dailyUvMax,
      precipitation_sum: dailyPrecipSum,
      precipitation_probability_max: dailyPopMax,
      wind_speed_10m_max: dailyWindMax,
      wind_gusts_10m_max: dailyGustMax,
      wind_direction_10m_dominant: dailyWindDir,
    },
  };
}

export function buildAirQualityFixture(overrides = {}) {
  const nowAnchor = new Date();
  nowAnchor.setUTCMinutes(0, 0, 0);
  const times = [];
  const hourlyUsAqi = [];
  for (let i = 0; i < 48; i++) {
    times.push(new Date(nowAnchor.getTime() + i * 3600_000).toISOString().slice(0, 16));
    hourlyUsAqi.push(overrides.trailingNulls && i >= 45 ? null : 68);
  }
  return {
    latitude: overrides.lat ?? 35.4676,
    longitude: overrides.lon ?? -97.5164,
    generationtime_ms: 0.21,
    utc_offset_seconds: -21600,
    timezone: 'America/Chicago',
    timezone_abbreviation: 'CST',
    current: {
      time: times[0],
      interval: 3600,
      us_aqi: overrides.us_aqi ?? 68,
      us_aqi_pm2_5: overrides.us_aqi_pm2_5 ?? 25,
      us_aqi_pm10: overrides.us_aqi_pm10 ?? 18,
      us_aqi_nitrogen_dioxide: overrides.us_aqi_nitrogen_dioxide ?? 12,
      us_aqi_carbon_monoxide: overrides.us_aqi_carbon_monoxide ?? 4,
      us_aqi_ozone: overrides.us_aqi_ozone ?? 68,
      us_aqi_sulphur_dioxide: overrides.us_aqi_sulphur_dioxide ?? 3,
      pm2_5: overrides.pm2_5 ?? 6.2,
      pm10: overrides.pm10 ?? 14.5,
      ozone: overrides.ozone ?? 88.0,
      nitrogen_dioxide: overrides.nitrogen_dioxide ?? 11.4,
      carbon_monoxide: overrides.carbon_monoxide ?? 210.0,
      uv_index: overrides.uv_index ?? 6.4,
    },
    hourly: {
      time: times,
      us_aqi: hourlyUsAqi,
      pm2_5: times.map((_, i) => (overrides.trailingNulls && i >= 45 ? null : 6.2)),
      pm10: times.map((_, i) => (overrides.trailingNulls && i >= 45 ? null : 14.5)),
      ozone: times.map((_, i) => (overrides.trailingNulls && i >= 45 ? null : 88.0)),
      alder_pollen: times.map(() => null),
    },
  };
}

const GEOCODING_CATALOG = [
  {
    id: 4544349,
    name: 'Oklahoma City',
    latitude: 35.46756,
    longitude: -97.51643,
    elevation: 366,
    feature_code: 'PPLA',
    country_code: 'US',
    timezone: 'America/Chicago',
    population: 681054,
    country: 'United States',
    admin1: 'Oklahoma',
    aliases: ['oklahoma city', 'oklahoma city, ok', '73102'],
  },
  {
    id: 4164138,
    name: 'Miami',
    latitude: 25.77427,
    longitude: -80.19366,
    elevation: 2,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/New_York',
    population: 442241,
    country: 'United States',
    admin1: 'Florida',
    aliases: ['miami', 'miami, fl', '33101'],
  },
  {
    id: 5809844,
    name: 'Seattle',
    latitude: 47.60621,
    longitude: -122.33207,
    elevation: 56,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Los_Angeles',
    population: 737015,
    country: 'United States',
    admin1: 'Washington',
    aliases: ['seattle', 'seattle, wa', '98101'],
  },
  {
    id: 4887398,
    name: 'Chicago',
    latitude: 41.85003,
    longitude: -87.65005,
    elevation: 182,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Chicago',
    population: 2746388,
    country: 'United States',
    admin1: 'Illinois',
    aliases: ['chicago', 'chicago, il', '60601'],
  },
  {
    id: 4990729,
    name: 'Detroit',
    latitude: 42.33143,
    longitude: -83.04575,
    elevation: 183,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Detroit',
    population: 639111,
    country: 'United States',
    admin1: 'Michigan',
    aliases: ['detroit', 'detroit, mi'],
  },
  {
    id: 5128581,
    name: 'New York',
    latitude: 40.71427,
    longitude: -74.00597,
    elevation: 10,
    feature_code: 'PPL',
    country_code: 'US',
    timezone: 'America/New_York',
    population: 8804190,
    country: 'United States',
    admin1: 'New York',
    aliases: ['new york', 'nyc', '10001'],
  },
  {
    id: 2790100,
    name: 'Ny',
    latitude: 50.28333,
    longitude: 5.48333,
    elevation: 215,
    feature_code: 'PPL',
    country_code: 'BE',
    timezone: 'Europe/Brussels',
    population: 300,
    country: 'Belgium',
    admin1: 'Wallonia',
    exactAliases: ['ny'],
  },
  {
    id: 5879400,
    name: 'Anchorage',
    latitude: 61.21806,
    longitude: -149.90028,
    elevation: 31,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Anchorage',
    population: 291247,
    country: 'United States',
    admin1: 'Alaska',
    aliases: ['anchorage', 'anchorage, ak'],
  },
  {
    id: 5855250,
    name: 'Utqiagvik',
    latitude: 71.29056,
    longitude: -156.78861,
    elevation: 5,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Anchorage',
    population: 4927,
    country: 'United States',
    admin1: 'Alaska',
    aliases: ['utqiagvik', 'barrow'],
  },
  {
    id: 2643743,
    name: 'London',
    latitude: 51.50853,
    longitude: -0.12574,
    elevation: 25,
    feature_code: 'PPLC',
    country_code: 'GB',
    timezone: 'Europe/London',
    population: 8961989,
    country: 'United Kingdom',
    admin1: 'England',
    aliases: ['london'],
  },
  {
    id: 1850147,
    name: 'Tokyo',
    latitude: 35.6895,
    longitude: 139.69171,
    elevation: 40,
    feature_code: 'PPLC',
    country_code: 'JP',
    timezone: 'Asia/Tokyo',
    population: 9733276,
    country: 'Japan',
    admin1: 'Tokyo',
    aliases: ['tokyo'],
  },
  {
    id: 5495360,
    name: 'Truth or Consequences',
    latitude: 33.1284,
    longitude: -107.2528,
    elevation: 1294,
    feature_code: 'PPLA2',
    country_code: 'US',
    timezone: 'America/Denver',
    population: 6052,
    country: 'United States',
    admin1: 'New Mexico',
    aliases: ['truth or consequences'],
  },
  {
    id: 4684888,
    name: 'Dallas/Fort Worth International Airport',
    latitude: 32.8968,
    longitude: -97.038,
    elevation: 185,
    feature_code: 'AIRP',
    country_code: 'US',
    timezone: 'America/Chicago',
    country: 'United States',
    admin1: 'Texas',
    // Intentionally omits population, admin2, postcodes
    aliases: ['dfw airport', 'airp'],
  },
];

export function buildGeocodingFixture(query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q || q === 'oklahoma city ok' || q.includes('zxqjvbnm')) {
    // Open-Meteo omits the `results` key when zero matches exist!
    return { generationtime_ms: 0.04 };
  }

  const exactMatches = GEOCODING_CATALOG.filter((item) => item.exactAliases?.includes(q));
  if (exactMatches.length > 0) {
    return { results: exactMatches.map(({ aliases, exactAliases, ...rest }) => rest), generationtime_ms: 0.12 };
  }

  const matches = GEOCODING_CATALOG.filter((item) => {
    if (item.exactAliases) return false;
    return (
      item.name.toLowerCase().includes(q) ||
      item.aliases?.some((a) => a === q || a.startsWith(q) || q.includes(a))
    );
  });

  if (matches.length === 0) {
    return { generationtime_ms: 0.04 };
  }
  return {
    results: matches.map(({ aliases, exactAliases, ...rest }) => rest),
    generationtime_ms: 0.15,
  };
}

// ---------------------------------------------------------------------------
// 4. Nearest-Profile Resolver for Coordinates
// ---------------------------------------------------------------------------
function resolveProfileByCoords(lat, lon) {
  let best = 'okc';
  let bestDist = Infinity;
  for (const [key, p] of Object.entries(LOCATION_PROFILES)) {
    if (key === 'midnightSun') continue;
    const d = Math.hypot(p.lat - lat, p.lon - lon);
    if (d < bestDist) {
      bestDist = d;
      best = key;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// 5. Playwright Route Mocks & Network Monitors
// ---------------------------------------------------------------------------
export function installDeterministicMocks(page, options = {}) {
  const state = {
    profile: options.profile || 'okc',
    forecastOverride: options.forecastOverride || null,
    forecastError: options.forecastError || null,
    aqOverride: options.aqOverride || null,
    aqError: options.aqError || null,
    geocodingError: options.geocodingError || null,
    geocodingDelayByQuery: options.geocodingDelayByQuery || {},
    s3DelayByIcao: options.s3DelayByIcao || {},
    s3ErrorByIcao: options.s3ErrorByIcao || {},
    corruptScanKeys: new Set(options.corruptScanKeys || []),
    corruptScanIndices: new Set(options.corruptScanIndices || []),
    offlineIcaos: new Set(options.offlineIcaos || []),
    utcRolloverIcaos: new Set(options.utcRolloverIcaos || []),
    multiDayRollover: Boolean(options.multiDayRollover),
    truncateInitialRangeAtBlock: options.truncateInitialRangeAtBlock ?? null,
    vcp: options.vcp ?? null,
    clearAir: Boolean(options.clearAir),
    includeEl3: options.includeEl3 ?? true,
    el3Angle: options.el3Angle ?? 1.8,
    includeRangeFolded: options.includeRangeFolded ?? true,
    staleMinutesAgo: options.staleMinutesAgo ?? 2,
    scanCount: options.scanCount ?? 4,
    singleLdmBlock: Boolean(options.singleLdmBlock),
  };

  const requests = {
    forecast: [],
    airQuality: [],
    geocoding: [],
    s3List: [],
    s3Range: [],
    esriTiles: [],
    nwsStations: [],
  };

  const anchorNowMs = options.anchorNowMs ?? Date.now();
  const entryByKey = new Map();
  const seriesCache = new Map();
  function getSeriesForDay(icao, dayYmd) {
    const upper = icao.toUpperCase();
    const isRolloverIcao = state.utcRolloverIcaos.has(upper);
    const k = `${upper}:${dayYmd}:${state.vcp}:${state.clearAir}:${state.scanCount}:${state.staleMinutesAgo}:${state.singleLdmBlock}:${state.multiDayRollover}:${isRolloverIcao}`;
    if (seriesCache.has(k)) return seriesCache.get(k);

    const [y, m, d] = dayYmd.split('-').map(Number);
    const todayYmd = formatS3DateParts(anchorNowMs).ymd;
    const todayLatestMs = anchorNowMs - state.staleMinutesAgo * 60_000;
    let endMs;
    if (dayYmd === todayYmd) {
      endMs = todayLatestMs;
    } else {
      const yesterdayCapMs = Date.UTC(y, m - 1, d, 23, 55, 0);
      if (isRolloverIcao) {
        endMs = Math.min(yesterdayCapMs, todayLatestMs);
      } else {
        const todayCount = state.multiDayRollover ? 2 : state.scanCount;
        const todayEarliestMs = todayLatestMs - (todayCount - 1) * 5 * 60_000;
        endMs = Math.min(yesterdayCapMs, todayEarliestMs - 5 * 60_000);
      }
    }

    const coords = STATION_COORDS[upper] || STATION_COORDS.KTLX;
    const count = state.multiDayRollover ? (dayYmd === todayYmd ? 2 : 4) : state.scanCount;
    const series = [];
    for (let i = 0; i < count; i++) {
      const scanTimeMs = endMs - (count - 1 - i) * 5 * 60_000;
      const p = formatS3DateParts(scanTimeMs);
      const key = `${p.yyyy}/${p.mm}/${p.dd}/${upper}/${upper}${p.yyyy}${p.mm}${p.dd}_${p.hh}${p.mi}${p.ss}_V06`;
      const buffer = buildSyntheticArchive2Volume({
        icao: upper,
        siteLat: coords.lat,
        siteLon: coords.lon,
        vcp: state.vcp ?? (state.clearAir ? 35 : 215),
        scanTimeMs,
        volumeSeq: String(600 + i).slice(0, 3),
        clearAir: state.clearAir,
        includeEl3: state.includeEl3,
        el3Angle: state.el3Angle,
        includeRangeFolded: state.includeRangeFolded,
        frameIndex: i,
        singleLdmBlock: state.singleLdmBlock,
      });
      const entry = {
        key,
        size: buffer.byteLength,
        lastModifiedIso: new Date(scanTimeMs + 10_000).toISOString(),
        scanTimeMs,
        buffer,
      };
      series.push(entry);
      if (!entryByKey.has(key)) {
        entryByKey.set(key, { entry, seriesIndex: i, icao: upper, dayYmd });
      }
    }
    seriesCache.set(k, series);
    return series;
  }

  const setupPromise = (async () => {
    // 1. Open-Meteo Forecast (single & batch)
    await page.route('https://api.open-meteo.com/v1/forecast*', async (route) => {
      const url = route.request().url();
      requests.forecast.push(url);
      if (state.forecastError) {
        await route.fulfill({
          status: typeof state.forecastError === 'number' ? state.forecastError : 500,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: true, reason: 'Simulated forecast failure' }),
        });
        return;
      }

      const u = new URL(url);
      const lats = (u.searchParams.get('latitude') || '35.4676').split(',').map(Number);
      const lons = (u.searchParams.get('longitude') || '-97.5164').split(',').map(Number);

      const items = lats.map((lat, idx) => {
        const lon = lons[idx] ?? lons[0];
        const matchedProfile =
          lats.length === 1 && state.forecastOverride?.forceProfile
            ? state.forecastOverride.forceProfile
            : (lats.length === 1 && Math.hypot(lat - 35.4676, lon - -97.5164) < 0.1
                ? state.profile
                : resolveProfileByCoords(lat, lon));
        const custom =
          typeof state.forecastOverride === 'function'
            ? state.forecastOverride(lat, lon, idx)
            : state.forecastOverride;
        return buildOpenMeteoForecastFixture({
          profile: matchedProfile,
          lat,
          lon,
          ...(custom || {}),
        });
      });

      const payload = lats.length > 1 ? items : items[0];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(payload),
      });
    });

    // 2. Open-Meteo Air Quality
    await page.route('https://air-quality-api.open-meteo.com/v1/air-quality*', async (route) => {
      const url = route.request().url();
      requests.airQuality.push(url);
      if (state.aqError) {
        await route.fulfill({
          status: typeof state.aqError === 'number' ? state.aqError : 500,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: true, reason: 'Simulated AQ failure' }),
        });
        return;
      }
      const u = new URL(url);
      const lat = Number(u.searchParams.get('latitude') || 35.4676);
      const lon = Number(u.searchParams.get('longitude') || -97.5164);
      const custom = typeof state.aqOverride === 'function' ? state.aqOverride(lat, lon) : state.aqOverride;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(buildAirQualityFixture({ lat, lon, ...(custom || {}) })),
      });
    });

    // 3. Open-Meteo Geocoding
    await page.route('https://geocoding-api.open-meteo.com/v1/search*', async (route) => {
      const url = route.request().url();
      requests.geocoding.push(url);
      const u = new URL(url);
      const name = u.searchParams.get('name') || '';

      for (const [substr, delayMs] of Object.entries(state.geocodingDelayByQuery)) {
        if (name.toLowerCase().includes(substr.toLowerCase()) && delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
      }

      if (state.geocodingError) {
        await route.fulfill({
          status: typeof state.geocodingError === 'number' ? state.geocodingError : 500,
          contentType: 'application/json',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: JSON.stringify({ error: true }),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify(buildGeocodingFixture(name)),
      });
    });

    // 4. NWS Radar Stations (prevent external network dependency in deterministic tests)
    await page.route('https://api.weather.gov/radar/stations*', async (route) => {
      requests.nwsStations.push(route.request().url());
      await route.fulfill({
        status: 200,
        contentType: 'application/geo+json',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: JSON.stringify({ type: 'FeatureCollection', features: [] }),
      });
    });

    // 5. AWS unidata-nexrad-level2 S3 Bucket (ListObjectsV2 XML + Range 206/416)
    await page.route('https://unidata-nexrad-level2.s3.amazonaws.com/**', async (route) => {
      const req = route.request();
      const url = req.url();
      const u = new URL(url);
      const method = req.method();

      if (method === 'OPTIONS') {
        await route.fulfill({
          status: 200,
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
            'Access-Control-Allow-Headers': 'Range',
          },
          body: '',
        });
        return;
      }

      // ListObjectsV2 query
      if (u.searchParams.get('list-type') === '2') {
        requests.s3List.push(url);
        const prefix = u.searchParams.get('prefix') || '';
        const parts = prefix.split('/').filter(Boolean); // [YYYY, MM, DD, ICAO]
        const dayYmd =
          parts.length >= 3
            ? `${parts[0]}-${parts[1]}-${parts[2]}`
            : formatS3DateParts(anchorNowMs).ymd;
        const icao = (parts[3] || 'KTLX').toUpperCase();

        const delayMs = state.s3DelayByIcao[icao] || 0;
        if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

        if (state.s3ErrorByIcao[icao]) {
          await route.fulfill({
            status: state.s3ErrorByIcao[icao],
            contentType: 'application/xml',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: '<Error><Code>InternalError</Code></Error>',
          });
          return;
        }

        const todayYmd = formatS3DateParts(anchorNowMs).ymd;
        const isToday = dayYmd === todayYmd;

        let entries = [];
        if (state.offlineIcaos.has(icao) || (isToday && state.utcRolloverIcaos.has(icao))) {
          entries = [];
        } else {
          entries = getSeriesForDay(icao, dayYmd);
        }

        const xml = buildListObjectsV2Xml({
          prefix,
          entries,
          includeMdm: entries.length > 0,
        });
        await route.fulfill({
          status: 200,
          contentType: 'application/xml',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: xml,
        });
        return;
      }

      // Object GET / HEAD
      const key = u.pathname.replace(/^\/+/, '');
      const match = key.match(/^(\d{4})\/(\d{2})\/(\d{2})\/([A-Z0-9]{4})\//);
      const todayYmd = formatS3DateParts(anchorNowMs).ymd;
      const dayYmd = match ? `${match[1]}-${match[2]}-${match[3]}` : todayYmd;
      const icao = match ? match[4] : 'KTLX';

      const delayMs = state.s3DelayByIcao[icao] || 0;
      if (delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));

      const indexed = entryByKey.get(key);
      let found = null;
      let foundIndex = -1;
      if (indexed) {
        found = indexed.entry;
        foundIndex = indexed.seriesIndex;
      } else {
        const series = getSeriesForDay(icao, dayYmd);
        foundIndex = series.findIndex((s) => s.key === key);
        if (foundIndex >= 0) {
          found = series[foundIndex];
        } else {
          if (todayYmd !== dayYmd) {
            const todaySeries = getSeriesForDay(icao, todayYmd);
            foundIndex = todaySeries.findIndex((s) => s.key === key);
            if (foundIndex >= 0) {
              found = todaySeries[foundIndex];
            }
          }
          if (!found) {
            found = series[series.length - 1];
          }
        }
      }
      const isCorrupt =
        [...state.corruptScanKeys].some((pattern) => key.includes(pattern)) ||
        (foundIndex >= 0 && state.corruptScanIndices.has(foundIndex));
      if (isCorrupt) {
        requests.s3Range.push({ url, rangeHeader: req.headers()['range'] || null, status: 404 });
        await route.fulfill({
          status: 404,
          contentType: 'application/xml',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '<Error><Code>NoSuchKey</Code></Error>',
        });
        return;
      }

      const fullBuf = Buffer.from(found.buffer);
      const rangeHeader = req.headers()['range'] || req.headers()['Range'] || null;

      if (rangeHeader) {
        const m = rangeHeader.match(/bytes=(\d+)-(\d*)/);
        const start = m ? Number(m[1]) : 0;
        let end = m && m[2] !== '' ? Math.min(Number(m[2]), fullBuf.length - 1) : fullBuf.length - 1;

        // Optional mid-sweep truncation test: cap initial bytes=0-... response at end of specified LDM block
        if (start === 0 && state.truncateInitialRangeAtBlock != null) {
          const ldmMeta = getArchiveLdmMetadata(found.buffer);
          const targetBlk = ldmMeta[state.truncateInitialRangeAtBlock];
          if (targetBlk) {
            end = Math.min(end, targetBlk.endOffset - 1);
          }
        }

        if (start >= fullBuf.length || start > end) {
          requests.s3Range.push({ url, rangeHeader, status: 416 });
          await route.fulfill({
            status: 416,
            contentType: 'application/xml',
            headers: { 'Access-Control-Allow-Origin': '*' },
            body: '<Error><Code>InvalidRange</Code></Error>',
          });
          return;
        }

        const slice = fullBuf.subarray(start, end + 1);
        requests.s3Range.push({ url, rangeHeader, status: 206, bytesReturned: slice.length });
        // Deliberately omit Access-Control-Expose-Headers matching real S3 CORS!
        await route.fulfill({
          status: 206,
          contentType: 'application/octet-stream',
          headers: {
            'Access-Control-Allow-Origin': '*',
            'Content-Length': String(slice.length),
          },
          body: method === 'HEAD' ? Buffer.alloc(0) : slice,
        });
        return;
      }

      requests.s3Range.push({ url, rangeHeader: null, status: 200, bytesReturned: fullBuf.length });
      await route.fulfill({
        status: 200,
        contentType: 'application/octet-stream',
        headers: {
          'Access-Control-Allow-Origin': '*',
          'Content-Length': String(fullBuf.length),
        },
        body: method === 'HEAD' ? Buffer.alloc(0) : fullBuf,
      });
    });

    // 6. ESRI ArcGIS Online Basemap Tiles
    await page.route('https://server.arcgisonline.com/**', async (route) => {
      const url = route.request().url();
      requests.esriTiles.push(url);
      let tileBuf = TILE_PNG_DARK;
      if (url.includes('World_Light_Gray')) {
        tileBuf = url.includes('Reference') ? TILE_PNG_TRANSPARENT : TILE_PNG_LIGHT;
      } else if (url.includes('World_Imagery')) {
        tileBuf = TILE_PNG_SATELLITE;
      } else if (url.includes('Reference')) {
        tileBuf = TILE_PNG_TRANSPARENT;
      }
      await route.fulfill({
        status: 200,
        contentType: 'image/png',
        headers: { 'Access-Control-Allow-Origin': '*' },
        body: tileBuf,
      });
    });
  })();

  return { state, requests, ready: setupPromise };
}

// ---------------------------------------------------------------------------
// 6. Strict Page Error, Console, Subpath & Forbidden-Host Monitor
// ---------------------------------------------------------------------------
const DEFAULT_ALLOWED_EXTERNAL_STATUS_HOSTS = new Set([
  'api.open-meteo.com',
  'air-quality-api.open-meteo.com',
  'geocoding-api.open-meteo.com',
  'unidata-nexrad-level2.s3.amazonaws.com',
]);

export function attachStrictNetworkMonitor(
  page,
  {
    allowAppErrorPaths = [],
    allowOffline = false,
    allowExternalStatusErrors = false,
    allowedExternalErrorHosts = [],
  } = {}
) {
  const pageErrors = [];
  const consoleErrors = [];
  const appHttpErrors = [];
  const rootPathRequests = [];
  const forbiddenRequests = [];

  const allowedExternalHostSet =
    allowedExternalErrorHosts.length > 0
      ? new Set(allowedExternalErrorHosts.map((h) => h.toLowerCase()))
      : DEFAULT_ALLOWED_EXTERNAL_STATUS_HOSTS;

  const onPageError = (err) => {
    pageErrors.push(err?.stack || err?.message || String(err));
  };

  const onConsole = (msg) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    const locUrl = msg.location()?.url || '';
    // Ignore devbox sandbox Google Fonts 400/load noise
    if (locUrl.includes('fonts.googleapis.com') || locUrl.includes('fonts.gstatic.com')) return;
    if (/fonts\.(googleapis|gstatic)\.com/i.test(text)) return;
    if (allowOffline && /ERR_INTERNET_DISCONNECTED|Failed to fetch|net::ERR_/i.test(text)) return;
    if (
      (allowExternalStatusErrors || allowedExternalErrorHosts.length > 0) &&
      /^Failed to load resource: the server responded with a status of (4\d\d|5\d\d)\b/i.test(text)
    ) {
      let host = '';
      try {
        if (locUrl) host = new URL(locUrl).hostname.toLowerCase();
      } catch {
        host = '';
      }
      const isAppOrigin = !host || host === '127.0.0.1' || host === 'localhost';
      const isForbidden = host.includes('noaa-nexrad-level2.s3.amazonaws.com') || host.includes('cartocdn.com');
      if (!isAppOrigin && !isForbidden && allowedExternalHostSet.has(host)) {
        return;
      }
    }
    consoleErrors.push(`${text}${locUrl ? ` (${locUrl})` : ''}`);
  };

  const onRequest = (req) => {
    const urlStr = req.url();
    if (urlStr.startsWith('blob:') || urlStr.startsWith('data:')) return;
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      return;
    }

    if (u.hostname === '127.0.0.1' || u.hostname === 'localhost') {
      if (u.pathname !== '/healthz' && !u.pathname.startsWith('/WeatherAppTest-/')) {
        if (!allowAppErrorPaths.some((p) => u.pathname.includes(p))) {
          rootPathRequests.push(`${req.method()} ${u.pathname}`);
        }
      }
    }

    if (u.hostname.includes('noaa-nexrad-level2.s3.amazonaws.com') || u.hostname.includes('cartocdn.com')) {
      forbiddenRequests.push(urlStr);
    }
  };

  const onResponse = (res) => {
    const urlStr = res.url();
    let u;
    try {
      u = new URL(urlStr);
    } catch {
      return;
    }
    if ((u.hostname === '127.0.0.1' || u.hostname === 'localhost') && res.status() >= 400) {
      if (!allowAppErrorPaths.some((p) => u.pathname.includes(p))) {
        appHttpErrors.push(`${res.status()} ${u.pathname}`);
      }
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('request', onRequest);
  page.on('response', onResponse);

  return {
    pageErrors,
    consoleErrors,
    appHttpErrors,
    rootPathRequests,
    forbiddenRequests,
    reset() {
      pageErrors.length = 0;
      consoleErrors.length = 0;
      appHttpErrors.length = 0;
      rootPathRequests.length = 0;
      forbiddenRequests.length = 0;
    },
    assertClean() {
      const problems = [];
      if (pageErrors.length) problems.push(`pageErrors: ${pageErrors.join(' | ')}`);
      if (consoleErrors.length) problems.push(`consoleErrors: ${consoleErrors.join(' | ')}`);
      if (appHttpErrors.length) problems.push(`appHttpErrors: ${appHttpErrors.join(' | ')}`);
      if (rootPathRequests.length) problems.push(`rootPathRequests (outside /WeatherAppTest-/): ${rootPathRequests.join(' | ')}`);
      if (forbiddenRequests.length) problems.push(`forbiddenRequests (deprecated/watermarked hosts): ${forbiddenRequests.join(' | ')}`);
      if (problems.length > 0) {
        throw new Error(`Strict network/console monitor failed:\n${problems.join('\n')}`);
      }
    },
  };
}

export const attachPageMonitors = attachStrictNetworkMonitor;

// ---------------------------------------------------------------------------
// 7. Opaque-Box Radar Overlay Pixel Inspector
// ---------------------------------------------------------------------------
export async function getOverlayImagePixelStats(
  page,
  { previousSrc = null, previousHash = null, timeout = 15_000 } = {}
) {
  const deadline = Date.now() + timeout;

  await page.waitForFunction(
    ({ prevSrc }) => {
      const img = document.querySelector('[data-testid="radar-map-container"] img.leaflet-image-layer');
      if (!img || !img.complete || img.naturalWidth <= 0) return false;
      if (prevSrc) {
        const curSrc = img.getAttribute('src') || img.src || '';
        if (curSrc === prevSrc) return false;
      }
      return true;
    },
    { prevSrc: previousSrc },
    { timeout }
  );

  while (true) {
    const stats = await page.evaluate(() => {
      const img = document.querySelector('[data-testid="radar-map-container"] img.leaflet-image-layer');
      if (!img || !img.complete || img.naturalWidth <= 0) {
        return {
          src: null,
          naturalWidth: 0,
          naturalHeight: 0,
          opacity: 0,
          nonTransparentPixels: 0,
          purpleRfPixels: 0,
          distinctColors: 0,
          meanRed: 0,
          meanGreen: 0,
          meanBlue: 0,
          pixelHash: 0,
        };
      }

      const w = Math.min(img.naturalWidth || 0, 512);
      const h = Math.min(img.naturalHeight || 0, 512);
      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0, w, h);
      const data = ctx.getImageData(0, 0, w, h).data;

      let nonTransparentPixels = 0;
      let purpleRfPixels = 0;
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let hash = 2166136261;
      const colorBuckets = new Set();

      for (let i = 0; i < data.length; i += 4) {
        const r = data[i];
        const g = data[i + 1];
        const b = data[i + 2];
        const a = data[i + 3];
        if (a > 10) {
          nonTransparentPixels++;
          sumR += r;
          sumG += g;
          sumB += b;
          colorBuckets.add(((r >> 4) << 8) | ((g >> 4) << 4) | (b >> 4));
          // Range Folded #90009f -> (144, 0, 159)
          if (r >= 120 && r <= 170 && g <= 25 && b >= 135 && b <= 185) {
            purpleRfPixels++;
          }
          hash ^= (r << 16) ^ (g << 8) ^ b;
          hash = Math.imul(hash, 16777619) >>> 0;
        }
      }

      return {
        src: img.getAttribute('src') || img.src,
        naturalWidth: img.naturalWidth,
        naturalHeight: img.naturalHeight,
        opacity: Number.parseFloat(getComputedStyle(img).opacity || '1'),
        nonTransparentPixels,
        purpleRfPixels,
        distinctColors: colorBuckets.size,
        meanRed: nonTransparentPixels ? Math.round(sumR / nonTransparentPixels) : 0,
        meanGreen: nonTransparentPixels ? Math.round(sumG / nonTransparentPixels) : 0,
        meanBlue: nonTransparentPixels ? Math.round(sumB / nonTransparentPixels) : 0,
        pixelHash: hash,
      };
    });

    const srcReady = !previousSrc || (stats.src && stats.src !== previousSrc);
    const hashReady = previousHash === null || stats.pixelHash !== previousHash;
    if ((stats.naturalWidth > 0 && srcReady && hashReady) || Date.now() >= deadline) {
      return stats;
    }
    await page.waitForTimeout(50);
  }
}

// ---------------------------------------------------------------------------
// 8. Shared E2E Page Setup Helper
// ---------------------------------------------------------------------------
export async function bootMockedApp(page, mockOptions = {}, monitorOptions = {}) {
  const monitor = attachStrictNetworkMonitor(page, monitorOptions);
  const mocks = installDeterministicMocks(page, mockOptions);
  await mocks.ready;
  await page.goto(mockOptions.hash ? `./${mockOptions.hash}` : './');
  await page.locator('[data-testid="current-weather-hero"]').waitFor({ state: 'visible' });
  return { monitor, mocks };
}
