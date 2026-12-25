/**
 * @import { S3ScanEntry } from '../state/types.js'
 */

export const S3_ARCHIVE_BUCKET_URL = 'https://unidata-nexrad-level2.s3.amazonaws.com/';
export const MAX_LIST_XML_CHARS = 5 * 1024 * 1024;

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
 * Decode basic XML entities in fallback linear parser.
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
 * Return true if the character code is XML whitespace (space, tab, LF, CR).
 * @param {number} code
 * @returns {boolean}
 */
function isXmlWhitespace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13;
}

/**
 * Find the next matching closing tag `</tagName>` (allowing optional XML whitespace before `>`)
 * starting at or after `fromIndex` using linear scanning.
 * @param {string} xml
 * @param {string} closePrefix
 * @param {number} fromIndex
 * @returns {{ start: number, end: number } | null}
 */
function findCloseTag(xml, closePrefix, fromIndex) {
  let pos = fromIndex;
  while (pos < xml.length) {
    const start = xml.indexOf(closePrefix, pos);
    if (start === -1) {
      return null;
    }
    let i = start + closePrefix.length;
    while (i < xml.length && isXmlWhitespace(xml.charCodeAt(i))) {
      i += 1;
    }
    if (i < xml.length && xml.charCodeAt(i) === 62 /* '>' */) {
      return { start, end: i + 1 };
    }
    pos = start + closePrefix.length;
  }
  return null;
}

/**
 * Find the next `<tagName ...>...</tagName>` (or self-closing `<tagName .../>`)
 * starting at or after `fromIndex` using monotonic linear `indexOf` scanning.
 * @param {string} xml
 * @param {string} tagName
 * @param {number} fromIndex
 * @returns {{ contentStart: number, contentEnd: number, nextIndex: number } | null}
 */
function findNextTag(xml, tagName, fromIndex) {
  const openPrefix = `<${tagName}`;
  const closePrefix = `</${tagName}`;
  let pos = fromIndex;

  while (pos < xml.length) {
    const start = xml.indexOf(openPrefix, pos);
    if (start === -1) {
      return null;
    }
    const afterName = start + openPrefix.length;
    if (afterName >= xml.length) {
      return null;
    }

    const nextCode = xml.charCodeAt(afterName);
    if (nextCode === 62 /* '>' */) {
      const contentStart = afterName + 1;
      const closeMatch = findCloseTag(xml, closePrefix, contentStart);
      if (!closeMatch) {
        return null;
      }
      return {
        contentStart,
        contentEnd: closeMatch.start,
        nextIndex: closeMatch.end
      };
    }

    if (nextCode === 47 /* '/' */) {
      if (afterName + 1 < xml.length && xml.charCodeAt(afterName + 1) === 62 /* '>' */) {
        return {
          contentStart: afterName,
          contentEnd: afterName,
          nextIndex: afterName + 2
        };
      }
      pos = afterName;
      continue;
    }

    if (!isXmlWhitespace(nextCode)) {
      pos = afterName;
      continue;
    }

    const gtIndex = xml.indexOf('>', afterName);
    if (gtIndex === -1) {
      return null;
    }

    if (xml.charCodeAt(gtIndex - 1) === 47 /* '/' */) {
      return {
        contentStart: gtIndex,
        contentEnd: gtIndex,
        nextIndex: gtIndex + 1
      };
    }

    const contentStart = gtIndex + 1;
    const closeMatch = findCloseTag(xml, closePrefix, contentStart);
    if (!closeMatch) {
      return null;
    }
    return {
      contentStart,
      contentEnd: closeMatch.start,
      nextIndex: closeMatch.end
    };
  }

  return null;
}

/**
 * Extract the text content of the first matching XML tag via linear scanning.
 * @param {string} xml
 * @param {string} tagName
 * @returns {string | null}
 */
function extractTagTextLinear(xml, tagName) {
  const match = findNextTag(xml, tagName, 0);
  if (!match) {
    return null;
  }
  return decodeXmlEntities(xml.slice(match.contentStart, match.contentEnd).trim());
}

/**
 * Parse S3 ListObjectsV2 XML response via linear scanning (for WebWorker or bare Node
 * where globalThis.DOMParser is unavailable).
 * @param {string} xmlText
 * @returns {ParsedListObjectsResult}
 */
function parseListObjectsXmlFallback(xmlText) {
  /** @type {S3RawKeyEntry[]} */
  const keys = [];
  let cursor = 0;

  while (cursor < xmlText.length) {
    const match = findNextTag(xmlText, 'Contents', cursor);
    if (!match) {
      break;
    }
    cursor = match.nextIndex;
    if (match.contentEnd <= match.contentStart) {
      continue;
    }
    const block = xmlText.slice(match.contentStart, match.contentEnd);
    const key = extractTagTextLinear(block, 'Key');
    const sizeText = extractTagTextLinear(block, 'Size');
    const lastModified = extractTagTextLinear(block, 'LastModified') ?? '';
    const size = sizeText !== null ? Number.parseInt(sizeText, 10) : NaN;
    if (key && Number.isFinite(size) && size > 0) {
      keys.push({ key, size, lastModified });
    }
  }

  const truncatedText = extractTagTextLinear(xmlText, 'IsTruncated');
  const isTruncated = truncatedText?.toLowerCase() === 'true';
  const token = extractTagTextLinear(xmlText, 'NextContinuationToken');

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
 * Uses globalThis.DOMParser when available in browser/jsdom, with a linear scanner
 * fallback strictly for runtimes where globalThis.DOMParser is unavailable.
 * @param {string} xmlText
 * @returns {ParsedListObjectsResult}
 */
export function parseListObjectsXml(xmlText) {
  if (typeof xmlText !== 'string') {
    return { keys: [], isTruncated: false, nextContinuationToken: null };
  }
  if (xmlText.length > MAX_LIST_XML_CHARS) {
    throw new Error(
      `S3 ListObjectsV2 XML response exceeds maximum allowed size (${MAX_LIST_XML_CHARS} characters)`
    );
  }
  if (!xmlText.trim()) {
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
      if ((parseErrors && parseErrors.length > 0) || !listResults || listResults.length === 0) {
        return { keys: [], isTruncated: false, nextContinuationToken: null };
      }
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
    } catch {
      return { keys: [], isTruncated: false, nextContinuationToken: null };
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
 * Read an S3 ListObjectsV2 XML response body while enforcing MAX_LIST_XML_CHARS.
 * @param {Response} response
 * @param {string} prefix
 * @returns {Promise<string>}
 */
async function readBoundedXmlResponse(response, prefix) {
  const contentLengthHeader =
    response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-length')
      : null;
  if (contentLengthHeader !== null) {
    const contentLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(contentLength) && contentLength > MAX_LIST_XML_CHARS) {
      if (response.body && typeof response.body.cancel === 'function') {
        await response.body.cancel().catch(() => {});
      }
      throw new Error(
        `S3 ListObjectsV2 response for ${prefix} exceeds maximum allowed size (${MAX_LIST_XML_CHARS} bytes)`
      );
    }
  }

  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    /** @type {string[]} */
    const chunks = [];
    let totalBytes = 0;
    let totalChars = 0;
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) {
          break;
        }
        if (value) {
          totalBytes += value.byteLength;
          if (totalBytes > MAX_LIST_XML_CHARS) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `S3 ListObjectsV2 response for ${prefix} exceeds maximum allowed size (${MAX_LIST_XML_CHARS} bytes)`
            );
          }
          const decoded = decoder.decode(value, { stream: true });
          totalChars += decoded.length;
          if (totalChars > MAX_LIST_XML_CHARS) {
            await reader.cancel().catch(() => {});
            throw new Error(
              `S3 ListObjectsV2 response for ${prefix} exceeds maximum allowed size (${MAX_LIST_XML_CHARS} characters)`
            );
          }
          chunks.push(decoded);
        }
      }
      const tail = decoder.decode();
      if (tail) {
        totalChars += tail.length;
        if (totalChars > MAX_LIST_XML_CHARS) {
          throw new Error(
            `S3 ListObjectsV2 response for ${prefix} exceeds maximum allowed size (${MAX_LIST_XML_CHARS} characters)`
          );
        }
        chunks.push(tail);
      }
      return chunks.join('');
    } finally {
      reader.releaseLock();
    }
  }

  const xmlText = await response.text();
  if (xmlText.length > MAX_LIST_XML_CHARS) {
    throw new Error(
      `S3 ListObjectsV2 response for ${prefix} exceeds maximum allowed size (${MAX_LIST_XML_CHARS} characters)`
    );
  }
  return xmlText;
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
    const xmlText = await readBoundedXmlResponse(response, prefix);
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
