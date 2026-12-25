import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLiveAnnouncer } from '../../src/ui/liveAnnouncer.js';

describe('src/ui/liveAnnouncer.js', () => {
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = '';
  });

  it('mounts persistent .sr-only polite and assertive live regions on initialization', () => {
    const announcer = createLiveAnnouncer();
    const { politeEl, assertiveEl } = announcer.getRegions();

    expect(document.body.contains(politeEl)).toBe(true);
    expect(document.body.contains(assertiveEl)).toBe(true);

    expect(politeEl.classList.contains('sr-only')).toBe(true);
    expect(politeEl.getAttribute('role')).toBe('status');
    expect(politeEl.getAttribute('aria-live')).toBe('polite');
    expect(politeEl.getAttribute('aria-atomic')).toBe('true');

    expect(assertiveEl.classList.contains('sr-only')).toBe(true);
    expect(assertiveEl.getAttribute('role')).toBe('alert');
    expect(assertiveEl.getAttribute('aria-live')).toBe('assertive');
    expect(assertiveEl.getAttribute('aria-atomic')).toBe('true');

    announcer.destroy();
    expect(document.body.contains(politeEl)).toBe(false);
    expect(document.body.contains(assertiveEl)).toBe(false);
  });

  it('deduplicates identical key+text announcements and clears stale text on intentional repeats', () => {
    vi.useFakeTimers();
    const announcer = createLiveAnnouncer();
    const { politeEl, assertiveEl } = announcer.getRegions();

    announcer.announcePolite('Offline — showing cached data.', { key: 'banner:offline' });
    expect(politeEl.textContent).toBe('Offline — showing cached data.');

    // Advance past cooldown and re-send identical key+text -> deduplicated (no clear/rewrite)
    vi.advanceTimersByTime(100);
    const mutations = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(politeEl, { childList: true, characterData: true, subtree: true });

    announcer.announcePolite('Offline — showing cached data.', { key: 'banner:offline' });
    vi.advanceTimersByTime(100);
    expect(mutations).toHaveLength(0);
    expect(politeEl.textContent).toBe('Offline — showing cached data.');

    // Intentional repeat with force: true clears stale text first, then writes
    announcer.announcePolite('Offline — showing cached data.', { key: 'banner:offline', force: true });
    expect(politeEl.textContent).toBe('');
    vi.advanceTimersByTime(20);
    expect(politeEl.textContent).toBe('Offline — showing cached data.');

    // Assertive channel stays isolated
    announcer.announceAssertive('Weather forecast unavailable: HTTP 500', { key: 'banner:forecastError' });
    expect(assertiveEl.textContent).toBe('Weather forecast unavailable: HTTP 500');

    observer.disconnect();
    announcer.destroy();
  });

  it('queues rapid same-tick polite announcements and supports debouncing and cancellation', () => {
    vi.useFakeTimers();
    const announcer = createLiveAnnouncer({ queueDelayMs: 50 });
    const { politeEl } = announcer.getRegions();

    announcer.announcePolite('First status', { key: 'k1' });
    announcer.announcePolite('Second status', { key: 'k2' });
    expect(politeEl.textContent).toBe('First status');

    vi.advanceTimersByTime(50);
    expect(politeEl.textContent).toBe('Second status');

    // Debounced announcement coalesces rapid calls
    vi.advanceTimersByTime(50);
    announcer.announcePolite('No matching NEXRAD stations', { key: 'filter', debounceMs: 150 });
    vi.advanceTimersByTime(100);
    expect(politeEl.textContent).toBe('Second status');

    // Canceling before debounce elapses prevents announcement
    announcer.cancelPending('filter');
    vi.advanceTimersByTime(200);
    expect(politeEl.textContent).toBe('Second status');

    // Re-scheduling and letting debounce elapse announces once
    announcer.announcePolite('No matching NEXRAD stations', { key: 'filter', debounceMs: 150 });
    vi.advanceTimersByTime(150);
    expect(politeEl.textContent).toBe('No matching NEXRAD stations');

    // clearKey allows re-announcing the same key+text after it clears
    vi.advanceTimersByTime(50);
    announcer.clearKey('filter');
    announcer.announcePolite('No matching NEXRAD stations', { key: 'filter' });
    expect(politeEl.textContent).toBe('');
    vi.advanceTimersByTime(20);
    expect(politeEl.textContent).toBe('No matching NEXRAD stations');

    announcer.destroy();
  });
});
