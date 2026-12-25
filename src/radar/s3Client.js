/**
 * @import { S3ScanEntry } from '../state/types.js'
 */

export const S3_ARCHIVE_BUCKET_URL = 'https://unidata-nexrad-level2.s3.amazonaws.com/';

const VALID_SCAN_KEY_RE = /([A-Z0-9]{4})(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})_V0[68]$/;
const MAX_LIST_PAGES = 25;

/**
 * @typedef {Object} XmlNodeLike
 * @property {string | null} textContent
 * @property {(tag: string) => ArrayLike<XmlNodeLike>} getElementsByTagName
 */

/**
 * @typedef {Object} XmlDocLike
 * @property {(tag: string) => ArrayLike<XmlNodeLike>} getElementsByTagName
 */

/**
 * @typedef {Object} S3RawKeyEntry
 * @property {string} key
 * @property {number} size
 * @property {string} lastModified
 */

/**
 * @typedef {Object} ParsedListObjectsResult
 * @property {S3RawKeyEntry[]} keys
 * @property {boolean} isTruncated
 * @property {string | null} nextContinuationToken
 */

/**
 * Decode basic XML entities in fallback regex parser.
 * @param {string} str
 * @returns {string}
 */
function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'");
}

/**
 * Extract the text content of the first matching XML tag via regex.
 * @param {string} xml
 * @param {string} tagName
 * @returns {string | null}
 */
function extractTagTextRegex(xml, tagName) {
  const re = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)</${tagName}>`);
  const match = re.exec(xml);
  return match ? decodeXmlEntities(match[1].trim()) : null;
}

/**
 * Parse S3 ListObjectsV2 XML response via regex fallback (for WebWorker or bare Node).
 * @param {string} xmlText
 * @returns {ParsedListObjectsResult}
 */
function parseListObjectsXmlFallback(xmlText) {
  /** @type {S3RawKeyEntry[]} */
  const keys = [];
  const contentsRe = /<Contents(?:\s[^>]*)?>([\s\S]*?)<\/Contents>/g;
  let match = contentsRe.exec(xmlText);
  while (match !== null) {
    const block = match[1];
    const key = extractTagTextRegex(block, 'Key');
    const sizeText = extractTagTextRegex(block, 'Size');
    const lastModified = extractTagTextRegex(block, 'LastModified') ?? '';
    const size = sizeText !== null ? Number.parseInt(sizeText, 10) : NaN;
    if (key && Number.isFinite(size) && size > 0) {
      keys.push({ key, size, lastModified });
    }
    match = contentsRe.exec(xmlText);
  }

  const truncatedText = extractTagTextRegex(xmlText, 'IsTruncated');
  const isTruncated = truncatedText?.toLowerCase() === 'true';
  const token = extractTagTextRegex(xmlText, 'NextContinuationToken');

  return {
    keys,
    isTruncated,
    nextContinuationToken: token && token.length > 0 ? token : null
  };
}

/**
 * Read text content of first descendant element by tag name.
 * @param {XmlNodeLike | XmlDocLike} node
 * @param {string} tagName
 * @returns {string | null}
 */
function getFirstElementText(node, tagName) {
  const elements = node.getElementsByTagName(tagName);
  if (!elements || elements.length === 0) {
    return null;
  }
  const text = elements[0].textContent;
  return typeof text === 'string' ? text.trim() : null;
}

/**
 * Parse AWS S3 ListObjectsV2 XML into normalized key entries and pagination info.
 * Uses globalThis.DOMParser when available in browser/jsdom, with regex fallback in Workers/Node.
 * @param {string} xmlText
 * @returns {ParsedListObjectsResult}
 */
export function parseListObjectsXml(xmlText) {
  if (typeof xmlText !== 'string' || !xmlText.trim()) {
    return { keys: [], isTruncated: false, nextContinuationToken: null };
  }

  const ParserCtor = /** @type {{ DOMParser?: new () => { parseFromString(str: string, type: string): XmlDocLike } }} */ (
    globalThis
  ).DOMParser;

  if (typeof ParserCtor === 'function') {
    try {
      const doc = new ParserCtor().parseFromString(xmlText, 'application/xml');
      const parseErrors = doc.getElementsByTagName('parsererror');
      const listResults = doc.getElementsByTagName('ListBucketResult');
      if ((!parseErrors || parseErrors.length === 0) && listResults && listResults.length > 0) {
        /** @type {S3RawKeyEntry[]} */
        const keys = [];
        const contentsNodes = doc.getElementsByTagName('Contents');
        for (let i = 0; i < contentsNodes.length; i++) {
          const item = contentsNodes[i];
          const key = getFirstElementText(item, 'Key');
          const sizeText = getFirstElementText(item, 'Size');
          const lastModified = getFirstElementText(item, 'LastModified') ?? '';
          const size = sizeText !== null ? Number.parseInt(sizeText, 10) : NaN;
          if (key && Number.isFinite(size) && size > 0) {
            keys.push({ key, size, lastModified });
          }
        }
        const truncatedText = getFirstElementText(doc, 'IsTruncated');
        const isTruncated = truncatedText?.toLowerCase() === 'true';
        const token = getFirstElementText(doc, 'NextContinuationToken');
        return {
          keys,
          isTruncated,
          nextContinuationToken: token && token.length > 0 ? token : null
        };
      }
    } catch {
      // Fall through to regex parser
    }
  }

  return parseListObjectsXmlFallback(xmlText);
}

/**
 * Parse UTC scan epoch milliseconds from a NEXRAD Archive II filename.
 * Example: "2026/12/23/KTLX/KTLX20261223_223544_V06" -> UTC ms for 2026-12-23T22:35:44Z.
 * @param {string} key
 * @returns {number | null}
 */
export function parseScanTimeMs(key) {
  const match = VALID_SCAN_KEY_RE.exec(key);
  if (!match) {
    return null;
  }
  const year = Number.parseInt(match[2], 10);
  const month = Number.parseInt(match[3], 10);
  const day = Number.parseInt(match[4], 10);
  const hour = Number.parseInt(match[5], 10);
  const min = Number.parseInt(match[6], 10);
  const sec = Number.parseInt(match[7], 10);
  return Date.UTC(year, month - 1, day, hour, min, sec);
}

/**
 * Format a UTC Date into an S3 prefix `YYYY/MM/DD/ICAO/`.
 * @param {Date} date
 * @param {string} icao
 * @returns {string}
 */
function formatUtcPrefix(date, icao) {
  const year = String(date.getUTCFullYear()).padStart(4, '0');
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  return `${year}/${month}/${day}/${icao}/`;
}

/**
 * List all valid (_V06 / _V08, excluding *_MDM) scans under a single UTC day prefix,
 * following continuation-token pagination so the newest scans of the day are reached.
 * @param {string} prefix
 * @param {string} icao
 * @param {{ fetchImpl: typeof fetch, signal?: AbortSignal }} opts
 * @returns {Promise<S3ScanEntry[]>}
 */
async function fetchPrefixScans(prefix, icao, opts) {
  /** @type {S3ScanEntry[]} */
  const entries = [];
  /** @type {string | null} */
  let continuationToken = null;
  let pageCount = 0;

  do {
    const params = new URLSearchParams({
      'list-type': '2',
      prefix,
      'max-keys': '1000'
    });
    if (continuationToken) {
      params.set('continuation-token', continuationToken);
    }
    const url = `${S3_ARCHIVE_BUCKET_URL}?${params.toString()}`;
    const response = await opts.fetchImpl(url, { signal: opts.signal });
    if (!response.ok) {
      throw new Error(`S3 ListObjectsV2 failed for ${prefix}: HTTP ${response.status}`);
    }
    const xmlText = await response.text();
    const parsed = parseListObjectsXml(xmlText);

    for (const item of parsed.keys) {
      if (!VALID_SCAN_KEY_RE.test(item.key)) {
        continue;
      }
      if (!(Number.isFinite(item.size) && item.size > 0)) {
        continue;
      }
      const scanTimeMs = parseScanTimeMs(item.key);
      if (scanTimeMs === null) {
        continue;
      }
      entries.push({
        key: item.key,
        url: `${S3_ARCHIVE_BUCKET_URL}${item.key}`,
        icao,
        size: item.size,
        lastModifiedIso: item.lastModified,
        scanTimeMs
      });
    }

    continuationToken = parsed.isTruncated ? parsed.nextContinuationToken : null;
    pageCount += 1;
  } while (continuationToken && pageCount < MAX_LIST_PAGES);

  return entries;
}

/**
 * List the most recent NEXRAD Level 2 volume scans for an ICAO site,
 * excluding *_MDM metadata files and rolling over to yesterday UTC if needed.
 * Returned array is sorted ascending oldest -> newest.
 * @param {string} icao
 * @param {{ limit?: number, now?: Date, signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<S3ScanEntry[]>}
 */
export async function listRecentScans(icao, options = {}) {
  const upperIcao = typeof icao === 'string' ? icao.trim().toUpperCase() : '';
  if (!upperIcao) {
    throw new Error('Invalid ICAO station identifier');
  }
  const rawLimit = options.limit;
  const limit =
    rawLimit === undefined
      ? 6
      : typeof rawLimit === 'number' && Number.isFinite(rawLimit)
        ? Math.floor(rawLimit)
        : 6;
  if (limit <= 0) {
    return [];
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment');
  }
  const now = options.now instanceof Date ? options.now : new Date();
  const todayPrefix = formatUtcPrefix(now, upperIcao);
  const todayScans = await fetchPrefixScans(todayPrefix, upperIcao, {
    fetchImpl,
    signal: options.signal
  });

  /** @type {S3ScanEntry[]} */
  let combined = todayScans;
  if (todayScans.length < limit) {
    const yesterday = new Date(now.getTime() - 86_400_000);
    const yesterdayPrefix = formatUtcPrefix(yesterday, upperIcao);
    const yesterdayScans = await fetchPrefixScans(yesterdayPrefix, upperIcao, {
      fetchImpl,
      signal: options.signal
    });
    combined = [...yesterdayScans, ...todayScans];
  }

  /** @type {Map<string, S3ScanEntry>} */
  const deduped = new Map();
  for (const entry of combined) {
    deduped.set(entry.key, entry);
  }

  const sorted = Array.from(deduped.values()).sort((a, b) => {
    if (a.scanTimeMs !== b.scanTimeMs) {
      return a.scanTimeMs - b.scanTimeMs;
    }
    return a.key.localeCompare(b.key);
  });

  return sorted.slice(-limit);
}

/**
 * Fetch an inclusive byte range from an S3 Archive II object, clamping endByte to scan.size - 1.
 * Never reads unexposed CORS headers (Content-Range, Date, ETag, Accept-Ranges).
 * @param {S3ScanEntry} scan
 * @param {number} startByte
 * @param {number} endByte
 * @param {{ signal?: AbortSignal, fetchImpl?: typeof fetch }} [options]
 * @returns {Promise<Uint8Array>}
 */
export async function fetchScanRange(scan, startByte, endByte, options = {}) {
  if (!scan || typeof scan.url !== 'string' || !Number.isFinite(scan.size) || scan.size <= 0) {
    throw new Error('Invalid S3ScanEntry provided to fetchScanRange');
  }
  const start = Math.floor(startByte);
  const clampedEnd = Math.min(Math.floor(endByte), scan.size - 1);
  if (!Number.isFinite(start) || !Number.isFinite(clampedEnd) || start < 0 || start > clampedEnd) {
    throw new RangeError(`Invalid byte range: start=${startByte}, end=${endByte}, size=${scan.size}`);
  }

  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  if (typeof fetchImpl !== 'function') {
    throw new Error('Fetch API is unavailable in this environment');
  }

  const response = await fetchImpl(scan.url, {
    headers: {
      Range: `bytes=${start}-${clampedEnd}`
    },
    signal: options.signal
  });

  if (!response.ok) {
    throw new Error(`S3 Range fetch failed for ${scan.key}: HTTP ${response.status}`);
  }

  const buffer = await response.arrayBuffer();
  return new Uint8Array(buffer);
}
