import { test, expect } from '@playwright/test';
import { bootMockedApp } from './helpers.mjs';

test.describe('ARIA Combobox, Listbox & Popover Focus Accessibility', () => {
  test('city search combobox omits empty aria-activedescendant, skips options on Tab, and uses valid listbox groups & sibling status', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    const searchInput = page.locator('[data-testid="location-search-input"]');
    const listbox = page.locator('#location-search-listbox');

    await expect(searchInput).toHaveAttribute('role', 'combobox');
    await expect(searchInput).toHaveAttribute('aria-autocomplete', 'list');
    await expect(searchInput).toHaveAttribute('aria-controls', 'location-search-listbox');
    await expect(searchInput).toHaveAttribute('aria-expanded', 'false');
    expect(await searchInput.getAttribute('aria-activedescendant')).toBeNull();

    // Focus opens listbox with aria-activedescendant still absent
    await searchInput.click();
    await expect(searchInput).toHaveAttribute('aria-expanded', 'true');
    expect(await searchInput.getAttribute('aria-activedescendant')).toBeNull();

    // Every direct child of #location-search-listbox has role="group" or role="option"
    const listboxCheck = await page.evaluate(() => {
      const lb = document.getElementById('location-search-listbox');
      const directRoles = Array.from(lb?.children ?? []).map((el) => el.getAttribute('role'));
      const optionTabIndexes = Array.from(lb?.querySelectorAll('[role="option"]') ?? []).map(
        (el) => el.getAttribute('tabindex')
      );
      return { directRoles, optionTabIndexes };
    });
    expect(listboxCheck.directRoles.length).toBeGreaterThan(0);
    expect(listboxCheck.directRoles.every((r) => r === 'group' || r === 'option')).toBe(true);
    expect(listboxCheck.optionTabIndexes.length).toBeGreaterThan(0);
    expect(listboxCheck.optionTabIndexes.every((t) => t === '-1')).toBe(true);

    // ArrowDown sets aria-activedescendant; Escape closes and removes it
    await page.keyboard.press('ArrowDown');
    await expect(searchInput).toHaveAttribute('aria-activedescendant', 'search-opt-0');
    await page.keyboard.press('Escape');
    await expect(searchInput).toHaveAttribute('aria-expanded', 'false');
    expect(await searchInput.getAttribute('aria-activedescendant')).toBeNull();

    // Pressing Tab from searchInput skips all options and moves directly to geolocation-btn
    await searchInput.blur();
    await searchInput.focus();
    await expect(listbox).toBeVisible();
    await page.keyboard.press('Tab');
    const nextFocusedTestId = await page.evaluate(() =>
      document.activeElement?.getAttribute('data-testid')
    );
    expect(nextFocusedTestId).toBe('geolocation-btn');

    // Empty search result renders role="status" outside #location-search-listbox
    await searchInput.click();
    await searchInput.fill('NoSuchCityXYZ999');
    const statusNotice = page.locator('.search-combobox [role="status"]');
    await expect(statusNotice).toContainText(/No locations found/i);
    const statusInsideListbox = await page.evaluate(() => {
      const lb = document.getElementById('location-search-listbox');
      const st = document.querySelector('.search-combobox [role="status"]');
      return Boolean(lb && st && lb.contains(st));
    });
    expect(statusInsideListbox).toBe(false);

    monitor.assertClean();
  });

  test('favorites popover enters focus on open and restores focus to Saved button on Escape', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    const favBtn = page.locator('[data-testid="favorites-dropdown-btn"]');
    const favPopover = page.locator('#favorites-popover');

    // Empty favorites popover focuses container with tabindex="-1"
    await favBtn.click();
    await expect(favPopover).toBeVisible();
    await expect(favPopover).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(favPopover).toBeHidden();
    await expect(favBtn).toBeFocused();

    // Save current city, reopen favorites popover -> focuses first saved city chip, Escape returns to favBtn
    await page.locator('[data-testid="favorite-toggle-btn"]').click();
    await favBtn.click();
    await expect(favPopover).toBeVisible();
    await expect(page.locator('[data-testid="saved-city-chip"]').first()).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(favPopover).toBeHidden();
    await expect(favBtn).toBeFocused();

    monitor.assertClean();
  });

  test('All-Sites dialog exposes combobox semantics, separates aria-selected from aria-current, traps Tab, and restores focus', async ({ page }) => {
    const { monitor } = await bootMockedApp(page);

    const allSitesBtn = page.locator('[data-testid="radar-all-sites-btn"]');
    const popover = page.locator('#radar-all-sites-popover');
    const filterInput = page.locator('[data-testid="radar-site-filter-input"]');
    const closeBtn = page.locator('[data-testid="radar-popover-close-btn"]');

    await expect(popover).toHaveAttribute('aria-modal', 'true');
    await expect(filterInput).toHaveAttribute('role', 'combobox');
    await expect(filterInput).toHaveAttribute('aria-autocomplete', 'list');
    await expect(filterInput).toHaveAttribute('aria-controls', 'radar-site-listbox');

    await allSitesBtn.click();
    await expect(popover).toBeVisible();
    await expect(filterInput).toHaveAttribute('aria-expanded', 'true');
    await expect(filterInput).toBeFocused();

    // ArrowDown moves aria-selected while keeping aria-current on the active station
    await page.keyboard.press('ArrowDown');
    const ariaState = await page.evaluate(() => {
      const lb = document.getElementById('radar-site-listbox');
      const opts = Array.from(lb?.querySelectorAll('[role="option"]') ?? []);
      return {
        allDirectOptions: Array.from(lb?.children ?? []).every((el) => el.getAttribute('role') === 'option'),
        allNonTabbable: opts.every((el) => el.getAttribute('tabindex') === '-1'),
        selectedIds: opts.filter((el) => el.getAttribute('aria-selected') === 'true').map((el) => el.id),
        currentIds: opts.filter((el) => el.getAttribute('aria-current') === 'true').map((el) => el.id),
        activeDescendant: document.querySelector('[data-testid="radar-site-filter-input"]')?.getAttribute('aria-activedescendant')
      };
    });
    expect(ariaState.allDirectOptions).toBe(true);
    expect(ariaState.allNonTabbable).toBe(true);
    expect(ariaState.selectedIds).toHaveLength(1);
    expect(ariaState.activeDescendant).toBe(ariaState.selectedIds[0]);
    expect(ariaState.currentIds).toHaveLength(1);
    expect(ariaState.selectedIds[0]).not.toBe(ariaState.currentIds[0]);

    // Tab cycles through dialog controls and wraps back to filterInput
    await page.keyboard.press('Tab');
    await expect(closeBtn).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-testid="radar-autosync-checkbox"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(page.locator('[data-testid="radar-show-all-markers-checkbox"]')).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(filterInput).toBeFocused();

    // Close button closes dialog and restores focus to allSitesBtn
    await closeBtn.click();
    await expect(popover).toBeHidden();
    await expect(allSitesBtn).toBeFocused();

    // Empty filter shows role="status" outside #radar-site-listbox
    await allSitesBtn.click();
    await filterInput.fill('ZZZZZ');
    const emptyStatus = popover.locator('[role="status"]');
    await expect(emptyStatus).toContainText('No matching NEXRAD stations');
    expect(await filterInput.getAttribute('aria-activedescendant')).toBeNull();

    // Selecting a station closes dialog and restores focus to allSitesBtn
    await filterInput.fill('KAMX');
    await page.keyboard.press('Enter');
    await expect(popover).toBeHidden();
    await expect(allSitesBtn).toBeFocused();

    monitor.assertClean();
  });
});
