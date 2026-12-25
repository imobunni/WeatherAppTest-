import { test, expect } from '@playwright/test';
import { bootMockedApp, getOverlayImagePixelStats } from './helpers.mjs';

/**
 * Compute whether two DOMRects overlap by more than 0.5px on both axes.
 * @param {{ x: number, y: number, width: number, height: number }} a
 * @param {{ x: number, y: number, width: number, height: number }} b
 */
function rectsOverlap(a, b) {
  const overlapX = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const overlapY = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return overlapX > 0.5 && overlapY > 0.5;
}

test.describe('Accessibility: skip target, fullscreen inert regions, and mobile HUD offset', () => {
  test('activating a.skip-link moves focus to #main-content and next Tab enters main landmark', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    const mainTabIndex = await page.locator('#main-content').getAttribute('tabindex');
    expect(mainTabIndex).toBe('-1');

    const skipLink = page.locator('a.skip-link');
    await skipLink.focus();
    await expect(skipLink).toBeFocused();

    await page.keyboard.press('Enter');

    const afterActivate = await page.evaluate(() => ({
      activeId: document.activeElement?.id ?? null,
      outlineStyle: document.activeElement
        ? getComputedStyle(document.activeElement).outlineStyle
        : null,
    }));
    expect(afterActivate.activeId).toBe('main-content');
    expect(afterActivate.outlineStyle).toBe('none');

    await page.keyboard.press('Tab');
    const insideMainAfterTab = await page.evaluate(() => {
      const main = document.getElementById('main-content');
      const active = document.activeElement;
      return Boolean(main && active && active !== main && main.contains(active));
    });
    expect(insideMainAfterTab).toBe(true);

    monitor.assertClean();
  });

  test('fullscreen mode inerts background regions, traps Tab out of them, and restores focus on exit', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);
    await getOverlayImagePixelStats(page);

    // 1. Trigger via 'F' shortcut from a header control
    const headerTrigger = page.locator('#app-header .header-actions button').first();
    await headerTrigger.focus();
    await expect(headerTrigger).toBeFocused();

    await page.keyboard.press('f');

    await expect(page.locator('#app-shell')).toHaveClass(/is-map-fullscreen/);

    const inertStateOnEnter = await page.evaluate(() => {
      const ids = ['app-header', 'global-banners', 'weather-panel'];
      return ids.map((id) => {
        const el = document.getElementById(id);
        return {
          id,
          inertProp: Boolean(el?.inert),
          inertAttr: Boolean(el?.hasAttribute('inert')),
          ariaHidden: el?.getAttribute('aria-hidden') ?? null,
        };
      });
    });

    for (const region of inertStateOnEnter) {
      expect(region.inertProp).toBe(true);
      expect(region.inertAttr).toBe(true);
      expect(region.ariaHidden).toBe('true');
    }

    const focusedInMapStage = await page.evaluate(() => {
      const mapStage = document.querySelector('.map-stage');
      const active = document.activeElement;
      return {
        inMapStage: Boolean(mapStage && active && mapStage.contains(active)),
        testId: active?.getAttribute?.('data-testid') ?? null,
      };
    });
    expect(focusedInMapStage.inMapStage).toBe(true);
    expect(focusedInMapStage.testId).toBe('radar-fullscreen-btn');

    // Tab through controls during fullscreen and ensure focus never enters inert regions
    for (let i = 0; i < 35; i++) {
      await page.keyboard.press('Tab');
      const leakedIntoBackground = await page.evaluate(() => {
        const active = document.activeElement;
        if (!active) return false;
        const forbidden = ['app-header', 'global-banners', 'weather-panel'];
        return forbidden.some((id) => document.getElementById(id)?.contains(active));
      });
      expect(leakedIntoBackground).toBe(false);
    }

    // Exit fullscreen via Escape -> restores focus to headerTrigger and clears inert
    await page.keyboard.press('Escape');
    await expect(page.locator('#app-shell')).not.toHaveClass(/is-map-fullscreen/);

    const inertStateOnExit = await page.evaluate(() => {
      const ids = ['app-header', 'global-banners', 'weather-panel'];
      return ids.map((id) => {
        const el = document.getElementById(id);
        return {
          id,
          inertProp: Boolean(el?.inert),
          inertAttr: Boolean(el?.hasAttribute('inert')),
          ariaHidden: el?.getAttribute('aria-hidden') ?? null,
        };
      });
    });
    for (const region of inertStateOnExit) {
      expect(region.inertProp).toBe(false);
      expect(region.inertAttr).toBe(false);
      expect(region.ariaHidden).toBeNull();
    }
    await expect(headerTrigger).toBeFocused();

    // 2. Trigger via toolbar fullscreen button and exit via button click
    const fullscreenBtn = page.locator('[data-testid="radar-fullscreen-btn"]');
    await fullscreenBtn.focus();
    await fullscreenBtn.click();
    await expect(page.locator('#app-shell')).toHaveClass(/is-map-fullscreen/);
    await expect(fullscreenBtn).toBeFocused();

    await fullscreenBtn.click();
    await expect(page.locator('#app-shell')).not.toHaveClass(/is-map-fullscreen/);
    await expect(fullscreenBtn).toBeFocused();

    monitor.assertClean();
  });

  for (const vp of [
    { name: '390x844 mobile', width: 390, height: 844 },
    { name: '768x1024 boundary', width: 768, height: 1024 },
  ]) {
    test(`Leaflet attribution does not overlap HUD controls at ${vp.name} (collapsed and expanded)`, async ({ page }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      const { monitor } = await bootMockedApp(page);
      await getOverlayImagePixelStats(page);

      const attribution = page.locator('.leaflet-control-attribution');
      const hudDeck = page.locator('.radar-hud-deck');
      const drawerBtn = page.locator('[data-testid="radar-hud-drawer-btn"]');
      const scanMeta = page.locator('[data-testid="radar-scan-meta"]');

      await expect(attribution).toBeVisible();
      await expect(drawerBtn).toBeVisible();
      await expect(scanMeta).toBeVisible();

      const assertNoOverlap = async () => {
        const attrBox = await attribution.boundingBox();
        const hudBox = await hudDeck.boundingBox();
        const drawerBox = await drawerBtn.boundingBox();
        const metaBox = await scanMeta.boundingBox();
        expect(attrBox).not.toBeNull();
        expect(hudBox).not.toBeNull();
        expect(drawerBox).not.toBeNull();
        expect(metaBox).not.toBeNull();

        expect(rectsOverlap(attrBox, hudBox)).toBe(false);
        expect(rectsOverlap(attrBox, drawerBox)).toBe(false);
        expect(rectsOverlap(attrBox, metaBox)).toBe(false);

        // Verify drawerBtn is unobstructed when focused
        await drawerBtn.focus();
        await expect(drawerBtn).toBeFocused();
        const hitOk = await drawerBtn.evaluate((btn) => {
          const r = btn.getBoundingClientRect();
          const cx = r.left + r.width / 2;
          const cy = r.top + r.height / 2;
          const topEl = document.elementFromPoint(cx, cy);
          return Boolean(topEl && (topEl === btn || btn.contains(topEl)));
        });
        expect(hitOk).toBe(true);
      };

      // Collapsed mobile drawer
      await assertNoOverlap();

      // Expanded mobile drawer
      await drawerBtn.click();
      await expect(drawerBtn).toHaveAttribute('aria-expanded', 'true');
      await assertNoOverlap();

      monitor.assertClean();
    });
  }
});
