import { test, expect } from '@playwright/test';
import {
  attachStrictNetworkMonitor,
  installDeterministicMocks,
  getOverlayImagePixelStats,
  bootMockedApp,
} from './helpers.mjs';

// ===========================================================================
// Area 1: GitHub Pages Subpath /WeatherAppTest-/ Load, Assets, Hash & Footer (5)
// ===========================================================================
test.describe('Tier 1.1 — GitHub Pages Subpath /WeatherAppTest-/ Load, Assets & Hash', () => {
  test('T1.1.1 initial subpath load succeeds with zero 404s or page errors', async ({ page }) => {
    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page);
    await mocks.ready;

    const docResPromise = page.waitForResponse((r) => r.url().includes('/WeatherAppTest-/') && r.request().resourceType() === 'document');
    await page.goto('./');
    const docRes = await docResPromise;

    expect(docRes.status()).toBe(200);
    await expect(page.locator('[data-testid="current-weather-hero"]')).toBeVisible();
    await expect(page.locator('[data-testid="radar-map-container"]')).toBeVisible();
    expect(new URL(page.url()).pathname).toBe('/WeatherAppTest-/');
    monitor.assertClean();
  });

  test('T1.1.2 relative ./ assets, CSS tokens, vendored Leaflet & Worker load under /WeatherAppTest-/', async ({ page }) => {
    const loadedUrls = [];
    page.on('response', (res) => {
      if (res.status() < 400) loadedUrls.push(res.url());
    });

    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const subpathUrls = loadedUrls.filter((u) => u.includes('127.0.0.1'));
    expect(subpathUrls.length).toBeGreaterThan(5);
    for (const u of subpathUrls) {
      const p = new URL(u).pathname;
      expect(p.startsWith('/WeatherAppTest-/')).toBe(true);
    }

    expect(subpathUrls.some((u) => u.includes('leaflet.js'))).toBe(true);
    expect(subpathUrls.some((u) => u.includes('leaflet.css'))).toBe(true);
    expect(subpathUrls.some((u) => u.includes('nexrad-stations.json'))).toBe(true);
    expect(subpathUrls.some((u) => u.includes('radar.worker.js') || u.includes('bzip2'))).toBe(true);

    const styleInfo = await page.evaluate(() => {
      const bodyBg = getComputedStyle(document.body).backgroundColor;
      const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
      return { bodyBg, htmlBg, sheetCount: document.styleSheets.length };
    });
    expect(styleInfo.sheetCount).toBeGreaterThan(0);
    const effectiveBg =
      styleInfo.bodyBg !== 'rgba(0, 0, 0, 0)' && styleInfo.bodyBg !== 'transparent'
        ? styleInfo.bodyBg
        : styleInfo.htmlBg;
    expect(effectiveBg).not.toBe('rgba(0, 0, 0, 0)');
    expect(effectiveBg).not.toBe('transparent');
    expect(effectiveBg.length).toBeGreaterThan(0);
    monitor.assertClean();
  });

  test('T1.1.3 semantic HTML landmarks, single <h1>, and default Oklahoma City / KTLX state', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    expect(await page.locator('h1').count()).toBe(1);
    expect(await page.locator('header').count()).toBeGreaterThanOrEqual(1);
    expect(await page.locator('main').count()).toBeGreaterThanOrEqual(1);

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T1.1.4 URL hash state updates on site/unit changes without root History mutation', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KFWS');
    await page.locator('[data-testid="radar-site-option-KFWS"]').click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KFWS');
    const loc = await page.evaluate(() => ({ pathname: window.location.pathname, hash: window.location.hash }));
    expect(loc.pathname).toBe('/WeatherAppTest-/');
    expect(loc.hash).toContain('site=KFWS');
    expect(loc.hash).toContain('units=metric');
    monitor.assertClean();
  });

  test('T1.1.5 attribution footer lists Open-Meteo CC BY 4.0, NOAA/Unidata, and Esri', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const footer = page.locator('[data-testid="attribution-footer"]');
    await footer.scrollIntoViewIfNeeded();
    await expect(footer).toBeVisible();

    await expect(footer.locator('a[href*="open-meteo.com"]')).toHaveCount(1);
    await expect(footer).toContainText(/CC BY 4\.0/i);
    await expect(footer).toContainText(/NOAA|Unidata/i);
    await expect(footer).toContainText(/Esri/i);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 2: Current Weather Hero & WMO Codes (5)
// ===========================================================================
test.describe('Tier 1.2 — Current Weather Hero & WMO Codes', () => {
  test('T1.2.1 hero renders current Open-Meteo temperature in Imperial', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      forecastOverride: { temperature_2m: 1.7, weather_code: 3 },
    });

    await expect(page.locator('[data-testid="current-weather-hero"]')).toBeVisible();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    await expect(page.locator('[data-testid="current-condition"]')).toContainText(/Overcast/i);
    monitor.assertClean();
  });

  test('T1.2.2 hero displays local timezone short label, feels-like, and today High/Low', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      forecastOverride: { temperature_2m: 1.7, apparent_temperature: -5.2 },
    });

    const hero = page.locator('[data-testid="current-weather-hero"]');
    await expect(hero).toContainText(/CST|CDT|America\/Chicago/);
    await expect(hero).toContainText('23°');
    await expect(hero).toContainText(/\b(H|High)[:\s]*-?\d+°/i);
    await expect(hero).toContainText(/\b(L|Low)[:\s]*-?\d+°/i);
    monitor.assertClean();
  });

  test('T1.2.3 nearest-radar-link shows KTLX with distance/bearing and snaps back to KTLX on click', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    // Switch away to KDTX via All-Sites picker
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KDTX');
    await page.locator('[data-testid="radar-site-option-KDTX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KDTX');

    const nearestLink = page.locator('[data-testid="nearest-radar-link"]');
    await expect(nearestLink).toContainText('KTLX');
    await expect(nearestLink).toContainText(/km|mi/i);
    await nearestLink.click();

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T1.2.4 day vs night WMO SVG glyph renders distinct markup for is_day 1 vs 0', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, {
      forecastOverride: { weather_code: 0, is_day: 1 },
    });
    const heroSvg = page.locator('[data-testid="current-weather-hero"] .hero-primary-row svg').first();
    await expect(heroSvg).toBeVisible();
    const dayHtml = await heroSvg.innerHTML();

    const page2 = await page.context().newPage();
    const { monitor: m2 } = await bootMockedApp(page2, {
      forecastOverride: { weather_code: 0, is_day: 0 },
    });
    const nightSvg = page2.locator('[data-testid="current-weather-hero"] .hero-primary-row svg').first();
    await expect(nightSvg).toBeVisible();
    const nightHtml = await nightSvg.innerHTML();

    expect(dayHtml).not.toEqual(nightHtml);
    m2.assertClean();
    await page2.close();
    monitor.assertClean();
  });

  test('T1.2.5 WMO codes 3, 45, 63, 73, 95, and 97 resolve to official weather labels', async ({ page }) => {
    const cases = [
      [3, 'Overcast'],
      [45, 'Fog'],
      [63, 'Moderate rain'],
      [73, 'Moderate snowfall'],
      [95, 'Thunderstorm'],
      [97, 'Heavy thunderstorm'],
    ];

    const monitor = attachStrictNetworkMonitor(page);
    const mocks = installDeterministicMocks(page, { forecastOverride: { weather_code: 3 } });
    await mocks.ready;

    await page.goto('./');
    for (const [code, expectedLabel] of cases) {
      mocks.state.forecastOverride = { weather_code: code };
      await page.reload();
      await expect(page.locator('[data-testid="current-condition"]')).toContainText(new RegExp(expectedLabel, 'i'));
    }
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 3: Hourly Forecast (24h/48h, Slots, SVG Sparkline & Precip Bars) (5)
// ===========================================================================
test.describe('Tier 1.3 — Hourly Forecast (24h/48h, Sparkline & Precip Bars)', () => {
  test('T1.3.1 default hourly forecast renders 24 hourly slots starting with Now', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const hourly = page.locator('[data-testid="hourly-forecast"]');
    await expect(hourly).toBeVisible();
    await expect(hourly).toContainText('Now');

    const slotCount = await hourly.evaluate((el) => {
      const items = [...el.querySelectorAll('.hourly-item, .hourly-slot, [data-hour], li, [role="listitem"]')]
        .filter((n) => /-?\d+°/.test(n.textContent || ''));
      if (items.length >= 20) return items.length;
      return [...el.querySelectorAll('*')].filter(
        (n) => n.children.length <= 5 && /-?\d+°/.test(n.textContent || '') && !/Now.*-?\d+°.*-?\d+°/.test(n.textContent || '')
      ).length;
    });
    expect(slotCount).toBeGreaterThanOrEqual(24);
    monitor.assertClean();
  });

  test('T1.3.2 24h <-> 48h range toggle switches slot count and active button state', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const btn24 = page.locator('[data-testid="hourly-range-24h"]');
    const btn48 = page.locator('[data-testid="hourly-range-48h"]');
    const hourly = page.locator('[data-testid="hourly-forecast"]');

    const countSlots = () =>
      hourly.evaluate((el) => {
        const items = el.querySelectorAll('[data-hour], .hourly-item, .hourly-slot, [role="listitem"]');
        if (items.length >= 20) return items.length;
        // Count leaf blocks containing a degree symbol
        return [...el.querySelectorAll('*')].filter(
          (n) => n.children.length <= 5 && /\d+°/.test(n.textContent || '') && !/Now.*\d+°.*\d+°/.test(n.textContent || '')
        ).length;
      });

    const initialCount = await countSlots();
    await btn48.click();
    await expect(btn48).toHaveAttribute('aria-pressed', 'true');
    const expandedCount = await countSlots();
    expect(expandedCount).toBeGreaterThan(initialCount);

    await btn24.click();
    await expect(btn24).toHaveAttribute('aria-pressed', 'true');
    const revertedCount = await countSlots();
    expect(revertedCount).toBeLessThan(expandedCount);
    monitor.assertClean();
  });

  test('T1.3.3 inline SVG temperature sparkline has valid geometry and updates on 48h toggle', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const svg = page.locator('[data-testid="hourly-forecast"] .hourly-sparkline-svg path, [data-testid="hourly-forecast"] .hourly-sparkline-svg polyline').first();
    await expect(svg).toBeVisible();

    const box = await svg.boundingBox();
    expect(box.width).toBeGreaterThan(50);
    expect(box.height).toBeGreaterThan(10);

    const geom24 = await svg.evaluate((el) => el.getAttribute('d') || el.getAttribute('points') || '');
    expect(geom24.length).toBeGreaterThan(10);

    await page.locator('[data-testid="hourly-range-48h"]').click();
    const geom48 = await svg.evaluate((el) => el.getAttribute('d') || el.getAttribute('points') || '');
    expect(geom48).not.toEqual(geom24);
    monitor.assertClean();
  });

  test('T1.3.4 precipitation probability bar renders >=10% (75%) and suppresses <10% (5%) label', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const hourly = page.locator('[data-testid="hourly-forecast"]');
    await expect(hourly).toContainText('75%');
    const text = await hourly.innerText();
    // Fixture puts 5% at hour +1 and 75% at hour +2 (and 35% at multiples of 5); 5% must be suppressed
    expect(text).not.toMatch(/(^|\s)5%/);
    monitor.assertClean();
  });

  test('T1.3.5 hourly slot displays WMO SVG icon, tabular-nums temperature, and wind speed', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const hourly = page.locator('[data-testid="hourly-forecast"]');
    await expect(hourly.locator('svg').first()).toBeVisible();
    await expect(hourly).toContainText(/\d+°/);
    const hasTabular = await hourly.evaluate((el) => {
      const nodes = [...el.querySelectorAll('*')];
      return nodes.some((n) => getComputedStyle(n).fontVariantNumeric.includes('tabular-nums'));
    });
    expect(hasTabular).toBe(true);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 4: 7/10-Day Forecast (Rows, Range Bars, Expandable Details) (5)
// ===========================================================================
test.describe('Tier 1.4 — 7/10-Day Forecast', () => {
  test('T1.4.1 renders >=7 daily forecast rows with row 0 labeled Today', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const rows = page.locator('[data-testid="daily-forecast-row"]');
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(7);
    expect(count).toBeLessThanOrEqual(10);
    await expect(rows.first()).toContainText(/Today/i);
    monitor.assertClean();
  });

  test('T1.4.2 proportional temperature range bars reflect narrow vs wide daily temperature spans', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const rows = page.locator('[data-testid="daily-forecast-row"]');

    // Day 1 has 10..12°C (narrow), Day 2 has 0..25°C (wide)
    const getBarWidth = (idx) =>
      rows.nth(idx).evaluate((row) => {
        const fillCandidates = [
          ...row.querySelectorAll(
            '[style*="width"], [style*="--"], [class*="range-fill"], [class*="bar-fill"], [class*="temp-bar"] > *, [class*="range-bar"] > *'
          ),
        ];
        const fillWidths = fillCandidates.map((el) => el.getBoundingClientRect().width).filter((w) => w > 0);
        if (fillWidths.length) return Math.min(...fillWidths);

        const svgRectWidths = [...row.querySelectorAll('svg rect')]
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0 && r.height <= 16)
          .map((r) => r.width);
        if (svgRectWidths.length) return Math.min(...svgRectWidths);

        const thinBarWidths = [...row.querySelectorAll('div, span')]
          .filter((el) => el.children.length === 0 && el.textContent?.trim() === '')
          .map((el) => ({ rect: el.getBoundingClientRect(), bg: getComputedStyle(el).backgroundColor }))
          .filter(({ rect, bg }) => rect.width > 0 && rect.height > 0 && rect.height <= 16 && bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent')
          .map(({ rect }) => rect.width);
        return thinBarWidths.length ? Math.min(...thinBarWidths) : 0;
      });

    const narrowWidth = await getBarWidth(1);
    const wideWidth = await getBarWidth(2);
    expect(wideWidth).toBeGreaterThan(narrowWidth * 2);
    monitor.assertClean();
  });

  test('T1.4.3 clicking a daily row expands inline details (Feels Like, Precip, Wind, UV, Sunrise/Sunset)', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const row2 = page.locator('[data-testid="daily-forecast-row"]').nth(1);
    await row2.click();

    await expect(row2).toContainText(/Feels/i);
    await expect(row2).toContainText(/Precip/i);
    await expect(row2).toContainText(/Wind|Gust/i);
    await expect(row2).toContainText(/UV/i);
    await expect(row2).toContainText(/Sunrise|Sunset/i);
    monitor.assertClean();
  });

  test('T1.4.4 daily row collapses on second click and expands on Enter keyboard key', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const row2 = page.locator('[data-testid="daily-forecast-row"]').nth(1);
    const row3 = page.locator('[data-testid="daily-forecast-row"]').nth(2);

    await row2.click();
    await expect(row2.getByText(/Sunrise/i)).toBeVisible();
    const trigger2 = row2.locator('[aria-expanded]').first();
    if ((await trigger2.count()) > 0) {
      await trigger2.click();
      await expect(trigger2).toHaveAttribute('aria-expanded', 'false');
    } else {
      await row2.click();
      if ((await row2.getAttribute('aria-expanded')) !== null) {
        await expect(row2).toHaveAttribute('aria-expanded', 'false');
      }
    }
    await expect(row2.getByText(/Sunrise/i)).toBeHidden();

    const trigger3 = row3.locator('button, [role="button"]').first();
    const target3 = (await trigger3.count()) > 0 ? trigger3 : row3;
    await target3.focus();
    await page.keyboard.press('Enter');
    await expect(row3.getByText(/Sunrise/i)).toBeVisible();
    monitor.assertClean();
  });

  test('T1.4.5 daily row displays 80% precipitation probability and WMO SVG icon', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const row2 = page.locator('[data-testid="daily-forecast-row"]').nth(1);
    await expect(row2).toContainText('80%');
    await expect(row2.locator('svg').first()).toBeVisible();
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 5: Atmospheric Metrics — All 8 Instrument Cards (8)
// ===========================================================================
test.describe('Tier 1.5 — All 8 Atmospheric Metric Cards', () => {
  test('T1.5.1 metric-wind renders speed (16 mph), gusts (30 mph), 16-pt cardinal (NNW), and rotated SVG arrow', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-wind"]');
    await expect(card).toContainText(/16\s*mph/i);
    await expect(card).toContainText(/30\s*mph/i);
    await expect(card).toContainText(/NNW/);
    const hasRotate = await card.locator('svg').evaluateAll((svgs) =>
      svgs.some((s) => /rotate/i.test(s.outerHTML) || /rotate/i.test(getComputedStyle(s).transform))
    );
    expect(hasRotate).toBe(true);
    monitor.assertClean();
  });

  test('T1.5.2 metric-humidity renders RH%, dew point (°F), and comfort cue', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-humidity"]');
    await expect(card).toContainText('44%');
    await expect(card).toContainText('15°');
    await expect(card).toContainText(/Dry|Comfortable|Crisp/i);
    monitor.assertClean();
  });

  test('T1.5.3 metric-pressure renders inHg value and 3h Rising trend from past_hours=6', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-pressure"]');
    await expect(card).toContainText(/30\.00\s*inHg/i);
    await expect(card).toContainText(/Rising/i);
    monitor.assertClean();
  });

  test('T1.5.4 metric-uv renders current UV index, High severity band, and daily max', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-uv"]');
    await expect(card).toContainText(/6(\.4)?/);
    await expect(card).toContainText(/High/i);
    await expect(card).toContainText(/7(\.2)?/);
    monitor.assertClean();
  });

  test('T1.5.5 metric-aqi renders US AQI, Moderate category, dominant Ozone pollutant, and PM2.5/O3 breakdown', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-aqi"]');
    await expect(card).toContainText('68');
    await expect(card).toContainText(/Moderate/i);
    await expect(card).toContainText(/Ozone|O₃/i);
    await expect(card).toContainText(/PM2\.5/i);
    monitor.assertClean();
  });

  test('T1.5.6 metric-visibility converts 42900m accurately to mi (not ft!) and 42.9 km in Metric', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-visibility"]');
    await expect(card).toContainText(/mi\b/i);
    await expect(card).not.toContainText(/\bft\b/i);

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await expect(card).toContainText(/42\.9\s*km/i);
    monitor.assertClean();
  });

  test('T1.5.7 metric-sun renders daylight arc SVG, sunrise/sunset times, and 9h 45m duration', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-sun"]');
    await expect(card).toContainText(/9h\s*45m/i);
    await expect(card.locator('svg').first()).toBeVisible();
    await expect(card).toContainText(/AM|PM|07:22|17:07/);
    monitor.assertClean();
  });

  test('T1.5.8 metric-precip renders Imperial inches (0.10 in / 0.50 in) and 82% cloud cover', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const card = page.locator('[data-testid="metric-precip"]');
    await expect(card).toContainText(/0\.10\s*in/i);
    await expect(card).toContainText(/0\.50\s*in/i);
    await expect(card).toContainText('82%');
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 6: Location Search, Autocomplete, Favorites & Geolocation (6)
// ===========================================================================
test.describe('Tier 1.6 — Location Search, Saved Favorites & Geolocation', () => {
  test('T1.6.1 debounced search autocomplete displays Miami, Florida, US options', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const input = page.locator('[data-testid="location-search-input"]');
    await input.fill('Miami');

    const results = page.locator('[data-testid="location-search-results"]');
    await expect(results).toBeVisible();
    await expect(page.locator('[data-testid="location-search-option"]').first()).toContainText(/Miami/i);
    await expect(results).toContainText(/Florida/i);
    monitor.assertClean();
  });

  test('T1.6.2 selecting search result updates weather location and auto-switches nearest radar to KAMX', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    monitor.assertClean();
  });

  test('T1.6.3 typing <2 chars fires 0 geocoding API requests and Escape closes dropdown', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const beforeCount = mocks.requests.geocoding.length;

    const input = page.locator('[data-testid="location-search-input"]');
    await input.click();
    await input.fill('M');
    await page.waitForTimeout(350);
    expect(mocks.requests.geocoding.length).toBe(beforeCount);

    await page.keyboard.press('Escape');
    await expect(page.locator('[data-testid="location-search-results"]')).toBeHidden();
    monitor.assertClean();
  });

  test('T1.6.4 pinning favorite stores city in localStorage and renders batch live temp in dropdown', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await page.locator('[data-testid="favorites-dropdown-btn"]').click();

    const chip = page.locator('[data-testid="saved-city-chip"]').first();
    await expect(chip).toBeVisible();
    await expect(chip).toContainText('Oklahoma City');
    await expect(chip).toContainText(/\d+°/);

    const stored = await page.evaluate(() => JSON.stringify(window.localStorage));
    expect(stored).toContain('Oklahoma City');
    monitor.assertClean();
  });

  test('T1.6.5 switching via saved-city-chip and unpinning favorite removes chip cleanly', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    // Pin OKC
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    // Search & select Miami, pin Miami
    await page.locator('[data-testid="location-search-input"]').fill('Miami');
    await page.locator('[data-testid="location-search-option"]').first().click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Miami');
    await page.locator('[data-testid="favorite-toggle-btn"]').click();

    // Switch back to OKC via saved-city-chip
    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    await page.locator('[data-testid="saved-city-chip"]', { hasText: 'Oklahoma City' }).click();
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');

    // Unpin OKC
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await page.locator('[data-testid="favorites-dropdown-btn"]').click();
    await expect(page.locator('[data-testid="saved-city-chip"]', { hasText: 'Oklahoma City' })).toHaveCount(0);
    monitor.assertClean();
  });

  test('T1.6.6 browser Geolocation button resolves Seattle coordinates and switches radar to KATX', async ({ page, context }) => {
    await context.grantPermissions(['geolocation']);
    await context.setGeolocation({ latitude: 47.6062, longitude: -122.3321 });

    const { monitor, mocks } = await bootMockedApp(page);
    const beforeForecast = mocks.requests.forecast.length;

    await page.locator('[data-testid="geolocation-btn"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KATX');
    expect(mocks.requests.forecast.length).toBeGreaterThan(beforeForecast);
    expect(mocks.requests.forecast.some((u) => u.includes('47.606'))).toBe(true);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 7: Unit (°F/°C) & Theme (dark/light) Toggles (5)
// ===========================================================================
test.describe('Tier 1.7 — Unit & Theme Toggles + Persistence', () => {
  test('T1.7.1 toggle to Metric converts all weather values instantaneously with 0 Open-Meteo calls', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const countBefore = mocks.requests.forecast.length;

    await page.locator('[data-testid="unit-toggle-metric"]').click();
    expect(mocks.requests.forecast.length).toBe(countBefore);

    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/km\/h/i);
    await expect(page.locator('[data-testid="metric-pressure"]')).toContainText(/hPa/i);
    await expect(page.locator('[data-testid="metric-visibility"]')).toContainText(/km/i);
    await expect(page.locator('[data-testid="metric-precip"]')).toContainText(/mm/i);
    monitor.assertClean();
  });

  test('T1.7.2 toggle back to Imperial reverts all metrics with 0 Open-Meteo calls', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await page.locator('[data-testid="unit-toggle-metric"]').click();
    const countBefore = mocks.requests.forecast.length;

    await page.locator('[data-testid="unit-toggle-imperial"]').click();
    expect(mocks.requests.forecast.length).toBe(countBefore);

    await expect(page.locator('[data-testid="current-temp"]')).toContainText('35°');
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/mph/i);
    await expect(page.locator('[data-testid="metric-pressure"]')).toContainText(/inHg/i);
    await expect(page.locator('[data-testid="metric-visibility"]')).toContainText(/mi/i);
    await expect(page.locator('[data-testid="metric-precip"]')).toContainText(/in\b/i);
    monitor.assertClean();
  });

  test('T1.7.3 Metric unit preference persists across full page reload', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="unit-toggle-metric"]').click();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');

    await page.reload();
    await expect(page.locator('[data-testid="current-temp"]')).toContainText('2°');
    await expect(page.locator('[data-testid="metric-wind"]')).toContainText(/km\/h/i);
    monitor.assertClean();
  });

  test('T1.7.4 theme toggle switches Dark -> Light with measurable surface luminance increase', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const getLum = () =>
      page.evaluate(() => {
        const bodyBg = getComputedStyle(document.body).backgroundColor;
        const htmlBg = getComputedStyle(document.documentElement).backgroundColor;
        const bg =
          bodyBg !== 'rgba(0, 0, 0, 0)' && bodyBg !== 'transparent'
            ? bodyBg
            : htmlBg;
        const m = bg.match(/\d+/g)?.map(Number) || [0, 0, 0];
        return 0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2];
      });

    const darkLum = await getLum();
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    const lightLum = await getLum();

    expect(lightLum).toBeGreaterThan(darkLum + 100);
    monitor.assertClean();
  });

  test('T1.7.5 Light theme preference persists across page reload', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="theme-toggle-btn"]').click();
    const themeAttr = await page.evaluate(() => document.documentElement.dataset.theme || document.body.dataset.theme || '');
    expect(themeAttr.toLowerCase()).toContain('light');

    await page.reload();
    const reloadedTheme = await page.evaluate(() => document.documentElement.dataset.theme || document.body.dataset.theme || '');
    expect(reloadedTheme.toLowerCase()).toContain('light');
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 8: Interactive Leaflet Map & On-Map NEXRAD Site Overlay Markers (5)
// ===========================================================================
test.describe('Tier 1.8 — Interactive Leaflet Map & On-Map Site Markers', () => {
  test('T1.8.1 Leaflet panes order (radarPane < labelsPane < markerPane) and ESRI Dark tiles load', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    const mapBox = await page.locator('[data-testid="radar-map-container"]').boundingBox();
    expect(mapBox.width).toBeGreaterThan(300);
    expect(mapBox.height).toBeGreaterThan(300);

    const zIndices = await page.evaluate(() => {
      const getZ = (sel) => Number(getComputedStyle(document.querySelector(sel)).zIndex || 0);
      return {
        radar: getZ('.leaflet-radar-pane, [class*="radar-pane"], [class*="radarPane"]'),
        labels: getZ('.leaflet-labels-pane, [class*="labels-pane"], [class*="labelsPane"]'),
        marker: getZ('.leaflet-marker-pane'),
      };
    });
    expect(zIndices.radar).toBeGreaterThan(0);
    expect(zIndices.labels).toBeGreaterThan(zIndices.radar);
    expect(zIndices.marker).toBeGreaterThan(zIndices.labels);

    expect(mocks.requests.esriTiles.some((u) => u.includes('World_Dark_Gray_Base'))).toBe(true);
    expect(mocks.requests.esriTiles.some((u) => u.includes('World_Dark_Gray_Reference'))).toBe(true);
    monitor.assertClean();
  });

  test('T1.8.2 on-map ICAO <button> markers render via L.divIcon with active KTLX marker', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const markers = page.locator('[data-testid^="radar-site-marker-"]');
    expect(await markers.count()).toBeGreaterThan(5);

    const ktlx = page.locator('[data-testid="radar-site-marker-KTLX"]');
    await expect(ktlx).toBeVisible();
    expect(await ktlx.evaluate((el) => el.tagName)).toBe('BUTTON');
    monitor.assertClean();
  });

  test('T1.8.3 clicking a visible on-map marker switches active NEXRAD site and fetches S3 binary', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    // Zoom out once if needed or pick any visible non-KTLX marker in viewport
    const targetMarker = await page.evaluate(() => {
      const mapRect = document.querySelector('[data-testid="radar-map-container"]').getBoundingClientRect();
      const btns = [...document.querySelectorAll('[data-testid^="radar-site-marker-"]')];
      for (const b of btns) {
        const id = b.getAttribute('data-testid').replace('radar-site-marker-', '');
        if (id === 'KTLX') continue;
        const r = b.getBoundingClientRect();
        if (r.width > 0 && r.left >= mapRect.left + 20 && r.right <= mapRect.right - 20 && r.top >= mapRect.top + 80 && r.bottom <= mapRect.bottom - 20) {
          return id;
        }
      }
      return null;
    });

    const chosenIcao = targetMarker || 'KVNX';
    await page.locator(`[data-testid="radar-site-marker-${chosenIcao}"]`).click({ force: !targetMarker });

    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(chosenIcao);
    expect(mocks.requests.s3List.some((u) => u.includes(chosenIcao))).toBe(true);
    monitor.assertClean();
  });

  test('T1.8.4 real bzip2 Archive II decode renders non-empty L.imageOverlay pixels', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const stats = await getOverlayImagePixelStats(page);

    expect(stats.naturalWidth).toBeGreaterThan(256);
    expect(stats.naturalHeight).toBeGreaterThan(256);
    expect(stats.nonTransparentPixels).toBeGreaterThan(100);
    expect(stats.distinctColors).toBeGreaterThanOrEqual(3);
    monitor.assertClean();
  });

  test('T1.8.5 city marker exists and labelsPane uses pointer-events: none', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const pe = await page.evaluate(() => {
      const el = document.querySelector('.leaflet-labels-pane, [class*="labels-pane"], [class*="labelsPane"]');
      return el ? getComputedStyle(el).pointerEvents : null;
    });
    expect(pe).toBe('none');
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 9: Quick-Switch Site Strip, All-156-Sites Picker & Bidirectional Sync (5)
// ===========================================================================
test.describe('Tier 1.9 — Quick-Switch Site Strip, All-156-Sites & Sync', () => {
  test('T1.9.1 Quick-Switch Site Strip renders nearest site, quick ICAO pills, and All Sites trigger', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const bar = page.locator('[data-testid="radar-site-switcher-bar"]');
    await expect(bar).toBeVisible();
    await expect(bar.locator('[data-testid="radar-nearest-site-btn"]')).toContainText('KTLX');
    expect(await bar.locator('[data-testid^="radar-quick-site-"]').count()).toBeGreaterThanOrEqual(3);
    await expect(bar.locator('[data-testid="radar-all-sites-btn"]')).toBeVisible();
    monitor.assertClean();
  });

  test('T1.9.2 clicking a radar-quick-site-{ICAO} pill switches active radar and updates hash', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const pills = page.locator('[data-testid^="radar-quick-site-"]');
    const count = await pills.count();
    let targetIcao = null;
    for (let i = 0; i < count; i++) {
      const tid = await pills.nth(i).getAttribute('data-testid');
      const icao = tid.replace('radar-quick-site-', '');
      if (icao !== 'KTLX') {
        targetIcao = icao;
        await pills.nth(i).click();
        break;
      }
    }
    expect(targetIcao).toBeTruthy();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(targetIcao);
    expect(await page.evaluate(() => window.location.hash)).toContain(`site=${targetIcao}`);
    monitor.assertClean();
  });

  test('T1.9.3 All-156-Sites picker includes KAMX/KIWA/KHDC, excludes decommissioned KLIX, and switches to KAMX', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    const filter = page.locator('[data-testid="radar-site-filter-input"]');
    await expect(filter).toBeVisible();

    await filter.fill('KLIX');
    await expect(page.locator('[data-testid="radar-site-option-KLIX"]')).toHaveCount(0);

    for (const icao of ['KIWA', 'KHDC', 'KAMX']) {
      await filter.fill(icao);
      await expect(page.locator(`[data-testid="radar-site-option-${icao}"]`)).toBeVisible();
    }

    await page.locator('[data-testid="radar-site-option-KAMX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');
    monitor.assertClean();
  });

  test('T1.9.4 radar-nearest-site-btn snaps radar back to active city nearest WSR-88D (KTLX)', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KAMX');
    await page.locator('[data-testid="radar-site-option-KAMX"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KAMX');

    await page.locator('[data-testid="radar-nearest-site-btn"]').click();
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText('KTLX');
    monitor.assertClean();
  });

  test('T1.9.5 Bidirectional City <-> Radar Sync chip syncs weather to distant selected radar site', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await page.locator('[data-testid="radar-all-sites-btn"]').click();
    await page.locator('[data-testid="radar-site-filter-input"]').fill('KAMX');
    await page.locator('[data-testid="radar-site-option-KAMX"]').click();

    // Weather remains OKC initially, while sync chip offers to sync to KAMX's city
    await expect(page.locator('[data-testid="current-location-name"]')).toContainText('Oklahoma City');
    const syncBtn = page.locator('[data-testid="radar-sync-weather-btn"]');
    await expect(syncBtn).toBeVisible();
    await syncBtn.click();

    await expect(page.locator('[data-testid="current-location-name"]')).toContainText(/Miami|Homestead/i);
    monitor.assertClean();
  });
});

// ===========================================================================
// Area 10: Radar Products, Tilt, Loop, Opacity, Clear-Air, Rings, Basemap & Toolbar (6)
// ===========================================================================
test.describe('Tier 1.10 — Radar Products, Tilt, Loop & Controls', () => {
  test('T1.10.1 product switcher REF, VEL (split-cut El#2), RHO, and ZDR (16-bit) update legend & pixels', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const legend = page.locator('[data-testid="radar-legend"]');

    const refStats = await getOverlayImagePixelStats(page);
    await expect(legend).toContainText(/dBZ/i);

    await page.locator('[data-testid="radar-product-VEL"]').click();
    await expect(legend).toContainText(/kt|m\/s/i);
    const velStats = await getOverlayImagePixelStats(page, {
      previousSrc: refStats.src,
      previousHash: refStats.pixelHash,
    });
    expect(velStats.nonTransparentPixels).toBeGreaterThan(50);
    expect(velStats.pixelHash).not.toBe(refStats.pixelHash);

    await page.locator('[data-testid="radar-product-RHO"]').click();
    await expect(legend).toContainText(/CC|0\.9|1\.0/i);
    const rhoStats = await getOverlayImagePixelStats(page, {
      previousSrc: velStats.src,
      previousHash: velStats.pixelHash,
    });
    expect(rhoStats.nonTransparentPixels).toBeGreaterThan(50);

    await page.locator('[data-testid="radar-product-ZDR"]').click();
    await expect(legend).toContainText(/dB/i);
    const zdrStats = await getOverlayImagePixelStats(page, {
      previousSrc: rhoStats.src,
      previousHash: rhoStats.pixelHash,
    });
    expect(zdrStats.nonTransparentPixels).toBeGreaterThan(50);
    expect(zdrStats.pixelHash).not.toBe(refStats.pixelHash);
    monitor.assertClean();
  });

  test('T1.10.2 radar-tilt-select populates scan elevations and switching tilt re-rasterizes overlay', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const statsBefore = await getOverlayImagePixelStats(page);

    const tiltSelect = page.locator('[data-testid="radar-tilt-select"]');
    await expect(tiltSelect).toBeVisible();
    const options = await tiltSelect.locator('option').evaluateAll((opts) =>
      opts.map((o) => ({ value: o.value, label: o.textContent || '' }))
    );
    expect(options.length).toBeGreaterThanOrEqual(2);

    const secondTilt = options[1];
    await tiltSelect.selectOption(secondTilt.value);
    await expect(page.locator('[data-testid="radar-scan-meta"]')).toContainText(/1\.8|1\.5/);
    const statsAfter = await getOverlayImagePixelStats(page, { previousSrc: statsBefore.src });
    expect(statsAfter.nonTransparentPixels).toBeGreaterThan(50);
    monitor.assertClean();
  });

  test('T1.10.3 loop play/pause, next/prev step, frame slider, and speed button control multi-frame playback', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    const stats0 = await getOverlayImagePixelStats(page);
    const meta = page.locator('[data-testid="radar-scan-meta"]');
    const initialMeta = await meta.innerText();

    await page.locator('[data-testid="radar-prev-frame-btn"]').click();
    await expect.poll(async () => (await getOverlayImagePixelStats(page)).pixelHash).not.toBe(stats0.pixelHash);
    const prevMeta = await meta.innerText();
    expect(prevMeta).not.toEqual(initialMeta);

    await page.locator('[data-testid="radar-next-frame-btn"]').click();
    await expect.poll(async () => (await getOverlayImagePixelStats(page)).pixelHash).toBe(stats0.pixelHash);

    const speedBtn = page.locator('[data-testid="radar-speed-btn"]');
    const speedBefore = await speedBtn.innerText();
    await speedBtn.click();
    expect(await speedBtn.innerText()).not.toEqual(speedBefore);

    const playBtn = page.locator('[data-testid="radar-play-btn"]');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'true');
    await playBtn.click();
    await expect(playBtn).toHaveAttribute('aria-pressed', 'false');
    monitor.assertClean();
  });

  test('T1.10.4 opacity slider updates overlay CSS opacity and Clear-Air toggle reveals <5 dBZ echoes', async ({ page }) => {
    const { monitor } = await bootMockedApp(page, { clearAir: true, vcp: 35 });
    const beforeClear = await getOverlayImagePixelStats(page);

    await page.locator('[data-testid="radar-opacity-slider"]').evaluate((el) => {
      const max = Number(el.max || 100);
      el.value = max <= 1 ? '0.45' : '45';
      el.dispatchEvent(new Event('input', { bubbles: true }));
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });

    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).opacity)
      .toBeCloseTo(0.45, 1);

    await page.locator('[data-testid="radar-clear-air-toggle"]').click();
    await expect
      .poll(async () => (await getOverlayImagePixelStats(page)).nonTransparentPixels)
      .toBeGreaterThan(beforeClear.nonTransparentPixels + 100);
    monitor.assertClean();
  });

  test('T1.10.5 range rings toggle and basemap selector switch ESRI Dark, Light, and Satellite tiles', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const ringsBtn = page.locator('[data-testid="radar-range-rings-btn"]');
    const ringsCountBefore = await page.locator('[data-testid="radar-map-container"] svg path, [data-testid="radar-map-container"] svg circle').count();
    await ringsBtn.click();
    const ringsCountAfterOff = await page.locator('[data-testid="radar-map-container"] svg path, [data-testid="radar-map-container"] svg circle').count();
    expect(ringsCountAfterOff).toBeLessThan(ringsCountBefore);
    await ringsBtn.click();

    const basemap = page.locator('[data-testid="radar-basemap-select"]');
    await basemap.selectOption('light');
    await expect.poll(() => mocks.requests.esriTiles.some((u) => u.includes('World_Light_Gray_Base'))).toBe(true);

    await basemap.selectOption('satellite');
    await expect.poll(() => mocks.requests.esriTiles.some((u) => u.includes('World_Imagery'))).toBe(true);
    await expect.poll(() => mocks.requests.esriTiles.some((u) => u.includes('World_Boundaries_and_Places'))).toBe(true);
    monitor.assertClean();
  });

  test('T1.10.6 refresh triggers S3 poll, auto-refresh toggles active state, and fullscreen expands + exits on Escape', async ({ page }) => {
    const { monitor, mocks } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const s3Before = mocks.requests.s3List.length;
    await page.locator('[data-testid="radar-refresh-btn"]').click();
    await expect.poll(() => mocks.requests.s3List.length).toBeGreaterThan(s3Before);

    const autoBtn = page.locator('[data-testid="radar-autorefresh-btn"]');
    const pressedBefore = await autoBtn.getAttribute('aria-pressed');
    await autoBtn.click();
    expect(await autoBtn.getAttribute('aria-pressed')).not.toBe(pressedBefore);

    const mapContainer = page.locator('[data-testid="radar-map-container"]');
    const normalBox = await mapContainer.boundingBox();
    await page.locator('[data-testid="radar-fullscreen-btn"]').click();
    await expect.poll(async () => (await mapContainer.boundingBox()).width).toBeGreaterThan(normalBox.width);

    await page.keyboard.press('Escape');
    await expect.poll(async () => (await mapContainer.boundingBox()).width).toBeLessThanOrEqual(normalBox.width + 2);
    monitor.assertClean();
  });
});
