import { svgEl } from './dom.js';

/** @type {readonly string[]} */
export const WMO_ICON_KEYS = Object.freeze([
  'clear-day',
  'clear-night',
  'mostly-clear-day',
  'mostly-clear-night',
  'partly-cloudy-day',
  'partly-cloudy-night',
  'overcast',
  'fog',
  'rime-fog',
  'drizzle-light',
  'drizzle-moderate',
  'drizzle-dense',
  'freezing-drizzle-light',
  'freezing-drizzle-dense',
  'rain-slight',
  'rain-moderate',
  'rain-heavy',
  'freezing-rain-light',
  'freezing-rain-heavy',
  'snow-slight',
  'snow-moderate',
  'snow-heavy',
  'snow-grains',
  'showers-slight-day',
  'showers-slight-night',
  'showers-moderate',
  'showers-violent',
  'snow-showers-slight-day',
  'snow-showers-slight-night',
  'snow-showers-heavy',
  'thunderstorm',
  'thunderstorm-hail-slight',
  'thunderstorm-heavy',
  'thunderstorm-hail-heavy',
  'unknown'
]);

/** @type {readonly string[]} */
export const UI_ICON_KEYS = Object.freeze([
  'compassArrow',
  'gps',
  'star',
  'starFilled',
  'search',
  'play',
  'pause',
  'prev',
  'next',
  'refresh',
  'rings',
  'layers',
  'fullscreen',
  'exitFullscreen',
  'sun',
  'moon',
  'chevronDown',
  'chevronLeft',
  'chevronRight',
  'warning',
  'close',
  'sync'
]);

const ICON_ALIASES = /** @type {Record<string, string>} */ ({
  clear: 'clear-day',
  'mostly-clear': 'mostly-clear-day',
  'partly-cloudy': 'partly-cloudy-day',
  'showers-slight': 'showers-slight-day',
  'snow-showers-slight': 'snow-showers-slight-day'
});

const CLOUD_PATH =
  'M6.5 18h10.2a3.8 3.8 0 0 0 .5-7.56A5.2 5.2 0 0 0 7.1 9.2 4.2 4.2 0 0 0 6.5 18Z';

/**
 * @param {number} cx
 * @param {number} cy
 * @param {number} r
 * @returns {SVGElement[]}
 */
function buildSunNodes(cx, cy, r) {
  /** @type {SVGElement[]} */
  const nodes = [
    svgEl('circle', {
      cx,
      cy,
      r,
      fill: 'var(--icon-sun)',
      stroke: 'var(--icon-sun)',
      'stroke-width': '1.2'
    })
  ];
  const inner = r + 2.2;
  const outer = r + 4.3;
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    nodes.push(
      svgEl('line', {
        x1: (cx + Math.cos(a) * inner).toFixed(2),
        y1: (cy + Math.sin(a) * inner).toFixed(2),
        x2: (cx + Math.cos(a) * outer).toFixed(2),
        y2: (cy + Math.sin(a) * outer).toFixed(2),
        stroke: 'var(--icon-sun)',
        'stroke-width': '1.7',
        'stroke-linecap': 'round'
      })
    );
  }
  return nodes;
}

/**
 * @param {string} [transform]
 * @returns {SVGElement[]}
 */
function buildMoonNodes(transform = '') {
  const attrs = transform ? { transform } : null;
  return [
    svgEl(
      'g',
      attrs,
      svgEl('path', {
        d: 'M15.8 14.9A6.2 6.2 0 0 1 9.1 5.2a6.4 6.4 0 1 0 9.6 8.3 6.1 6.1 0 0 1-2.9 1.4Z',
        fill: 'var(--icon-moon)',
        stroke: 'var(--icon-moon-stroke)',
        'stroke-width': '1.4',
        'stroke-linejoin': 'round'
      }),
      svgEl('circle', { cx: 17.5, cy: 6.2, r: 0.9, fill: 'var(--icon-moon)' }),
      svgEl('circle', { cx: 19.3, cy: 9.1, r: 0.65, fill: 'var(--icon-moon)' })
    )
  ];
}

/**
 * @param {{ fill?: string, stroke?: string, transform?: string }} [opts]
 * @returns {SVGPathElement}
 */
function buildCloud(opts = {}) {
  return svgEl('path', {
    d: CLOUD_PATH,
    fill: opts.fill ?? 'currentColor',
    'fill-opacity': '0.18',
    stroke: opts.stroke ?? 'currentColor',
    'stroke-width': '1.7',
    'stroke-linejoin': 'round',
    ...(opts.transform ? { transform: opts.transform } : {})
  });
}

/**
 * @param {number[]} xs
 * @param {{ y1?: number, y2?: number, color?: string, dashed?: boolean }} [opts]
 * @returns {SVGElement[]}
 */
function buildRainDrops(xs, opts = {}) {
  const y1 = opts.y1 ?? 19.3;
  const y2 = opts.y2 ?? 22.2;
  const color = opts.color ?? 'var(--icon-rain)';
  return xs.map((x) =>
    svgEl('line', {
      x1: x,
      y1,
      x2: x - 1.1,
      y2,
      stroke: color,
      'stroke-width': '1.7',
      'stroke-linecap': 'round',
      ...(opts.dashed ? { 'stroke-dasharray': '1.2 1.8' } : {})
    })
  );
}

/**
 * @param {number[]} xs
 * @param {{ color?: string, y?: number }} [opts]
 * @returns {SVGElement[]}
 */
function buildSnowFlakes(xs, opts = {}) {
  const y = opts.y ?? 20.6;
  const color = opts.color ?? 'var(--icon-snow)';
  return xs.map((x) =>
    svgEl('circle', {
      cx: x,
      cy: y,
      r: 1.25,
      fill: color
    })
  );
}

/**
 * @param {number} [xShift]
 * @returns {SVGPathElement}
 */
function buildLightning(xShift = 0) {
  return svgEl('path', {
    d: `M${12.8 + xShift} 14.5 L${10.2 + xShift} 18.8 H${12.7 + xShift} L${11.2 + xShift} 22.7 L${15.3 + xShift} 17.6 H${12.6 + xShift} Z`,
    fill: 'var(--icon-sun)',
    stroke: 'var(--icon-sun)',
    'stroke-width': '0.8',
    'stroke-linejoin': 'round'
  });
}

/**
 * Build child SVG nodes for any normalized WMO icon key.
 * @param {string} key
 * @returns {SVGElement[]}
 */
function renderWmoNodes(key) {
  switch (key) {
    case 'clear-day':
      return buildSunNodes(12, 12, 4.4);
    case 'clear-night':
      return buildMoonNodes();
    case 'mostly-clear-day':
      return [
        ...buildSunNodes(14.5, 9.2, 3.2),
        buildCloud({ transform: 'translate(-1.5 1.8) scale(0.84)' })
      ];
    case 'mostly-clear-night':
      return [
        ...buildMoonNodes('translate(3.2 -1.2) scale(0.75)'),
        buildCloud({ transform: 'translate(-1.5 1.8) scale(0.84)' })
      ];
    case 'partly-cloudy-day':
      return [
        ...buildSunNodes(8.5, 8.6, 3.1),
        buildCloud({ transform: 'translate(0.8 1.2) scale(0.9)' })
      ];
    case 'partly-cloudy-night':
      return [
        ...buildMoonNodes('translate(-3.4 -1.4) scale(0.72)'),
        buildCloud({ transform: 'translate(0.8 1.2) scale(0.9)' })
      ];
    case 'overcast':
      return [
        buildCloud({ transform: 'translate(2.5 -2.2) scale(0.75)', stroke: 'var(--icon-cloud)' }),
        buildCloud({ transform: 'translate(-0.5 1.4) scale(0.95)' })
      ];
    case 'fog':
      return [
        buildCloud({ transform: 'translate(0 -1.8) scale(0.88)', stroke: 'var(--icon-cloud)' }),
        svgEl('line', { x1: 4.5, y1: 17.6, x2: 19.5, y2: 17.6, stroke: 'var(--icon-cloud)', 'stroke-width': '1.7', 'stroke-linecap': 'round' }),
        svgEl('line', { x1: 6.2, y1: 20.6, x2: 17.8, y2: 20.6, stroke: 'var(--icon-cloud)', 'stroke-width': '1.7', 'stroke-linecap': 'round' })
      ];
    case 'rime-fog':
      return [
        buildCloud({ transform: 'translate(0 -1.8) scale(0.88)', stroke: 'var(--icon-ice)' }),
        svgEl('line', { x1: 4.5, y1: 17.6, x2: 19.5, y2: 17.6, stroke: 'var(--icon-ice)', 'stroke-width': '1.7', 'stroke-linecap': 'round' }),
        ...buildSnowFlakes([8.5, 15.5], { y: 20.7, color: 'var(--icon-snow)' })
      ];
    case 'drizzle-light':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildRainDrops([10.5, 14.5], { dashed: true })];
    case 'drizzle-moderate':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildRainDrops([9, 12.5, 16], { dashed: true })];
    case 'drizzle-dense':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildRainDrops([7.8, 11, 14.2, 17.4], { dashed: true })];
    case 'freezing-drizzle-light':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        ...buildRainDrops([9.5], { dashed: true, color: 'var(--icon-ice)' }),
        ...buildSnowFlakes([14.8], { color: 'var(--icon-snow)' })
      ];
    case 'freezing-drizzle-dense':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        ...buildRainDrops([8.2, 14.4], { dashed: true, color: 'var(--icon-ice)' }),
        ...buildSnowFlakes([11.5, 17.2], { color: 'var(--icon-snow)' })
      ];
    case 'rain-slight':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildRainDrops([10, 14.5])];
    case 'rain-moderate':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildRainDrops([8.6, 12.2, 15.8])];
    case 'rain-heavy':
      return [buildCloud({ transform: 'translate(0 -1.8) scale(0.92)' }), ...buildRainDrops([7.5, 10.6, 13.8, 16.9], { y1: 18.4, y2: 22.5 })];
    case 'freezing-rain-light':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        ...buildRainDrops([9.5], { color: 'var(--icon-ice)' }),
        ...buildSnowFlakes([14.8], { color: 'var(--icon-ice)' })
      ];
    case 'freezing-rain-heavy':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        ...buildRainDrops([8.2, 14.5], { color: 'var(--icon-ice)' }),
        ...buildSnowFlakes([11.5, 17.3], { color: 'var(--icon-ice)' })
      ];
    case 'snow-slight':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildSnowFlakes([9.5, 14.5])];
    case 'snow-moderate':
      return [buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }), ...buildSnowFlakes([8.4, 12.2, 16])];
    case 'snow-heavy':
      return [
        buildCloud({ transform: 'translate(0 -1.8) scale(0.92)' }),
        ...buildSnowFlakes([7.5, 11.5, 15.5], { y: 19.8 }),
        ...buildSnowFlakes([9.5, 13.5, 17.2], { y: 22.1 })
      ];
    case 'snow-grains':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        svgEl('polygon', { points: '9,19.4 10.3,20.7 9,22 7.7,20.7', fill: 'var(--icon-snow)' }),
        svgEl('polygon', { points: '14.8,19.4 16.1,20.7 14.8,22 13.5,20.7', fill: 'var(--icon-snow)' })
      ];
    case 'showers-slight-day':
      return [
        ...buildSunNodes(8.2, 7.6, 2.7),
        buildCloud({ transform: 'translate(0.6 0.4) scale(0.88)' }),
        ...buildRainDrops([10.5, 14.8])
      ];
    case 'showers-slight-night':
      return [
        ...buildMoonNodes('translate(-3.4 -1.6) scale(0.68)'),
        buildCloud({ transform: 'translate(0.6 0.4) scale(0.88)' }),
        ...buildRainDrops([10.5, 14.8])
      ];
    case 'showers-moderate':
      return [
        buildCloud({ transform: 'translate(0 -1.5) scale(0.92)' }),
        ...buildRainDrops([8.5, 12.2, 16], { y1: 18.8, y2: 22.3 })
      ];
    case 'showers-violent':
      return [
        buildCloud({ transform: 'translate(0 -2.1) scale(0.92)' }),
        ...buildRainDrops([7.2, 10.4, 13.6, 16.8], { y1: 18.2, y2: 22.8, color: 'var(--icon-rain)' })
      ];
    case 'snow-showers-slight-day':
      return [
        ...buildSunNodes(8.2, 7.6, 2.7),
        buildCloud({ transform: 'translate(0.6 0.4) scale(0.88)' }),
        ...buildSnowFlakes([10.2, 14.8])
      ];
    case 'snow-showers-slight-night':
      return [
        ...buildMoonNodes('translate(-3.4 -1.6) scale(0.68)'),
        buildCloud({ transform: 'translate(0.6 0.4) scale(0.88)' }),
        ...buildSnowFlakes([10.2, 14.8])
      ];
    case 'snow-showers-heavy':
      return [
        buildCloud({ transform: 'translate(0 -1.8) scale(0.92)' }),
        ...buildSnowFlakes([8.0, 12.0, 16.0], { y: 19.8 }),
        ...buildSnowFlakes([10.0, 14.0], { y: 22.2 })
      ];
    case 'thunderstorm':
      return [
        buildCloud({ transform: 'translate(0 -2.1) scale(0.92)' }),
        buildLightning(0)
      ];
    case 'thunderstorm-hail-slight':
      return [
        buildCloud({ transform: 'translate(0 -2.1) scale(0.92)' }),
        buildLightning(-1.2),
        svgEl('polygon', { points: '16.8,18.6 18.1,19.9 16.8,21.2 15.5,19.9', fill: 'var(--icon-snow)' })
      ];
    case 'thunderstorm-heavy':
      return [
        buildCloud({ transform: 'translate(0 -2.1) scale(0.92)' }),
        buildLightning(-1.6),
        ...buildRainDrops([8.0, 16.8], { y1: 18.5, y2: 22.2 })
      ];
    case 'thunderstorm-hail-heavy':
      return [
        buildCloud({ transform: 'translate(0 -2.1) scale(0.92)' }),
        buildLightning(-1.4),
        svgEl('polygon', { points: '7.5,18.6 8.8,19.9 7.5,21.2 6.2,19.9', fill: 'var(--icon-snow)' }),
        svgEl('polygon', { points: '16.8,18.6 18.1,19.9 16.8,21.2 15.5,19.9', fill: 'var(--icon-snow)' })
      ];
    case 'unknown':
    default:
      return [
        buildCloud({ transform: 'translate(0 -1) scale(0.92)', stroke: 'var(--icon-cloud)' }),
        svgEl('path', {
          d: 'M10.7 11.4a1.6 1.6 0 1 1 2.7 1.1c-.4.4-.9.7-.9 1.4',
          stroke: 'currentColor',
          'stroke-width': '1.6',
          'stroke-linecap': 'round'
        }),
        svgEl('circle', { cx: 12.5, cy: 16.1, r: 0.9, fill: 'currentColor' })
      ];
  }
}

/**
 * Create a bespoke inline SVG weather glyph for any getWmoInfo().iconKey.
 * Falls back safely to 'unknown' cloud glyph for unrecognized keys.
 * @param {string} iconKey
 * @param {{ size?: number, className?: string, label?: string }} [options]
 * @returns {SVGSVGElement}
 */
export function createWeatherIcon(iconKey, options = {}) {
  const { size = 24, className = '', label } = options;
  const resolved = ICON_ALIASES[iconKey] ?? iconKey;
  const normalized = WMO_ICON_KEYS.includes(resolved) ? resolved : 'unknown';

  return svgEl(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: String(size),
      height: String(size),
      fill: 'none',
      className: className ? `weather-icon ${className}` : 'weather-icon',
      'data-icon-key': normalized,
      'aria-hidden': label ? undefined : 'true',
      'aria-label': label,
      role: label ? 'img' : undefined,
      focusable: 'false'
    },
    renderWmoNodes(normalized)
  );
}

/**
 * Build child SVG nodes for UI / meteorological icons.
 * @param {string} name
 * @param {number} [rotateDeg]
 * @returns {SVGElement[]}
 */
function renderUiNodes(name, rotateDeg = 0) {
  switch (name) {
    case 'compassArrow': {
      const deg = Number.isFinite(rotateDeg) ? Math.round(rotateDeg) : 0;
      return [
        svgEl(
          'g',
          { transform: `rotate(${deg} 12 12)` },
          svgEl('path', {
            d: 'M12 3.5 L16.2 19.5 L12 16.2 L7.8 19.5 Z',
            fill: 'currentColor',
            stroke: 'currentColor',
            'stroke-width': '1.2',
            'stroke-linejoin': 'round'
          })
        )
      ];
    }
    case 'gps':
      return [
        svgEl('circle', { cx: 12, cy: 12, r: 4, stroke: 'currentColor', 'stroke-width': '1.8' }),
        svgEl('path', { d: 'M12 2v3M12 19v3M2 12h3M19 12h3', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      ];
    case 'star':
      return [
        svgEl('path', {
          d: 'M12 3.2l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.4l-5.2 2.8 1-5.8-4.2-4.1 5.8-.8L12 3.2Z',
          stroke: 'currentColor',
          'stroke-width': '1.7',
          'stroke-linejoin': 'round'
        })
      ];
    case 'starFilled':
      return [
        svgEl('path', {
          d: 'M12 3.2l2.6 5.3 5.8.8-4.2 4.1 1 5.8L12 16.4l-5.2 2.8 1-5.8-4.2-4.1 5.8-.8L12 3.2Z',
          fill: 'currentColor',
          stroke: 'currentColor',
          'stroke-width': '1.5',
          'stroke-linejoin': 'round'
        })
      ];
    case 'search':
      return [
        svgEl('circle', { cx: 10.5, cy: 10.5, r: 6.2, stroke: 'currentColor', 'stroke-width': '1.8' }),
        svgEl('path', { d: 'M15.2 15.2L20.2 20.2', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      ];
    case 'play':
      return [
        svgEl('path', { d: 'M7.5 5.5v13l11-6.5-11-6.5Z', fill: 'currentColor', 'stroke-linejoin': 'round' })
      ];
    case 'pause':
      return [
        svgEl('rect', { x: 6.5, y: 5.5, width: 3.8, height: 13, rx: 1, fill: 'currentColor' }),
        svgEl('rect', { x: 13.7, y: 5.5, width: 3.8, height: 13, rx: 1, fill: 'currentColor' })
      ];
    case 'prev':
      return [
        svgEl('rect', { x: 5.5, y: 6, width: 2.2, height: 12, rx: 1, fill: 'currentColor' }),
        svgEl('path', { d: 'M18 6.5v11L9.5 12 18 6.5Z', fill: 'currentColor' })
      ];
    case 'next':
      return [
        svgEl('path', { d: 'M6 6.5v11L14.5 12 6 6.5Z', fill: 'currentColor' }),
        svgEl('rect', { x: 16.3, y: 6, width: 2.2, height: 12, rx: 1, fill: 'currentColor' })
      ];
    case 'refresh':
      return [
        svgEl('path', {
          d: 'M19.2 12a7.2 7.2 0 1 1-2.1-5.1M19.2 4.5v4.4h-4.4',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      ];
    case 'rings':
      return [
        svgEl('circle', { cx: 12, cy: 12, r: 2.5, stroke: 'currentColor', 'stroke-width': '1.6' }),
        svgEl('circle', { cx: 12, cy: 12, r: 6, stroke: 'currentColor', 'stroke-width': '1.5', 'stroke-dasharray': '2 2' }),
        svgEl('circle', { cx: 12, cy: 12, r: 9.5, stroke: 'currentColor', 'stroke-width': '1.4', 'stroke-dasharray': '2 2' })
      ];
    case 'layers':
      return [
        svgEl('path', { d: 'M12 3.8L3.5 8.2 12 12.6l8.5-4.4L12 3.8Z', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linejoin': 'round' }),
        svgEl('path', { d: 'M3.5 12l8.5 4.4 8.5-4.4M3.5 15.8l8.5 4.4 8.5-4.4', stroke: 'currentColor', 'stroke-width': '1.7', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      ];
    case 'fullscreen':
      return [
        svgEl('path', {
          d: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      ];
    case 'exitFullscreen':
      return [
        svgEl('path', {
          d: 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      ];
    case 'sun':
      return [
        svgEl('circle', { cx: 12, cy: 12, r: 4.2, stroke: 'currentColor', 'stroke-width': '1.8' }),
        svgEl('path', {
          d: 'M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round'
        })
      ];
    case 'moon':
      return [
        svgEl('path', {
          d: 'M16.5 14.8A6.5 6.5 0 0 1 9.2 4.6a7.2 7.2 0 1 0 10.2 9.2 6.4 6.4 0 0 1-2.9 1Z',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linejoin': 'round'
        })
      ];
    case 'chevronDown':
      return [
        svgEl('path', { d: 'M6 9l6 6 6-6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      ];
    case 'chevronLeft':
      return [
        svgEl('path', { d: 'M15 6l-6 6 6 6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      ];
    case 'chevronRight':
      return [
        svgEl('path', { d: 'M9 6l6 6-6 6', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' })
      ];
    case 'warning':
      return [
        svgEl('path', {
          d: 'M12 3.8L2.8 19.6h18.4L12 3.8Z',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linejoin': 'round'
        }),
        svgEl('path', { d: 'M12 9.8v4.4', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' }),
        svgEl('circle', { cx: 12, cy: 16.9, r: 0.9, fill: 'currentColor' })
      ];
    case 'close':
      return [
        svgEl('path', { d: 'M6 6l12 12M18 6L6 18', stroke: 'currentColor', 'stroke-width': '1.8', 'stroke-linecap': 'round' })
      ];
    case 'sync':
    default:
      return [
        svgEl('path', {
          d: 'M4.5 9.5A7.5 7.5 0 0 1 18 6.5M19.5 4.2v4.3h-4.3M19.5 14.5A7.5 7.5 0 0 1 6 17.5M4.5 19.8v-4.3h4.3',
          stroke: 'currentColor',
          'stroke-width': '1.8',
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round'
        })
      ];
  }
}

/**
 * Create a crisp inline SVG UI/meteorological icon.
 * @param {string} name
 * @param {{ size?: number, className?: string, rotateDeg?: number, label?: string }} [options]
 * @returns {SVGSVGElement}
 */
export function createUiIcon(name, options = {}) {
  const { size = 18, className = '', rotateDeg = 0, label } = options;
  const resolvedName = UI_ICON_KEYS.includes(name) ? name : 'sync';

  return svgEl(
    'svg',
    {
      viewBox: '0 0 24 24',
      width: String(size),
      height: String(size),
      fill: 'none',
      className: className ? `ui-icon ${className}` : 'ui-icon',
      'data-ui-icon': resolvedName,
      'aria-hidden': label ? undefined : 'true',
      'aria-label': label,
      role: label ? 'img' : undefined,
      focusable: 'false'
    },
    renderUiNodes(resolvedName, rotateDeg)
  );
}
