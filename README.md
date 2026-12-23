# WeatherAppTest-

> **Status: Paused** (2026-12-23T14:24Z) — Work was paused at your request before any application source code was written. All background subagents have been stopped cleanly.

## Goal

Build a polished weather web application powered by **Open-Meteo** with a **live NOAA NEXRAD Level 2 radar** map sourced from AWS S3, including **overlay buttons on the map to switch NEXRAD radar sites**.

## What Was Happening Before Pausing

### 1. Live API & AWS S3 Verification (Initial Checks)
- Confirmed the legacy AWS bucket `https://noaa-nexrad-level2.s3.amazonaws.com/` returns `403 Forbidden` (deprecated September 1, 2025 after NOAA/Unidata migrated the archive).
- Confirmed the active AWS bucket `https://unidata-nexrad-level2.s3.amazonaws.com/` returns `200 OK` with `Access-Control-Allow-Origin: *` and live `_V06` volume scans under `YYYY/MM/DD/ICAO/` (noting `_MDM` metadata objects need to be filtered out).
- Confirmed the real-time chunks bucket `https://unidata-nexrad-level2-chunks.s3.amazonaws.com/` also returns `200 OK` with `Access-Control-Allow-Origin: *`.
- Confirmed `https://api.open-meteo.com/v1/forecast` returns `200 OK`.
- Started inspecting a live `KTLX` Level 2 Archive II file (`AR2V0006.548`, 5.1 MB, 67 bzip2 blocks) and checking JavaScript/WASM decoder compatibility (`nexrad-level-2-data` / `@foxglove/wasm-bz2`).

### 2. Multi-Agent Teamwork Survey (Step 0 — Read-Only Research)
A Teamwork orchestrator was running **3 parallel Survey subagents** (no app source code written yet, no survey handoffs completed yet):

1. **Survey Explorer 1 (Environment, Tooling & Architecture)**
   - Completed: read request context and inspected repository root / git config.
   - In progress when paused: probing runtime toolchain (Node, npm, Python, Playwright/Chromium), npm packages, free basemap tile URLs, and browser bzip2/NEXRAD decoding feasibility.
2. **Survey Spec Miner 2 (NEXRAD Level 2 S3 & Archive II Binary Spec)**
   - Completed: initialized survey plan.
   - In progress when paused: probing S3 CORS/`Range` behavior, multi-site live availability, Archive II & Message Type 31 byte offsets, `unidata-nexrad-level2-chunks` format, authoritative NOAA/NWS WSR-88D station catalog, NWS color tables, and 4/3 Earth-radius radar projection math.
3. **Survey Spec Miner 3 (Open-Meteo APIs & Product/UX Spec)**
   - Completed: initialized survey plan.
   - In progress when paused: probing Open-Meteo Forecast, Geocoding, and Air Quality APIs, WMO weather code mappings, and drafting the weather + NEXRAD UX and edge-case specification.

## Next Steps When Resumed

1. Complete the 3 survey specs and synthesize the architecture and feature plan.
2. Implement the Open-Meteo weather experience with a high-craft responsive UI.
3. Implement live AWS `unidata-nexrad-level2` Level 2 decoding and map rendering with overlaid NEXRAD site-switching buttons.
4. Run build, unit, and end-to-end verification tests.
