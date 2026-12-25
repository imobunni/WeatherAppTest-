import { test, expect } from '@playwright/test';
import {
  attachStrictNetworkMonitor,
  getOverlayImagePixelStats,
  bootMockedApp,
} from './helpers.mjs';

test.describe('Tier 4 — Real-World End-to-End Scenarios', () => {
  // -------------------------------------------------------------------------
  // T4.1: LIVE NETWORK SMOKE SCENARIO (ZERO MOCKS!)
  // -------------------------------------------------------------------------
  test('T4.1 Live Network Smoke Scenario (Real Open-Meteo + Real AWS unidata-nexrad-level2 + Real ESRI)', async ({ page }) => {
    test.setTimeout(60_000);
    const monitor = attachStrictNetworkMonitor(page);

    let forecastStatus = null;
    let aqStatus = null;
    let s3ListStatus = null;
    let s3BinaryStatus = null;

    page.on('response', (res) => {
      const u = res.url();
      if (u.startsWith('https://api.open-meteo.com/v1/forecast')) forecastStatus = res.status();
      if (u.startsWith('https://air-quality-api.open-meteo.com/v1/air-quality')) aqStatus = res.status();
      if (u.startsWith('https://unidata-nexrad-level2.s3.amazonaws.com/') && u.includes('list-type=2')) s3ListStatus = res.status();
      if (u.startsWith('https://unidata-nexrad-level2.s3.amazonaws.com/') && !u.includes('list-type=2') && res.status() < 400) {
        s3BinaryStatus = res.status();
      }
    });

    await page.goto('./');

    // Wait for live Open-Meteo weather & AQ
    await expect(page.locator('[data-testid="current-weather-hero"]')).toBeVisible();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText(/-?\d+°/);
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect.poll(() => forecastStatus, { timeout: 25_000 }).toBe(200);
    await expect.poll(() => aqStatus, { timeout: 25_000 }).toBe(200);

    // Wait for live AWS unidata-nexrad-level2 ListObjectsV2 + binary Range decode + canvas render
    await expect.poll(() => s3ListStatus, { timeout: 25_000 }).toBe(200);
    await expect.poll(() => s3BinaryStatus, { timeout: 30_000 }).toBeGreaterThanOrEqual(200);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/KTLX/);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/VCP/i);

    const firstStats = await getOverlayImagePixelStats(page);
    expect(firstStats.naturalWidth).toBeGreaterThan(256);
    expect(firstStats.nonTransparentPixels).toBeGreaterThan(0);

    // Switch to a second live NEXRAD site via quick-switch strip / picker (e.g. KFWS)
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KFWS');
    await page.locator('[data-testid="radar-site-option-KFWS"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/KFWS/, { timeout: 30_000 });
    const secondStats = await getOverlayImagePixelStats(page, {
      previousSrc: firstStats.src,
      timeout: 30_000,
    });
    expect(secondStats.naturalWidth).toBeGreaterThan(256);
    expect(secondStats.nonTransparentPixels).toBeGreaterThan(0);

    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.2: Severe Storm Chase (OKC WMO 97 + KTLX VEL/ZDR Loop)
  // -------------------------------------------------------------------------
  test('T4.2 Severe Storm Chase (WMO 97 Heavy thunderstorm + KTLX split-cut VEL/16-bit ZDR loop)', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      vcp: 215,
      includeRangeFolded: true,
      forecastOverride: {
        weather_code: 97,
        wind_speed_10m: 44.0,
        wind_gusts_10m: 82.0,
        hourlyOverrides: { weather_code: Array(54).fill(97) },
      },
      aqOverride: { us_aqi: 92, us_aqi_ozone: 92 },
    });

    await expect(page.locator('[data-testid="current-condition"]')).toContainText(/Heavy thunderstorm/i);
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/51\s*mph/i);
    await expect(page.locator('[data-testid="metric-aqi"]')).toContainText('92');

    // Expand 48h hourly and storm daily row
    await page.locator('[data-testid="hourly-range-48h"]').click();
    await page.locator('[data-testid="daily-forecast-row"]').nth(1).click();
    await expect(page.locator('[data-testid="daily-forecast-row"]').nth(1)).toContainText(/Wind|Gust/i);

    // Inspect REF -> split-cut VEL (with purple RF) -> 16-bit ZDR -> tilt step -> loop scrub
    const refStats = await getOverlayImagePixelStats(page);
    expect(refStats.nonTransparentPixels).toBeGreaterThan(100);

    await page.locator('[data-testid="radar-product-VEL"]').click();
    await expect.poll(async () => (await getOverlayImagePixelStats(page)).purpleRfPixels).toBeGreaterThan(10);
    const velStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-product-ZDR"]').click();
    const zdrStats = await getOverlayImagePixelStats(page, {
      previousSrc: velStats.src,
      previousHash: velStats.pixelHash,
    });
    expect(zdrStats.nonTransparentPixels).toBeGreaterThan(100);

    const tiltOpts = await page.locator('[data-testid="radar-tilt-select"] option').evaluateAll((o) => o.map((x) => x.value));
    if (tiltOpts.length >= 2) {
      await page.locator('[data-testid="radar-tilt-select"]').selectOption(tiltOpts[1]);
    }
    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await page.locator('[data-testid="radar-play-btn"]').click();
    await expect(page.locator('[data-testid="radar-play-btn"]')).toHaveAttribute('aria-pressed', 'true');
    await page.locator('[data-testid="radar-play-btn"]').click();
    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.3: GitHub Pages Subpath Deep-Link Share & Refresh
  // -------------------------------------------------------------------------
  test('T4.3 GitHub Pages Subpath Deep-Link Share & Cross-Context Refresh Restoration', async ({ page, browser }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    await page.locator('[data-testid="radar-basemap-select"]').selectOption('satellite');
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');

    const sharedUrl = page.url();
    expect(new URL(sharedUrl).pathname).toBe('/WeatherAppTest-/');
    expect(sharedUrl).toContain('#');
    expect(sharedUrl).toContain('site=KDTX');

    // Reload same page (verifies hash + localStorage prefs: theme, basemap, favorites)
    await page.reload();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="radar-basemap-select"]')).toHaveValue('satellite');
    const reloadedTheme = await page.evaluate(() => document.documentElement.dataset.theme || document.body.dataset.theme || '');
    expect(reloadedTheme.toLowerCase()).toContain('light');
    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    await expect(page.locator('[data-testid="saved-city-chip"]').first()).toContainText('Oklahoma City');

    // Open copied deep-link in a completely fresh browser context (clean localStorage -> asserts HashState only)
    const freshCtx = await browser.newContext();
    const freshPage = await freshCtx.newPage();
    const freshMon = attachStrictNetworkMonitor(freshPage);
    const { ready } = (await import('./helpers.mjs')).installDeterministicMocks(freshPage);
    await ready;

    await freshPage.goto(sharedUrl);
    await expect(freshPage.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');
    await expect(freshPage.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(freshPage.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    const freshHash = await freshPage.evaluate(() => window.location.hash);
    expect(freshHash).toContain('site=KDTX');
    expect(freshHash).toContain('units=metric');

    freshMon.assertClean();
    await freshCtx.close();
    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.4: Network Outage & Fault-Isolation Recovery Drill
  // -------------------------------------------------------------------------
  test('T4.4 Network Outage & Fault-Isolation Recovery Drill (Forecast/AQ 500 -> Retry -> Offline -> Online)', async ({ page, context }) => {
    const monitor = attachStrictNetworkMonitor(page, {
      allowOffline: true,
      allowExternalStatusErrors: true,
      allowedExternalErrorHosts: ['api.open-meteo.com', 'air-quality-api.open-meteo.com'],
    });
    const mocks = (await import('./helpers.mjs')).installDeterministicMocks(page);
    await mocks.ready;

    await page.goto('./');
    const ktlxStats = await getOverlayImagePixelStats(page);

    // Inject Open-Meteo Forecast + AQ failure while searching Miami; S3 KAMX remains healthy
    mocks.state.forecastError = 500;
    mocks.state.aqError = 500;
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();

    await expect(page.locator('[data-testid="weather-error-banner"]')).toBeVisible();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    expect((await getOverlayImagePixelStats(page, { previousSrc: ktlxStats.src })).nonTransparentPixels).toBeGreaterThan(100);

    // Restore Open-Meteo and click Retry
    mocks.state.forecastError = null;
    mocks.state.aqError = null;
    const banner = page.locator('[data-testid="weather-error-banner"]');
    const retryBtn = banner.getByRole('button', { name: /retry|reload|try again/i });
    if ((await retryBtn.count()) > 0) {
      await retryBtn.first().click();
    } else {
      await banner.locator('button').first().click();
    }
    await expect(banner).toBeHidden();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');

    // Full browser offline -> online recovery
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('[data-testid="offline-banner"]')).toBeVisible();

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('[data-testid="offline-banner"]')).toBeHidden();
    await page.locator('[data-testid="radar-refresh-btn"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.5: High-Latitude Alaska Polar Night & Clear-Air Metric Workflow
  // -------------------------------------------------------------------------
  test('T4.5 High-Latitude Alaska Polar Night (Utqiagvik) & Anchorage PAHG VCP 35 Clear-Air Metric Workflow', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      vcp: 35,
      clearAir: true,
    });

    // Search Utqiagvik (Polar Night daylight_duration: 0)
    await page.locator('[data-testid="location-search-input"]').fill('Utqiagvik');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Utqiagvik');
    await expect(page.locator('[data-testid="metric-sun"]')).toContainText(/0h\s*00m|Polar Night/i);

    // Switch to Anchorage (PAHG 60.7°N), Metric, and enable Clear-Air toggle
    await page.locator('[data-testid="location-search-input"]').fill('Anchorage');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await page.locator('[data-testid="unit-toggle-metric"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('PAHG');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/VCP\s*35/i);
    const offPixels = (await getOverlayImagePixelStats(page)).nonTransparentPixels;

    await page.locator('[data-testid="radar-clear-air-toggle"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).nonTransparentPixels)
      .toBeGreaterThan(offPixels + 100);
    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.6: Keyboard-Only Accessibility & Mobile (375x812) Field Session
  // -------------------------------------------------------------------------
  test('T4.6 Keyboard-Only Accessibility Flow & Mobile (375x812) Responsive Field Session', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    // Keyboard-only desktop workflow
    await expect(page.locator('.search-shortcut-hint')).toHaveText('Alt+Shift+/');
    await page.keyboard.press('/');
    await expect(page.locator('[data-testid="location-search-input"]')).not.toBeFocused();

    await page.keyboard.press('Alt+Shift+Slash');
    await expect(page.locator('[data-testid="location-search-input"]')).toBeFocused();
    await page.keyboard.type('Chicago');
    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText('Chicago');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Chicago');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KLOT');

    await page.keyboard.press('u'); // Bare 'u' must not toggle units
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/mph/i);
    await page.keyboard.press('Alt+Shift+KeyU'); // Toggle units
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/km\/h/i);

    await page.keyboard.press('Space'); // Play loop
    await expect(page.locator('[data-testid="radar-play-btn"]')).toHaveAttribute('aria-pressed', 'true');
    await page.keyboard.press('Space'); // Pause loop

    // ArrowLeft/ArrowRight outside the map step radar frames
    await page.keyboard.press('ArrowLeft');
    await page.keyboard.press('ArrowRight');

    // ArrowLeft/ArrowRight inside #radar-map-canvas pan the Leaflet map natively
    const mapCanvas = page.locator('#radar-map-canvas');
    await mapCanvas.focus();
    const paneTransformBefore = await page
      .locator('#radar-map-canvas .leaflet-map-pane')
      .evaluate((el) => getComputedStyle(el).transform);
    await page.keyboard.press('ArrowRight');
    await expect
      .poll(async () =>
        page.locator('#radar-map-canvas .leaflet-map-pane').evaluate((el) => getComputedStyle(el).transform)
      )
      .not.toBe(paneTransformBefore);

    const mapEl = page.locator('[data-testid="radar-map-container"]');
    const normalW = (await mapEl.boundingBox()).width;
    await page.keyboard.press('f'); // Bare 'f' must not toggle fullscreen
    expect((await mapEl.boundingBox()).width).toBeLessThanOrEqual(normalW + 2);
    await page.keyboard.press('Alt+Shift+KeyF');
    await expect.poll(async () => (await mapEl.boundingBox()).width).toBeGreaterThan(normalW);
    await page.keyboard.press('Escape');
    await expect.poll(async () => (await mapEl.boundingBox()).width).toBeLessThanOrEqual(normalW + 2);

    // Transition to mobile 375x812 field session
    await page.setViewportSize({ width: 375, height: 812 });
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');
    monitor.assertClean();
  });

  // -------------------------------------------------------------------------
  // T4.7: Multi-City Watchlist & Bidirectional Storm Tracking
  // -------------------------------------------------------------------------
  test('T4.7 Multi-City Watchlist (3 pinned cities) & Bidirectional Storm Tracking (KHDC replacing KLIX)', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    // Pin OKC, Miami (KAMX), Seattle (KATX)
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    for (const [city, icao] of [
      ['Miami', 'KAMX'],
      ['Seattle', 'KATX'],
    ]) {
      await page.locator('[data-testid="location-search-input"]').fill(city);
      await page.locator('[data-testid="location-search-option"]').first().click();
      await expect(page.locator('[data-testid="current-location-name"]')).toContainText(city);
      await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(icao);
      await page.locator('[data-testid="favorite-toggle-btn"]').click();
    }

    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    const chips = page.locator('[data-testid="saved-city-chip"]');
    await expect(chips).toHaveCount(3);
    for (let i = 0; i < 3; i++) {
      await expect(chips.nth(i)).toContainText(/\d+°/);
    }

    // Switch back to OKC via chip, then select KHDC (which replaced decommissioned KLIX) and sync weather
    await page.locator('[data-testid="saved-city-chip"]', { hasText: 'Oklahoma City' }).click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KHDC');
    await expect(page.locator('[data-testid="radar-site-option-KHDC"]')).toBeVisible();
    await page.locator('[data-testid="radar-site-option-KHDC"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KHDC');

    await page.locator('[data-testid="radar-sync-weather-btn"]').click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText(/Hammond|New Orleans/i);
    monitor.assertClean();
  });
});
