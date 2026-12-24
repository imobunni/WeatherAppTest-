# WeatherAppTest- — Live Weather & NEXRAD Level 2 Radar

> **Live Build Status: ~70%+ Complete (Wave 2 Closing)** — **M1**, **E2E Suite (116 tests)**, **M2**, and **M3** have all passed their verification gates (`105/105` unit tests passing, `npm run typecheck` exit `0`). **M4** is finishing its final mobile CSS overlay polish & verification wave, followed by **M5** (Web Worker + full app wiring + GitHub Pages CI) and **M6** (116-test Playwright E2E pass + Tier 5 hardening + Victory Audit).
>
> *Note: `README.md` will be updated one final time with complete end-user usage and GitHub Pages deployment instructions once M5/M6 ship.*

---

## Project Overview

**WeatherAppTest-** is a 100% client-side static weather and live radar web application built with **HTML5**, **Bespoke Vanilla CSS**, and **Native ES Modules JavaScript**, designed to run directly on **GitHub Pages** (`https://imobunni.github.io/WeatherAppTest-/`) with zero backend server and zero API keys.

- **Weather & Air Quality**: Live **Open-Meteo** Forecast (canonical Metric + 0 ms client conversion), Geocoding, and Air Quality APIs across all 29 WMO codes (`0–99`, incl. `97`).
- **Live NEXRAD Level 2 Radar**: Browser-native streaming & decoding from AWS **`unidata-nexrad-level2`** (`_V06` volume scans, split-cut El#1/El#2 pairing, 16-bit `ZDR`, pure-ESM `seek-bzip@2.0.0`, 4/3 Earth-radius + inverse Web Mercator `Y` projection).
- **Interactive Radar Map & Site Switchers**: Vendored **Leaflet `1.9.4`** + **ESRI ArcGIS Online** basemaps, clickable **on-map ICAO `<button>` markers**, and a floating **Quick-Switch Site Strip** + searchable **All 156 US WSR-88D Sites** popover with Bidirectional City ↔ Radar Sync.

---

## Live Status Overview

| Track / Milestone | Scope & Key Artifacts | Verification & Unit/E2E Counts | Status |
|---|---|---|---|
| **Step 0 Survey + `PROJECT.md`** | 3/3 empirical surveys (`r2_survey_1..3`), full spec, contracts, `data-testid` matrix, 22 features (`F1–F22`) | 3/3 surveys verified against live endpoints & binary captures | **DONE** |
| **M1 — Foundation & Open-Meteo Data Layer** | `package.json`, `tsconfig*.json`, `vitest.config.mjs`, `.nojekyll`, `vendor/leaflet/`, `vendor/bzip2/`, `src/state/*`, `src/api/*` | **37/37** unit tests pass (`state`, `openMeteo`, `geocoding`, `wmoCodes`, `bzip2`); `npm run typecheck` exit `0` | **DONE (Iter 2 Gate PASS)** |
| **E2E Track (F21) — Opaque-Box Playwright Suite** | `TEST_INFRA.md`, `scripts/serve-subpath.mjs`, `playwright.config.mjs`, `tests/e2e/helpers.mjs`, `tests/e2e/tier1..4.spec.mjs`, `TEST_READY.md` | **116 Playwright E2E tests** discovered (`55` T1 + `38` T2 + `16` T3 + `7` T4); `node --check` exit `0` | **DONE (Iter 4 Gate PASS 5/5 unanimous)** |
| **M2 — NEXRAD Level 2 Engine** | `data/nexrad-stations.json` (**156** US WSR-88D sites), `src/radar/{stations,s3Client,archive2,colorTables,rasterizer}.js` | **27/27** unit tests pass; bit-for-bit match vs Python `bz2` on **6 live AWS `_V06` volumes**; `<=0.29 px` inverse Web Mercator placement; `typecheck` + Worker `tsc` exit `0` | **DONE (Iter 2 Gate PASS 5/5 unanimous)** |
| **M3 — Interactive Leaflet Radar Map & On-Map Site Switchers** | `src/map/{basemaps,radarMap,siteButtons}.js`, `tests/unit/{radarMap,siteButtons}.test.js` | **21/21** unit tests pass; **27/27** real Leaflet adversarial probes pass; `typecheck` exit `0` | **DONE (Iter 3 Gate PASS 5/5 unanimous)** |
| **M4 — Bespoke Vanilla CSS Design System & Weather/Radar UI** | `styles/{tokens,base,layout,weather,radar}.css`, `src/ui/{dom,icons,searchHeader,weatherPanel,radarControls,statusBanner}.js` | **20/20** unit tests pass (`domFormatters`, `weatherPanel`, `radarControls`). Iter 3 passed `auditor` CLEAN, `rev1` APPROVE, `chal1` PASS, `chal2` PASS; **Iter 4 worker** actively fixing final `320×568` populated `.weather-column` overlap between `.radar-out-of-coverage-notice` & `.radar-hud-deck`, followed by Iter 4 Verification Wave | **IN PROGRESS (Iter 4 Polish + Verification Wave)** |
| **M5 — Web Worker Pipeline, App Integration, GitHub Pages CI & Final README** | `src/radar/pipeline.js`, `src/radar/workerBridge.js`, `src/workers/radar.worker.js`, `index.html`, `src/main.js`, `.github/workflows/deploy-pages.yml`, `tests/unit/pipelineIntegration.test.js`, final `README.md` | Pending Wave 3 build, `typecheck`, unit integration tests | **UP NEXT (Wave 3)** |
| **M6 — Final E2E Pass, Tier 5 Hardening, Release Push & Victory Audit** | Run 116-test Playwright E2E suite (Tiers 1–4) under `/WeatherAppTest-/`, Tier 5 adversarial hardening, clean commit/push to `origin/main`, Victory Audit | `npm run test:e2e` (116/116 pass) + Tier 5 + Victory Audit | **UP NEXT (Wave 4)** |

> **Current Workspace Totals on Disk**: **14/14** unit test files (**105/105** unit tests) + **116** ready Playwright E2E tests across **4** tiers + `npm run typecheck` passing.

---

## Agent Task Board

### ✅ Done (Do NOT Redo)
- [x] **Step 0 Multi-Agent Survey (3/3)** & **`PROJECT.md`** synthesis (341 lines, `F1–F22`, shared JSDoc contracts, canonical `data-testid` map)
- [x] **M1 Scaffold & Vendored Runtime**: `.nojekyll`, `package.json`, `package-lock.json`, `tsconfig.json`, `tsconfig.worker.json`, `vitest.config.mjs`, `vendor/leaflet/` (`1.9.4`), `vendor/bzip2/` (MIT pure-ESM `seek-bzip@2.0.0`)
- [x] **M1 State & Open-Meteo Layer**: `src/state/{types,store}.js`, `src/api/{openMeteo,geocoding,wmoCodes}.js`, `tests/unit/{state,openMeteo,geocoding,wmoCodes,bzip2}.test.js` (**37/37** pass)
- [x] **E2E Track (F21)**: `TEST_INFRA.md`, `scripts/serve-subpath.mjs`, `playwright.config.mjs`, `tests/e2e/helpers.mjs`, `tests/e2e/tier{1-features,2-boundaries,3-combinations,4-scenarios}.spec.mjs` (**116** tests), `TEST_READY.md` (**Gate PASS 5/5 unanimous**)
- [x] **M2 NEXRAD Engine**: `data/nexrad-stations.json` (156 WSR-88D sites), `src/radar/{stations,s3Client,archive2,colorTables,rasterizer}.js`, `tests/unit/{stations,s3Client,archive2,rasterizer}.test.js` (**27/27** pass, 6 live AWS `_V06` volumes bit-exact vs Python `bz2`, **Gate PASS 5/5 unanimous**)
- [x] **M3 Interactive Map & Site Switchers**: `src/map/{basemaps,radarMap,siteButtons}.js`, `tests/unit/{radarMap,siteButtons}.test.js` (**21/21** pass + **27/27** real Leaflet probes, **Gate PASS 5/5 unanimous**)

### 🔄 In Progress (Wave 2 Closing)
- [ ] **M4 Vanilla CSS Design System & Weather/Radar UI** (`styles/{tokens,base,layout,weather,radar}.css`, `src/ui/{dom,icons,searchHeader,weatherPanel,radarControls,statusBanner}.js`, **20/20** unit tests passing):
  - [x] Iter 1–3 implementation + Chromium layout fixes (`auditor` CLEAN, `rev1` APPROVE, `chal1` PASS, `chal2` PASS in Iter 3)
  - [ ] Iter 4 CSS fix (`m4_r4_iter4_worker`): resolve `.radar-out-of-coverage-notice` vs `.radar-hud-deck` overlap on `320×568` populated `.weather-column`
  - [ ] Iter 4 Verification Wave & **M4 Gate PASS**

### ⏭️ Up Next (Wave 3 & Wave 4)
- [ ] **M5 — Web Worker Pipeline & Full App Integration (Wave 3)**:
  - [ ] `src/radar/pipeline.js` (decode + rasterize + 8-volume/sweep LRU cache)
  - [ ] `src/workers/radar.worker.js` (Module Web Worker wrapping `pipeline.js` with Transferable `ArrayBuffer`s)
  - [ ] `src/radar/workerBridge.js` (monotonic `requestId` cancellation + Node/Vitest fallback)
  - [ ] `tests/unit/pipelineIntegration.test.js`
  - [ ] `index.html` (semantic HTML5 shell, relative `./` paths, vendored Leaflet CSS/JS, single `<h1>`)
  - [ ] `src/main.js` (module wiring, URL hash/store sync, keyboard shortcuts `/`, `Space`, arrows, `F`, `U`, `Esc`, 5-min auto-refresh)
  - [ ] `.github/workflows/deploy-pages.yml` (GitHub Pages workflow excluding `node_modules/`, `tests/`, `.agents/`)
  - [ ] Finalize `README.md` with complete end-user usage & GitHub Pages setup instructions
- [ ] **M6 — E2E Verification, Adversarial Hardening & Release (Wave 4)**:
  - [ ] Phase 1: Run `npm run test:e2e` and pass **116/116** Playwright E2E tests (Tiers 1–4) under `/WeatherAppTest-/`
  - [ ] Phase 2: White-box **Tier 5** adversarial gap-hunting, edge-case tests & fixes until clean
  - [ ] Clean git staging check (`.agents/` remains gitignored & untracked), commit & push full app to `origin/main`
  - [ ] Final independent **Victory Audit** & Sentinel sign-off

---

## Verification Commands

```bash
# Static TypeScript check (DOM + WebWorker tsconfigs)
npm run typecheck

# Unit & DOM test suite (Vitest — currently 14 files, 105 tests)
npm test

# Serve repo root strictly at http://127.0.0.1:4173/WeatherAppTest-/
npm run dev

# List all Playwright E2E tests (116 tests across 4 tiers)
npx playwright test --list

# Run full Playwright E2E suite (runs in M6 after M5 wires index.html + src/main.js)
npm run test:e2e
```

---

## Core Guardrails for Resumed Agents

1. **Zero-Build GitHub Pages Subpath Compatibility (`/WeatherAppTest-/`)**:
   - Pure static **HTML5 + Bespoke Vanilla CSS + Native ES Modules JS** (zero build step, zero backend server, zero TailwindCSS).
   - Use **relative `./` and `../` paths** everywhere (scripts, CSS, `./data/nexrad-stations.json`, Leaflet images, `new Worker(new URL('../workers/radar.worker.js', import.meta.url), { type: 'module' })`), plus `.nojekyll` and `window.location.hash` (`#site=...`) routing.
2. **Live AWS NEXRAD & Open-Meteo Endpoints**:
   - **NEXRAD Bucket**: Use `https://unidata-nexrad-level2.s3.amazonaws.com/` (exclude `*_MDM`; **NEVER** deprecated `noaa-nexrad-level2`, which returns `403 Forbidden`). Parse `ListObjectsV2` XML on the **main thread** via `DOMParser` (S3 omits `Access-Control-Expose-Headers` and Workers lack `DOMParser`).
   - **Open-Meteo**: Use `https://api.open-meteo.com/v1/forecast` in **canonical Metric** + 0 ms client conversion (`geocoding` guards `data.results ?? []` with `"City ST"` → `"City, ST"` auto-comma retry; `air-quality` uses `domains=auto&forecast_days=2`).
3. **ESRI Basemap Tiles Only**:
   - Use **ESRI ArcGIS Online** `/tile/{z}/{y}/{x}` (`maxNativeZoom: 16`, `maxZoom: 18`). **NEVER** CartoDB (`"API KEY REQUIRED"` watermark) or OSM.
4. **Authoritative WSR-88D Station IDs**:
   - Use real operational WSR-88D IDs from `data/nexrad-stations.json` (**`KAMX`** Miami, **`KIWA`** Phoenix, **`KHDC`** New Orleans/Hammond) — **NEVER** `KMIA`, `KPHX`, or `KLIX`.
5. **Strict Model-Budget Cap**:
   - Only **Project Sentinel**, **Project Orchestrator**, and **at most 1 heavy specialist** may use heavy-tier models; **all other subagents** (Milestone/E2E Sub-Orchestrators, workers, reviewers, challengers, auditors, docs) MUST use `Model: "flash"` (or `flash_lite`).
6. **Git Hygiene & Local Comms Log**:
   - Maintain chronological orchestrator ↔ worker comms locally at `.agents/teamwork/AGENT_COMMS_LOG.md`.
   - **NEVER commit `.agents/`** (must stay gitignored and absent from `git status --short`).
   - **Final Docs Reminder**: Update `README.md` one final time with full end-user usage & GitHub Pages deployment instructions when **M5/M6** complete.
