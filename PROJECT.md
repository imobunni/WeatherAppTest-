# Project: Live Weather & NEXRAD Level 2 Radar Web App

> **Single Source of Truth** — Synthesized from Step 0 Survey (`r2_survey_1`, `r2_survey_2`, `r2_survey_3`) and `/home/antigravity/imobunni/WeatherAppTest-/.agents/teamwork/ORIGINAL_REQUEST.md`.
> **Deployment Target**: 100% client-side static HTML5 + Bespoke Vanilla CSS + Native ES Modules JS working seamlessly on **GitHub Pages** (`https://imobunni.github.io/WeatherAppTest-/`) under **both** "Deploy from branch `main / (root)`" and GitHub Actions (`.github/workflows/deploy-pages.yml`), with zero backend server, zero API keys, and subpath-safe relative `./` paths.

---

## Architecture

### Core Architectural Decisions (Empirically Verified in Step 0 Survey)
1. **Zero-Build Static HTML5 + Bespoke Vanilla CSS + Native ES Modules JS**:
   - Runs directly from repo root `index.html` (+ `.nojekyll`) on GitHub Pages without requiring a build step, while retaining strict engineering verification via `devDependencies`: `typescript@7.1.2` (`checkJs: true, strict: true` with separate DOM & Worker tsconfigs), `vitest@5.1.2` + `jsdom@31.3.0`, and `@playwright/test@1.65.2` (pinned to match pre-cached `/opt/ms-playwright/chromium-1255` with zero downloads).
   - **Subpath Safety (`/WeatherAppTest-/`)**: Every stylesheet, script, icon, JSON data file, Leaflet image, and Module Web Worker (`new Worker(new URL('../workers/radar.worker.js', import.meta.url), { type: 'module' })`) MUST use relative `./` / `../` paths. State routing uses `window.location.hash` (`#site=KTLX&lat=35.4676&lon=-97.5164&...`) and `localStorage` — NEVER root-relative History API paths.
2. **Interactive Map — Vendored Leaflet `1.9.4` + ESRI ArcGIS Online Basemaps**:
   - **Why Leaflet**: Pre-cached headless Playwright `chromium-1255` has `webgl2: false` by default (breaking MapLibre GL JS), Leaflet is 9.2× smaller (45.1 KB gz), uses DOM + Canvas2D everywhere, renders native HTML `<button>` site markers via `L.divIcon`, and floats city labels ABOVE radar echoes via custom Leaflet panes (`radarPane` z-index 400 < `labelsPane` z-index 450 < `markerPane` z-index 600).
   - **Why ESRI (NOT CartoDB or OSM)**: Live visual audit proved CartoDB (`basemaps.cartocdn.com`) now serves an `"API KEY REQUIRED"` watermark image despite HTTP 200, and OSM blocks hosted/non-browser policy requests. ESRI ArcGIS Online tiles are visually verified watermark-free, HTTPS, `Access-Control-Allow-Origin: *`, zero API key:
     - Dark (default): `Canvas/World_Dark_Gray_Base` + `Canvas/World_Dark_Gray_Reference`
     - Light: `Canvas/World_Light_Gray_Base` + `Canvas/World_Light_Gray_Reference`
     - Satellite: `World_Imagery` + `Reference/World_Boundaries_and_Places`
     - **CRITICAL**: ESRI URL order is `/tile/{z}/{y}/{x}` (Row `{y}`, Col `{x}`) and `maxNativeZoom: 16` (`maxZoom: 18`) because `z=17` returns `"Map data not yet available"`.
3. **Live AWS NEXRAD Level 2 Pipeline (`unidata-nexrad-level2`)**:
   - **NEVER use `noaa-nexrad-level2`** (`403 Forbidden`, deprecated Sep 1, 2025). Use **`https://unidata-nexrad-level2.s3.amazonaws.com/`** (`200 OK`, `ACAO: *`, `OPTIONS` preflight allows `Range`, `206 Partial Content`).
   - **CORS Header Rule**: S3 omits `Access-Control-Expose-Headers`, so browser `fetch()` CANNOT read `Date`, `Content-Range`, or `ETag`. Always read `<Key>`, `<Size>`, and `<LastModified>` from `ListObjectsV2` XML parsed on the **main thread** via `DOMParser` (never inside Web Workers, where `DOMParser` is undefined).
   - **Filtering & Rollover**: Exclude `*_MDM` files (`/_V0[68]$/` only). Implement UTC midnight rollover (`today → yesterday` UTC prefix fallback, and merge yesterday's tail + today's head for 4–6 frame animation loops).
   - **Fast Selective Decode**: Initial `Range: bytes=0-${Math.min(1835007, size - 1)}` (1.75 MB) with adaptive continuation fetches complete lowest-tilt split cuts (~16–29% of heavy precip volumes). Decompress only needed `BZh9` LDM blocks via vendored pure-ESM `Uint8Array` adaptation of MIT **`seek-bzip@2.0.0`** (`vendor/bzip2/bzip2.esm.js`, ~163 ms for 6 blocks, SHA-256 identical to C `libbzip2`) inside a Module Web Worker (`src/workers/radar.worker.js`, with automatic Node/Vitest fallback).
   - **Critical 2026 Binary Spec Rules**:
     - Final LDM block has a **negative** signed 32-bit BE length (`Math.abs(view.getInt32(pos, false))`).
     - Message Type 31 stride = `12 + messageSize * 2`; legacy messages (Types `0, 2, 3, 5, 13, 15, 18, 32`) stride = fixed `2432` bytes.
     - Msg 31 Data Block pointer table has 10 reserved slots (`Ptr[0]=72` WSR-88D / `68` TDWR) — ALWAYS follow `ptrs[i]`.
     - **Dynamic `dataWordSize` (`8` vs `16`-bit), `scale`, `offset`**: 2026 live **`ZDR` is 16-bit** (`scale=32.0, offset=418.0`)! Special raw values: `0` = below threshold (transparent), `1` = Range Folded (`#90009f`), `>= 2` → `(raw - offset) / scale`.
     - **Universal Split-Cut Sweeps**: Lowest tilt (`~0.35°–0.53°`) puts `REF`/`ZDR`/`PHI`/`RHO`/`CFP` in **El#1** (CS cut, 460 km, Blocks `1..6`) and `VEL`/`SW ` in **El#2** (CD/WO cut, 300 km, Blocks `7..12`). Never hardcode `0.5°` or assume `VEL` is on El#1!
     - **Exact Inverse Web Mercator `Y` + 4/3 Earth-Radius Projection**: Inverse-map each canvas row linearly in Web Mercator `Y = ln(tan(π/4 + lat/2))` (eliminating 8–30 km northward drift of equirectangular canvases) and compute exact `groundToSlant` with $R_{eff} = \frac{4}{3} R_e = 8\,494\,678.4\text{ m}$.
   - **Authoritative 156-Site US WSR-88D Catalog**: Static `./data/nexrad-stations.json` generated from NOAA NCEI `nexrad-stations.txt` ∩ NWS `api.weather.gov/radar/stations` (143 CONUS + 7 AK + 4 HI + 1 PR + 1 GU = **156 operational US WSR-88D stations**). Traps handled: Miami = **`KAMX`** (NOT `KMIA`), Phoenix = **`KIWA`** (NOT `KPHX`), New Orleans/Hammond = **`KHDC`** (replaced decommissioned `KLIX`).
4. **Live Open-Meteo Weather Layer**:
   - **Canonical Metric Fetch + Instant 0ms Client Unit Conversion**: Fetch Forecast in Metric (`forecast_days=10&past_hours=6&forecast_hours=48&timezone=auto`, all 19 `current` variables incl. `dew_point_2m`, `visibility`, `uv_index`, `precipitation_probability`) to avoid Open-Meteo's `precipitation_unit=inch` visibility-to-`ft` quirk, `"mp/h"` unit string, and immutable `hPa` pressure.
   - **Air Quality**: Parallel fetch (`domains=auto&forecast_days=2`, US AQI + 6 pollutant sub-indices for dominant pollutant), fault-isolated.
   - **Geocoding**: 250ms debounce, `AbortController`, guard `data.results ?? []` (0 results omit `results` key!), auto-comma retry for `/^(.+?)\s+([A-Za-z]{2})$/`.
   - **WMO Codes**: Map all **29** official Open-Meteo WMO codes (0–99, including **`97: Heavy thunderstorm`**) + safe fallback.
   - **Polar-Night Guard**: Guard `daylight_duration <= 0` / `>= 86400` in Sunrise/Sunset Daylight Arc.
5. **High-Craft Vanilla CSS UI ("Atmospheric Editorial Instrument")**:
   - NO TailwindCSS. Default dark theme ("Observatory Slate") + light theme ("Daylight Paper") via CSS custom properties, `tabular-nums`, WCAG AA contrast.
   - **Anti-Cliché Guardrails**: NO purple-on-dark gradients, NO glowing colored borders, NO headline biscuit pills with pulsing dots, NO gradient text fills, NO grid-line pattern backgrounds, NO over-nested cards-in-cards.
   - **Dual Synchronized On-Map NEXRAD Site Switchers**: Clickable on-map ICAO `<button>` markers (`L.divIcon`) + floating top-left overlaid Quick-Switch Site Strip (Nearest + 6 instant-switch regional/major ICAO buttons + searchable "All 156 Sites" popover) + Bidirectional City ↔ Radar Sync chip.

### Data Flow
```
User Interaction (Search / GPS / Click On-Map NEXRAD Button / Quick-Switch Strip / Radar HUD)
        │
        ▼
  Reactive Store (src/state/store.js) ◄──► URL Hash (#site=...) & localStorage
    ├──► Open-Meteo APIs (src/api/openMeteo.js, geocoding.js) ──► Weather Panel (src/ui/weatherPanel.js)
    └──► S3 ListObjectsV2 XML (main-thread DOMParser, src/radar/s3Client.js)
            │  (key, size, Range fetch -> ArrayBuffer)
            ▼
         WorkerBridge (src/radar/workerBridge.js, requestId cancellation, Node fallback)
            │  (Transferable ArrayBuffer)
            ▼
         Module Web Worker (src/workers/radar.worker.js -> pipeline.js)
            │  [LRU 8-vol cache -> archive2.js + seek-bzip -> colorTables.js -> rasterizer.js]
            │  (Transferable RGBA Uint8ClampedArray + bounds + sweep metadata)
            ▼
         Leaflet RadarMap (src/map/radarMap.js, radarPane z400 under labelsPane z450)
            + On-Map Site Overlay Buttons (src/map/siteButtons.js, markerPane z600 + overlay strip)
            + Radar HUD & NWS Legend (src/ui/radarControls.js)
```

---

## Feature Inventory

Every feature discovered across Survey 1, Survey 2, Survey 3, and `ORIGINAL_REQUEST.md` is assigned to a milestone (0 unassigned):

| # | Feature | Description | Milestone | Source |
|---|---------|-------------|-----------|--------|
| F1 | Static HTML5 + Native ESM Subpath-Safe Architecture | Zero-build static repo-root app (`index.html`, `.nojekyll`, relative `./` paths, zero backend, works on GitHub Pages branch & Actions deploys) | M1, M5 | ORIGINAL_REQUEST, survey_1 |
| F2 | Vendored Runtime Deps & Quality Tooling | Vendored Leaflet 1.9.4 & MIT pure-ESM `seek-bzip@2.0.0`; `package.json`, dual `tsconfig*.json` (`checkJs: true`), `vitest@5.1.2`, `@playwright/test@1.65.2` | M1 | survey_1 |
| F3 | Reactive Store, Hash State & `localStorage` Persistence | Pub/sub store syncing shareable `#site=...` hash & user prefs (`units`, `theme`, `favorites`, `basemap`, `opacity`, `rangeRings`, `autoSync`, `clearAir`) | M1 | survey_1, survey_3 |
| F4 | Open-Meteo Forecast Client | Canonical Metric fetch (19 `current` vars, 48h + 6h past `hourly`, 10-day `daily`), batch favorites fetch, 5-min TTL cache, AbortController, error normalization | M1 | ORIGINAL_REQUEST, survey_3 |
| F5 | Open-Meteo Geocoding & Geolocation | Debounced city/state/ZIP autocomplete (`data.results ?? []`, `"City ST"` auto-comma retry, session cache) + HTTPS browser Geolocation helper | M1 | survey_3 |
| F6 | Open-Meteo Air Quality Client | Parallel CAMS US AQI + 6 pollutant sub-indices (dominant pollutant) + PM2.5/PM10/O₃/NO₂/CO/UV, `domains=auto&forecast_days=2`, 15-min TTL, fault-isolated | M1 | survey_3 |
| F7 | Complete WMO Weather Codes (0–99) | All 29 official Open-Meteo WMO codes (including `97: Heavy thunderstorm`) + safe fallback, day/night icon key, atmospheric hero wash cue | M1 | survey_3 |
| F8 | Authoritative 156-Site US WSR-88D Catalog | Static `./data/nexrad-stations.json` (NCEI ∩ NWS, 143 CONUS + 7 AK + 4 HI + 1 PR + 1 GU; real `KAMX`/`KIWA`/`KHDC`), Haversine nearest/distance/bearing + optional NWS live status enrichment | M2 | survey_2 |
| F9 | Live AWS `unidata-nexrad-level2` S3 Client | `ListObjectsV2` XML parsed via main-thread `DOMParser`, `_MDM` exclusion, UTC midnight rollover + multi-day loop merge, adaptive `Range` fetch (`0..1835007` + continuation clamped to `size-1`) | M2 | ORIGINAL_REQUEST, survey_2 |
| F10 | Archive II & Message Type 31 Binary Decoder | 24B header, signed LDM framing (negative EOF), selective `seek-bzip` decode, `12+msize_hw*2` vs `2432` stride, 10-slot pointers, `RVOL`/`RELV`/`RRAD`, dynamic 8/16-bit moments (16-bit `ZDR`), split-cut El#1/El#2 pairing, SAILS/AVSET, non-zero az & 720/360 res | M2 | survey_1, survey_2 |
| F11 | Official NWS Color LUTs & Legend Stops | Precomputed `Uint32Array` RGBA LUTs (Unidata MetPy / `cmweather`) for `REF` (+ Clear-Air `<5 dBZ`), `VEL` (`m/s → kt`), `RHO`/`CC`, `ZDR`, `RF` (`#90009f`) | M2 | survey_2 |
| F12 | 4/3 Earth-Radius + Inverse Web Mercator Rasterizer | Exact `slantToGround`/`groundToSlant`, per-row inverse Web Mercator `Y` (zero 8–30 km northward drift), wrap-around angular lookup table | M2 | survey_2 |
| F13 | Interactive Leaflet Multi-Pane Radar Map | ESRI Dark/Light/Satellite (`{z}/{y}/{x}`, `maxNativeZoom: 16`), custom `radarPane` under `labelsPane`, `L.imageOverlay` with Blob URL cleanup, 50/100/150 nm geodesic range rings, city marker, reduced-motion support | M3 | survey_1, survey_2, survey_3 |
| F14 | Dual On-Map NEXRAD Site Switcher Overlays | Clickable on-map ICAO `<button>` `L.divIcon` markers + floating overlaid top-left Quick-Switch Site Strip (Nearest + 6 ICAO pills + searchable All-156-Sites popover) + Bidirectional City ↔ Radar Sync chip | M3 | ORIGINAL_REQUEST, survey_1, survey_3 |
| F15 | Atmospheric Editorial Instrument Vanilla CSS Design System | `styles/tokens.css`, `base.css`, `layout.css`, `weather.css`, `radar.css` — dark Observatory Slate + light Daylight Paper, tabular numerals, WCAG AA, responsive desktop/tablet/mobile, zero AI clichés | M4 | ORIGINAL_REQUEST, survey_3 |
| F16 | Location Search Header, Saved Cities & Controls UI | Accessible combobox, saved favorites dropdown with batch live temps, GPS trigger, instant Imperial/Metric toggle, Dark/Light theme toggle | M4 | survey_3 |
| F17 | Open-Meteo Weather Dashboard UI & Custom SVG Icons | Current Hero + bespoke day/night SVGs, 24h/48h interactive hourly timeline + SVG sparkline & precip bars, expandable 7/10-day forecast with range bars, 8 atmospheric instruments (incl. Wind compass, 3h pressure trend, US AQI + dominant pollutant, polar-safe daylight arc), CC BY 4.0 / NOAA / Esri attribution | M4 | survey_3 |
| F18 | Radar HUD Controls, Legend & Status/Skeleton UI | Product switcher (`REF`/`VEL`/`CC`/`ZDR`), tilt selector, 4–6 scan loop playback/scrubber/speed, opacity slider, Clear-Air toggle, basemap/rings/refresh/fullscreen toolbar, NWS legend, VCP/age readout, skeletons & fault-isolated error/offline banners | M4 | survey_2, survey_3 |
| F19 | Off-Main-Thread Module Web Worker Radar Pipeline | `pipeline.js`, `radar.worker.js`, `workerBridge.js` — Transferable `ArrayBuffer` zero-copy, 8-volume + sweep LRU cache, monotonic `requestId` cancellation, transparent Node/Vitest fallback | M5 | survey_1, survey_2 |
| F20 | Full App Integration, Keyboard Shortcuts, GitHub Pages CI & README | `index.html`, `src/main.js`, keyboard shortcuts (`/`, `Space`, arrows, `F`, `U`, `Esc`), 5-min auto-refresh, `.github/workflows/deploy-pages.yml`, final `README.md` with GitHub Pages instructions | M5 | ORIGINAL_REQUEST, survey_1, survey_3 |
| F21 | Independent Opaque-Box E2E Test Suite (Tiers 1–4) | `TEST_INFRA.md`, `scripts/serve-subpath.mjs` (`/WeatherAppTest-/`), `playwright.config.mjs`, Tiers 1–4 Playwright tests (`>= 5/feature` T1 & T2, pairwise T3, real-world T4), `TEST_READY.md` | E2E | Project Pattern, survey_1, survey_3 |
| F22 | Final Milestone: E2E Pass (Tiers 1–4) + Tier 5 Adversarial Hardening | Pass 100% of E2E Tiers 1–4 under `/WeatherAppTest-/`, then white-box Tier 5 Challenger gap-hunting, adversarial tests & bug fixes until zero remaining gaps | M6 | Project Pattern |

---

## Milestones

| # | Name | Scope | Dependencies | Status | Sub-Orchestrator Conv ID |
|---|------|-------|--------------|--------|--------------------------|
| M1 | Foundation, Vendored Assets, State Store & Open-Meteo Data Layer | Scaffold, `package.json`, dual `tsconfig`, `vitest`, vendored Leaflet & pure-ESM `seek-bzip`, `src/state/*`, `src/api/*`, unit tests (F1–F7) | none | DONE (37/37 unit tests, `typecheck` exit 0, Iter 2 Gate PASS) | `df0b732e8b76d283072c2ca0ca34d419` |
| M2 | NEXRAD S3 Client, 156-Site Catalog, Archive II Decoder & Web Mercator Rasterizer | `data/nexrad-stations.json`, `src/radar/stations.js`, `s3Client.js`, `archive2.js`, `colorTables.js`, `rasterizer.js`, unit & live binary tests (F8–F12) | M1 | DONE (27/27 unit tests, `typecheck` & WebWorker `tsc` exit 0, 6 live AWS `_V06` volumes verified, Iter 2 Gate PASS 5/5 unanimous) | `d6e1fb7df28c1582b39c9e009d103a62` |
| M3 | Interactive Leaflet Radar Map & On-Map NEXRAD Site Switcher Overlays | `src/map/basemaps.js`, `radarMap.js`, `siteButtons.js`, unit/DOM tests (F13–F14) | M1 | DONE (21/21 unit tests, `typecheck` exit 0, Iter 3 Gate PASS 5/5 unanimous) | `ce863ad16a05468ab2414071cada6e1b` |
| M4 | Vanilla CSS Design System & Weather/Radar UI Components | `styles/*.css`, `src/ui/*`, unit/DOM tests (F15–F18) | M1 | DONE (20/20 M4 unit tests, 105/105 total, `typecheck` exit 0, 130/130 WCAG AA >= 4.56:1, 36/36 Chromium geometry 0 overlaps, Iter 4 Gate PASS 5/5 unanimous) | `23a83119fb375b18b48723e46255a72f` |
| M5 | Web Worker Pipeline, Full App Integration, GitHub Pages Workflow & README | `src/radar/pipeline.js`, `workerBridge.js`, `src/workers/radar.worker.js`, `index.html`, `src/main.js`, `.github/workflows/deploy-pages.yml`, `README.md`, integration tests (F1, F19–F20) | M2, M3, M4 | DONE (15/15 unit/integration files, 112/112 tests, `typecheck` exit 0, 11/11 live Chromium `/WeatherAppTest-/` probes, Iter 1 Gate PASS 5/5 unanimous) | `42e4529585624afdc55d7c28a524a337` |
| E2E | E2E Testing Track (Opaque-Box Playwright Suite under `/WeatherAppTest-/`) | `TEST_INFRA.md`, `scripts/serve-subpath.mjs`, `playwright.config.mjs`, `tests/e2e/tier1..tier4.spec.mjs`, publishes `TEST_READY.md` (F21) | none (starts parallel with M1; executes dry/syntax check once M1 installs deps) | DONE (116 tests across 4 tiers, Iter 4 Gate PASS, `TEST_READY.md` published) | `0e38fc3141b1c76c75b14cacf77598e6` |
| M6 | Final Milestone — Phase 1 E2E Pass (Tiers 1–4) & Phase 2 Tier 5 Adversarial Hardening | Pass 100% of E2E Tiers 1–4 sequentially, then white-box Tier 5 Challenger hardening until clean (F22) | M5, E2E (`TEST_READY.md`) | DONE (Phase 1 PASS 5/5: 116/116 E2E; Phase 2 Tier 5 Hardening PASS 5/5 `NO REMAINING GAPS`: 14 white-box bugs fixed, `typecheck` exit 0, 128/128 unit tests, 124/124 E2E Tiers 1–5, Whole-Project Auditor `CLEAN`) | `0f3366a8609d7bd3e925684edc98f590` |

---

## Code Layout & Exclusive File Ownership

Concurrent Workers MUST NEVER write the same file. Every file belongs exclusively to one milestone:

```text
/home/antigravity/imobunni/WeatherAppTest-/
├── .nojekyll                               # [M1] Disable Jekyll on GitHub Pages branch deploy
├── .gitignore                              # [M1] Ensure .agents/, node_modules/, dist/, test-results/, playwright-report/
├── package.json                            # [M1] "type": "module", devDependencies & npm scripts ONLY
├── package-lock.json                       # [M1] Locked npm dependency tree
├── tsconfig.json                           # [M1] checkJs: true, strict: true, DOM lib (excl. src/workers/)
├── tsconfig.worker.json                    # [M1] checkJs: true, strict: true, WebWorker lib (src/workers/ + shared radar)
├── vitest.config.mjs                       # [M1] Unit & DOM test runner config
├── vendor/
│   ├── leaflet/                            # [M1] Vendored Leaflet 1.9.4 (leaflet.js, leaflet.css, images/, LICENSE)
│   └── bzip2/                              # [M1] Vendored MIT seek-bzip Uint8Array ESM (bzip2.esm.js, bzip2.d.ts, LICENSE)
├── data/
│   └── nexrad-stations.json                # [M2] 156 verified active US WSR-88D stations (NCEI ∩ NWS)
├── styles/                                 # [M4] Bespoke Vanilla CSS (NO TailwindCSS)
│   ├── tokens.css                          # [M4] Observatory Slate dark + Daylight Paper light tokens, typography
│   ├── base.css                            # [M4] Reset, typography, focus-visible, reduced-motion, scrollbars
│   ├── layout.css                          # [M4] Responsive 56px top bar + asymmetric split observatory + mobile layout
│   ├── weather.css                         # [M4] Hero, hourly sparkline, 7/10-day range bars, 8 instruments, search, footer
│   └── radar.css                           # [M4] Map stage, on-map ICAO markers, overlaid quick-switch strip, HUD, legend
├── src/
│   ├── state/                              # [M1]
│   │   ├── types.js                        # [M1] Canonical JSDoc @typedef contracts shared across all modules
│   │   └── store.js                        # [M1] Pub/sub store + localStorage + URL hash state codec
│   ├── api/                                # [M1]
│   │   ├── openMeteo.js                    # [M1] Forecast (canonical Metric + batch) & Air Quality clients + TTL cache
│   │   ├── geocoding.js                    # [M1] Geocoding search (auto-comma retry) + browser Geolocation helper
│   │   └── wmoCodes.js                     # [M1] Complete 29 WMO codes (0–99 incl. 97) + fallback metadata
│   ├── radar/
│   │   ├── stations.js                     # [M2] Catalog loader, Haversine nearest-site/bearing/distance, NWS live status
│   │   ├── s3Client.js                     # [M2] unidata-nexrad-level2 ListObjectsV2 XML (DOMParser), UTC rollover, Range fetch
│   │   ├── archive2.js                     # [M2] Archive II header, LDM blocks, selective seek-bzip, Msg 31 & split-cut parser
│   │   ├── colorTables.js                  # [M2] Precomputed Uint32Array NWS RGBA LUTs + legend stops (REF/VEL/CC/ZDR/RF)
│   │   ├── rasterizer.js                   # [M2] 4/3 Earth-radius + inverse Web Mercator Y polar RGBA rasterizer
│   │   ├── pipeline.js                     # [M5] Shared decode+rasterize+LRU volume/sweep orchestrator (Worker & Node)
│   │   └── workerBridge.js                 # [M5] Main-thread Module Web Worker bridge, Transferables, requestId cancel, Node fallback
│   ├── workers/
│   │   └── radar.worker.js                 # [M5] Dedicated Module Web Worker wrapping src/radar/pipeline.js
│   ├── map/                                # [M3]
│   │   ├── basemaps.js                     # [M3] ESRI Dark/Light/Satellite configs ({z}/{y}/{x}, maxNativeZoom: 16)
│   │   ├── radarMap.js                     # [M3] Leaflet init, radarPane/labelsPane, ImageOverlay, 50/100/150nm rings, city pin
│   │   └── siteButtons.js                  # [M3] On-map ICAO button markers (L.divIcon), overlaid Quick-Switch Strip, All-Sites popover, Sync chip
│   ├── ui/                                 # [M4]
│   │   ├── dom.js                          # [M4] Safe DOM builder, canonical Metric->Imperial/Metric formatters, cardinal dirs
│   │   ├── icons.js                        # [M4] Bespoke inline day/night WMO SVG icons & meteorological UI SVGs
│   │   ├── searchHeader.js                 # [M4] Top bar: search combobox, saved favorites dropdown, GPS, unit & theme toggles
│   │   ├── weatherPanel.js                 # [M4] Current Hero, 24h/48h hourly + SVG sparkline, 7/10-day forecast, 8 metrics, footer
│   │   ├── radarControls.js                # [M4] Radar HUD deck: REF/VEL/CC/ZDR, tilt, 4–6 scan loop, opacity, clear-air, toolbar, legend
│   │   └── statusBanner.js                 # [M4] Shimmer skeletons, fault-isolated weather/radar error banners, offline notice
│   └── main.js                             # [M5] App bootstrap, module wiring, hash/store sync, keyboard shortcuts, 5m auto-refresh
├── index.html                              # [M5] Semantic HTML5 shell (all paths relative ./, single <h1>, SEO meta)
├── .github/
│   └── workflows/
│       └── deploy-pages.yml                # [M5] Optional GitHub Pages Actions workflow (excludes node_modules/tests/.agents)
├── README.md                               # [M5] Complete project docs + GitHub Pages instructions (replaces paused-state README)
├── scripts/
│   └── serve-subpath.mjs                   # [E2E] Zero-dep Node HTTP server mounting repo root at /WeatherAppTest-/ (404 outside!)
├── playwright.config.mjs                   # [E2E] Playwright 1.65.2 config running against /WeatherAppTest-/
├── TEST_INFRA.md                           # [E2E] E2E testing architecture, feature matrix & methodology
├── TEST_READY.md                           # [E2E] Published when Tiers 1–4 E2E suite is complete
└── tests/
    ├── unit/                               # Per-milestone Vitest unit tests (distinct filenames per milestone!)
    │   ├── state.test.js                   # [M1]
    │   ├── openMeteo.test.js               # [M1]
    │   ├── geocoding.test.js               # [M1]
    │   ├── wmoCodes.test.js                # [M1]
    │   ├── bzip2.test.js                   # [M1]
    │   ├── stations.test.js                # [M2]
    │   ├── s3Client.test.js                # [M2]
    │   ├── archive2.test.js                # [M2]
    │   ├── rasterizer.test.js              # [M2]
    │   ├── radarMap.test.js                # [M3]
    │   ├── siteButtons.test.js             # [M3]
    │   ├── domFormatters.test.js           # [M4]
    │   ├── weatherPanel.test.js            # [M4]
    │   ├── radarControls.test.js           # [M4]
    │   └── pipelineIntegration.test.js     # [M5]
    └── e2e/                                # [E2E] Opaque-box Playwright E2E suite (Tiers 1–4) + [M6] Tier 5 adversarial specs
        ├── helpers.mjs                     # [E2E] Shared E2E fixtures/route mocks & subpath assertions
        ├── tier1-features.spec.mjs         # [E2E] Tier 1 Feature Coverage (>=5 per feature)
        ├── tier2-boundaries.spec.mjs       # [E2E] Tier 2 Boundary & Corner Cases (>=5 per feature)
        ├── tier3-combinations.spec.mjs     # [E2E] Tier 3 Pairwise Cross-Feature Interactions
        └── tier4-scenarios.spec.mjs        # [E2E] Tier 4 Real-World Multi-Feature Scenarios
```

### Canonical npm Scripts (Owned by M1 in `package.json`)
- `npm run dev`: `node scripts/serve-subpath.mjs` (or simple static server on `http://127.0.0.1:4173/WeatherAppTest-/`)
- `npm run typecheck`: `tsc -p tsconfig.json --noEmit && tsc -p tsconfig.worker.json --noEmit`
- `npm test`: `vitest run`
- `npm run test:e2e`: `playwright test`

---

## Interface Contracts

All modules use JSDoc `@typedef` types defined canonically in `src/state/types.js` (owned by M1) and consumed by M2–M5.

### 1. Shared Data Models (`src/state/types.js`)
```js
/**
 * @typedef {'imperial' | 'metric'} UnitSystem
 * @typedef {'dark' | 'light'} ThemeMode
 * @typedef {'dark' | 'light' | 'satellite'} BasemapStyle
 * @typedef {'REF' | 'VEL' | 'RHO' | 'ZDR'} RadarProduct
 *
 * @typedef {Object} WeatherLocation
 * @property {string} name                 // e.g. "Oklahoma City"
 * @property {string} [admin1]             // e.g. "Oklahoma"
 * @property {string} [country]            // e.g. "United States"
 * @property {string} [countryCode]        // e.g. "US"
 * @property {number} lat
 * @property {number} lon
 * @property {string} [timezone]           // IANA timezone e.g. "America/Chicago"
 * @property {number} [elevation]
 * @property {string} [featureCode]        // e.g. "PPLA", "AIRP"
 *
 * @typedef {Object} NexradStation
 * @property {string} id                   // 4-char ICAO e.g. "KTLX", "KAMX", "KIWA", "KHDC"
 * @property {string} name                 // City/site name e.g. "Oklahoma City"
 * @property {string} state                // 2-letter code ("OK", "AK", "HI", "PR", "GU")
 * @property {string} county               // From NCEI HOMR
 * @property {number} lat
 * @property {number} lon
 * @property {number} elevM                // Site elevation MSL in meters
 * @property {'WSR-88D' | 'TDWR'} type
 * @property {'CONUS' | 'AK' | 'HI' | 'PR' | 'GU'} region
 *
 * @typedef {Object} NexradStationWithDistance
 * @property {NexradStation} station
 * @property {number} distanceKm
 * @property {number} bearingDeg           // 0..360 clockwise from North
 * @property {string} cardinal             // e.g. "SE"
 *
 * @typedef {Object} S3ScanEntry
 * @property {string} key                  // e.g. "2026/12/23/KTLX/KTLX20261223_223544_V06"
 * @property {string} url                  // Full HTTPS URL on unidata-nexrad-level2
 * @property {string} icao                 // e.g. "KTLX"
 * @property {number} size                 // Bytes from ListObjectsV2 <Size>
 * @property {string} lastModifiedIso      // From ListObjectsV2 <LastModified>
 * @property {number} scanTimeMs           // Parsed UTC epoch ms from filename YYYYMMDD_HHMMSS
 *
 * @typedef {Object} ElevationOption
 * @property {number} elevationNumber      // 1-based elevation index
 * @property {number} angleDeg             // Mean elevation angle e.g. 0.52
 * @property {string} label                // e.g. "0.5°"
 * @property {RadarProduct[]} products     // Available moments on this cut/paired split-cut
 *
 * @typedef {Object} RasterizedSweep
 * @property {string} volumeKey
 * @property {string} icao
 * @property {RadarProduct} product
 * @property {number} elevationNumber
 * @property {number} elevationAngleDeg
 * @property {number} vcp                  // e.g. 35, 212, 215
 * @property {number} scanTimeMs           // UTC epoch ms
 * @property {number} width                // Canvas pixel width (e.g. 1024)
 * @property {number} height               // Canvas pixel height (e.g. 1024)
 * @property {Uint8ClampedArray} rgba      // width * height * 4 RGBA pixels
 * @property {[[number, number], [number, number]]} bounds // [[southLat, westLon], [northLat, eastLon]]
 * @property {ElevationOption[]} availableElevations
 * @property {RadarProduct[]} availableProducts
 * @property {number} maxRangeKm
 * @property {number} radialCount
 */
```

### 2. M1 ↔ All Modules (`src/state/store.js` & `src/api/*`)
- `createStore(initialState)`: returns `{ getState(), setState(partialOrFn), subscribe(listener) }`.
- `loadPersistedPrefs()`, `savePersistedPrefs(prefs)`, `parseHashState(hash)`, `serializeHashState(state)`.
- `DEFAULT_LOCATION`: `{ name: 'Oklahoma City', admin1: 'Oklahoma', country: 'United States', countryCode: 'US', lat: 35.4676, lon: -97.5164, timezone: 'America/Chicago' }` (nearest WSR-88D: `KTLX`).
- `fetchWeatherForecast(lat, lon, { signal })` → canonical Metric normalized forecast payload (`current`, `hourly`, `daily`, `pressureTrend3h`, `timezone`, `utcOffsetSeconds`, `elevation`, `fetchedAtMs`).
- `fetchAirQuality(lat, lon, { signal })` → normalized AQ payload (`usAqi`, `category`, `dominantPollutant`, `subIndices`, `pollutants`, `uvIndex`, `fetchedAtMs`).
- `fetchBatchCurrentWeather(locations, { signal })` → normalized array `Array<{ temperatureC, weatherCode, isDay }>` (normalizing single-object vs array Open-Meteo batch response!).
- `searchLocations(query, { signal, count })` → `Promise<WeatherLocation[]>` (guarded `data.results ?? []`, automatic `"City ST"` → `"City, ST"` comma retry).
- `getBrowserGeolocation({ timeoutMs })` → `Promise<{ lat, lon, accuracyM }>`.
- `getWmoInfo(code, isDay)` → `{ code, label, category, severity, iconKey, washToken }`.

### 3. M2 ↔ M5 (`src/radar/*`)
- `stations.js`:
  - `loadStations(url = './data/nexrad-stations.json')` → `Promise<NexradStation[]>`
  - `getStationById(stations, icao)` → `NexradStation | null`
  - `findNearestStations(stations, lat, lon, limit = 10)` → `NexradStationWithDistance[]`
  - `haversineDistanceKm(lat1, lon1, lat2, lon2)` → `number`, `bearingDegrees(...)` → `number`, `degreesToCardinal(deg)` → `string`
  - `fetchLiveRadarStatuses({ signal })` → optional `Promise<Map<string, { status, vcp, lastReceived }>>` from `https://api.weather.gov/radar/stations` (fails silently to empty Map on error).
- `s3Client.js`:
  - `parseListObjectsXml(xmlText)` → `{ keys: Array<{ key, size, lastModified }>, isTruncated, nextContinuationToken }` (uses `DOMParser` in browser, regex/XML fallback in Node).
  - `listRecentScans(icao, { limit = 6, now = new Date(), signal, fetchImpl })` → `Promise<S3ScanEntry[]>` (filters out `*_MDM`, handles UTC midnight rollover by querying yesterday's UTC prefix when today has `< limit` scans, sorted ascending oldest→newest).
  - `fetchScanRange(scan, startByte, endByte, { signal, fetchImpl })` → `Promise<Uint8Array>` (clamps `endByte` to `scan.size - 1`, never reads unexposed `Content-Range`/`Date`/`ETag` headers).
- `archive2.js`:
  - `parseArchive2Header(bytes)` → `{ magic, ext, volumeSeq, scanTimeMs, icao }`
  - `indexLdmBlocks(bytes)` → `{ blocks: Array<{ index, offset, compressedLength, isLast, isBzip2 }>, nextByteOffset, truncated }`
  - `decodeVolumeSweep(bytes, { product = 'REF', targetElevationAngle = null, elevationNumber = null, decompressBlock })` → `{ header, vcp, siteLat, siteLon, sweep, availableElevations, availableProducts, needsMoreBytes, nextByteOffset }`
    - Handles split-cut pairing automatically: at lowest tilt (~0.35°–0.53°), selecting `REF`/`RHO`/`ZDR` uses El#1 CS cut; selecting `VEL` uses El#2 CD/WO cut!
- `colorTables.js`:
  - `getColorLut(product, { showClearAir = false })` → `Uint32Array` (little-endian ABGR packed for fast `Uint32Array` `ImageData` writes; `REF`/`VEL`/`RHO` size 256, `ZDR` size 2048 or dynamic physical mapper; index `0` = `0x00000000`, index `1` = Range Folded `#90009f`).
  - `getLegendStops(product, { showClearAir = false })` → `{ title, unit, stops: Array<{ value, label, color }>, rangeFoldedColor?: string }`.
- `rasterizer.js`:
  - `slantToGround(slantM, elevRad)` / `groundToSlant(groundM, elevRad)` / `mercatorY(latDeg)` / `inverseMercatorY(y)`
  - `rasterizeSweep(decodedSweep, { product, size = 1024, showClearAir = false })` → `RasterizedSweep` (exact inverse Web Mercator `Y` row projection + 4/3 Earth-radius geometry + wrap-around angular LUT).

### 4. M3 ↔ M5 (`src/map/*`)
- `basemaps.js`:
  - `BASEMAPS`: `{ dark, light, satellite }` configs with ESRI `{z}/{y}/{x}` URLs, optional reference overlay URLs, `maxNativeZoom: 16`, `maxZoom: 18`, exact Esri attribution strings.
- `radarMap.js`:
  - `createRadarMap(containerEl, options)` → `{ setBasemap(style), setRadarOverlay(rasterizedSweep, opacity), clearRadarOverlay(), setOpacity(opacity), setRangeRingsVisible(visible, station), setCityMarker(location), flyToStation(station, zoom?), invalidateSize(), destroy() }`.
- `siteButtons.js`:
  - `createSiteButtonsController({ map, overlayHostEl, stations, onSelectSite, onSyncWeather, onToggleAutoSync })` → `{ update({ activeSiteId, location, nearestStations, recentSiteIds, autoSync, liveStatuses }), destroy() }`.
  - Mounts BOTH:
    1. Clickable on-map ICAO `<button>` markers (`L.divIcon`, `data-testid="radar-site-marker-{ICAO}"`)
    2. Floating top-left Quick-Switch Site Strip (`data-testid="radar-site-switcher-bar"`, `data-testid="radar-nearest-site-btn"`, `data-testid="radar-quick-site-{ICAO}"`, `data-testid="radar-all-sites-btn"`, `data-testid="radar-site-filter-input"`, `data-testid="radar-site-option-{ICAO}"`) + Bidirectional Sync chip (`data-testid="radar-sync-weather-btn"`).

### 5. M4 ↔ M5 (`src/ui/*`) & Canonical E2E `data-testid` Contract
All interactive UI & map elements MUST expose these exact `data-testid` attributes (shared between M3, M4, M5, and E2E Track):
- Search & Header: `location-search-input`, `location-search-results`, `location-search-option`, `geolocation-btn`, `favorites-dropdown-btn`, `favorite-toggle-btn`, `saved-city-chip`, `unit-toggle-imperial`, `unit-toggle-metric`, `theme-toggle-btn`
- Weather Dashboard: `current-weather-hero`, `current-temp`, `current-condition`, `current-location-name`, `nearest-radar-link`, `hourly-forecast`, `hourly-range-24h`, `hourly-range-48h`, `daily-forecast`, `daily-forecast-row`, `metric-wind`, `metric-humidity`, `metric-pressure`, `metric-uv`, `metric-aqi`, `metric-visibility`, `metric-sun`, `metric-precip`, `attribution-footer`
- Radar Map & Site Switcher: `radar-map-container`, `radar-site-marker-{ICAO}`, `radar-site-switcher-bar`, `radar-nearest-site-btn`, `radar-quick-site-{ICAO}`, `radar-all-sites-btn`, `radar-site-filter-input`, `radar-site-option-{ICAO}`, `radar-sync-weather-btn`, `radar-product-REF`, `radar-product-VEL`, `radar-product-RHO`, `radar-product-ZDR`, `radar-tilt-select`, `radar-play-btn`, `radar-prev-frame-btn`, `radar-next-frame-btn`, `radar-frame-slider`, `radar-speed-btn`, `radar-opacity-slider`, `radar-clear-air-toggle`, `radar-range-rings-btn`, `radar-basemap-select`, `radar-refresh-btn`, `radar-autorefresh-btn`, `radar-fullscreen-btn`, `radar-scan-meta`, `radar-legend`
- Banners: `weather-error-banner`, `radar-error-banner`, `offline-banner`

---

## Strict Team Model-Budget Policy (User Mandate — 2026-12-23T22:56:32Z)
- Only **Project Sentinel**, **Project Orchestrator**, and **at most 1 specialist subagent** project-wide may use heavy tier (`inherit` / `pro`).
- **ALL Milestone Sub-Orchestrators, the E2E Sub-Orchestrator, and ALL subagents they spawn (Explorers, Workers, Test Writers, Reviewers, Challengers, Auditors)** MUST use **`Model: "flash"`** (or `flash_lite` for trivial tasks) unless explicitly authorized in writing by the Project Orchestrator.
