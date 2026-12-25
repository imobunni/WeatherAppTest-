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
import { UI_ICON_KEYS, createUiIcon, createWeatherIcon } from '../../src/ui/icons.js';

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

    it('resolves accurate timezone abbreviations across DST transition windows and handles invalid timezones', () => {
      const laSpring = formatLocalTime('2026-03-08T09:30', 'America/Los_Angeles', { includeZone: true });
      expect(laSpring).toMatch(/^9:30 AM (PDT|GMT-7)$/);

      const laFall = formatLocalTime('2026-11-01T08:30', 'America/Los_Angeles', { includeZone: true });
      expect(laFall).toMatch(/^8:30 AM (PST|GMT-8)$/);

      const nySpring = formatLocalTime('2026-03-08T06:30', 'America/New_York', { includeZone: true });
      expect(nySpring).toMatch(/^6:30 AM (EDT|GMT-4)$/);

      const sydneyPreDst = formatLocalTime('2026-10-03T16:30', 'Australia/Sydney', { includeZone: true });
      expect(sydneyPreDst).toMatch(/^4:30 PM (AEST|GMT\+10)$/);

      const invalidTz = formatLocalTime('2026-03-08T09:30', 'Invalid/Timezone', { includeZone: true });
      expect(invalidTz).toBe('9:30 AM');

      // Ambiguous fall-back and skipped spring-forward hours stay deterministic without altering timeStr
      const ambiguousFall = formatLocalTime('2026-11-01T01:30', 'America/Los_Angeles', { includeZone: true });
      expect(ambiguousFall).toMatch(/^1:30 AM (PDT|PST|GMT-[78])$/);

      const skippedSpring = formatLocalTime('2026-03-08T02:30', 'America/Los_Angeles', { includeZone: true });
      expect(skippedSpring).toMatch(/^2:30 AM (PDT|PST|GMT-[78])$/);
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
  });
});
