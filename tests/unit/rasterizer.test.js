import { describe, expect, it, vi } from 'vitest';
import {
  getColorForPhysicalValue,
  getColorLut,
  getLegendStops,
  packAbgr
} from '../../src/radar/colorTables.js';
import {
  EARTH_RADIUS_M,
  EFFECTIVE_EARTH_RADIUS_M,
  computeSweepBounds,
  groundToSlant,
  inverseMercatorY,
  mercatorY,
  rasterizeSweep,
  slantToGround
} from '../../src/radar/rasterizer.js';

/**
 * Extract [r, g, b, a] from packed uint32 in host Uint8ClampedArray byte order.
 * @param {number} packed
 * @returns {[number, number, number, number]}
 */
function unpackRgba(packed) {
  const u32 = new Uint32Array([packed]);
  const u8 = new Uint8ClampedArray(u32.buffer);
  return [u8[0], u8[1], u8[2], u8[3]];
}

describe('src/radar/colorTables.js & src/radar/rasterizer.js', () => {
  it('packs RGBA bytes consistently into Uint32Array backed by Uint8ClampedArray', () => {
    const packed = packAbgr(4, 233, 231, 255);
    expect(unpackRgba(packed)).toEqual([4, 233, 231, 255]);
  });

  it('builds official NWS LUTs for REF (with/without Clear-Air), VEL (kt & RF), RHO, and 16-bit ZDR', () => {
    // REF precip vs Clear-Air
    const refPrecip = getColorLut('REF', { showClearAir: false });
    expect(refPrecip).toHaveLength(256);
    expect(refPrecip[0]).toBe(0);
    expect(unpackRgba(refPrecip[1])).toEqual([144, 0, 159, 255]); // #90009f
    // raw=46 -> (46-66)/2 = -10 dBZ (transparent in precip mode)
    expect(refPrecip[46]).toBe(0);
    // raw=76 -> 5 dBZ (#04e9e7), raw=166 -> 50 dBZ (#fd0000)
    expect(unpackRgba(refPrecip[76])).toEqual([4, 233, 231, 255]);
    expect(unpackRgba(refPrecip[166])).toEqual([253, 0, 0, 255]);

    const refClear = getColorLut('REF', { showClearAir: true });
    expect(unpackRgba(refClear[46])).toEqual([204, 204, 153, 255]); // -10 dBZ #cccc99

    // VEL: raw=1 MUST be Range Folded #90009f, not extreme inbound
    const velLut = getColorLut('VEL');
    expect(velLut[0]).toBe(0);
    expect(unpackRgba(velLut[1])).toEqual([144, 0, 159, 255]);
    // +32.92 m/s (~64 kt): raw = round(32.92 * 2 + 129) = 195
    const posVel = unpackRgba(velLut[195]);
    expect(posVel[0]).toBeGreaterThan(240); // red/pink outbound
    // -32.92 m/s (~-64 kt): raw = round(-32.92 * 2 + 129) = 63
    const negVel = unpackRgba(velLut[63]);
    expect(negVel[2]).toBeGreaterThan(200); // cyan inbound

    // RHO
    const rhoLut = getColorLut('RHO');
    expect(unpackRgba(rhoLut[1])).toEqual([119, 0, 125, 255]); // #77007d
    // raw=230 -> (230 - (-60.5)) / 300 = 0.9683 -> near 0.97 red
    const rhoHigh = unpackRgba(rhoLut[230]);
    expect(rhoHigh[0]).toBeGreaterThan(200);

    // 16-bit ZDR default (scale=32, offset=418) + custom scale/offset
    const zdrLut = getColorLut('ZDR');
    expect(zdrLut.length).toBeGreaterThanOrEqual(2048);
    expect(unpackRgba(zdrLut[1])).toEqual([144, 0, 159, 255]);
    // -2.0 dB => raw = 354 (#0000ff)
    expect(unpackRgba(zdrLut[354])).toEqual([0, 0, 255, 255]);
    // 0.0 dB => raw = 418 (#00ffff)
    expect(unpackRgba(zdrLut[418])).toEqual([0, 255, 255, 255]);
    // +7.0 dB => raw = 642 (#ff00ff)
    expect(unpackRgba(zdrLut[642])).toEqual([255, 0, 255, 255]);

    const zdrCustom = getColorLut('ZDR', { scale: 16, offset: 128 });
    // +2.0 dB at scale=16, offset=128 => raw = 160 (#00ff00)
    expect(unpackRgba(zdrCustom[160])).toEqual([0, 255, 0, 255]);

    // Physical value helper matches LUT
    expect(getColorForPhysicalValue('ZDR', 2.0)).toBe(zdrLut[482]);
  });

  it('returns accurate legend stops for REF, VEL (imperial/metric), RHO, and ZDR', () => {
    const refLegend = getLegendStops('REF', { showClearAir: false });
    expect(refLegend.unit).toBe('dBZ');
    expect(refLegend.stops[0].value).toBe(5);

    const refClearLegend = getLegendStops('REF', { showClearAir: true });
    expect(refClearLegend.stops[0].value).toBe(-20);

    const velKt = getLegendStops('VEL', { unitSystem: 'imperial' });
    const velMs = getLegendStops('VEL', { unitSystem: 'metric' });
    expect(velKt.unit).toBe('kt');
    expect(velMs.unit).toBe('m/s');
    expect(velKt.rangeFoldedColor).toBe('#90009f');
    expect(velMs.stops[0].value).toBeLessThan(velKt.stops[0].value * -0.4 * -1);

    expect(getLegendStops('RHO').unit).toBe('CC');
    expect(getLegendStops('ZDR').unit).toBe('dB');
  });

  it('computes 4/3 Earth-radius slantToGround/groundToSlant and Mercator roundtrips to <1e-6 accuracy', () => {
    expect(EFFECTIVE_EARTH_RADIUS_M).toBeCloseTo((4 / 3) * EARTH_RADIUS_M, 4);

    for (const [slantM, elevDeg] of [
      [460_000, 0.5],
      [300_000, 0.5],
      [62_000, 19.5]
    ]) {
      const elevRad = (elevDeg * Math.PI) / 180;
      const groundM = slantToGround(slantM, elevRad);
      const roundtrip = groundToSlant(groundM, elevRad);
      expect(Math.abs(roundtrip - slantM)).toBeLessThan(1e-5);
    }

    for (const lat of [-70, -35.3, 0, 35.33336, 60.7259]) {
      expect(inverseMercatorY(mercatorY(lat))).toBeCloseTo(lat, 9);
    }
  });

  it('eliminates high-latitude Web Mercator northward drift and handles 360->0 azimuth wrap-around', () => {
    // High-latitude test at PAHG (60.7259N) where naive equirectangular drifts ~29.8 km north!
    // Put a physical echo ONLY at the exact radar ring ~100 km due East (90 deg) and ~100 km due West (270 deg),
    // i.e., latitude ~= siteLat. In Mercator image coordinates, siteLat sits BELOW py = size/2 (closer to south),
    // NOT at py = size/2! Let's verify pixels land at exact inverseMercatorY(siteLat) row.
    const siteLat = 60.7259;
    const siteLon = -151.3515;
    const gateCount = 800; // 202 km max range
    const firstGateRangeM = 2125;
    const gateIntervalM = 250;

    // Fill gates around 100 km (gate ~391) with 45 dBZ (raw=156) across all radials except a 30-deg missing gap around South (165..195 deg)
    const radials = [];
    for (let deg = 0; deg < 360; deg += 1) {
      if (deg >= 165 && deg <= 195) continue; // intentional missing sector due South
      const gates = new Uint8Array(gateCount);
      for (let g = 385; g <= 400; g++) {
        gates[g] = 156;
      }
      radials.push({
        azimuthNumber: deg + 1,
        azimuthAngle: deg,
        elevationNumber: 1,
        elevationAngle: 0.5,
        cutSector: 1,
        azimuthResolution: 2,
        radialStatus: 1,
        collectionTimeMs: 0,
        nyquistVelocityMs: 0,
        unambigRangeKm: 0,
        moments: {
          REF: {
            name: 'REF',
            gateCount,
            firstGateRangeM,
            gateIntervalM,
            dataWordSize: 8,
            scale: 2,
            offset: 66,
            gates
          }
        }
      });
    }

    const sweep = {
      elevationNumber: 1,
      elevationAngleDeg: 0.5,
      vcp: 215,
      scanTimeMs: Date.UTC(2026, 11, 24, 6, 0, 0),
      nyquistVelocityMs: 0,
      unambigRangeKm: 0,
      firstGateRangeM,
      gateIntervalM,
      gateCount,
      maxRangeKm: (firstGateRangeM + (gateCount - 1) * gateIntervalM) / 1000,
      dataWordSize: 8,
      scale: 2,
      offset: 66,
      isComplete: true,
      radials
    };

    const size = 256;
    const out = rasterizeSweep(sweep, {
      volumeKey: 'test-pahg',
      icao: 'PAHG',
      product: 'REF',
      siteLat,
      siteLon,
      size
    });

    expect(out.width).toBe(size);
    expect(out.height).toBe(size);
    expect(out.rgba).toHaveLength(size * size * 4);

    // Check Web Mercator row corresponding to siteLat (due East/West of radar):
    const [[southLat], [northLat]] = out.bounds;
    const yN = mercatorY(northLat);
    const yS = mercatorY(southLat);
    const ySite = mercatorY(siteLat);
    const expectedSiteRow = Math.floor(((yN - ySite) / (yN - yS)) * size);
    // At 60.7N, Mercator site row is noticeably south of size/2 (128)!
    expect(expectedSiteRow).toBeGreaterThan(129);

    // Find pixel row of the East ring peak (~3/4 across width at x = ~192)
    let eastHitRows = [];
    for (let py = 0; py < size; py++) {
      // Scan columns on East half (px 180..205)
      for (let px = 180; px <= 205; px++) {
        const idx = (py * size + px) * 4;
        if (out.rgba[idx + 3] === 255) {
          eastHitRows.push(py);
          break;
        }
      }
    }
    const minRow = Math.min(...eastHitRows);
    const maxRow = Math.max(...eastHitRows);
    // The East ring should straddle expectedSiteRow (shifted by Web Mercator), NOT center row 128!
    expect(expectedSiteRow).toBeGreaterThanOrEqual(minRow - 2);
    expect(expectedSiteRow).toBeLessThanOrEqual(maxRow + 2);

    // Check 359->0 wrap-around due North (px = size / 2, upper half) has painted pixels
    let northHits = 0;
    for (let py = 0; py < expectedSiteRow; py++) {
      const idx = (py * size + Math.floor(size / 2)) * 4;
      if (out.rgba[idx + 3] === 255) northHits += 1;
    }
    expect(northHits).toBeGreaterThan(0);

    // Check intentional South gap (px = size / 2, lower half) remains completely transparent
    let southHits = 0;
    for (let py = expectedSiteRow + 5; py < size; py++) {
      const idx = (py * size + Math.floor(size / 2)) * 4;
      if (out.rgba[idx + 3] === 255) southHits += 1;
    }
    expect(southHits).toBe(0);
  });

  it('rasterizes 16-bit ZDR and Range-Folded VEL pixels accurately', () => {
    const gateCount = 200;
    const radials = [];
    for (let deg = 0; deg < 360; deg += 1) {
      const zdrGates = new Uint16Array(gateCount).fill(482); // +2.0 dB => #00ff00
      zdrGates[50] = 1; // RF => #90009f
      radials.push({
        azimuthNumber: deg + 1,
        azimuthAngle: deg,
        elevationNumber: 1,
        elevationAngle: 0.5,
        cutSector: 1,
        azimuthResolution: 2,
        radialStatus: 1,
        collectionTimeMs: 0,
        nyquistVelocityMs: 25,
        unambigRangeKm: 150,
        moments: {
          ZDR: {
            name: 'ZDR',
            gateCount,
            firstGateRangeM: 2125,
            gateIntervalM: 250,
            dataWordSize: 16,
            scale: 32,
            offset: 418,
            gates: zdrGates
          }
        }
      });
    }

    const sweep = {
      elevationNumber: 1,
      elevationAngleDeg: 0.5,
      vcp: 215,
      scanTimeMs: 0,
      nyquistVelocityMs: 25,
      unambigRangeKm: 150,
      firstGateRangeM: 2125,
      gateIntervalM: 250,
      gateCount,
      maxRangeKm: 52,
      dataWordSize: 16,
      scale: 32,
      offset: 418,
      isComplete: true,
      radials
    };

    const out = rasterizeSweep(sweep, {
      product: 'ZDR',
      siteLat: 35.33336,
      siteLon: -97.27776,
      size: 128
    });

    let greenPixels = 0;
    let rfPixels = 0;
    for (let i = 0; i < out.rgba.length; i += 4) {
      const r = out.rgba[i];
      const g = out.rgba[i + 1];
      const b = out.rgba[i + 2];
      const a = out.rgba[i + 3];
      if (a === 255 && r === 0 && g === 255 && b === 0) greenPixels += 1;
      if (a === 255 && r === 144 && g === 0 && b === 159) rfPixels += 1;
    }

    expect(greenPixels).toBeGreaterThan(500);
    expect(rfPixels).toBeGreaterThan(0);

    // Also verify computeSweepBounds returns valid SW/NE bounds
    const bounds = computeSweepBounds(35.33336, -97.27776, 460_000);
    expect(bounds[0][0]).toBeLessThan(35.33336);
    expect(bounds[1][0]).toBeGreaterThan(35.33336);
    expect(bounds[0][1]).toBeLessThan(-97.27776);
    expect(bounds[1][1]).toBeGreaterThan(-97.27776);
  });

  it('normalizes invalid rasterizeSweep size, guards non-finite coords, and keeps ySpan > 0 at extreme polar latitudes', () => {
    const gateCount = 40;
    const gates = new Uint8Array(gateCount).fill(150);
    const radials = [];
    for (let deg = 0; deg < 360; deg += 1) {
      radials.push({
        azimuthNumber: deg + 1,
        azimuthAngle: deg,
        elevationNumber: 1,
        elevationAngle: 0.5,
        cutSector: 1,
        azimuthResolution: 2,
        radialStatus: 1,
        collectionTimeMs: 0,
        nyquistVelocityMs: 0,
        unambigRangeKm: 0,
        moments: {
          REF: {
            name: 'REF',
            gateCount,
            firstGateRangeM: 2125,
            gateIntervalM: 250,
            dataWordSize: 8,
            scale: 2,
            offset: 66,
            gates
          }
        }
      });
    }
    const sweep = {
      elevationNumber: 1,
      elevationAngleDeg: 0.5,
      vcp: 215,
      scanTimeMs: 0,
      nyquistVelocityMs: 0,
      unambigRangeKm: 0,
      firstGateRangeM: 2125,
      gateIntervalM: 250,
      gateCount,
      maxRangeKm: 12,
      dataWordSize: 8,
      scale: 2,
      offset: 66,
      isComplete: true,
      radials
    };

    for (const badSize of [-1, 0, Number.NaN, Number.POSITIVE_INFINITY]) {
      const out = rasterizeSweep(sweep, {
        siteLat: 35.33336,
        siteLon: -97.27776,
        size: badSize
      });
      expect(out.width).toBe(1024);
      expect(out.height).toBe(1024);
      expect(out.rgba).toHaveLength(1024 * 1024 * 4);
    }

    expect(() =>
      rasterizeSweep(sweep, { siteLat: Number.NaN, siteLon: -97.27776, size: 32 })
    ).toThrow(RangeError);
    expect(() => computeSweepBounds(Number.NaN, 0, 460_000)).toThrow(RangeError);

    for (const polarLat of [85.05, 90, -90]) {
      const bounds = computeSweepBounds(polarLat, 0, 460_000);
      const yS = mercatorY(bounds[0][0]);
      const yN = mercatorY(bounds[1][0]);
      expect(Number.isFinite(yS)).toBe(true);
      expect(Number.isFinite(yN)).toBe(true);
      expect(yN - yS).toBeGreaterThan(0);

      const polarOut = rasterizeSweep(sweep, { siteLat: polarLat, siteLon: 0, size: 64 });
      expect(polarOut.bounds.flat().every(Number.isFinite)).toBe(true);
      expect(polarOut.rgba).toHaveLength(64 * 64 * 4);
    }

    // At 85.05N, southern half of sweep lies within Web Mercator and renders pixels
    const boundaryOut = rasterizeSweep(sweep, { siteLat: 85.05, siteLon: 0, size: 64 });
    expect(boundaryOut.rgba.some((v) => v > 0)).toBe(true);
  });

  it('matches reference rasterization math bit-for-bit on cold and warm calls and reuses cached polar grids', () => {
    /**
     * Reference implementation of the original unoptimized per-pixel rasterization math.
     * @param {Parameters<typeof rasterizeSweep>[0]} decodedSweep
     * @param {{ product: 'REF' | 'VEL' | 'RHO' | 'ZDR', siteLat: number, siteLon: number, size: number, showClearAir?: boolean }} opts
     */
    function referenceRasterize(decodedSweep, opts) {
      const DEG_TO_RAD = Math.PI / 180;
      const RAD_TO_DEG = 180 / Math.PI;
      const MAX_AZIMUTH_GAP_DEG = 2.0;
      const { product, siteLat, siteLon, size, showClearAir = false } = opts;
      const elevRad = decodedSweep.elevationAngleDeg * DEG_TO_RAD;
      const firstGateRangeM = decodedSweep.firstGateRangeM;
      const gateIntervalM = decodedSweep.gateIntervalM;
      const gateCount = decodedSweep.gateCount;
      const maxSlantM = firstGateRangeM + (gateCount - 1) * gateIntervalM;
      const maxGroundM = slantToGround(maxSlantM, elevRad);
      const firstGateGroundM = firstGateRangeM > 0 ? slantToGround(firstGateRangeM, elevRad) : 0;
      const [[southLat, westLon], [northLat, eastLon]] = computeSweepBounds(
        siteLat,
        siteLon,
        maxGroundM
      );
      const yN = mercatorY(northLat);
      const yS = mercatorY(southLat);
      const ySpan = yN - yS;
      const lonSpan = eastLon - westLon;
      const rgba = new Uint8ClampedArray(size * size * 4);
      const rgba32 = new Uint32Array(rgba.buffer, rgba.byteOffset, rgba.byteLength >>> 2);
      const lut = getColorLut(product, {
        showClearAir,
        scale: decodedSweep.scale,
        offset: decodedSweep.offset
      });
      const radials = decodedSweep.radials;
      const n = radials.length;
      const slots = n <= 360 ? 360 : 720;
      const slotStepDeg = 360 / slots;
      const radialLut = new Int16Array(slots).fill(-1);
      for (let k = 0; k < slots; k++) {
        const targetDeg = (k + 0.5) * slotStepDeg;
        let lo = 0;
        let hi = n;
        while (lo < hi) {
          const mid = (lo + hi) >>> 1;
          if (radials[mid].azimuthAngle < targetDeg) lo = mid + 1;
          else hi = mid;
        }
        const idxRight = lo % n;
        const idxLeft = (lo - 1 + n) % n;
        const diffA = Math.abs(radials[idxRight].azimuthAngle - targetDeg);
        const diffRight = Math.min(diffA, 360 - diffA);
        const diffB = Math.abs(radials[idxLeft].azimuthAngle - targetDeg);
        const diffLeft = Math.min(diffB, 360 - diffB);
        const bestIdx = diffLeft <= diffRight ? idxLeft : idxRight;
        if (Math.min(diffLeft, diffRight) <= MAX_AZIMUTH_GAP_DEG) {
          radialLut[k] = bestIdx;
        }
      }
      const momentGates = radials.map((r) => r.moments[product]?.gates ?? null);
      const lat0Rad = siteLat * DEG_TO_RAD;
      const sinLat0 = Math.sin(lat0Rad);
      const cosLat0 = Math.cos(lat0Rad);
      for (let py = 0; py < size; py++) {
        const latRad = inverseMercatorY(yN - ((py + 0.5) / size) * ySpan) * DEG_TO_RAD;
        const sinLat = Math.sin(latRad);
        const cosLat = Math.cos(latRad);
        const sinHalfDLat = Math.sin((latRad - lat0Rad) * 0.5);
        const sinHalfDLatSq = sinHalfDLat * sinHalfDLat;
        const cosLat0CosLat = cosLat0 * cosLat;
        for (let px = 0; px < size; px++) {
          const lonDeg = westLon + ((px + 0.5) / size) * lonSpan;
          const dLon = (lonDeg - siteLon) * DEG_TO_RAD;
          const sHalf = Math.sin(dLon * 0.5);
          const a = sinHalfDLatSq + cosLat0CosLat * sHalf * sHalf;
          const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
          const groundM = EARTH_RADIUS_M * c;
          if (groundM > maxGroundM || groundM < firstGateGroundM) continue;
          const slantM = groundToSlant(groundM, elevRad);
          const gateIdx = Math.floor((slantM - firstGateRangeM) / gateIntervalM);
          if (gateIdx < 0 || gateIdx >= gateCount) continue;
          const thetaRad = Math.atan2(
            Math.sin(dLon) * cosLat,
            cosLat0 * sinLat - sinLat0 * cosLat * Math.cos(dLon)
          );
          const thetaDeg = (((thetaRad * RAD_TO_DEG) % 360) + 360) % 360;
          const slotIdx = Math.floor(thetaDeg / slotStepDeg) % slots;
          const radialIdx = radialLut[slotIdx];
          if (radialIdx < 0) continue;
          const gates = momentGates[radialIdx];
          if (!gates || gateIdx >= gates.length) continue;
          const raw = gates[gateIdx];
          if (raw === 0) continue;
          const color =
            raw < lut.length
              ? lut[raw]
              : getColorForPhysicalValue(
                  product,
                  decodedSweep.scale === 0 ? raw : (raw - decodedSweep.offset) / decodedSweep.scale,
                  { showClearAir }
                );
          if (color !== 0) rgba32[py * size + px] = color;
        }
      }
      return rgba;
    }

    /**
     * Build a synthetic 720-radial super-resolution sweep with configurable sector gap and value offset.
     */
    function makeSuperResSweep(valueShift, skipSector) {
      const gateCount = 600;
      const firstGateRangeM = 2125;
      const gateIntervalM = 250;
      const radials = [];
      for (let i = 0; i < 720; i++) {
        const deg = i * 0.5;
        if (skipSector && deg >= 120 && deg <= 150) continue;
        const gates = new Uint8Array(gateCount);
        for (let g = 0; g < gateCount; g++) {
          gates[g] = (i + g) % 9 === 0 ? 0 : 76 + ((i * 3 + g + valueShift) % 100);
        }
        radials.push({
          azimuthNumber: i + 1,
          azimuthAngle: deg,
          elevationNumber: 1,
          elevationAngle: 0.5,
          cutSector: 1,
          azimuthResolution: 1,
          radialStatus: 1,
          collectionTimeMs: 0,
          nyquistVelocityMs: 0,
          unambigRangeKm: 0,
          moments: {
            REF: {
              name: 'REF',
              gateCount,
              firstGateRangeM,
              gateIntervalM,
              dataWordSize: 8,
              scale: 2,
              offset: 66,
              gates
            }
          }
        });
      }
      return {
        elevationNumber: 1,
        elevationAngleDeg: 0.5,
        vcp: 215,
        scanTimeMs: Date.UTC(2026, 11, 24, 6, 0, 0),
        nyquistVelocityMs: 0,
        unambigRangeKm: 0,
        firstGateRangeM,
        gateIntervalM,
        gateCount,
        maxRangeKm: (firstGateRangeM + (gateCount - 1) * gateIntervalM) / 1000,
        dataWordSize: 8,
        scale: 2,
        offset: 66,
        isComplete: true,
        radials
      };
    }

    const sweepCold = makeSuperResSweep(0, false);
    const sweepWarmWithGap = makeSuperResSweep(17, true);
    // Use a distinct coordinate so the first call is guaranteed to be a cold cache miss
    const siteLat = 35.41234;
    const siteLon = -97.31234;
    const size = 192;

    const atan2Spy = vi.spyOn(Math, 'atan2');
    try {
      const coldOut = rasterizeSweep(sweepCold, {
        product: 'REF',
        siteLat,
        siteLon,
        size
      });
      const coldAtan2Calls = atan2Spy.mock.calls.length;
      expect(coldAtan2Calls).toBeGreaterThan(1000);

      atan2Spy.mockClear();
      const warmOut = rasterizeSweep(sweepWarmWithGap, {
        product: 'REF',
        siteLat,
        siteLon,
        size,
        showClearAir: true
      });
      // Warm call with identical geometry must reuse cached polar grid with zero trig bearing calls
      expect(atan2Spy.mock.calls.length).toBe(0);

      const expectedCold = referenceRasterize(sweepCold, {
        product: 'REF',
        siteLat,
        siteLon,
        size
      });
      const expectedWarm = referenceRasterize(sweepWarmWithGap, {
        product: 'REF',
        siteLat,
        siteLon,
        size,
        showClearAir: true
      });

      expect(Buffer.compare(Buffer.from(coldOut.rgba), Buffer.from(expectedCold))).toBe(0);
      expect(Buffer.compare(Buffer.from(warmOut.rgba), Buffer.from(expectedWarm))).toBe(0);
      // Verify the warm sweep actually differs from the cold sweep (sector gap + shifted values)
      expect(Buffer.compare(Buffer.from(coldOut.rgba), Buffer.from(warmOut.rgba))).not.toBe(0);
    } finally {
      atan2Spy.mockRestore();
    }
  });

  it('evicts oldest polar grid cache entries past LRU capacity and handles gateCount > 65535', () => {
    const radials = [];
    const gates = new Uint8Array(64).fill(156);
    for (let deg = 0; deg < 360; deg += 1) {
      radials.push({
        azimuthNumber: deg + 1,
        azimuthAngle: deg,
        elevationNumber: 1,
        elevationAngle: 0.5,
        cutSector: 1,
        azimuthResolution: 2,
        radialStatus: 1,
        collectionTimeMs: 0,
        nyquistVelocityMs: 0,
        unambigRangeKm: 0,
        moments: {
          REF: {
            name: 'REF',
            gateCount: 64,
            firstGateRangeM: 2125,
            gateIntervalM: 250,
            dataWordSize: 8,
            scale: 2,
            offset: 66,
            gates
          }
        }
      });
    }
    const baseSweep = {
      elevationNumber: 1,
      elevationAngleDeg: 0.5,
      vcp: 215,
      scanTimeMs: 0,
      nyquistVelocityMs: 0,
      unambigRangeKm: 0,
      firstGateRangeM: 2125,
      gateIntervalM: 250,
      gateCount: 64,
      maxRangeKm: 18,
      dataWordSize: 8,
      scale: 2,
      offset: 66,
      isComplete: true,
      radials
    };

    const atan2Spy = vi.spyOn(Math, 'atan2');
    try {
      // Populate 9 distinct geometries (exceeding bounded 8-entry LRU cache)
      for (let i = 0; i < 9; i++) {
        rasterizeSweep(baseSweep, {
          siteLat: 30 + i * 0.123,
          siteLon: -95 - i * 0.123,
          size: 48
        });
      }

      // Most recently used entry (i = 8) must still be cached (0 Math.atan2 calls)
      atan2Spy.mockClear();
      rasterizeSweep(baseSweep, {
        siteLat: 30 + 8 * 0.123,
        siteLon: -95 - 8 * 0.123,
        size: 48
      });
      expect(atan2Spy.mock.calls.length).toBe(0);

      // Oldest entry (i = 0) must have been evicted and rebuilt (>0 Math.atan2 calls)
      atan2Spy.mockClear();
      rasterizeSweep(baseSweep, {
        siteLat: 30,
        siteLon: -95,
        size: 48
      });
      expect(atan2Spy.mock.calls.length).toBeGreaterThan(0);
    } finally {
      atan2Spy.mockRestore();
    }

    // Verify gateCount > 65535 uses Uint32Array gateIndices without 16-bit wraparound
    const highGateCount = 70000;
    const highGates = new Uint8Array(highGateCount);
    highGates.fill(156, 66000, 69999);
    const highRadials = radials.map((r) => ({
      ...r,
      moments: {
        REF: {
          ...r.moments.REF,
          gateCount: highGateCount,
          gateIntervalM: 5,
          gates: highGates
        }
      }
    }));
    const highGateSweep = {
      ...baseSweep,
      gateCount: highGateCount,
      gateIntervalM: 5,
      maxRangeKm: (2125 + (highGateCount - 1) * 5) / 1000,
      radials: highRadials
    };
    const highOut = rasterizeSweep(highGateSweep, {
      siteLat: 35.5,
      siteLon: -97.5,
      size: 64
    });
    expect(highOut.rgba.some((v) => v > 0)).toBe(true);
  });
});
