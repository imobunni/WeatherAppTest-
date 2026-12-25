import { test, expect } from '@playwright/test';
import {
  attachStrictNetworkMonitor,
  bootMockedApp,
  getOverlayImagePixelStats,
  installDeterministicMocks
} from './helpers.mjs';

test.describe('Tier 5 — White-Box Adversarial Regression Suite', () => {
  test('T5.1 rapid scrub from uncached slow frame back to cached frame does not clobber active frame or meta', async ({ page }) => {
    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page, { scanCount: 6 });
    await mocks.ready;

    // First 2 distinct scan keys (frame 5 newest + frame 4) stay fast; earlier frames (0..3) are delayed 550ms
    const fastScanPaths = new Set();
    await page.route('https://unidata-nexrad-level2.s3.amazonaws.com/**', async (route) => {
      const url = route.request().url();
      if (!url.includes('list-type=2')) {
        const path = new URL(url).pathname;
        if (!fastScanPaths.has(path)) {
          if (fastScanPaths.size < 2) {
            fastScanPaths.add(path);
          } else {
            await new Promise((r) => setTimeout(r, 550));
          }
        }
      }
      await route.fallback();
    });

    await page.goto('./');
    await page.locator('[data-testid="current-weather-hero"]').waitFor({ state: 'visible' });
    await getOverlayImagePixelStats(page);
    const frame5Meta = await page.locator('[data-testid="radar-scan-meta"]').textContent();

    // Step to frame 4 (5 / 6) so it is cached and has its own timestamp
    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await expect(page.locator('.radar-frame-counter')).toHaveText('5 / 6');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).not.toHaveText(frame5Meta ?? '');
    const frame4Meta = await page.locator('[data-testid="radar-scan-meta"]').textContent();

    // Scrub to uncached slow frame 0, then quickly scrub back to cached frame 4
    const slider = page.locator('[data-testid="radar-frame-slider"]');
    await slider.fill('0');
    await slider.dispatchEvent('input');
    await page.waitForTimeout(50);
    await slider.fill('4');
    await slider.dispatchEvent('input');

    // Wait longer than the 550ms delay so any unguarded stale frame 0 decode would have clobbered frame 4
    await page.waitForTimeout(800);

    await expect(page.locator('.radar-frame-counter')).toHaveText('5 / 6');
    await expect(slider).toHaveValue('4');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toHaveText(frame4Meta ?? '');
    monitor.assertClean();
  });

  test('T5.2 stale background prefetch from previous tilt does not poison loopResults after tilt switch', async ({ page }) => {
    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page, { scanCount: 6 });
    await mocks.ready;

    // Frame 5 (1st key) stays fast; frame 4+ (background prefetch at El#1) is delayed 450ms
    let newestScanPath = null;
    await page.route('https://unidata-nexrad-level2.s3.amazonaws.com/**', async (route) => {
      const url = route.request().url();
      if (!url.includes('list-type=2')) {
        const path = new URL(url).pathname;
        if (newestScanPath === null) {
          newestScanPath = path;
        } else if (path !== newestScanPath) {
          await new Promise((r) => setTimeout(r, 450));
        }
      }
      await route.fallback();
    });

    await page.goto('./');
    await page.locator('[data-testid="current-weather-hero"]').waitFor({ state: 'visible' });
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('Tilt 0.5°');

    // Switch tilt to El#3 (1.8°) while frame 4 prefetch at 0.5° is still in flight
    const tiltSelect = page.locator('[data-testid="radar-tilt-select"]');
    await tiltSelect.selectOption('3');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('Tilt 1.8°');

    // Let the stale 0.5° background prefetch settle
    await page.waitForTimeout(650);

    // Step back to frame 4 (5 / 6): must decode & display Tilt 1.8°, never poisoned 0.5°
    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await expect(page.locator('.radar-frame-counter')).toHaveText('5 / 6');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('Tilt 1.8°');
    await expect(tiltSelect).toHaveValue('3');
    monitor.assertClean();
  });

  test('T5.3 radar-tilt-select preserves <option> DOM node identity across opacity scrub and frame stepping', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('Tilt 0.5°');

    await page.evaluate(() => {
      const sel = /** @type {HTMLSelectElement} */ (
        document.querySelector('[data-testid="radar-tilt-select"]')
      );
      window.__savedOpt0 = sel.options[0];
      window.__savedOpt1 = sel.options[1];
    });

    // Trigger HUD updates via opacity scrub and frame stepping
    const opacitySlider = page.locator('[data-testid="radar-opacity-slider"]');
    await opacitySlider.fill('55');
    await opacitySlider.dispatchEvent('input');
    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await page.locator('[data-testid="radar-next-frame-btn"]').click();

    const keptIdentity = await page.evaluate(() => {
      const sel = /** @type {HTMLSelectElement} */ (
        document.querySelector('[data-testid="radar-tilt-select"]')
      );
      return sel.options.length >= 2 &&
        sel.options[0] === window.__savedOpt0 &&
        sel.options[1] === window.__savedOpt1;
    });
    expect(keptIdentity).toBe(true);
    monitor.assertClean();
  });

  test('T5.4 All Sites dialog traps Shift+Tab and Escape closes it even if focus moved onto radar-all-sites-btn', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const allSitesBtn = page.locator('[data-testid="radar-all-sites-btn"]');
    const popover = page.locator('#radar-all-sites-popover');

    await allSitesBtn.click();
    await expect(popover).toBeVisible();

    // Shift+Tab from filter input wraps inside #radar-all-sites-popover (focus trap)
    await page.keyboard.press('Shift+Tab');
    const trappedTestId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-testid')
    );
    expect(trappedTestId).toBe('radar-show-all-markers-checkbox');

    // Even if focus moves programmatically onto radar-all-sites-btn, Escape still closes the popover
    await allSitesBtn.focus();
    const activeTestId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-testid')
    );
    expect(activeTestId).toBe('radar-all-sites-btn');

    await page.keyboard.press('Escape');
    await expect(popover).toBeHidden();
    await expect(allSitesBtn).toHaveAttribute('aria-expanded', 'false');
    monitor.assertClean();
  });

  test('T5.5 boot-time nexrad-stations.json failure recovers cleanly on Retry click and mounts site switcher', async ({ page }) => {
    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page);
    await mocks.ready;

    let failFirstStationsFetch = true;
    await page.route('**/data/nexrad-stations.json*', async (route) => {
      if (failFirstStationsFetch) {
        failFirstStationsFetch = false;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ invalidShape: true })
        });
        return;
      }
      await route.continue();
    });

    await page.goto('./');
    await page.locator('[data-testid="current-weather-hero"]').waitFor({ state: 'visible' });

    const errorBanner = page.locator('[data-testid="radar-error-banner"]');
    await expect(errorBanner).toBeVisible();
    await expect(page.locator('[data-testid="radar-site-switcher-bar"]')).toHaveCount(0);

    await errorBanner.getByRole('button', { name: /retry/i }).click();

    await expect(page.locator('[data-testid="radar-site-switcher-bar"]')).toBeVisible();
    await expect(errorBanner).toHaveCount(0);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    const stats = await getOverlayImagePixelStats(page);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    monitor.assertClean();
  });

  test('T5.6 autoRefresh with unchanged newest scan key preserves cached loop frames without extra Worker decodes', async ({ page }) => {
    await page.addInitScript(() => {
      window.__workerProcessCount = 0;
      const origPostMessage = window.Worker.prototype.postMessage;
      window.Worker.prototype.postMessage = function patchedPostMessage(msg, transfer) {
        if (msg && msg.type === 'process') {
          window.__workerProcessCount += 1;
        }
        return origPostMessage.call(this, msg, transfer);
      };

      const origSetTimeout = window.setTimeout;
      window.__autoRefreshCallbacks = [];
      window.setTimeout = function patchedSetTimeout(fn, delay, ...args) {
        if (delay === 300000 && typeof fn === 'function') {
          window.__autoRefreshCallbacks.push(() => fn(...args));
        }
        return origSetTimeout.call(this, fn, delay, ...args);
      };
    });

    const { monitor, mocks } = await bootMockedApp(page, { scanCount: 6 });

    // Wait for all 6 scans (newest + 5 prefetched) to decode in the Web Worker
    await expect.poll(() => page.evaluate(() => window.__workerProcessCount)).toBe(6);
    const listCountBefore = mocks.requests.s3List.length;

    // Trigger 5-minute autoRefresh callback; S3 returns the exact same newest scan key
    await page.evaluate(() => {
      const cbs = window.__autoRefreshCallbacks || [];
      if (cbs.length === 0) throw new Error('Expected autoRefresh timer callback');
      cbs[cbs.length - 1]();
    });

    await expect.poll(() => mocks.requests.s3List.length).toBeGreaterThan(listCountBefore);
    await page.waitForTimeout(150);

    // Step back through all 5 cached frames -> zero extra Worker process decodes
    const prevBtn = page.locator('[data-testid="radar-prev-frame-btn"]');
    for (let expectedFrame = 5; expectedFrame >= 1; expectedFrame--) {
      await prevBtn.click();
      await expect(page.locator('.radar-frame-counter')).toHaveText(`${expectedFrame} / 6`);
    }

    const callsAfterStepping = await page.evaluate(() => window.__workerProcessCount);
    expect(callsAfterStepping).toBe(6);
    const stats = await getOverlayImagePixelStats(page);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    monitor.assertClean();
  });

  test('T5.7 Prev scrub during pending initial newest-scan fetch preserves frame, caches newestIdx, and completes prefetch', async ({ page }) => {
    await page.addInitScript(() => {
      window.__workerProcessCount = 0;
      const origPostMessage = window.Worker.prototype.postMessage;
      window.Worker.prototype.postMessage = function patchedPostMessage(msg, transfer) {
        if (msg && msg.type === 'process') {
          window.__workerProcessCount += 1;
        }
        return origPostMessage.call(this, msg, transfer);
      };
    });

    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page, { scanCount: 6 });
    await mocks.ready;

    /** @type {() => void} */
    let markNewestRangeStarted = () => {};
    const newestRangeStarted = new Promise((resolve) => {
      markNewestRangeStarted = () => resolve(undefined);
    });
    /** @type {() => void} */
    let releaseNewestRange = () => {};
    let heldNewestRange = false;
    await page.route('https://unidata-nexrad-level2.s3.amazonaws.com/**', async (route) => {
      const url = route.request().url();
      if (!url.includes('list-type=2') && !heldNewestRange) {
        heldNewestRange = true;
        markNewestRangeStarted();
        await new Promise((r) => {
          releaseNewestRange = r;
        });
      }
      await route.fallback();
    });

    await page.goto('./');
    await page.locator('[data-testid="current-weather-hero"]').waitFor({ state: 'visible' });
    await newestRangeStarted;
    await expect(page.locator('.radar-frame-counter')).toHaveText('6 / 6');

    // Scrub Prev to frame 4 (5 / 6) while initial newest-scan fetch is still pending; resolves radarElevationNumber = 1
    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await expect(page.locator('.radar-frame-counter')).toHaveText('5 / 6');
    await expect(page.locator('[data-testid="radar-tilt-select"]')).toHaveValue('1');
    const scrubbedStats = await getOverlayImagePixelStats(page);
    expect(scrubbedStats.nonTransparentPixels).toBeGreaterThan(100);
    const scrubbedMeta = await page.locator('[data-testid="radar-scan-meta"]').textContent();
    expect(scrubbedMeta).toContain('UTC');

    // Release delayed newest-scan Range fetch -> must cache newestIdx and prefetch remaining frames (6 total decodes)
    releaseNewestRange();
    await expect.poll(() => page.evaluate(() => window.__workerProcessCount), { timeout: 10_000 }).toBe(6);

    // Scrubbed frame 4 remains active and un-clobbered
    await expect(page.locator('.radar-frame-counter')).toHaveText('5 / 6');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toHaveText(scrubbedMeta ?? '');

    // Stepping Next back to newest frame (6 / 6) hits cache with zero extra Worker decodes
    await page.locator('[data-testid="radar-next-frame-btn"]').click();
    await expect(page.locator('.radar-frame-counter')).toHaveText('6 / 6');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).not.toHaveText(scrubbedMeta ?? '');
    await expect.poll(() => page.evaluate(() => window.__workerProcessCount)).toBe(6);
    monitor.assertClean();
  });

  test('T5.8 active playback + autoRefresh receiving a failing new scan stops playback without retry thrashing', async ({ page }) => {
    await page.addInitScript(() => {
      window.__workerProcessCount = 0;
      const origPostMessage = window.Worker.prototype.postMessage;
      window.Worker.prototype.postMessage = function patchedPostMessage(msg, transfer) {
        if (msg && msg.type === 'process') {
          window.__workerProcessCount += 1;
        }
        return origPostMessage.call(this, msg, transfer);
      };

      const origSetTimeout = window.setTimeout;
      window.__autoRefreshCallbacks = [];
      window.setTimeout = function patchedSetTimeout(fn, delay, ...args) {
        if (delay === 300000 && typeof fn === 'function') {
          window.__autoRefreshCallbacks.push(() => fn(...args));
        }
        return origSetTimeout.call(this, fn, delay, ...args);
      };
    });

    const { monitor, mocks } = await bootMockedApp(
      page,
      { scanCount: 6, staleMinutesAgo: 10 },
      { allowExternalStatusErrors: true }
    );

    // Ensure all 6 initial frames are decoded & cached before testing autoRefresh failure during playback
    await expect.poll(() => page.evaluate(() => window.__workerProcessCount), { timeout: 10_000 }).toBe(6);

    const playBtn = page.locator('[data-testid="radar-play-btn"]');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');

    // Shift S3 mock to expose a new newest scan whose Range fetch fails with HTTP 503
    let failNewScan = false;
    let failingNewScanAttempts = 0;
    await page.route('https://unidata-nexrad-level2.s3.amazonaws.com/**', async (route) => {
      const url = route.request().url();
      if (failNewScan && !url.includes('list-type=2')) {
        failingNewScanAttempts += 1;
        await route.fulfill({
          status: 503,
          contentType: 'application/xml',
          headers: { 'Access-Control-Allow-Origin': '*' },
          body: '<Error><Code>ServiceUnavailable</Code></Error>'
        });
        return;
      }
      await route.fallback();
    });

    mocks.state.staleMinutesAgo = 5;
    failNewScan = true;

    await page.evaluate(() => {
      const cbs = window.__autoRefreshCallbacks || [];
      if (cbs.length === 0) throw new Error('Expected autoRefresh timer callback');
      cbs[cbs.length - 1]();
    });

    const errorBanner = page.locator('[data-testid="radar-error-banner"]');
    await expect(errorBanner).toBeVisible();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'false');
    expect(failingNewScanAttempts).toBe(1);

    // Wait > 2x base playback interval (700ms) to prove playback stopped with zero retry oscillation
    await page.waitForTimeout(1600);
    expect(failingNewScanAttempts).toBe(1);
    await expect(playBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(errorBanner).toBeVisible();
    monitor.assertClean();
  });
});
