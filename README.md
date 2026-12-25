# ATMOS — Live Weather & NEXRAD Level 2 Radar

**Live App (GitHub Pages):** https://imobunni.github.io/WeatherAppTest-/

A 100% client-side static HTML5, Vanilla CSS, and Native ES Modules web application combining live [Open-Meteo](https://open-meteo.com/) weather & air quality forecasts with real-time NOAA/Unidata AWS **NEXRAD Level 2** dual-polarization radar decoded directly in the browser via a Module Web Worker.

Designed for zero-build hosting on **GitHub Pages** (`https://imobunni.github.io/WeatherAppTest-/`), using vendored Leaflet `1.9.4` + Esri ArcGIS Online basemaps, subpath-safe `./` relative paths for `/WeatherAppTest-/`, zero backend servers, and zero API keys.

---

## Features

### Live Open-Meteo Weather & Air Quality
- **Current Atmospheric Hero**: Temperature, feels-like, custom day/night SVG weather icons across all 29 WMO weather codes (`0–99`), condition label, and direct jump link to the nearest active WSR-88D radar site.
- **24h / 48h Interactive Hourly Forecast**: Smooth SVG temperature sparkline, precipitation probability bars, wind speed, and WMO icons.
- **Expandable 7 / 10-Day Forecast**: Daily high/low range bars, precipitation totals & probability, and expandable detail rows.
- **8 Atmospheric Instrument Cards**:
  - Wind speed, gust, & compass direction
  - Relative humidity & dew-point comfort band
  - Sea-level barometric pressure & 3-hour pressure trend (`Rising` / `Steady` / `Falling`)
  - UV Index band
  - US EPA Air Quality Index (US AQI) with dominant pollutant & 6 sub-indices (`PM2.5`, `PM10`, `O₃`, `NO₂`, `SO₂`, `CO`)
  - Visibility
  - Polar-safe Sunrise / Sunset daylight arc (handles 24-hour polar day/night cleanly)
  - Precipitation probability & total
- **Saved Cities, Imperial / Metric & Themes**: Debounced Open-Meteo geocoding with `"City ST"` auto-comma retry, browser geolocation, saved cities dropdown with live batch temperatures, instant client-side **Imperial / Metric** unit conversion (0 ms re-render, zero extra requests), **Dark** (*Observatory Slate*) and **Light** (*Daylight Paper*) themes, and shareable `#site=...&lat=...&lon=...` URL hash state.

### Real-Time AWS NEXRAD Level 2 Radar (`unidata-nexrad-level2`)
- **Browser-Side Archive II Streaming & Module Web Worker Decoding**:
  - Queries `https://unidata-nexrad-level2.s3.amazonaws.com/` via `ListObjectsV2` (filtering out `*_MDM` metadata files and handling UTC midnight rollover).
  - Performs fast HTTP `Range` fetches (`0..1835007` initial 1.75 MiB + adaptive continuation chunks) and decompresses only needed `BZh9` LDM blocks using a vendored pure-ESM `seek-bzip` decoder inside `src/workers/radar.worker.js`.
  - Decodes Message Type 31 radials with dynamic 8/16-bit moments (including 16-bit `ZDR`), split-cut elevation tilts (pairing El#1 CS cuts for `REF`/`RHO`/`ZDR` with El#2 CD/WO cuts for `VEL`), and two-tier LRU volume & sweep caching.
  - Projects polar gates to RGBA canvas overlays using **4/3 effective Earth-radius** refraction (`groundToSlant`) and per-row **inverse Web Mercator** `Y` projection.
- **Dual On-Map NEXRAD Site-Switcher Overlays (156 US WSR-88D Sites)**:
  - **Clickable On-Map ICAO Markers**: Interactive `<button>` markers (`L.divIcon`) across all **156 operational US WSR-88D sites** (including `KAMX` Miami, `KIWA` Phoenix, and `KHDC` Hammond/New Orleans).
  - **Overlaid Quick-Switch Site Strip**: Floating top-left map overlay displaying the nearest site + regional/recent ICAO quick-switch pills and a **searchable All-156-Sites popover** (with live NWS VCP/status badges).
  - **Bidirectional City ↔ Radar Sync**: Switching cities automatically focuses the nearest radar site; selecting any distant radar site keeps your city weather intact and displays a one-click *Sync weather to {ICAO}* chip (or automatic sync mode).
- **Radar HUD Controls & 4–6 Scan Animation Loop**:
  - Product switcher (`REF` Reflectivity, `VEL` Velocity, `RHO` / `CC` Correlation Coefficient, `ZDR` Differential Reflectivity) & elevation tilt selector.
  - **4–6 scan animation loop** with play/pause, frame scrubber, step controls, and `0.5× / 1× / 2× / 4×` playback speed.
  - Opacity slider (`20%–100%`), Clear-Air `<5 dBZ` toggle, NWS color legend, 50/100/150 nm geodesic range rings, Esri Dark/Light/Satellite basemaps, 5-minute auto-refresh, and fullscreen map mode.

### Keyboard Shortcuts
| Key | Action |
|-----|--------|
| `/` | Focus location search |
| `Space` | Play / pause radar loop |
| `←` / `→` | Step previous / next radar frame |
| `F` | Toggle fullscreen radar map |
| `U` | Toggle Imperial / Metric units |
| `Esc` | Close popovers or exit fullscreen |

---

## Architecture & Project Layout

- **Zero-Build Static Architecture**: Pure HTML5 + Vanilla CSS + Native ES Modules (`<script type="module" src="./src/main.js">`) with zero bundler step, zero backend server, and zero API keys.
- **Vendored Map & Binary Libraries**: Vendored **Leaflet `1.9.4`** (`./vendor/leaflet/`) paired with **Esri ArcGIS Online** basemaps (`World_Dark_Gray_Base`, `World_Light_Gray_Base`, `World_Imagery`, plus reference label layers) and vendored pure-ESM **`seek-bzip` `2.0.0`** (`./vendor/bzip2/`).
- **Subpath-Safe `/WeatherAppTest-/` Resolution**: All assets, stylesheets, scripts, JSON data (`./data/nexrad-stations.json`), and the Module Web Worker (`new URL('../workers/radar.worker.js', import.meta.url)`) resolve via relative `./` / `../` paths, while app state lives in `window.location.hash` and `localStorage`.

```text
WeatherAppTest-/
├── index.html                        # Static HTML5 shell (subpath-safe ./ paths)
├── .nojekyll                         # Disables Jekyll processing on GitHub Pages
├── .github/workflows/deploy-pages.yml# GitHub Actions Pages deploy workflow
├── data/nexrad-stations.json         # 156 verified operational US WSR-88D sites
├── styles/                           # Bespoke Vanilla CSS design system
├── vendor/                           # Vendored Leaflet 1.9.4 & pure-ESM seek-bzip
├── src/
│   ├── main.js                       # App bootstrap, data orchestration & shortcuts
│   ├── state/                        # Reactive store, localStorage prefs & URL hash codec
│   ├── api/                          # Open-Meteo Forecast, Air Quality, Geocoding & WMO codes
│   ├── radar/                        # S3 client, Archive II decoder, LUTs, rasterizer, pipeline & worker bridge
│   ├── workers/radar.worker.js       # Dedicated Module Web Worker
│   ├── map/                          # Esri basemaps, multi-pane Leaflet map & on-map site switchers
│   └── ui/                           # Header, weather dashboard, radar HUD & status banners
├── scripts/serve-subpath.mjs         # Local HTTP server mounted at /WeatherAppTest-/
└── tests/
    ├── unit/                         # 15 Vitest unit & integration test files (128 tests)
    └── e2e/                          # 5 Playwright E2E spec files across Tiers 1–5 (124 tests)
```

---

## Local Development & Testing

Install dev/test tooling (only required for local typechecking and running tests; the production site needs no build step):

```bash
npm install
```

| Command | Description |
|---------|-------------|
| `npm run dev` | Start local static subpath server at `http://127.0.0.1:4173/WeatherAppTest-/` |
| `npm run typecheck` | Run strict `checkJs` TypeScript checks on both DOM (`tsconfig.json`) and Web Worker (`tsconfig.worker.json`) tsconfigs |
| `npm test` | Run **128** Vitest unit & integration tests across **15** files |
| `npm run test:e2e` | Run **124** Playwright E2E tests across Tiers 1–5 against `/WeatherAppTest-/` |

---

## GitHub Pages Deployment Instructions

The app is configured for zero-build hosting at **`https://imobunni.github.io/WeatherAppTest-/`** under either GitHub Pages publishing mode:

### Option A — Deploy via GitHub Actions (`.github/workflows/deploy-pages.yml`)
1. Open your repository on GitHub and go to **Settings → Pages**.
2. Under **Build and deployment → Source**, select **GitHub Actions**.
3. Push to `main` (or manually trigger **Deploy static site to GitHub Pages** in the **Actions** tab).
4. `.github/workflows/deploy-pages.yml` stages only the static runtime files (`index.html`, `.nojekyll`, `data/`, `src/`, `styles/`, `vendor/`) into `_site/`—excluding `.agents/`, `node_modules/`, `tests/`, `playwright-report/`, `test-results/`, and dev docs—and deploys to **`https://imobunni.github.io/WeatherAppTest-/`** via `actions/deploy-pages@v4`.

### Option B — Direct Branch Deploy (`main` / `(root)`)
1. Open your repository on GitHub and go to **Settings → Pages**.
2. Under **Build and deployment → Source**, select **Deploy from a branch**.
3. Select branch **`main`** and folder **`/ (root)`**, then click **Save**.
4. GitHub Pages serves `index.html` directly from the repository root (`.nojekyll` disables Jekyll filtering, and all relative `./` paths resolve cleanly at **`https://imobunni.github.io/WeatherAppTest-/`**).

---

## Data Sources & Attribution

- **Weather, Geocoding & Air Quality**: [Open-Meteo](https://open-meteo.com/) (`CC BY 4.0`)
- **NEXRAD Level 2 Radar Archive**: [NOAA / Unidata NEXRAD on AWS Open Data](https://unidata-nexrad-level2.s3.amazonaws.com/) (`unidata-nexrad-level2`) & [NWS Radar Station Metadata](https://api.weather.gov/radar/stations)
- **Basemap Tiles**: Esri ArcGIS Online (`World_Dark_Gray_Base`, `World_Light_Gray_Base`, `World_Imagery`, and reference label overlays)
- **Map & Decompression Libraries (Vendored)**: Leaflet `1.9.4` (`BSD-2-Clause`) & `seek-bzip` `2.0.0` (`MIT`)
