import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  S3_ARCHIVE_BUCKET_URL,
  fetchScanRange,
  listRecentScans,
  parseListObjectsXml,
  parseScanTimeMs
} from '../../src/radar/s3Client.js';

/**
 * Build a minimal S3 ListObjectsV2 XML string.
 * @param {Array<{ key: string, size: number, lastModified?: string }>} items
 * @param {{ isTruncated?: boolean, nextToken?: string | null }} [opts]
 * @returns {string}
 */
function buildListXml(items, opts = {}) {
  const contents = items
    .map(
      (item) => `<Contents>
    <Key>${item.key}</Key>
    <LastModified>${item.lastModified ?? '2026-12-24T00:10:00.000Z'}</LastModified>
    <Size>${item.size}</Size>
  </Contents>`
    )
    .join('\n');

  const trunc = opts.isTruncated ? 'true' : 'false';
  const tokenTag = opts.nextToken
    ? `<NextContinuationToken>${opts.nextToken}</NextContinuationToken>`
    : '';

  return `<?xml version="1.0" encoding="UTF-8"?>
<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
  <Name>unidata-nexrad-level2</Name>
  <IsTruncated>${trunc}</IsTruncated>
  ${tokenTag}
  ${contents}
</ListBucketResult>`;
}

describe('src/radar/s3Client.js', () => {
  const originalDomParser = globalThis.DOMParser;

  afterEach(() => {
    globalThis.DOMParser = originalDomParser;
  });

  it('uses unidata-nexrad-level2 bucket and never deprecated noaa-nexrad-level2', () => {
    expect(S3_ARCHIVE_BUCKET_URL).toBe('https://unidata-nexrad-level2.s3.amazonaws.com/');
    expect(S3_ARCHIVE_BUCKET_URL).not.toContain('noaa-nexrad-level2');
  });

  it('parses ListObjectsV2 XML identically with DOMParser and with DOMParser absent (fallback)', () => {
    const xml = buildListXml(
      [
        {
          key: '2026/12/24/KTLX/KTLX20261224_001000_V06',
          size: 1809449,
          lastModified: '2026-12-24T00:15:10.000Z'
        },
        {
          key: '2026/12/24/KTLX/KTLX20261224_001000_V06_MDM',
          size: 747873,
          lastModified: '2026-12-24T00:15:12.000Z'
        }
      ],
      { isTruncated: true, nextToken: 'tok+abc&amp;123' }
    );

    expect(typeof globalThis.DOMParser).toBe('function');
    const viaDomParser = parseListObjectsXml(xml);

    // @ts-expect-error testing fallback when DOMParser is absent in WebWorker/Node
    globalThis.DOMParser = undefined;
    const viaFallback = parseListObjectsXml(xml);

    expect(viaDomParser).toEqual(viaFallback);
    expect(viaDomParser.isTruncated).toBe(true);
    expect(viaDomParser.nextContinuationToken).toBe('tok+abc&123');
    expect(viaDomParser.keys).toHaveLength(2);
    expect(viaDomParser.keys[0]).toEqual({
      key: '2026/12/24/KTLX/KTLX20261224_001000_V06',
      size: 1809449,
      lastModified: '2026-12-24T00:15:10.000Z'
    });
  });

  it('parses UTC scanTimeMs from _V06 and _V08 keys while rejecting _MDM', () => {
    expect(parseScanTimeMs('2026/12/24/KTLX/KTLX20261224_055422_V06')).toBe(
      Date.UTC(2026, 11, 24, 5, 54, 22)
    );
    expect(parseScanTimeMs('2026/12/24/TORD/TORD20261224_055044_V08')).toBe(
      Date.UTC(2026, 11, 24, 5, 50, 44)
    );
    expect(parseScanTimeMs('2026/12/24/KTLX/KTLX20261224_000012_V06_MDM')).toBeNull();
  });

  it('filters out *_MDM and paginates via continuation-token to reach latest scans', async () => {
    const fetchMock = vi.fn(async (url) => {
      const u = new URL(String(url));
      const token = u.searchParams.get('continuation-token');
      if (!token) {
        return {
          ok: true,
          status: 200,
          text: async () =>
            buildListXml(
              [
                { key: '2026/12/24/KTLX/KTLX20261224_010000_V06', size: 1000 },
                { key: '2026/12/24/KTLX/KTLX20261224_010000_V06_MDM', size: 500 }
              ],
              { isTruncated: true, nextToken: 'page2' }
            )
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          buildListXml([
            { key: '2026/12/24/KTLX/KTLX20261224_020000_V06', size: 2000 },
            { key: '2026/12/24/KTLX/KTLX20261224_021000_V06_MDM', size: 600 },
            { key: '2026/12/24/KTLX/KTLX20261224_022000_V06', size: 2200 }
          ])
      };
    });

    const scans = await listRecentScans('ktlx', {
      limit: 2,
      now: new Date('2026-12-24T03:00:00Z'),
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(scans.map((s) => s.key)).toEqual([
      '2026/12/24/KTLX/KTLX20261224_020000_V06',
      '2026/12/24/KTLX/KTLX20261224_022000_V06'
    ]);
    expect(scans[0].icao).toBe('KTLX');
    expect(scans[0].url).toBe(`${S3_ARCHIVE_BUCKET_URL}2026/12/24/KTLX/KTLX20261224_020000_V06`);
  });

  it('handles UTC midnight rollover by merging yesterday tail + today head oldest->newest', async () => {
    const fetchMock = vi.fn(async (url) => {
      const prefix = new URL(String(url)).searchParams.get('prefix');
      if (prefix === '2026/12/24/KTLX/') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            buildListXml([
              { key: '2026/12/24/KTLX/KTLX20261224_000201_V06', size: 1810000 },
              { key: '2026/12/24/KTLX/KTLX20261224_000201_V06_MDM', size: 700000 }
            ])
        };
      }
      if (prefix === '2026/12/23/KTLX/') {
        return {
          ok: true,
          status: 200,
          text: async () =>
            buildListXml([
              { key: '2026/12/23/KTLX/KTLX20261223_234500_V06', size: 1790000 },
              { key: '2026/12/23/KTLX/KTLX20261223_235000_V06', size: 1800000 },
              { key: '2026/12/23/KTLX/KTLX20261223_235519_V06', size: 1805000 }
            ])
        };
      }
      throw new Error(`Unexpected prefix ${prefix}`);
    });

    const scans = await listRecentScans('KTLX', {
      limit: 3,
      now: new Date('2026-12-24T00:08:00Z'),
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });

    expect(scans).toHaveLength(3);
    expect(scans.map((s) => s.key)).toEqual([
      '2026/12/23/KTLX/KTLX20261223_235000_V06',
      '2026/12/23/KTLX/KTLX20261223_235519_V06',
      '2026/12/24/KTLX/KTLX20261224_000201_V06'
    ]);
    expect(scans[0].scanTimeMs).toBeLessThan(scans[1].scanTimeMs);
    expect(scans[1].scanTimeMs).toBeLessThan(scans[2].scanTimeMs);
  });

  it('clamps Range endByte to scan.size - 1 and never reads unexposed CORS headers', async () => {
    const headersGet = vi.fn(() => null);
    const sampleBytes = new Uint8Array([1, 2, 3, 4]);
    const fetchMock = vi.fn(async (_url, init) => ({
      ok: true,
      status: 206,
      headers: { get: headersGet },
      arrayBuffer: async () => sampleBytes.buffer
    }));

    const scan = {
      key: '2026/12/24/KTLX/KTLX20261224_055422_V06',
      url: `${S3_ARCHIVE_BUCKET_URL}2026/12/24/KTLX/KTLX20261224_055422_V06`,
      icao: 'KTLX',
      size: 500_000,
      lastModifiedIso: '2026-12-24T06:00:00.000Z',
      scanTimeMs: Date.UTC(2026, 11, 24, 5, 54, 22)
    };

    const out = await fetchScanRange(scan, 0, 1_835_007, {
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });

    expect(out).toEqual(sampleBytes);
    expect(fetchMock).toHaveBeenCalledWith(
      scan.url,
      expect.objectContaining({
        headers: { Range: 'bytes=0-499999' }
      })
    );
    expect(headersGet).not.toHaveBeenCalled();

    await expect(
      fetchScanRange(scan, -1, 100, {
        fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
      })
    ).rejects.toThrow(RangeError);

    await expect(
      fetchScanRange(scan, 500_000, 600_000, {
        fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
      })
    ).rejects.toThrow(RangeError);
  });

  it('filters out Size <= 0 placeholders in XML parsers and validates listRecentScans limit', async () => {
    const xml = buildListXml([
      { key: '2026/12/24/KTLX/KTLX20261224_010000_V06', size: 1500000 },
      { key: '2026/12/24/KTLX/KTLX20261224_010500_V06', size: 0 },
      { key: '2026/12/24/KTLX/KTLX20261224_011000_V06', size: -12 }
    ]);

    const domParsed = parseListObjectsXml(xml);
    expect(domParsed.keys).toHaveLength(1);
    expect(domParsed.keys[0].size).toBe(1500000);

    // @ts-expect-error testing fallback parser when DOMParser is absent
    globalThis.DOMParser = undefined;
    const fallbackParsed = parseListObjectsXml(xml);
    expect(fallbackParsed.keys).toEqual(domParsed.keys);

    const fetchMock = vi.fn(async () => ({
      ok: true,
      status: 200,
      text: async () => xml
    }));

    // limit: NaN falls back to 6 and still excludes 0-byte placeholder
    const scansNan = await listRecentScans('KTLX', {
      limit: Number.NaN,
      now: new Date('2026-12-24T02:00:00Z'),
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });
    expect(scansNan).toHaveLength(1);
    expect(scansNan[0].size).toBe(1500000);

    // limit <= 0 returns [] without fetching
    const scansZero = await listRecentScans('KTLX', {
      limit: 0,
      now: new Date('2026-12-24T02:00:00Z'),
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });
    expect(scansZero).toEqual([]);

    const scansFrac = await listRecentScans('KTLX', {
      limit: 0.5,
      now: new Date('2026-12-24T02:00:00Z'),
      fetchImpl: /** @type {typeof fetch} */ (/** @type {unknown} */ (fetchMock))
    });
    expect(scansFrac).toEqual([]);
  });
});
