import { test, expect } from '@playwright/test';
import { getOverlayImagePixelStats, bootMockedApp } from './helpers.mjs';

// ===========================================================================
// Cluster A: Search × Nearest Site × On-Map Markers × Sync Chip (4)
// ===========================================================================
test.describe('Tier 3.A — Search, Nearest Site, Markers & Sync Chip Interactions', () => {
  test('T3.1 city search -> auto nearest KAMX -> click KMLB marker keeps Miami & shows Sync chip', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    await expect(page.locator('[data-testid="radar-site-marker-KAMX"]')).toBeVisible();

    await page.locator('[data-testid="radar-site-marker-KMLB"]').click({ force: true });
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KMLB');
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await expect(page.locator('[data-testid="radar-sync-weather-btn"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T3.2 sync weather chip to KDTX -> subsequent search Seattle auto-switches back to KATX', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();

    await page.locator('[data-testid="radar-sync-weather-btn"]').click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText(/Detroit|White Lake/i);
    await expect(page.locator('[data-testid="radar-sync-weather-btn"]')).toBeHidden();

    await page.locator('[data-testid="location-search-input"]').fill('Seattle');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Seattle');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KATX');
    monitor.assertClean();
  });

  test('T3.3 All-Sites picker (Phoenix -> KIWA) synchronizes marker, quick strip, scan meta, and URL hash', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('Phoenix');
    await page.locator('[data-testid="radar-site-option-KIWA"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KIWA');
    await expect(page.locator('[data-testid="radar-site-marker-KIWA"]')).toBeVisible();
    expect(await page.evaluate(() => window.location.hash)).toContain('site=KIWA');
    monitor.assertClean();
  });

  test('T3.4 switch to distant site via quick pill -> click nearest-radar-link snaps back to KTLX', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const pills = page.locator('[data-testid^="radar-quick-site-"]');
    const count = await pills.count();
    let clicked = false;
    for (let i = 0; i < count; i++) {
      const tid = await pills.nth(i).getAttribute('data-testid');
      if (tid !== 'radar-quick-site-KTLX') {
        await pills.nth(i).click();
        clicked = true;
        break;
      }
    }
    expect(clicked).toBe(true);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).not.toContainText('KTLX');

    await page.locator('[data-testid="nearest-radar-link"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });
});

// ===========================================================================
// Cluster B: Products × Clear-Air × Opacity × Rings × Basemap (4)
// ===========================================================================
test.describe('Tier 3.B — Radar Products, Clear-Air, Opacity, Rings & Basemap Interactions', () => {
  test('T3.5 cycling REF -> VEL -> RHO -> ZDR on same volume decodes split-cut VEL & 16-bit ZDR without re-listing S3', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const refStats = await getOverlayImagePixelStats(page);
    const s3ListCount = mocks.requests.s3List.length;

    await page.locator('[data-testid="radar-product-VEL"]').click();
    const velStats = await getOverlayImagePixelStats(page, {
      previousSrc: refStats.src,
      previousHash: refStats.pixelHash,
    });
    expect(velStats.pixelHash).not.toBe(refStats.pixelHash);

    await page.locator('[data-testid="radar-product-RHO"]').click();
    const rhoStats = await getOverlayImagePixelStats(page, {
      previousSrc: velStats.src,
      previousHash: velStats.pixelHash,
    });
    expect(rhoStats.pixelHash).not.toBe(velStats.pixelHash);

    await page.locator('[data-testid="radar-product-ZDR"]').click();
    const zdrStats = await getOverlayImagePixelStats(page, {
      previousSrc: rhoStats.src,
      previousHash: rhoStats.pixelHash,
    });
    expect(zdrStats.nonTransparentPixels).toBeGreaterThan(100);
    expect(zdrStats.pixelHash).not.toBe(refStats.pixelHash);

    expect(mocks.requests.s3List.length).toBe(s3ListCount);
    monitor.assertClean();
  });

  test('T3.6 Clear-Air toggle enabled on REF -> switch to VEL -> back to REF preserves Clear-Air echoes', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, { clearAir: true, vcp: 35 });
    const refOff = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-clear-air-toggle"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).nonTransparentPixels)
      .toBeGreaterThan(refOff.nonTransparentPixels + 100);
    const refOnCount = (await getOverlayImagePixelStats(page)).nonTransparentPixels;

    await page.locator('[data-testid="radar-product-VEL"]').click();
    await expect(page.locator('[data-testid="radar-legend"]')).toContainText(/kt|m\/s/i);

    await page.locator('[data-testid="radar-product-REF"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).nonTransparentPixels)
      .toBe(refOnCount);
    monitor.assertClean();
  });

  test('T3.7 Opacity (40%) + Range Rings OFF + Satellite Basemap persist across ZDR product switch', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const refStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-opacity-slider"]').evaluate((el) => {
      const max = Number(el.max || 100);
      el.value = max <= 1 ? '0.4' : '40';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await page.locator('[data-testid="radar-range-rings-btn"]').click();
    await page.locator('[data-testid="radar-basemap-select"]').selectOption('satellite');

    await page.locator('[data-testid="radar-product-ZDR"]').click();
    const stats = await getOverlayImagePixelStats(page, {
      previousSrc: refStats.src,
      previousHash: refStats.pixelHash,
    });
    expect(stats.opacity).toBeCloseTo(0.4, 1);
    expect(mocks.requests.esriTiles.some((u) => u.includes('World_Imagery'))).toBe(true);
    await expect(page.locator('[data-testid="radar-range-rings-btn"]')).toHaveAttribute('aria-pressed', 'false');
    monitor.assertClean();
  });

  test('T3.8 UI Theme Toggle (Dark/Light) and Map Basemap (Dark/Light) operate independently cleanly', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    // Toggle UI Light theme while basemap remains dark
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    const lightTheme = await page.evaluate(() => document.documentElement.dataset.theme || document.body.dataset.theme || '');
    expect(lightTheme.toLowerCase()).toContain('light');
    expect(mocks.requests.esriTiles.some((u) => u.includes('World_Light_Gray_Base'))).toBe(false);

    // Now switch map basemap to light
    await page.locator('[data-testid="radar-basemap-select"]').selectOption('light');
    await expect.poll(() => mocks.requests.esriTiles.some((u) => u.includes('World_Light_Gray_Base'))).toBe(true);
    monitor.assertClean();
  });
});

// ===========================================================================
// Cluster C: Units × Theme × Favorites × Forecast Views × Hash Persistence (4)
// ===========================================================================
test.describe('Tier 3.C — Units, Theme, Favorites, Forecast & Hash Combinations', () => {
  test('T3.9 Metric units + Light theme + pinned favorite displays °C batch chip on Light UI', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    const chip = page.locator('[data-testid="saved-city-chip"]').first();
    await expect(chip).toContainText('2°');
    monitor.assertClean();
  });

  test('T3.10 switching city via saved-city-chip preserves Metric units and 48h hourly mode', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await page.locator('[data-testid="hourly-range-48h"]').click();

    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    await page.locator('[data-testid="saved-city-chip"]', { hasText: 'Oklahoma City' }).click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="hourly-range-48h"]')).toHaveAttribute('aria-pressed', 'true');
    monitor.assertClean();
  });

  test('T3.11 full state matrix (Metric + Light + Satellite + KDTX + Favorite) survives URL hash reload', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    await page.locator('[data-testid="radar-basemap-select"]').selectOption('satellite');
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');

    await page.reload();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="radar-basemap-select"]')).toHaveValue('satellite');
    const theme = await page.evaluate(() => document.documentElement.dataset.theme || document.body.dataset.theme || '');
    expect(theme.toLowerCase()).toContain('light');
    monitor.assertClean();
  });

  test('T3.12 expanded daily forecast drawer + 48h hourly convert live on Imperial <-> Metric toggle without collapsing', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="hourly-range-48h"]').click();
    const row2 = page.locator('[data-testid="daily-forecast-row"]').nth(1);
    await row2.click();
    await expect(row2).toContainText(/mph/i);

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    // Drawer stays expanded and updates units live
    await expect(row2).toContainText(/km\/h/i);
    await expect(page.locator('[data-testid="hourly-range-48h"]')).toHaveAttribute('aria-pressed', 'true');
    monitor.assertClean();
  });
});

// ===========================================================================
// Cluster D: Loop Playback × Product Switch × Cancellation Race × Fullscreen (4)
// ===========================================================================
test.describe('Tier 3.D — Loop Playback, Product Switch, Concurrency & Fullscreen', () => {
  test('T3.13 Loop Play + Speed 2x + Pause + Frame Slider Scrub + Step synchronize scan metadata', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-speed-btn"]').click();
    const playBtn = page.locator('[data-testid="radar-play-btn"]');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'false');

    const meta = page.locator('[data-testid="radar-scan-meta"]');
    const initialMeta = await meta.innerText();

    await page.locator('[data-testid="radar-frame-slider"]').evaluate((el) => {
      el.value = '0';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await expect(meta).not.toHaveText(initialMeta);
    const meta0 = await meta.innerText();

    await page.locator('[data-testid="radar-next-frame-btn"]').click();
    await expect(meta).not.toHaveText(meta0);
    monitor.assertClean();
  });

  test('T3.14 active loop playback remains playing when switching product REF -> VEL', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const playBtn = page.locator('[data-testid="radar-play-btn"]');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');

    await page.locator('[data-testid="radar-product-VEL"]').click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="radar-legend"]')).toContainText(/kt|m\/s/i);
    await playBtn.click();
    monitor.assertClean();
  });

  test('T3.15 rapid site switch (KTLX -> slow KFWS -> fast KAMX) prevents stale KFWS response from overwriting KAMX', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      s3DelayByIcao: { KFWS: 900, KAMX: 20 },
    });
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KFWS');
    await page.locator('[data-testid="radar-site-option-KFWS"]').click();

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KAMX');
    await page.locator('[data-testid="radar-site-option-KAMX"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    await page.waitForTimeout(1050);
    // Must STILL be KAMX, never reverted to delayed KFWS
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    monitor.assertClean();
  });

  test('T3.16 Fullscreen Map + Frame Step + Quick-Switch Site + Escape Exit updates sync chip in dashboard', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const mapEl = page.locator('[data-testid="radar-map-container"]');
    const normalW = (await mapEl.boundingBox()).width;
    await page.locator('[data-testid="radar-fullscreen-btn"]').click();
    await expect.poll(async () => (await mapEl.boundingBox()).width).toBeGreaterThan(normalW);

    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await mapEl.boundingBox()).width).toBeLessThanOrEqual(normalW + 2);
    await expect(page.locator('[data-testid="radar-sync-weather-btn"]')).toBeVisible();
    monitor.assertClean();
  });
});
