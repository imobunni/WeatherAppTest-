# TEST_READY — Opaque-Box E2E Test Suite Ready

The independent opaque-box Playwright E2E test suite for the Live Weather & NEXRAD Level 2 Radar Web App (`F21`) is complete and verified against `PROJECT.md` and `.agents/teamwork/ORIGINAL_REQUEST.md`.

---

## Test Runner

- **Framework**: `@playwright/test@1.65.2` using pre-cached headless Chromium (`chromium-1255`, `1440×900` desktop default)
- **Subpath Server**: `scripts/serve-subpath.mjs` mounting repo root strictly at `http://127.0.0.1:4173/WeatherAppTest-/` (`404` on `/` and outside paths, `400` on non-origin-form URIs, `403` on traversal/null bytes, `404` on `.git`/`.agents`/`node_modules`)
- **Playwright Config**: `playwright.config.mjs` (`baseURL: http://127.0.0.1:4173/WeatherAppTest-/`, `workers: 2`, `webServer` health probe `/healthz`)
- **Canonical Commands**:
  - Full E2E Suite: `npm run test:e2e` (runs `npx playwright test`)
  - Discovery Check: `npx playwright test --list` (`116` tests across `4` files)
  - Individual Tier: `npx playwright test tests/e2e/tier1-features.spec.mjs`

---

## Coverage Summary (116 Tests Across 4 Tiers)

| Tier | Spec File | Scope | Test Count |
|---|---|---|---:|
| **Tier 1** | `tests/e2e/tier1-features.spec.mjs` | Core Feature Coverage (`>= 5` tests across 10 feature areas: Subpath Load, Current Hero & WMO, Hourly 24h/48h, Daily 7/10-Day, 8 Metric Cards, Search/Favorites/Geolocation, Units/Theme Persistence, Leaflet Map & Markers, Quick-Switch Strip & Sync, Radar Products/Tilt/Loop/Controls) | **55** |
| **Tier 2** | `tests/e2e/tier2-boundaries.spec.mjs` | Boundary, Edge & Negative Cases (`>= 5` tests across 6 areas: Geocoding, Weather/AQ/WMO, S3/Archive II Binary, App State/Hash/`localStorage`/Map, Geolocation/Coverage/Offline, Responsive & Accessibility) | **38** |
| **Tier 3** | `tests/e2e/tier3-combinations.spec.mjs` | Pairwise Cross-Feature Interactions (Search/GPS ↔ Radar Sync, Product ↔ Tilt ↔ Clear-Air ↔ Opacity ↔ Basemap ↔ Range Rings, Unit/Theme ↔ Hash/`localStorage` ↔ Reload, Loop Scrubber ↔ Cancel/Abort) | **16** |
| **Tier 4** | `tests/e2e/tier4-scenarios.spec.mjs` | Realistic End-to-End Scenarios (`T4.1` Live Network Smoke unmocked, `T4.2` Severe Storm Chase WMO 97 + Split-Cut VEL/16-bit ZDR, `T4.3` Subpath Deep-Link Share & Refresh, `T4.4` Outage/Fault-Isolation Recovery, `T4.5` Alaska Polar Night & `PAHG` VCP 35 Clear-Air, `T4.6` Keyboard-Only & Mobile `375×812`, `T4.7` Multi-City Watchlist & `KHDC` Bidirectional Tracking) | **7** |
| **Total** | `tests/e2e/tier1..4.spec.mjs` | Full Opaque-Box E2E Suite | **116** |

> See `TEST_INFRA.md` for detailed methodology, synthetic `bzip2 -9` Archive II `_V06` volume generation (`tests/e2e/helpers.mjs`), strict network monitoring (`attachStrictNetworkMonitor`), and flake-prevention rules.

---

## Feature Checklist (`F1`–`F20` Mapped to Tiers 1–4)

- [x] **F1**: Static HTML5 + Native ESM Subpath-Safe `/WeatherAppTest-/` Architecture — `T1.1.1`–`T1.1.5`, `T2.4.1`, `T2.4.5`, `T3.11`, `T4.1`, `T4.3`
- [x] **F2**: Vendored Leaflet 1.9.4 & Pure-ESM `seek-bzip@2.0.0` — `T1.1.2`, `T1.8.1`, `T1.8.4`, `T2.3.5`, `T2.3.6`, `T3.5`, `T3.13`, `T4.1`, `T4.2`
- [x] **F3**: Reactive Store, URL Hash State & `localStorage` Persistence — `T1.1.4`, `T1.7.3`, `T1.7.5`, `T2.4.1`–`T2.4.3`, `T3.9`–`T3.12`, `T4.3`, `T4.7`
- [x] **F4**: Open-Meteo Forecast Client (Canonical Metric + Batch + Retry) — `T1.2.1`, `T1.3.1`, `T1.4.1`, `T1.7.1`, `T2.2.5`, `T2.2.6`, `T3.10`, `T3.12`, `T4.1`, `T4.4`
- [x] **F5**: Open-Meteo Geocoding (`?? []`, Auto-Comma Retry) & Browser Geolocation — `T1.6.1`–`T1.6.3`, `T1.6.6`, `T2.1.1`–`T2.1.6`, `T2.5.1`, `T2.5.2`, `T3.1`, `T3.2`, `T4.5`, `T4.6`
- [x] **F6**: Open-Meteo Air Quality Client (US AQI, 6 Sub-Indices & Fault Isolation) — `T1.5.5`, `T2.2.4`, `T2.2.7`, `T3.1`, `T3.10`, `T4.1`, `T4.2`, `T4.4`
- [x] **F7**: Complete WMO Weather Codes (0–99 incl. `97`) & Day/Night Semantics — `T1.2.4`, `T1.2.5`, `T2.2.3`, `T3.1`, `T4.2`
- [x] **F8**: Authoritative 156-Site US WSR-88D Catalog (`KAMX`/`KIWA`/`KHDC`, no `KLIX`) — `T1.9.3`, `T1.9.4`, `T2.4.3`, `T2.5.3`, `T2.5.5`, `T3.1`, `T3.3`, `T4.5`, `T4.7`
- [x] **F9**: Live AWS `unidata-nexrad-level2` S3 Client (`_MDM`, Rollover, `Range`) — `T1.8.3`, `T1.10.3`, `T1.10.6`, `T2.3.1`–`T2.3.5`, `T2.4.4`, `T3.13`, `T3.15`, `T4.1`, `T4.4`
- [x] **F10**: Archive II & Msg 31 Binary Decoder (Split-Cut, 16-bit `ZDR`, Neg EOF LDM) — `T1.8.4`, `T1.10.1`, `T1.10.2`, `T2.3.6`–`T2.3.9`, `T3.5`, `T3.6`, `T4.1`, `T4.2`
- [x] **F11**: Official NWS Color LUTs & Legend (`REF`/`VEL`/`RHO`/`ZDR`/`RF`) — `T1.10.1`, `T1.10.4`, `T2.3.7`–`T2.3.9`, `T3.5`, `T3.6`, `T4.2`, `T4.5`
- [x] **F12**: 4/3 Earth-Radius + Inverse Web Mercator `Y` Polar Rasterizer — `T1.8.4`, `T2.5.5`, `T3.5`, `T3.7`, `T4.1`, `T4.5`
- [x] **F13**: Interactive Leaflet Multi-Pane Map & ESRI Basemaps (`{z}/{y}/{x}`, `z<=16`) — `T1.8.1`, `T1.8.5`, `T1.10.5`, `T2.4.5`, `T2.4.6`, `T3.7`, `T3.8`, `T4.1`, `T4.3`
- [x] **F14**: Dual On-Map NEXRAD Site Switchers & Bidirectional City ↔ Radar Sync — `T1.8.2`, `T1.8.3`, `T1.9.1`–`T1.9.5`, `T2.3.4`, `T2.5.3`, `T3.1`–`T3.4`, `T3.15`, `T4.1`, `T4.7`
- [x] **F15**: Atmospheric Editorial Vanilla CSS Design System & Responsive Layout — `T1.1.2`, `T1.7.4`, `T2.6.1`–`T2.6.4`, `T3.8`, `T3.9`, `T4.3`, `T4.6`
- [x] **F16**: Location Search Header, Saved Favorites & Unit/Theme Toggles — `T1.6.1`–`T1.6.6`, `T1.7.1`–`T1.7.5`, `T2.1.1`–`T2.1.6`, `T2.2.6`, `T2.6.5`, `T3.9`–`T3.12`, `T4.3`, `T4.6`, `T4.7`
- [x] **F17**: Open-Meteo Weather Dashboard (Hero, 24/48h Hourly, 7/10-Day, 8 Metrics, Footer) — `T1.1.5`, `T1.2.1`–`T1.5.8`, `T2.2.1`–`T2.2.4`, `T2.2.7`, `T3.10`, `T3.12`, `T4.1`, `T4.2`, `T4.5`
- [x] **F18**: Radar HUD Controls, Legend, Skeletons & Error/Offline Banners — `T1.10.1`–`T1.10.6`, `T2.3.4`, `T2.4.4`, `T2.5.4`, `T3.5`–`T3.7`, `T3.13`, `T3.14`, `T3.16`, `T4.2`, `T4.4`, `T4.5`
- [x] **F19**: Off-Main-Thread Web Worker Radar Pipeline & Stale Cancellation — `T1.1.2`, `T1.8.4`, `T1.10.3`, `T2.3.5`, `T2.3.6`, `T3.5`, `T3.14`, `T3.15`, `T4.1`, `T4.2`
- [x] **F20**: Full App Integration, Keyboard Shortcuts & GitHub Pages Subpath Flow — `T1.1.1`, `T1.1.3`, `T1.10.6`, `T2.6.5`, `T3.16`, `T4.3`, `T4.6`

---

## Verification Gate Sign-Off

- **Syntax (`node --check` on all 7 `.mjs` files)**: PASS (exit 0)
- **Playwright Discovery (`npx playwright test --list`)**: **116 tests in 4 files** (`55 + 38 + 16 + 7`)
- **Iteration 4 Gate**: **PASS** (`CLEAN` Forensic Auditor + `APPROVE` Primary & Secondary Reviewers + `PASS` Adversarial Challengers 1 & 2)
- **Note**: End-to-end execution (`npm run test:e2e`) runs in **M6** once M2–M5 assemble the full static application and `index.html`.
