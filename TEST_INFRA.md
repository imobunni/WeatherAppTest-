# E2E Test Infrastructure & Methodology (`TEST_INFRA.md`)

## 1. Test Philosophy & Opaque-Box Principles

This E2E test suite provides **strictly opaque-box, requirement-driven verification** of the Live Weather & NEXRAD Level 2 Radar Web App based solely on `PROJECT.md` and `.agents/teamwork/ORIGINAL_REQUEST.md`.

### Core Principles
1. **Zero White-Box Coupling**: Tests under `tests/e2e/` NEVER import or reference modules from `src/`, `vendor/`, or `data/`. All verification occurs through the rendered DOM, canonical `data-testid` attributes, `window.location.hash`, `localStorage`, browser APIs (`geolocation`, `offline`, `reducedMotion`, keyboard/mouse), Canvas/Image overlay pixels, and HTTP network boundaries (`page.route()`).
2. **Real Browser Binary & Web Worker Pipeline**: Instead of stubbing decoded radar arrays or faking `<canvas>` overlays, `tests/e2e/helpers.mjs` synthesizes spec-compliant NEXRAD Archive II `_V06` binary volumes compressed with real `/usr/bin/bzip2 -9 -c` (`BZh9` blocks). Chromium executes the actual `fetch()` → `Range` → Web Worker `seek-bzip` → Message Type 31 → 4/3 Earth-radius + inverse Web Mercator `Y` rasterizer → Leaflet `L.imageOverlay` pipeline.
3. **Strict GitHub Pages Subpath Enforcement (`/WeatherAppTest-/`)**: `scripts/serve-subpath.mjs` mounts the repository root strictly under `/WeatherAppTest-/` and returns `HTTP 404` for any request outside `/WeatherAppTest-/` (except `/healthz`). Every test attaches `attachStrictNetworkMonitor(page)` to guarantee zero root-relative asset leaks, zero app-origin 404/5xx errors, zero uncaught `pageerror`s, and zero requests to deprecated `noaa-nexrad-level2` or watermarked `basemaps.cartocdn.com`.
4. **Deterministic Isolation + Live Production Smoke**: Tiers 1–3 and Scenarios `T4.2`–`T4.7` use deterministic Playwright route mocks for repeatable, flake-free execution. Scenario `T4.1` disables all Open-Meteo and AWS S3 mocks (`60s` timeout) to verify live end-to-end production interoperability against `api.open-meteo.com`, `air-quality-api.open-meteo.com`, and `unidata-nexrad-level2.s3.amazonaws.com`.

---

## 2. Complete Feature Inventory (F1–F20 → Tiers 1–4 Mapping)

Every feature `F1` through `F20` defined in `PROJECT.md` is mapped to concrete opaque-box tests across Tiers 1–4 (0 unmapped features):

| Feature | Description | Tier 1 | Tier 2 | Tier 3 | Tier 4 |
|---|---|---|---|---|---|
| **F1** | Static HTML5 + Native ESM Subpath-Safe `/WeatherAppTest-/` Architecture | `T1.1.1`–`T1.1.5` | `T2.4.1`, `T2.4.5` | `T3.11` | `T4.1`, `T4.3` |
| **F2** | Vendored Leaflet 1.9.4 & Pure-ESM `seek-bzip@2.0.0` | `T1.1.2`, `T1.8.1`, `T1.8.4` | `T2.3.5`, `T2.3.6` | `T3.5`, `T3.13` | `T4.1`, `T4.2` |
| **F3** | Reactive Store, URL Hash State & `localStorage` Persistence | `T1.1.4`, `T1.7.3`, `T1.7.5` | `T2.4.1`, `T2.4.2`, `T2.4.3` | `T3.9`–`T3.12` | `T4.3`, `T4.7` |
| **F4** | Open-Meteo Forecast Client (Canonical Metric + Batch + Retry) | `T1.2.1`, `T1.3.1`, `T1.4.1`, `T1.7.1` | `T2.2.5`, `T2.2.6` | `T3.10`, `T3.12` | `T4.1`, `T4.4` |
| **F5** | Open-Meteo Geocoding (`?? []`, Auto-Comma Retry) & Browser Geolocation | `T1.6.1`–`T1.6.3`, `T1.6.6` | `T2.1.1`–`T2.1.6`, `T2.5.1`, `T2.5.2` | `T3.1`, `T3.2` | `T4.5`, `T4.6` |
| **F6** | Open-Meteo Air Quality Client (US AQI, 6 Sub-Indices & Fault Isolation) | `T1.5.5` | `T2.2.4`, `T2.2.7` | `T3.1`, `T3.10` | `T4.1`, `T4.2`, `T4.4` |
| **F7** | Complete WMO Weather Codes (0–99 incl. `97`) & Day/Night Semantics | `T1.2.4`, `T1.2.5` | `T2.2.3` | `T3.1` | `T4.2` |
| **F8** | Authoritative 156-Site US WSR-88D Catalog (`KAMX`/`KIWA`/`KHDC`, no `KLIX`) | `T1.9.3`, `T1.9.4` | `T2.4.3`, `T2.5.3`, `T2.5.5` | `T3.1`, `T3.3` | `T4.5`, `T4.7` |
| **F9** | Live AWS `unidata-nexrad-level2` S3 Client (`_MDM`, Rollover, `Range`) | `T1.8.3`, `T1.10.3`, `T1.10.6` | `T2.3.1`–`T2.3.5`, `T2.4.4` | `T3.13`, `T3.15` | `T4.1`, `T4.4` |
| **F10** | Archive II & Msg 31 Binary Decoder (Split-Cut, 16-bit `ZDR`, Neg EOF LDM) | `T1.8.4`, `T1.10.1`, `T1.10.2` | `T2.3.6`–`T2.3.9` | `T3.5`, `T3.6` | `T4.1`, `T4.2` |
| **F11** | Official NWS Color LUTs & Legend (`REF`/`VEL`/`RHO`/`ZDR`/`RF`) | `T1.10.1`, `T1.10.4` | `T2.3.7`, `T2.3.8`, `T2.3.9` | `T3.5`, `T3.6` | `T4.2`, `T4.5` |
| **F12** | 4/3 Earth-Radius + Inverse Web Mercator `Y` Polar Rasterizer | `T1.8.4` | `T2.5.5` | `T3.5`, `T3.7` | `T4.1`, `T4.5` |
| **F13** | Interactive Leaflet Multi-Pane Map & ESRI Basemaps (`{z}/{y}/{x}`, `z<=16`) | `T1.8.1`, `T1.8.5`, `T1.10.5` | `T2.4.5`, `T2.4.6` | `T3.7`, `T3.8` | `T4.1`, `T4.3` |
| **F14** | Dual On-Map NEXRAD Site Switchers & Bidirectional City ↔ Radar Sync | `T1.8.2`, `T1.8.3`, `T1.9.1`–`T1.9.5` | `T2.3.4`, `T2.5.3` | `T3.1`–`T3.4`, `T3.15` | `T4.1`, `T4.7` |
| **F15** | Atmospheric Editorial Vanilla CSS Design System & Responsive Layout | `T1.1.2`, `T1.7.4` | `T2.6.1`–`T2.6.4` | `T3.8`, `T3.9` | `T4.3`, `T4.6` |
| **F16** | Location Search Header, Saved Favorites & Unit/Theme Toggles | `T1.6.1`–`T1.6.6`, `T1.7.1`–`T1.7.5` | `T2.1.1`–`T2.1.6`, `T2.2.6`, `T2.6.5` | `T3.9`–`T3.12` | `T4.3`, `T4.6`, `T4.7` |
| **F17** | Open-Meteo Weather Dashboard (Hero, 24/48h Hourly, 7/10-Day, 8 Metrics, Footer) | `T1.1.5`, `T1.2.1`–`T1.5.8` | `T2.2.1`–`T2.2.4`, `T2.2.7` | `T3.10`, `T3.12` | `T4.1`, `T4.2`, `T4.5` |
| **F18** | Radar HUD Controls, Legend, Skeletons & Error/Offline Banners | `T1.10.1`–`T1.10.6` | `T2.3.4`, `T2.4.4`, `T2.5.4` | `T3.5`–`T3.7`, `T3.13`, `T3.14`, `T3.16` | `T4.2`, `T4.4`, `T4.5` |
| **F19** | Off-Main-Thread Web Worker Radar Pipeline & Stale Cancellation | `T1.1.2`, `T1.8.4`, `T1.10.3` | `T2.3.5`, `T2.3.6` | `T3.5`, `T3.14`, `T3.15` | `T4.1`, `T4.2` |
| **F20** | Full App Integration, Keyboard Shortcuts & GitHub Pages Subpath Flow | `T1.1.1`, `T1.1.3`, `T1.10.6` | `T2.6.5` | `T3.16` | `T4.3`, `T4.6` |

---

## 3. Test Architecture & Infrastructure

### 3.1 Subpath Static Server (`scripts/serve-subpath.mjs`)
- Zero-dependency Node ESM HTTP server (`127.0.0.1:${PORT || 4173}`).
- Serves repository files **strictly** under `/WeatherAppTest-/`.
- `GET /healthz` returns `200 OK` (`ok`) for Playwright `webServer` readiness.
- `GET /WeatherAppTest-` redirects (`301`) to `/WeatherAppTest-/`.
- Any request outside `/WeatherAppTest-/` (including `/`, `/index.html`, `/src/main.js`, `/favicon.ico`) returns `404 Not Found`.
- Rejects path traversal (`..`, `%2e%2e`) and blocks `.git`, `.agents`, and `node_modules` with `403`/`404`.

### 3.2 Playwright Configuration (`playwright.config.mjs`)
- Targets `@playwright/test@1.65.2` using pre-cached headless Chromium (`chromium-1255`).
- `use.baseURL = 'http://127.0.0.1:4173/WeatherAppTest-/'` (`1440×900` desktop default).
- `workers: 2` to prevent CPU contention across parallel `seek-bzip` Web Workers.
- `webServer` boots `node scripts/serve-subpath.mjs` and polls `http://127.0.0.1:4173/healthz`.
- Supports running individual tiers (`npx playwright test tests/e2e/tier1-features.spec.mjs`) or the full suite (`npm run test:e2e`).

### 3.3 Shared E2E Harness & Synthetic Archive II Pipeline (`tests/e2e/helpers.mjs`)
- **`attachStrictNetworkMonitor(page)`**: Captures uncaught `pageerror`s, `console.error`s (ignoring devbox sandbox `fonts.googleapis.com` / `fonts.gstatic.com` HTTP 400s), app-origin `>= 400` responses, requests outside `/WeatherAppTest-/`, and forbidden calls to `noaa-nexrad-level2.s3.amazonaws.com` or `basemaps.cartocdn.com`.
- **`buildSyntheticArchive2Volume(options)` & `buildS3ScanSeries(...)`**: Memoized real `bzip2 -9 -c` generator building spec-compliant Archive II `_V06` binaries:
  - 24-byte `AR2V0006.` volume header with MJD, ms-of-day, and 4-char ICAO.
  - Block 0 (`134 × 2432 = 325,888` bytes) metadata compressed into `BZh9`.
  - Message Type 31 radials (`12 + msize_hw * 2` stride, 10-slot pointer table with `Ptr[0]=72`, `RVOL` `lrtup=52`, `RELV` `lrtup=12`, `RRAD` `lrtup=28`) starting at non-zero azimuth wrapping across `359° → 0°`:
    - **El#1 (`CS` cut, `0.50°`)**: `DREF` (8-bit, precip `20..60 dBZ` or clear-air `-10..+3 dBZ`), `DRHO` (8-bit, `0.70..0.99`), `DZDR` (**16-bit**, `scale=32.0, offset=418.0`).
    - **El#2 (`CD/WO` split-cut, `0.50°`)**: `DVEL` (8-bit, inbound/outbound couplet + `raw=1` Range Folded gates) and `DREF` (`raw=1` RF gates).
    - **El#3 (optional, `1.50°` / `1.80°`)**: `DREF` + `DVEL` for multi-tilt testing.
  - Negative signed 32-bit BE length on the final LDM block.
- **`installDeterministicMocks(page, options)`**: Routes Open-Meteo Forecast (19 current vars, 54 hourly `6 past + 48 forecast`, 10 daily, batch array vs single object), Geocoding (omitted `results` key on 0 hits, `"City ST"` auto-comma retry, `AIRP` POI, ZIPs), Air Quality (US AQI + 6 sub-indices), S3 `ListObjectsV2` XML (`_MDM` entries included, UTC rollover, `Range` `206`/`416` omitting `Access-Control-Expose-Headers`), NWS `/radar/stations`, and valid 1×1 PNG ESRI tiles.
- **`getOverlayImagePixelStats(page)`**: Reads the rendered Leaflet `.leaflet-image-layer` `<img>` onto an offscreen canvas to assert `naturalWidth > 0`, `nonTransparentPixels`, `purpleRfPixels`, `distinctColors`, `opacity`, and `pixelHash` without inspecting internal JS state.

### 3.4 Flake Prevention Rules
- Never use arbitrary `waitForTimeout` for network or decoding completion; await specific Playwright locator states, response predicates, or `expect.poll(...)` on DOM/canvas pixels.
- Anchor mocked `hourly.time[6]` and `current.time` to the location's current wall-clock hour so time-of-day matching and `-3h` pressure trend indexing are invariant across timezones and UTC rollover.

---

## 4. Tier 4 Real-World End-to-End Scenarios Table

| ID | Scenario Name | Features Exercised | Network Mode | Key Acceptance Assertions |
|---|---|---|---|---|
| **T4.1** | Live Network Smoke Scenario | F1, F2, F4, F6, F9, F10, F12, F13, F14, F17, F19 | **LIVE** (Zero mocks on Open-Meteo, AQ, or `unidata-nexrad-level2`) | Live `200`/`206` responses from Open-Meteo, AQ, and AWS S3; real Hero temp/condition; real Web Worker binary decode (`nonTransparentPixels > 0`); live VCP/UTC metadata; switch to 2nd live NEXRAD site (`60s` timeout). |
| **T4.2** | Severe Storm Chase (`WMO 97` + `KTLX` `VEL`/`ZDR` Loop) | F2, F6, F7, F10, F11, F17, F18, F19 | Deterministic Mocks (VCP 215 storm binary) | `Heavy thunderstorm` (`97`), 48h hourly, expanded storm daily row, `metric-wind`/`metric-aqi`; `VEL` split-cut El#2 + Range Folded purple `#90009f`, 16-bit `ZDR`, tilt step, and multi-frame playback. |
| **T4.3** | GitHub Pages Subpath Deep-Link Share & Refresh | F1, F3, F13, F15, F16, F20 | Deterministic Mocks | Configure Metric + Light + Satellite + `KDTX` + Favorite; same-context reload restores full hash + `localStorage` prefs/favorites, and fresh context at copied `/WeatherAppTest-/#...` URL restores hash-serialized state with zero root `/` 404s. |
| **T4.4** | Network Outage & Fault-Isolation Recovery Drill | F4, F6, F9, F18 | Deterministic Mocks + `context.setOffline` | Forecast/AQ HTTP 500 surfaces `weather-error-banner` + `metric-aqi` unavailable while Radar stays interactive; Retry recovers weather; `setOffline(true/false)` toggles `offline-banner` cleanly. |
| **T4.5** | High-Latitude Alaska Polar Night & Clear-Air Metric Workflow | F5, F8, F11, F12, F17, F18 | Deterministic Mocks (Utqiagvik + `PAHG` VCP 35) | Polar Night (`daylight_duration: 0`, `sunrise === sunset`) renders `0h 00m` without `NaN`; Anchorage `PAHG` (`60.7°N`) renders VCP 35 badge in Metric and Clear-Air toggle reveals `< 5 dBZ` echoes. |
| **T4.6** | Keyboard-Only Accessibility & Mobile (`375×812`) Field Session | F5, F15, F16, F20 | Deterministic Mocks | Desktop keyboard-only flow (`/`, `ArrowDown`+`Enter`, `U`, `Space`, `ArrowRight`/`ArrowLeft`, `F`, `Escape`), then `375×812` mobile viewport verifying zero horizontal overflow and interactive site switching. |
| **T4.7** | Multi-City Watchlist & Bidirectional Storm Tracking | F3, F8, F14, F16 | Deterministic Mocks | Search & pin 3 US cities (`OKC`, `Miami`/`KAMX`, `Seattle`/`KATX`), verify batch live temps in favorites dropdown, switch via chip, click `KHDC` marker (verifying `KLIX` replacement), and sync weather via `radar-sync-weather-btn`. |

---

## 5. Coverage Thresholds & Verification Gate

| Tier | File | Scope | Exact Test Count |
|---|---|---|---|
| **Tier 1** | `tests/e2e/tier1-features.spec.mjs` | Core Feature Coverage (`>= 5` tests across 10 feature areas) | **55** |
| **Tier 2** | `tests/e2e/tier2-boundaries.spec.mjs` | Boundary, Edge & Negative Cases (`>= 5` tests across 6 areas) | **38** |
| **Tier 3** | `tests/e2e/tier3-combinations.spec.mjs` | Pairwise Cross-Feature Interactions | **16** |
| **Tier 4** | `tests/e2e/tier4-scenarios.spec.mjs` | Realistic End-to-End Scenarios (incl. live network smoke) | **7** |
| **Total** | `npm run test:e2e` | Full Opaque-Box E2E Suite | **116** |

### Release Gate Criteria
- `npm run test:e2e` executes all **116** Playwright tests against `http://127.0.0.1:4173/WeatherAppTest-/` with **100% pass rate**.
- Zero uncaught `pageerror`s, zero console errors, zero app-origin 404/5xx responses, zero requests outside `/WeatherAppTest-/`, and zero requests to `noaa-nexrad-level2` or `cartocdn.com`.
