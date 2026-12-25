/**
 * Shared screen reader live-region announcer with persistent polite and assertive
 * `.sr-only` containers, key+text deduplication, stale-text clearing on intentional
 * repeats, same-tick queuing, and optional debouncing.
 */

/**
 * @typedef {'polite' | 'assertive'} LivePoliteness
 *
 * @typedef {Object} AnnounceOptions
 * @property {string} [key] - Stable deduplication key (defaults to normalized message text)
 * @property {LivePoliteness} [politeness] - 'polite' (default) or 'assertive'
 * @property {boolean} [force] - Re-announce even if identical to the last announced message
 * @property {number} [debounceMs] - Optional debounce delay in milliseconds
 *
 * @typedef {Object} LiveAnnouncer
 * @property {(message: string, options?: AnnounceOptions) => void} announce
 * @property {(message: string, options?: Omit<AnnounceOptions, 'politeness'>) => void} announcePolite
 * @property {(message: string, options?: Omit<AnnounceOptions, 'politeness'>) => void} announceAssertive
 * @property {(key: string) => void} clearKey
 * @property {(key: string) => void} cancelPending
 * @property {() => { politeEl: HTMLElement, assertiveEl: HTMLElement }} getRegions
 * @property {() => void} destroy
 */

const DEFAULT_QUEUE_DELAY_MS = 50;
const REPEAT_CLEAR_DELAY_MS = 16;

/**
 * @typedef {Object} ChannelState
 * @property {HTMLElement} el
 * @property {string} lastKey
 * @property {string} lastText
 * @property {Map<string, string>} lastByKey
 * @property {Array<{ key: string, text: string, force: boolean }>} queue
 * @property {ReturnType<typeof setTimeout> | null} cooldownTimer
 * @property {ReturnType<typeof setTimeout> | null} repeatTimer
 */

/**
 * Create a shared live-region announcer mounted immediately in the DOM.
 * @param {{
 *   document?: Document,
 *   hostEl?: HTMLElement | null,
 *   queueDelayMs?: number
 * }} [options]
 * @returns {LiveAnnouncer}
 */
export function createLiveAnnouncer(options = {}) {
  const doc = options.document ?? document;
  const hostEl = options.hostEl ?? doc.body;
  const queueDelayMs =
    typeof options.queueDelayMs === 'number' && options.queueDelayMs >= 0
      ? options.queueDelayMs
      : DEFAULT_QUEUE_DELAY_MS;

  let destroyed = false;

  const politeEl = doc.createElement('div');
  politeEl.className = 'sr-only';
  politeEl.setAttribute('role', 'status');
  politeEl.setAttribute('aria-live', 'polite');
  politeEl.setAttribute('aria-atomic', 'true');
  politeEl.setAttribute('data-testid', 'live-announcer-polite');

  const assertiveEl = doc.createElement('div');
  assertiveEl.className = 'sr-only';
  assertiveEl.setAttribute('role', 'alert');
  assertiveEl.setAttribute('aria-live', 'assertive');
  assertiveEl.setAttribute('aria-atomic', 'true');
  assertiveEl.setAttribute('data-testid', 'live-announcer-assertive');

  hostEl.appendChild(politeEl);
  hostEl.appendChild(assertiveEl);

  /** @type {Record<LivePoliteness, ChannelState>} */
  const channels = {
    polite: {
      el: politeEl,
      lastKey: '',
      lastText: '',
      lastByKey: new Map(),
      queue: [],
      cooldownTimer: null,
      repeatTimer: null
    },
    assertive: {
      el: assertiveEl,
      lastKey: '',
      lastText: '',
      lastByKey: new Map(),
      queue: [],
      cooldownTimer: null,
      repeatTimer: null
    }
  };

  /** @type {Map<string, ReturnType<typeof setTimeout>>} */
  const debounceTimers = new Map();

  /**
   * @param {ChannelState} ch
   */
  function scheduleQueueFlush(ch) {
    if (ch.cooldownTimer !== null) {
      clearTimeout(ch.cooldownTimer);
    }
    ch.cooldownTimer = setTimeout(() => {
      ch.cooldownTimer = null;
      if (destroyed) return;
      const next = ch.queue.shift();
      if (next) {
        writeToRegion(ch, next.text, next.force);
      }
    }, queueDelayMs);
  }

  /**
   * Write text to a live-region DOM node, clearing stale text first when repeating
   * an identical string so assistive technologies detect the mutation.
   * @param {ChannelState} ch
   * @param {string} text
   * @param {boolean} force
   */
  function writeToRegion(ch, text, force) {
    if (destroyed) return;

    if (ch.repeatTimer !== null) {
      clearTimeout(ch.repeatTimer);
      ch.repeatTimer = null;
    }

    const needsClear = ch.el.textContent === text || (force && ch.el.textContent !== '');
    if (needsClear) {
      ch.el.textContent = '';
      ch.repeatTimer = setTimeout(() => {
        ch.repeatTimer = null;
        if (destroyed) return;
        ch.el.textContent = text;
        scheduleQueueFlush(ch);
      }, REPEAT_CLEAR_DELAY_MS);
      return;
    }

    ch.el.textContent = text;
    scheduleQueueFlush(ch);
  }

  /**
   * @param {LivePoliteness} politeness
   * @param {string} key
   * @param {string} text
   * @param {boolean} force
   */
  function commitAnnouncement(politeness, key, text, force) {
    if (destroyed) return;
    const ch = channels[politeness];

    if (!force) {
      if (ch.lastKey === key && ch.lastText === text) {
        return;
      }
      if (ch.lastByKey.get(key) === text) {
        return;
      }
    }

    ch.lastKey = key;
    ch.lastText = text;
    ch.lastByKey.set(key, text);

    if (ch.cooldownTimer !== null || ch.repeatTimer !== null) {
      const existingIdx = ch.queue.findIndex((item) => item.key === key);
      if (existingIdx >= 0) {
        ch.queue[existingIdx] = { key, text, force };
      } else {
        ch.queue.push({ key, text, force });
      }
      return;
    }

    writeToRegion(ch, text, force);
  }

  /**
   * Announce a message through the shared polite or assertive live region.
   * @param {string} message
   * @param {AnnounceOptions} [opts]
   */
  function announce(message, opts = {}) {
    if (destroyed) return;
    const text = String(message ?? '').trim();
    if (!text) return;

    const politeness = opts.politeness === 'assertive' ? 'assertive' : 'polite';
    const key = opts.key && opts.key.trim() ? opts.key.trim() : text;
    const force = Boolean(opts.force);
    const debounceMs =
      typeof opts.debounceMs === 'number' && opts.debounceMs > 0 ? opts.debounceMs : 0;

    const existingDebounce = debounceTimers.get(key);
    if (existingDebounce !== undefined) {
      clearTimeout(existingDebounce);
      debounceTimers.delete(key);
    }

    if (debounceMs > 0) {
      const timer = setTimeout(() => {
        debounceTimers.delete(key);
        commitAnnouncement(politeness, key, text, force);
      }, debounceMs);
      debounceTimers.set(key, timer);
      return;
    }

    commitAnnouncement(politeness, key, text, force);
  }

  /**
   * @param {string} message
   * @param {Omit<AnnounceOptions, 'politeness'>} [opts]
   */
  function announcePolite(message, opts = {}) {
    announce(message, { ...opts, politeness: 'polite' });
  }

  /**
   * @param {string} message
   * @param {Omit<AnnounceOptions, 'politeness'>} [opts]
   */
  function announceAssertive(message, opts = {}) {
    announce(message, { ...opts, politeness: 'assertive' });
  }

  /**
   * Cancel any pending debounced or queued announcement for a given key.
   * @param {string} key
   */
  function cancelPending(key) {
    const timer = debounceTimers.get(key);
    if (timer !== undefined) {
      clearTimeout(timer);
      debounceTimers.delete(key);
    }
    for (const ch of [channels.polite, channels.assertive]) {
      ch.queue = ch.queue.filter((item) => item.key !== key);
    }
  }

  /**
   * Clear deduplication memory for a key so a future re-appearance will announce again.
   * @param {string} key
   */
  function clearKey(key) {
    cancelPending(key);
    for (const ch of [channels.polite, channels.assertive]) {
      ch.lastByKey.delete(key);
      if (ch.lastKey === key) {
        ch.lastKey = '';
        ch.lastText = '';
      }
    }
  }

  function getRegions() {
    return { politeEl, assertiveEl };
  }

  function destroy() {
    if (destroyed) return;
    destroyed = true;

    for (const timer of debounceTimers.values()) {
      clearTimeout(timer);
    }
    debounceTimers.clear();

    for (const ch of [channels.polite, channels.assertive]) {
      if (ch.cooldownTimer !== null) {
        clearTimeout(ch.cooldownTimer);
        ch.cooldownTimer = null;
      }
      if (ch.repeatTimer !== null) {
        clearTimeout(ch.repeatTimer);
        ch.repeatTimer = null;
      }
      ch.queue = [];
      ch.lastByKey.clear();
      if (ch.el.parentNode) {
        ch.el.parentNode.removeChild(ch.el);
      }
    }
  }

  return {
    announce,
    announcePolite,
    announceAssertive,
    clearKey,
    cancelPending,
    getRegions,
    destroy
  };
}
