import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { WMO_CODES, getWmoInfo } from '../../src/api/wmoCodes.js';
import {
  clear,
  computeDaylightProgress,
  degreesToCardinal16,
  el,
  formatDaylightDuration,
  formatDistance,
  formatLocalTime,
  formatPrecip,
  formatPressure,
  formatScanAge,
  formatTemp,
  formatVisibility,
  formatWind,
  getDewPointComfort,
  getEpaAqiBand,
  getUvBand,
  getVisibilityLabel,
  svgEl
} from '../../src/ui/dom.js';
import { UI_ICON_KEYS, WMO_ICON_KEYS, createUiIcon, createWeatherIcon } from '../../src/ui/icons.js';

describe('src/ui/dom.js & src/ui/icons.js', () => {
  describe('Safe DOM builders (el, svgEl, clear)', () => {
    it('neutralizes XSS payloads in text children and attributes without innerHTML', () => {
      const host = el(
        'div',
        { title: '"><script>alert(1)</script>', dataset: { siteId: 'KTLX' } },
        '<script>alert("xss")</script>',
        [null, undefined, false, ' & safe']
      );

      expect(host.querySelectorAll('script')).toHaveLength(0);
      expect(host.textContent).toBe('<script>alert("xss")</script> & safe');
      expect(host.getAttribute('title')).toBe('"><script>alert(1)</script>');
      expect(host.dataset.siteId).toBe('KTLX');

      const stripped = el('div', { onmouseover: 'alert(1)', ONCLICK: 'alert(2)' }, 'safe');
      expect(stripped.hasAttribute('onmouseover')).toBe(false);
      expect(stripped.hasAttribute('onclick')).toBe(false);
      expect(stripped.textContent).toBe('safe');
    });

    it('attaches event handlers, styles, boolean attributes, and clears children', () => {
      const onClick = vi.fn();
      const btn = el(
        'button',
        {
          type: 'button',
          className: 'test-btn',
          disabled: true,
          style: { color: 'red', '--custom-var': '10px' },
          onClick
        },
        'Click'
      );

      expect(btn.className).toBe('test-btn');
      expect(btn.disabled).toBe(true);
      expect(btn.style.color).toBe('red');
      expect(btn.style.getPropertyValue('--custom-var')).toBe('10px');

      btn.disabled = false;
      btn.click();
      expect(onClick).toHaveBeenCalledTimes(1);

      const container = el('div', null, btn, el('span', null, 'two'));
      expect(container.childNodes.length).toBe(2);
      clear(container);
      expect(container.childNodes.length).toBe(0);
    });

    it('creates SVG elements in the SVG namespace', () => {
      const svg = svgEl(
        'svg',
        { viewBox: '0 0 24 24', className: 'chart-svg' },
        svgEl('circle', { cx: 12, cy: 12, r: 5 })
      );
      expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
      expect(svg.getAttribute('class')).toBe('chart-svg');
      expect(svg.firstElementChild?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    });
  });

  describe('Canonical Metric -> Imperial/Metric formatters', () => {
    it('formats temperatures without -0° and handles null/NaN', () => {
      expect(formatTemp(1.7, 'imperial')).toBe('35°');
      expect(formatTemp(1.7, 'metric')).toBe('2°');
      expect(formatTemp(-17.8, 'imperial')).toBe('0°');
      expect(formatTemp(-0.2, 'metric')).toBe('0°');
      expect(formatTemp(20, 'imperial', { withUnit: true })).toBe('68°F');
      expect(formatTemp(20, 'metric', { withUnit: true })).toBe('20°C');
      expect(formatTemp(null, 'imperial')).toBe('—');
      expect(formatTemp(Number.NaN, 'metric')).toBe('—');
    });

    it('formats wind speed without mp/h quirk', () => {
      expect(formatWind(25.2, 'imperial')).toBe('16 mph');
      expect(formatWind(25.2, 'metric')).toBe('25 km/h');
      expect(formatWind(25.2, 'imperial')).not.toContain('mp/h');
      expect(formatWind(undefined, 'imperial')).toBe('—');
    });

    it('formats precipitation, pressure, visibility, and distance accurately', () => {
      expect(formatPrecip(2.54, 'imperial')).toBe('0.10 in');
      expect(formatPrecip(2.54, 'metric')).toBe('2.5 mm');
      expect(formatPressure(1016.0, 'imperial')).toBe('30.00 inHg');
      expect(formatPressure(1016.0, 'metric')).toBe('1016 hPa');
      expect(formatVisibility(42900, 'imperial')).toBe('26.7 mi');
      expect(formatVisibility(42900, 'metric')).toBe('42.9 km');
      expect(formatVisibility(42900, 'imperial')).not.toMatch(/\bft\b/i);
      expect(formatDistance(15.2, 'imperial')).toBe('9.4 mi');
      expect(formatDistance(42, 'imperial')).toBe('26 mi');
      expect(formatDistance(15.2, 'metric')).toBe('15 km');
    });

    it('converts degrees to 16-point compass cardinal directions', () => {
      expect(degreesToCardinal16(0)).toBe('N');
      expect(degreesToCardinal16(360)).toBe('N');
      expect(degreesToCardinal16(-45)).toBe('NW');
      expect(degreesToCardinal16(337.5)).toBe('NNW');
      expect(degreesToCardinal16(180)).toBe('S');
      expect(degreesToCardinal16(null)).toBe('—');
    });
  });

  describe('Daylight polar guards, local time, AQI, UV, and scan age', () => {
    it('computes normal, polar-night, and midnight-sun daylight progress without NaN', () => {
      const normal = computeDaylightProgress(
        '2026-12-23T07:35',
        '2026-12-23T17:20',
        '2026-12-23T12:27',
        35100
      );
      expect(normal.state).toBe('daylight');
      expect(normal.progress).toBeGreaterThan(0.45);
      expect(normal.progress).toBeLessThan(0.55);
      expect(normal.durationText).toBe('9h 45m');

      const polarNight = computeDaylightProgress(
        '2026-12-23T00:00',
        '2026-12-23T00:00',
        '2026-12-23T12:00',
        0
      );
      expect(polarNight.state).toBe('polar-night');
      expect(polarNight.progress).toBe(0);
      expect(Number.isNaN(polarNight.progress)).toBe(false);
      expect(polarNight.durationText).toBe('0h 0m');

      const midnightSun = computeDaylightProgress(
        '2026-06-21T00:00',
        '2026-06-21T23:59',
        '2026-06-21T12:00',
        86400
      );
      expect(midnightSun.state).toBe('midnight-sun');
      expect(midnightSun.progress).toBe(1);
      expect(midnightSun.durationText).toBe('24h 0m');
      expect(formatDaylightDuration(35100)).toBe('9h 45m');
    });

    it('preserves Open-Meteo wall-clock local time regardless of runner timezone', () => {
      const formatted = formatLocalTime('2026-12-23T16:45', 'America/Chicago', { includeZone: true });
      expect(formatted).toContain('4:45 PM');
      expect(formatted).toMatch(/CST|CDT|GMT-6/);
    });

    it('classifies all 6 EPA US AQI bands, UV bands, comfort cues, and stale scans (>20 min)', () => {
      expect(getEpaAqiBand(25).category).toBe('Good');
      expect(getEpaAqiBand(75).category).toBe('Moderate');
      expect(getEpaAqiBand(125).category).toBe('Unhealthy for Sensitive Groups');
      expect(getEpaAqiBand(175).category).toBe('Unhealthy');
      expect(getEpaAqiBand(250).category).toBe('Very Unhealthy');
      expect(getEpaAqiBand(350).category).toBe('Hazardous');
      expect(getEpaAqiBand(null).category).toBe('Unknown');

      expect(getUvBand(1.5).label).toBe('Low');
      expect(getUvBand(4.2).label).toBe('Moderate');
      expect(getUvBand(7.0).label).toBe('High');
      expect(getUvBand(9.5).label).toBe('Very High');
      expect(getUvBand(11.5).label).toBe('Extreme');

      expect(getDewPointComfort(-9.3)).toBe('Dry');
      expect(getVisibilityLabel(42900)).toBe('Clear');

      const now = 1_766_500_000_000;
      expect(formatScanAge(now - 10 * 60_000, now)).toEqual({
        text: '10m ago',
        ageMinutes: 10,
        isStale: false
      });
      expect(formatScanAge(now - 35 * 60_000, now)).toEqual({
        text: '35m ago',
        ageMinutes: 35,
        isStale: true
      });
    });
  });

  describe('Bespoke SVG Icons (icons.js)', () => {
    it('maps all 29 WMO codes (day & night) plus unknown to valid SVGs', () => {
      const codes = Object.keys(WMO_CODES).map(Number);
      expect(codes).toHaveLength(29);
      expect(codes).toContain(97);

      for (const code of codes) {
        const dayInfo = getWmoInfo(code, true);
        const nightInfo = getWmoInfo(code, false);
        const daySvg = createWeatherIcon(dayInfo.iconKey, { size: 32 });
        const nightSvg = createWeatherIcon(nightInfo.iconKey, { size: 32 });

        expect(daySvg.namespaceURI).toBe('http://www.w3.org/2000/svg');
        expect(daySvg.children.length).toBeGreaterThan(0);
        expect(nightSvg.children.length).toBeGreaterThan(0);

        if ([0, 1, 2, 80, 85].includes(code)) {
          expect(daySvg.innerHTML).not.toBe(nightSvg.innerHTML);
        }
      }

      const fallbackSvg = createWeatherIcon('non-existent-key');
      expect(fallbackSvg.getAttribute('data-icon-key')).toBe('unknown');
      expect(fallbackSvg.children.length).toBeGreaterThan(0);
    });

    it('renders all 22 UI icons and rotates compassArrow', () => {
      expect(UI_ICON_KEYS).toHaveLength(22);
      for (const key of UI_ICON_KEYS) {
        const svg = createUiIcon(key, { size: 18 });
        expect(svg.namespaceURI).toBe('http://www.w3.org/2000/svg');
        expect(svg.children.length).toBeGreaterThan(0);
      }

      const arrow = createUiIcon('compassArrow', { size: 20, rotateDeg: 326 });
      expect(arrow.outerHTML).toContain('rotate(326');
    });

    it('uses theme-aware var(--icon-*) tokens with zero hardcoded hex colors across all WMO icons', () => {
      for (const key of WMO_ICON_KEYS) {
        const svg = createWeatherIcon(key, { size: 24 });
        expect(svg.outerHTML, `hardcoded hex color found in WMO icon "${key}"`).not.toMatch(/#[0-9a-fA-F]{3,8}/);
      }

      const sunSvg = createWeatherIcon('clear-day');
      expect(sunSvg.outerHTML).toContain('var(--icon-sun)');

      const moonSvg = createWeatherIcon('clear-night');
      expect(moonSvg.outerHTML).toContain('var(--icon-moon)');
      expect(moonSvg.outerHTML).toContain('var(--icon-moon-stroke)');

      const rainSvg = createWeatherIcon('rain-moderate');
      expect(rainSvg.outerHTML).toContain('var(--icon-rain)');

      const snowSvg = createWeatherIcon('snow-slight');
      expect(snowSvg.outerHTML).toContain('var(--icon-snow)');

      const fogSvg = createWeatherIcon('fog');
      expect(fogSvg.outerHTML).toContain('var(--icon-cloud)');

      const iceSvg = createWeatherIcon('freezing-rain-light');
      expect(iceSvg.outerHTML).toContain('var(--icon-ice)');
    });
  });

  describe('Theme contrast tokens & search focus ring CSS', () => {
    /**
     * @param {string} hex
     * @returns {number}
     */
    function relativeLuminance(hex) {
      const clean = hex.replace('#', '');
      const r = parseInt(clean.slice(0, 2), 16) / 255;
      const g = parseInt(clean.slice(2, 4), 16) / 255;
      const b = parseInt(clean.slice(4, 6), 16) / 255;
      const linearize = (/** @type {number} */ c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
      return 0.2126 * linearize(r) + 0.7152 * linearize(g) + 0.0722 * linearize(b);
    }

    /**
     * @param {string} hexA
     * @param {string} hexB
     * @returns {number}
     */
    function contrastRatio(hexA, hexB) {
      const l1 = relativeLuminance(hexA);
      const l2 = relativeLuminance(hexB);
      return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    }

    /**
     * @param {string} cssBlock
     * @returns {Record<string, string>}
     */
    function parseTokens(cssBlock) {
      /** @type {Record<string, string>} */
      const tokens = {};
      for (const match of cssBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/gi)) {
        tokens[match[1]] = match[2].trim();
      }
      return tokens;
    }

    it('keeps --border-control, --border-strong, and all --icon-* tokens >= 3.0:1 across dark and light surfaces', () => {
      const css = readFileSync(resolve(process.cwd(), 'styles/tokens.css'), 'utf8');
      const darkMatch = css.match(/:root,\s*\[data-theme="dark"\]\s*\{([\s\S]*?)\}/);
      const lightMatch = css.match(/\[data-theme="light"\]\s*\{([\s\S]*?)\}/);
      expect(darkMatch).toBeTruthy();
      expect(lightMatch).toBeTruthy();

      const surfaces = ['--bg-canvas', '--bg-surface', '--bg-elevated'];
      const checkedTokens = [
        '--border-strong',
        '--border-control',
        '--icon-sun',
        '--icon-moon',
        '--icon-moon-stroke',
        '--icon-cloud',
        '--icon-rain',
        '--icon-snow',
        '--icon-ice'
      ];

      for (const [themeName, block] of /** @type {const} */ ([
        ['dark', darkMatch?.[1] ?? ''],
        ['light', lightMatch?.[1] ?? '']
      ])) {
        const tokens = parseTokens(block);
        for (const token of checkedTokens) {
          const fg = tokens[token];
          expect(fg, `${themeName} ${token} should be an opaque hex color`).toMatch(/^#[0-9A-Fa-f]{6}$/);
          for (const surface of surfaces) {
            const bg = tokens[surface];
            const ratio = contrastRatio(fg, bg);
            expect(
              ratio,
              `${themeName} ${token} (${fg}) on ${surface} (${bg}) contrast ${ratio.toFixed(2)}:1 < 3.0:1`
            ).toBeGreaterThanOrEqual(3.0);
          }
        }
      }
    });

    it('restores visible focus ring on .search-input-wrap and preserves Forced Colors outline', () => {
      const css = readFileSync(resolve(process.cwd(), 'styles/weather.css'), 'utf8');
      expect(css).toMatch(/\.search-input-wrap:has\(\.search-input:focus-visible\)\s*\{[^}]*outline:\s*2px solid var\(--accent-sky\);[^}]*outline-offset:\s*2px;/);
      expect(css).toMatch(/\.search-input\s*\{[^}]*outline:\s*2px solid transparent;/);
      expect(css).not.toMatch(/\.search-input\s*\{[^}]*outline:\s*none;/);
      expect(css).toMatch(/@supports not selector\(:has\(\*\)\)\s*\{[\s\S]*?\.search-input:focus-visible\s*\{[^}]*outline:\s*2px solid var\(--accent-sky\);/);
    });
  });
});
