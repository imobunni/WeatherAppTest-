# WeatherAppTest- — Live Weather & NEXRAD Level 2 Radar

> **Status: Active Development (Wave 1 in Progress)** — Architecture and empirical API/binary specifications are complete (`PROJECT.md`). Implementation is underway across parallel engineering tracks and will update this `README.md` with full user & GitHub Pages deployment instructions upon completion.

## Project Overview

**WeatherAppTest-** is a 100% client-side static weather and live radar web application built with **HTML5**, **Bespoke Vanilla CSS**, and **Native ES Modules JavaScript**, designed to run directly on **GitHub Pages** (`https://imobunni.github.io/WeatherAppTest-/`) with zero backend server and zero API keys.

- **Weather & Air Quality**: Powered by live **Open-Meteo** Forecast, Geocoding, and Air Quality APIs.
- **Live NEXRAD Level 2 Radar**: Fetches and decodes real-time volume scans directly in the browser from the live AWS **Unidata/NOAA NEXRAD Level 2** S3 archive (`unidata-nexrad-level2`).
- **Interactive Radar Map**: Built on **Leaflet `1.9.4`** with **on-map overlay buttons** and a floating quick-switch site strip to switch seamlessly across **156 operational US WSR-88D radar stations**.

---

## Completed So Far

### 1. Step 0 Multi-Agent Survey (3/3 Complete)

Three parallel specialist surveys empirically verified all live endpoints, binary formats, tile providers, and runtime constraints before writing application code:

- **Environment, Basemap & GitHub Pages Architecture**
  - Selected a **zero-build static HTML5 + Bespoke Vanilla CSS + Native ES Modules** architecture with subpath-safe relative `./` paths and hash routing (`#site=...`) so the app works identically on GitHub Pages **"Deploy from branch `main / (root)`"** and GitHub Actions under `/WeatherAppTest-/`.
  - Selected vendored **Leaflet `1.9.4`** (DOM + Canvas2D, 9.2× smaller than MapLibre GL JS, reliable in headless Chromium without WebGL2, native `<button>` site markers via `L.divIcon`, and custom panes so city labels float above radar echoes).
  - Visually audited basemap tile providers and selected **ESRI ArcGIS Online** Dark Gray, Light Gray, and World Imagery tiles (`/tile/{z}/{y}/{x}`, `maxNativeZoom: 16`, HTTPS, `ACAO: *`, watermark-free) — catching that CartoDB (`basemaps.cartocdn.com`) now returns an `"API KEY REQUIRED"` watermark tile despite HTTP 200.
  - Verified pure-ESM `Uint8Array` decompression using vendored MIT **`seek-bzip@2.0.0`**, decoding a live `KTLX` 0.5° tilt in ~163 ms inside a Module Web Worker (SHA-256 identical to C `libbzip2`).

- **Live AWS NEXRAD Level 2 & Archive II Binary Spec**
  - Confirmed legacy `noaa-nexrad-level2` returns `403 Forbidden` (deprecated Sep 1, 2025) and verified live **`unidata-nexrad-level2`** and **`unidata-nexrad-level2-chunks`** (`200 OK`, `Access-Control-Allow-Origin: *`, `OPTIONS` preflight allows `Range` for `Origin: https://imobunni.github.io`, reading `<Key>`, `<Size>`, and `<LastModified>` from `ListObjectsV2` XML via main-thread `DOMParser` since S3 omits `Access-Control-Expose-Headers`).
  - Byte-verified **Archive II & Message Type 31** framing: negative signed 32-bit BE length on the final LDM block, `12 + messageSize * 2` vs legacy `2432`-byte stride, 10-slot Data Block pointer table, dynamic 8-bit vs 16-bit moments (catching 16-bit `ZDR` in 2026 live scans), and universal split-cut pairing (**El#1** `REF`/`RHO`/`ZDR` on CS cut vs **El#2** `VEL`/`SW ` on CD/WO cut).
  - Cross-verified **156 operational US WSR-88D stations** (NOAA NCEI ∩ NWS API: 143 CONUS + 7 AK + 4 HI + 1 PR + 1 GU, including `KAMX` for Miami, `KIWA` for Phoenix, and `KHDC` replacing decommissioned `KLIX`).
  - Specified **official NWS color scales** (`REF`, `VEL`, `RHO`/`CC`, `ZDR`, Range Folded `#90009f`) and **exact inverse Web Mercator `Y` + 4/3 Earth-radius projection math** (preventing 8–30 km northward drift on equirectangular overlays).

- **Live Open-Meteo APIs & Product UX Spec**
  - Live-verified Open-Meteo **Forecast**, **Geocoding**, and **Air Quality** endpoints (`200 OK`, `ACAO: *`).
  - Standardized on **canonical Metric fetching + 0 ms client-side unit conversion** (avoiding Open-Meteo's imperial visibility-to-`ft` quirk, `"mp/h"` unit string, and immutable `hPa` pressure).
  - Cataloged all **29 official WMO weather codes** (`0–99`, including `97: Heavy thunderstorm`), defensive geocoding (`data.results ?? []` on zero hits and `"City ST"` → `"City, ST"` auto-comma retry), polar-night daylight-arc guards, and the **"Atmospheric Editorial Instrument"** Vanilla CSS design system (Observatory Slate dark + Daylight Paper light themes).

### 2. Architecture & Milestone Synthesis (`PROJECT.md`)

- Completed `PROJECT.md` as the single source of truth covering the full **22-feature inventory (F1–F22)**, shared JSDoc `@typedef` interface contracts, canonical E2E `data-testid` contract, exclusive per-milestone file ownership, and a 6-milestone + independent E2E Testing Track execution plan.

---

## Currently In Progress (Wave 1)

Two tracks are actively building in parallel:

- **M1 — Foundation, Vendored Assets, State Store & Open-Meteo Data Layer**
  - Static project scaffold (`.nojekyll`, `package.json`, dual DOM + WebWorker `tsconfig*.json` with `checkJs: true`, `vitest.config.mjs`).
  - Vendored runtime dependencies: Leaflet `1.9.4` and MIT pure-ESM `seek-bzip@2.0.0`.
  - Reactive pub/sub store (`src/state/store.js`, `types.js`) with URL hash (`#site=...`) and `localStorage` persistence.
  - Open-Meteo Forecast (canonical Metric + batch favorites), Geocoding, Air Quality, and complete 29-code WMO clients + Vitest unit tests.
- **Parallel E2E Testing Track**
  - `TEST_INFRA.md` testing specification, zero-dependency `/WeatherAppTest-/` subpath server (`scripts/serve-subpath.mjs`), and `playwright.config.mjs`.
  - 4-tier opaque-box Playwright E2E test suite (`tests/e2e/tier1..tier4.spec.mjs`) covering feature coverage, boundary/corner cases, pairwise cross-feature interactions, and real-world scenarios.

---

## Next Steps (Roadmap)

### Wave 2 (Parallel Implementation — Unblocked After M1)
- **M2 — NEXRAD S3 Client, 156-Site Catalog, Archive II Decoder & Web Mercator Rasterizer**: `data/nexrad-stations.json`, `stations.js`, `s3Client.js` (`_MDM` filtering, UTC rollover, adaptive `Range` fetches), `archive2.js` (Msg 31 + split-cut decoder), `colorTables.js` (NWS LUTs), `rasterizer.js` (4/3 Earth-radius + inverse Web Mercator `Y`), and unit/binary tests.
- **M3 — Interactive Leaflet Radar Map & On-Map NEXRAD Site Switcher Overlays**: ESRI Dark/Light/Satellite basemaps, multi-pane layer stack (radar below city labels), geodesic range rings, clickable on-map ICAO `<button>` markers, floating Quick-Switch Site Strip + searchable All-156-Sites popover, and Bidirectional City ↔ Radar Sync.
- **M4 — Bespoke Vanilla CSS Design System & Weather/Radar UI Components**: Observatory Slate & Daylight Paper themes, location search combobox + saved favorites, Hero + bespoke day/night SVGs, 24h/48h interactive hourly sparkline, 7/10-day range bars, 8 atmospheric instruments (incl. wind compass, 3h pressure trend, US AQI, polar-safe daylight arc), Radar HUD & NWS Legend, and fault-isolated error/skeleton banners.

### Wave 3 (Integration & GitHub Pages Delivery)
- **M5 — Web Worker Pipeline, App Integration, GitHub Pages CI & Final README**: `src/workers/radar.worker.js` + `pipeline.js` + `workerBridge.js` (Transferable zero-copy buffers, 8-volume LRU cache, `requestId` cancellation, Node fallback), `index.html` + `src/main.js`, keyboard shortcuts, 5-minute auto-refresh, `.github/workflows/deploy-pages.yml`, and final user-facing `README.md` with GitHub Pages setup & usage guide.

### Wave 4 (Verification & Release Gate)
- **M6 — Final Milestone**:
  - **Phase 1**: Execute and pass 100% of Playwright E2E Tiers 1–4 under `/WeatherAppTest-/`.
  - **Phase 2**: White-box Tier 5 adversarial coverage & edge-case hardening until zero gaps remain.
- **Final Independent Victory Audit**: Full verification of static GitHub Pages subpath behavior, live endpoints, tests, and documentation before release completion.
