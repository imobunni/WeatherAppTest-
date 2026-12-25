import { test, expect } from '@playwright/test';
import {
  attachStrictNetworkMonitor,
  installDeterministicMocks,
  getOverlayImagePixelStats,
  bootMockedApp,
} from './helpers.mjs';

// ===========================================================================
// Area 1: Geocoding Boundaries (6)
// ===========================================================================
test.describe('Tier 2.1 — Geocoding Boundaries', () => {
  test('T2.1.1 0-results JSON omitting results key shows friendly empty message without TypeError', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('Zxqjvbnm12345');

    const results = page.locator('[data-testid="location-search-results"]');
    await expect(results).toBeVisible();
    await expect(results).toContainText(/No (locations|results|matches)/i);
    await expect(page.locator('[data-testid="location-search-option"]')).toHaveCount(0);
    monitor.assertClean();
  });

  test('T2.1.2 <2 chars and whitespace-only queries send zero geocoding HTTP requests', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const before = mocks.requests.geocoding.length;

    const input = page.locator('[data-testid="location-search-input"]');
    await input.fill('a');
    await page.waitForTimeout(350);
    await input.fill('   ');
    await page.waitForTimeout(350);

    expect(mocks.requests.geocoding.length).toBe(before);
    monitor.assertClean();
  });

  test('T2.1.3 2-char exact query (NY) vs 3-char prefix (NYC) updates results cleanly', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const input = page.locator('[data-testid="location-search-input"]');

    await input.fill('NY');
    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText(/Ny/i);

    await input.fill('NYC');
    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText(/New York/i);
    monitor.assertClean();
  });

  test('T2.1.4 space-separated "Oklahoma City OK" triggers automatic comma retry "Oklahoma City, OK"', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('Oklahoma City OK');

    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText('Oklahoma City');
    const queries = mocks.requests.geocoding.map((u) => new URL(u).searchParams.get('name'));
    expect(queries.some((q) => q === 'Oklahoma City OK')).toBe(true);
    expect(queries.some((q) => q === 'Oklahoma City, OK')).toBe(true);
    monitor.assertClean();
  });

  test('T2.1.5 non-city AIRP POI with missing population/admin2/postcodes renders without undefined/null', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('DFW Airport');

    const opt = page.locator('[data-testid="location-search-option"]').first();
    await expect(opt).toBeVisible();
    await expect(opt).toContainText(/Dallas\/Fort Worth/i);
    const text = await opt.innerText();
    expect(text).not.toMatch(/\b(undefined|null|NaN)\b/i);
    monitor.assertClean();
  });

  test('T2.1.6 AbortController cancels stale slow geocoding response when newer query finishes first', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      geocodingDelayByQuery: { Seattle: 650, Miami: 10 },
    });

    const input = page.locator('[data-testid="location-search-input"]');
    await input.fill('Seattle');
    await page.waitForTimeout(280);
    await input.fill('Miami');

    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText('Miami');
    await page.waitForTimeout(500);
    // Delayed Seattle response must NOT overwrite Miami results
    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText('Miami');
    await expect(page.locator('[data-testid="location-search-results"]')).not.toContainText('Seattle');
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 2: Weather, Air Quality & WMO Boundaries (7)
// ===========================================================================
test.describe('Tier 2.2 — Weather, Air Quality & WMO Boundaries', () => {
  test('T2.2.1 Polar Night (daylight_duration: 0, sunrise === sunset) renders 0h 00m with zero NaN', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      profile: 'polarNight',
      forecastOverride: { forceProfile: 'polarNight' },
    });

    const sunCard = page.locator('[data-testid="metric-sun"]');
    await expect(sunCard).toBeVisible();
    await expect(sunCard).toContainText(/0h\s*00m|Polar Night/i);

    const html = await sunCard.innerHTML();
    expect(html).not.toMatch(/NaN/);
    monitor.assertClean();
  });

  test('T2.2.2 Midnight Sun (daylight_duration: 86400) renders 24h 00m safely without SVG overflow or NaN', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      profile: 'midnightSun',
      forecastOverride: { forceProfile: 'midnightSun' },
    });

    const sunCard = page.locator('[data-testid="metric-sun"]');
    await expect(sunCard).toBeVisible();
    await expect(sunCard).toContainText(/24h\s*00m|Midnight Sun/i);

    const html = await sunCard.innerHTML();
    expect(html).not.toMatch(/NaN/);
    monitor.assertClean();
  });

  test('T2.2.3 WMO 97 Heavy thunderstorm and unknown WMO 999 fallback render safely', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      forecastOverride: {
        weather_code: 97,
        hourlyOverrides: { weather_code: Array(54).fill(999) },
      },
    });

    await expect(page.locator('[data-testid="current-condition"]')).toContainText(/Heavy thunderstorm/i);
    await expect(page.locator('[data-testid="hourly-forecast"]')).toBeVisible();
    const hourlyText = await page.locator('[data-testid="hourly-forecast"]').innerText();
    expect(hourlyText).not.toMatch(/\b(undefined|NaN)\b/i);
    monitor.assertClean();
  });

  test('T2.2.4 Air Quality HTTP 500 is fault-isolated: weather & radar succeed while metric-aqi shows Unavailable', async ({ page }) => {
    const { monitor } = await bootMockedApp(
      page,
      { aqError: 500 },
      { allowExternalStatusErrors: true, allowedExternalErrorHosts: ['air-quality-api.open-meteo.com'] }
    );
    await getOverlayImagePixelStats(page);

    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    await expect(page.locator('[data-testid="metric-aqi"]')).toContainText(/Unavailable|Error|--|N\/A/i);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T2.2.5 Forecast HTTP 500 shows weather-error-banner while Radar works, and Retry recovers weather', async ({ page }) => {
    const monitor = attachStrictNetworkMonitor(page, {
      allowExternalStatusErrors: true,
      allowedExternalErrorHosts: ['api.open-meteo.com'],
    });
    const mocks = installDeterministicMocks(page, { forecastError: 500 });
    await mocks.ready;

    await page.goto('./');
    const banner = page.locator('[data-testid="weather-error-banner"]');
    await expect(banner).toBeVisible();
    // Radar remains operational even when Open-Meteo fails
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    expect((await getOverlayImagePixelStats(page)).nonTransparentPixels).toBeGreaterThan(50);

    // Recover forecast and click Retry inside banner
    mocks.state.forecastError = null;
    const retryBtn = banner.getByRole('button', { name: /retry|reload|try again/i });
    if ((await retryBtn.count()) > 0) {
      await retryBtn.first().click();
    } else {
      await banner.locator('button').first().click();
    }

    await expect(banner).toBeHidden();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    monitor.assertClean();
  });

  test('T2.2.6 batch favorites normalizes both single-object (1 pin) and array (2 pins) Open-Meteo responses', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const chips = page.locator('[data-testid="saved-city-chip"]');
    const dropdownBtn = page.locator('[data-testid="favorites-dropdown-btn"]');

    // Pin 1 city (OKC)
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    if (!(await chips.first().isVisible())) {
      await dropdownBtn.click();
    }
    await expect(chips).toHaveCount(1);
    await expect(chips.first()).toContainText(/\d+°/);

    // Ensure dropdown is closed, search Miami, pin 2nd city
    if (await chips.first().isVisible()) {
      await dropdownBtn.click();
      if (await chips.first().isVisible()) {
        await page.keyboard.press('Escape');
      }
    }
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    if (!(await chips.first().isVisible())) {
      await dropdownBtn.click();
    }
    await expect(chips).toHaveCount(2);
    await expect(chips.nth(0)).toContainText(/\d+°/);
    await expect(chips.nth(1)).toContainText(/\d+°/);
    monitor.assertClean();
  });

  test('T2.2.7 Air Quality trailing null hourly values & null pollen render valid AQI without null/NaN', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      aqOverride: { trailingNulls: true, us_aqi: 41, us_aqi_ozone: 41 },
    });

    const aqiCard = page.locator('[data-testid="metric-aqi"]');
    await expect(aqiCard).toContainText('41');
    const text = await aqiCard.innerText();
    expect(text).not.toMatch(/\b(null|NaN|undefined)\b/i);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 3: NEXRAD S3 & Binary Format Boundaries (9)
// ===========================================================================
test.describe('Tier 2.3 — NEXRAD S3 & Binary Format Boundaries', () => {
  test('T2.3.1 _MDM metadata objects in S3 XML are ignored in favor of _V06 volume scans', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    expect(mocks.requests.s3Range.length).toBeGreaterThan(0);
    expect(mocks.requests.s3Range.every((r) => !r.url.includes('_MDM'))).toBe(true);
    expect(mocks.requests.s3Range.some((r) => r.url.includes('_V06'))).toBe(true);
    monitor.assertClean();
  });

  test('T2.3.2 UTC midnight rollover falls back to yesterday UTC prefix when today has 0 scans', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page, {
      utcRolloverIcaos: ['KTLX'],
    });

    const stats = await getOverlayImagePixelStats(page);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    expect(mocks.requests.s3List.length).toBeGreaterThanOrEqual(2);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T2.3.3 multi-day loop merge across UTC midnight orders >=4 frames oldest -> newest', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      multiDayRollover: true,
    });
    await getOverlayImagePixelStats(page);

    const slider = page.locator('[data-testid="radar-frame-slider"]');
    const maxVal = Number(await slider.getAttribute('max') || 0);
    expect(maxVal).toBeGreaterThanOrEqual(3); // 0-indexed >= 3 means >= 4 frames
    monitor.assertClean();
  });

  test('T2.3.4 offline/empty NEXRAD site renders non-blocking radar-error-banner while weather remains intact', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      offlineIcaos: ['KVNX'],
    });
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KVNX');
    await page.locator('[data-testid="radar-site-option-KVNX"]').click();

    await expect(page.locator('[data-testid="radar-error-banner"]')).toBeVisible();
    await expect(page.locator('[data-testid="current-weather-hero"]')).toContainText('Oklahoma City');
    monitor.assertClean();
  });

  test('T2.3.5 truncated initial Range response triggers continuation Range fetch and completes El#1 decode', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page, {
      // Truncate bytes=0-... after LDM block 1 (Block 0 + 1st El#1 block -> mid-El#1!)
      truncateInitialRangeAtBlock: 1,
    });

    const stats = await getOverlayImagePixelStats(page);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    // Must have issued both an initial bytes=0-... and a continuation bytes=N-... Range request
    expect(mocks.requests.s3Range.some((r) => r.rangeHeader?.startsWith('bytes=0-'))).toBe(true);
    expect(mocks.requests.s3Range.some((r) => r.rangeHeader && !r.rangeHeader.startsWith('bytes=0-'))).toBe(true);
    monitor.assertClean();
  });

  test('T2.3.6 negative final LDM block length decodes cleanly in single-LDM-block volume without RangeError', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      singleLdmBlock: true,
    });

    const stats = await getOverlayImagePixelStats(page);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    monitor.assertClean();
  });

  test('T2.3.7 VCP 35 Clear-Air badge renders and <5 dBZ echoes stay hidden until Clear-Air toggle is ON', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      vcp: 35,
      clearAir: true,
    });

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/VCP\s*35/i);
    const offStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-clear-air-toggle"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).nonTransparentPixels)
      .toBeGreaterThan(offStats.nonTransparentPixels + 100);
    monitor.assertClean();
  });

  test('T2.3.8 Range-Folded (raw === 1) VEL gates render exact purple (#90009f) overlay pixels', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      includeRangeFolded: true,
    });
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-product-VEL"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).purpleRfPixels)
      .toBeGreaterThan(10);
    monitor.assertClean();
  });

  test('T2.3.9 16-bit ZDR decodes cleanly and >20m old scan surfaces stale age indicator', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      staleMinutesAgo: 35,
    });
    const refStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-product-ZDR"]').click();
    const zdrStats = await getOverlayImagePixelStats(page, {
      previousSrc: refStats.src,
      previousHash: refStats.pixelHash,
    });
    expect(zdrStats.nonTransparentPixels).toBeGreaterThan(100);
    expect(zdrStats.distinctColors).toBeGreaterThanOrEqual(3);

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/35\s*m|3[456]\s*min|stale/i);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 4: App State, Hash, localStorage & Map Boundaries (6)
// ===========================================================================
test.describe('Tier 2.4 — App State, Hash, localStorage & Map Boundaries', () => {
  test('T2.4.1 corrupted URL hash params fall back cleanly to valid defaults without uncaught errors', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      hash: '#site=BAD999&lat=NaN&lon=999&units=kelvin&prod=XYZ',
    });

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    monitor.assertClean();
  });

  test('T2.4.2 corrupted localStorage JSON recovers cleanly on boot', async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.setItem('atmos_weather_prefs_v1', '{corrupt_json');
      localStorage.setItem('weatherapp_prefs', '{corrupt_json');
      localStorage.setItem('weatherapp_favorites', '{bad_json');
      localStorage.setItem('weather_prefs', '{invalid');
    });

    const { monitor } = await bootMockedApp(page);
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T2.4.3 decommissioned/non-WSR-88D ICAO in URL hash (#site=KLIX) resolves safely without crash', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      hash: '#site=KLIX',
    });

    await expect(page.locator('[data-testid="current-weather-hero"]')).toBeVisible();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/K[A-Z]{3}/);
    monitor.assertClean();
  });

  test('T2.4.4 partial loop failure (1 of 4 scans returns 404) skips failed scan and continues playing valid frames', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(
      page,
      { corruptScanIndices: [1] },
      {
        allowExternalStatusErrors: true,
        allowedExternalErrorHosts: ['unidata-nexrad-level2.s3.amazonaws.com'],
      }
    );

    const initialStats = await getOverlayImagePixelStats(page);
    expect(initialStats.nonTransparentPixels).toBeGreaterThan(50);

    const playBtn = page.locator('[data-testid="radar-play-btn"]');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');

    let usedManualStep = false;
    try {
      await expect.poll(() => mocks.requests.s3Range.some((r) => r.status === 404), { timeout: 6_500 }).toBe(true);
    } catch {
      usedManualStep = true;
      const prevBtn = page.locator('[data-testid="radar-prev-frame-btn"]');
      const nextBtn = page.locator('[data-testid="radar-next-frame-btn"]');
      for (let step = 0; step < 4; step++) {
        if (mocks.requests.s3Range.some((r) => r.status === 404)) break;
        await prevBtn.click();
        try {
          await expect.poll(() => mocks.requests.s3Range.some((r) => r.status === 404), { timeout: 1_500 }).toBe(true);
          break;
        } catch {
          // Continue stepping backward across 4-frame loop to reach corrupt scan index 1
        }
      }
      for (let step = 0; step < 4; step++) {
        if (mocks.requests.s3Range.some((r) => r.status === 404)) break;
        await nextBtn.click();
        try {
          await expect.poll(() => mocks.requests.s3Range.some((r) => r.status === 404), { timeout: 1_500 }).toBe(true);
          break;
        } catch {
          // Step forward in case prevBtn clamped at frame 0
        }
      }
    }

    await expect.poll(() => mocks.requests.s3Range.some((r) => r.status === 404), { timeout: 10_000 }).toBe(true);

    if (usedManualStep && (await playBtn.getAttribute('aria-pressed')) !== 'true') {
      await playBtn.click();
    }
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');

    const post404Snapshot = await getOverlayImagePixelStats(page, { timeout: 5_000 });
    await expect
      .poll(
        async () => {
          const current = await getOverlayImagePixelStats(page, { timeout: 3_000 });
          return (
            current.nonTransparentPixels > 50 &&
            (current.src !== post404Snapshot.src || current.pixelHash !== post404Snapshot.pixelHash)
          );
        },
        { timeout: 8_000 }
      )
      .toBe(true);

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T2.4.5 zooming past ESRI maxNativeZoom 16 never requests /tile/17/ or /tile/18/', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const zoomIn = page.locator('[data-testid="radar-map-container"] .leaflet-control-zoom-in');
    for (let i = 0; i < 12; i++) {
      if (await zoomIn.isEnabled()) {
        await zoomIn.click();
      }
    }
    await page.waitForTimeout(300);

    expect(mocks.requests.esriTiles.some((u) => /\/tile\/(17|18)\//.test(u))).toBe(false);
    monitor.assertClean();
  });

  test('T2.4.6 prefers-reduced-motion: reduce switches radar sites cleanly with zero animation hangs', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const { monitor } = await bootMockedApp(page);
    const beforeStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KFWS');
    await page.locator('[data-testid="radar-site-option-KFWS"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KFWS');
    expect((await getOverlayImagePixelStats(page, { previousSrc: beforeStats.src })).nonTransparentPixels).toBeGreaterThan(50);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 5: Geolocation, Coverage & Offline Boundaries (5)
// ===========================================================================
test.describe('Tier 2.5 — Geolocation, Coverage & Offline Boundaries', () => {
  test('T2.5.1 denied geolocation permission keeps Oklahoma City intact and shows non-blocking notice', async ({ page, context }) => {
    await context.clearPermissions();
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_ok, err) => err({ code: 1, message: 'User denied Geolocation' }),
        },
      });
    });

    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="geolocation-btn"]').click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect(page.locator('[data-testid="weather-error-banner"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T2.5.2 geolocation timeout (code 3) surfaces non-blocking notice without breaking UI', async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(navigator, 'geolocation', {
        configurable: true,
        value: {
          getCurrentPosition: (_ok, err) => err({ code: 3, message: 'Timeout expired' }),
        },
      });
    });

    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="geolocation-btn"]').click();

    await expect(page.locator('[data-testid="weather-error-banner"]')).toBeVisible();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T2.5.3 non-US city >400 km from nearest NEXRAD (London) loads weather and shows out-of-coverage notice', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('London');
    await page.locator('[data-testid="location-search-option"]').first().click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('London');
    await expect
      .poll(async () => {
        const texts = [];
        const banner = page.locator('[data-testid="radar-error-banner"]');
        if (await banner.isVisible()) texts.push(await banner.innerText());
        const link = page.locator('[data-testid="nearest-radar-link"]');
        if (await link.isVisible()) texts.push(await link.innerText());
        return texts.join(' ');
      })
      .toMatch(/coverage|400|outside|km|mi/i);
    monitor.assertClean();
  });

  test('T2.5.4 browser offline/online transitions toggle offline-banner cleanly', async ({ page, context }) => {
    const { monitor } = await bootMockedApp(page, {}, { allowOffline: true });
    await getOverlayImagePixelStats(page);

    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await expect(page.locator('[data-testid="offline-banner"]')).toBeVisible();

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('[data-testid="offline-banner"]')).toBeHidden();
    monitor.assertClean();
  });

  test('T2.5.5 high-latitude Alaska (PAHG 60.7°N) and Guam (PGUA) render valid Web Mercator overlays', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const ktlxStats = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('PAHG');
    await page.locator('[data-testid="radar-site-option-PAHG"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('PAHG');
    const pahgStats = await getOverlayImagePixelStats(page, { previousSrc: ktlxStats.src });
    expect(pahgStats.nonTransparentPixels).toBeGreaterThan(100);

    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('PGUA');
    await page.locator('[data-testid="radar-site-option-PGUA"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('PGUA');
    const pguaStats = await getOverlayImagePixelStats(page, { previousSrc: pahgStats.src });
    expect(pguaStats.nonTransparentPixels).toBeGreaterThan(100);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 6: Responsive Viewport & Accessibility Boundaries (5)
// ===========================================================================
test.describe('Tier 2.6 — Responsive Viewport & Accessibility Boundaries', () => {
  test('T2.6.1 mobile viewport (375x812) renders with zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    const { monitor } = await bootMockedApp(page);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-testid="radar-site-switcher-bar"]')).toBeVisible();
    await expect(page.locator('[data-testid="location-search-input"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T2.6.2 tablet viewport (820x1180) renders with zero horizontal overflow', async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    const { monitor } = await bootMockedApp(page);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator('[data-testid="radar-map-container"]')).toBeVisible();
    await expect(page.locator('[data-testid="current-weather-hero"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T2.6.3 compact mobile (320x568) keeps unit toggle and radar site controls unclipped & clickable', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 568 });
    const { monitor } = await bootMockedApp(page);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(1);

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="radar-all-sites-btn"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T2.6.4 long location name ("Truth or Consequences") wraps/truncates without overlapping favorite button', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('Truth or Consequences');
    await page.locator('[data-testid="location-search-option"]').first().click();

    const title = page.locator('[data-testid="current-location-name"]');
    await expect(title).toContainText('Truth or Consequences');

    const overlap = await page.evaluate(() => {
      const a = document.querySelector('[data-testid="current-location-name"]').getBoundingClientRect();
      const b = document.querySelector('[data-testid="favorite-toggle-btn"]').getBoundingClientRect();
      return !(a.right <= b.left + 2 || b.right <= a.left + 2 || a.bottom <= b.top + 2 || b.bottom <= a.top + 2);
    });
    expect(overlap).toBe(false);
    monitor.assertClean();
  });

  test('T2.6.5 keyboard shortcuts (u, f, Space) are suppressed while typing inside search input', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const input = page.locator('[data-testid="location-search-input"]');
    await input.click();
    await page.keyboard.type('uf ');

    await expect(input).toHaveValue('uf ');
    // Units must remain Imperial (35°F), loop must remain paused, fullscreen must stay off
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    await expect(page.locator('[data-testid="radar-play-btn"]')).toHaveAttribute('aria-pressed', 'false');
    monitor.assertClean();
  });

  test('T2.6.6 DOM order matches visual layout without flexbox order and mobile Tab order has no upward focus jump', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    // 1. Desktop: verify DOM sequence, visual top-to-bottom order, and zero CSS flex order
    const desktopCheck = await page.evaluate(() => {
      const hero = document.querySelector('[data-testid="current-weather-hero"]');
      const heroChildren = Array.from(hero.children);
      const hourly = document.querySelector('[data-testid="hourly-forecast"]');
      const hourlyChildren = Array.from(hourly.children);

      const headerInner = document.querySelector('.header-inner');
      const headerChildren = Array.from(headerInner.children);

      return {
        heroClasses: heroChildren.map((el) => el.className),
        heroTops: heroChildren.map((el) => Math.round(el.getBoundingClientRect().top)),
        heroOrders: heroChildren.map((el) => getComputedStyle(el).order),
        hourlyClasses: hourlyChildren.map((el) => el.className),
        hourlyTops: hourlyChildren.map((el) => Math.round(el.getBoundingClientRect().top)),
        hourlyOrders: hourlyChildren.map((el) => getComputedStyle(el).order),
        headerClasses: headerChildren.map((el) => el.className),
        headerOrders: headerChildren.map((el) => getComputedStyle(el).order),
      };
    });

    expect(desktopCheck.heroClasses).toEqual(['hero-location-row', 'hero-primary-row', 'hero-radar-row']);
    expect(desktopCheck.heroTops[0]).toBeLessThan(desktopCheck.heroTops[1]);
    expect(desktopCheck.heroTops[1]).toBeLessThan(desktopCheck.heroTops[2]);
    expect(desktopCheck.heroOrders).toEqual(['0', '0', '0']);

    expect(desktopCheck.hourlyClasses).toEqual(['section-header', 'hourly-chart-wrap', 'hourly-strip']);
    expect(desktopCheck.hourlyTops[0]).toBeLessThan(desktopCheck.hourlyTops[1]);
    expect(desktopCheck.hourlyTops[1]).toBeLessThan(desktopCheck.hourlyTops[2]);
    expect(desktopCheck.hourlyOrders).toEqual(['0', '0', '0']);

    expect(desktopCheck.headerClasses).toEqual(['brand-mark', 'header-search-group', 'header-actions']);
    expect(desktopCheck.headerOrders).toEqual(['0', '0', '0']);

    // 2. Mobile (767px) and compact mobile (320px): search row above actions row, monotonic Tab order
    for (const vp of [
      { width: 767, height: 812 },
      { width: 320, height: 568 },
    ]) {
      await page.setViewportSize(vp);

      const headerGeom = await page.evaluate(() => {
        const search = document.querySelector('.header-search-group');
        const actions = document.querySelector('.header-actions');
        const sRect = search.getBoundingClientRect();
        const aRect = actions.getBoundingClientRect();
        return {
          searchTop: sRect.top,
          searchBottom: sRect.bottom,
          actionsTop: aRect.top,
          searchOrder: getComputedStyle(search).order,
          actionsOrder: getComputedStyle(actions).order,
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });

      expect(headerGeom.overflow).toBeLessThanOrEqual(1);
      expect(headerGeom.searchOrder).toBe('0');
      expect(headerGeom.actionsOrder).toBe('0');
      expect(headerGeom.searchBottom).toBeLessThanOrEqual(headerGeom.actionsTop + 1);

      // Tab through top-bar controls starting at search input (close auto-opened suggestions first)
      await page.locator('[data-testid="location-search-input"]').focus();
      await page.keyboard.press('Escape');
      const expectedTestIds = [
        'location-search-input',
        'geolocation-btn',
        'favorites-dropdown-btn',
        'unit-toggle-imperial',
        'unit-toggle-metric',
        'theme-toggle-btn',
      ];
      const visited = [];
      for (let i = 0; i < expectedTestIds.length; i++) {
        if (i > 0) await page.keyboard.press('Tab');
        const info = await page.evaluate(() => {
          const el = document.activeElement;
          const r = el.getBoundingClientRect();
          return {
            testId: el.getAttribute('data-testid'),
            top: Math.round(r.top),
            centerY: Math.round((r.top + r.bottom) / 2),
            left: Math.round(r.left),
          };
        });
        visited.push(info);
      }

      expect(visited.map((v) => v.testId)).toEqual(expectedTestIds);
      // Verify no upward focus jump across sequential Tab steps
      for (let i = 1; i < visited.length; i++) {
        const prev = visited[i - 1];
        const curr = visited[i];
        const sameRow = Math.abs(curr.centerY - prev.centerY) <= 6;
        if (sameRow) {
          expect(curr.left).toBeGreaterThanOrEqual(prev.left);
        } else {
          expect(curr.centerY).toBeGreaterThan(prev.centerY);
        }
      }
      // Search controls must be visually above header action controls
      expect(visited[0].centerY).toBeLessThan(visited[2].centerY);
      expect(visited[1].centerY).toBeLessThan(visited[2].centerY);
    }

    // 3. Compact mobile (320px): verify #favorites-popover and #location-search-listbox do not clip
    await page.setViewportSize({ width: 320, height: 568 });
    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    await expect(page.locator('#favorites-popover')).toBeVisible();
    const favRect = await page.evaluate(() => {
      const r = document.getElementById('favorites-popover').getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        bottom: r.bottom,
        vw: window.innerWidth,
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      };
    });
    expect(favRect.left).toBeGreaterThanOrEqual(0);
    expect(favRect.right).toBeLessThanOrEqual(favRect.vw);
    expect(favRect.overflow).toBeLessThanOrEqual(1);

    await page.locator('[data-testid="location-search-input"]').click();
    await expect(page.locator('#location-search-listbox')).toBeVisible();
    const listboxRect = await page.evaluate(() => {
      const r = document.getElementById('location-search-listbox').getBoundingClientRect();
      return {
        left: r.left,
        right: r.right,
        top: r.top,
        vw: window.innerWidth,
      };
    });
    expect(listboxRect.left).toBeGreaterThanOrEqual(0);
    expect(listboxRect.right).toBeLessThanOrEqual(listboxRect.vw);

    monitor.assertClean();
  });
});
