# NOAA forecast integration — review notes

This increment extends the existing React / TypeScript / Vite Pages application and custom SVG charts. It was developed from `main` at `6a8cf2c53ba60bdfd6c4fed75aa4dffa3c60e1c3` on `feat/noaa-river-forecasts`. No deployment workflow, map navigation code, geographic datasets, weather adapter, or dependencies were replaced.

**Live NOAA verification is blocked. Do not merge as a production-verified integration yet.** The implementation and deterministic tests are reviewable, but NOAA origin responses, actual forecast coverage/durations, station crosswalks, datum compatibility, and agreement with official hydrographs remain unverified. No forecast observations or crosswalks have been invented to fill those gaps.

## Implemented

- Select a station to request its NOAA metadata and forecast on demand. There is no statewide forecast fan-out at startup.
- NOAA metadata must explicitly return the exact USGS station ID. Existing name/distance NHD associations are never used for forecast matching. An NWM reach must come from that same NOAA record and be echoed by the reach response.
- Official NWPS stage/flow forecasts take priority. When current RFC flow is absent, use the explicitly identified NOAA NWM medium-range ensemble mean, otherwise its short-range series. Different products, model runs, and ensemble members are never spliced or averaged by the application. Unsupported response structures remain unavailable.
- Existing streamflow snapshots and the expanded flow graph show solid blue USGS observations and dashed orange predictions, a present-time marker, forecast shading, and source/time/value/unit hover information. The forecast details reuse the existing SVG chart component and 48-hour history adapter.
- Forecast periods: 24, 48, **72 (default)**, 120, and 168 hours. The graph ends at the last returned value in that window. It does not stretch a shorter product to the requested duration.
- The station panel's forecast button opens a native top-layer dialog containing current flow, actual values near 24/48/72 hours, valid times, peak/minimum and times, net trend, and RFC issuance or NWM model reference time. Opening it does not resize the map.
- Existing station flow preferences identify entry/exit intervals using adjacent reported forecast points. Events show the bounding timestamps and first reported value, not an interpolated crossing time. Personal preferences are not official safety guidance.
- Optional availability, rising, falling, relatively stable, and entering-range filters over 24/48/72 hours. **These apply only to verified NOAA locations checked in this session**, with the scope displayed beside the controls. They are not statewide forecast filters. Clear filters to select/check additional stations.

## Integrity rules and deliberate limits

Gauge heights require both a verified location association **and** a common gauge zero / vertical datum before an overlay with USGS heights can be enabled. The latter has not been established for any station in this work. NOAA height forecasts therefore have their own clearly labeled chart; USGS stage snapshots remain independent. `stageOverlayVerified()` stays closed until authoritative evidence can be reviewed. No offsets are guessed, and NOAA heights are not presented as USGS heights.

All continuous timestamps display in `America/Los_Angeles`, including DST. RFC issuance must be explicitly present; fetching time and point-generation time are not substituted for it. NWM `referenceTime` is labeled as a model reference, not publication time.

Freshness is an explicit application policy: RFC issuance older than 24 hours or NWM reference older than 18 hours is stale; a series with no future values is expired. These labels are not NOAA guarantees. Stale/expired series are excluded from filters and preference comparisons. Stale RFC values can be inspected with a warning; a current supported NWM flow product can supersede stale RFC flow with an explicit notice. Provider or network errors do not generate replacement predictions.

Only finite numeric values with recognized quantities/units and timezone-qualified timestamps are accepted. Original values/units stay attached to each point. Exact conversions are `kcfs × 1000` and `m³/s ÷ 0.3048³` to CFS. Stage is accepted only in feet. True zero flow and negative valid stages are preserved. Unknown units, sentinels, conflicting duplicate timestamps, missing issuance, and malformed products are withheld.

Missing values break segments. Additional gaps exceeding the conservative reporting-cadence tolerance also break lines. Variable-cadence products may show isolated points rather than an assumed connection. Lead-time summaries use actual nearby points only, require coverage of the requested lead, and label the actual valid time. Trend needs continuous coverage; relatively stable means net change within 5% of the first future flow (at least 1 CFS), not a promise of no intermediate variation. Preference transitions are not inferred across gaps.

Requests are unauthenticated browser CORS GETs to NOAA, with no credentials or custom authentication headers. They time out after 20 seconds, share a maximum of two concurrent requests, and use a deduplicated 15-minute bounded memory cache (64 stations). There is no persistent forecast storage, browser forecast HTTP cache, database, or new server. Products/points older than 14 days are rejected, and expired cache entries are evicted. Existing historical analytics remain available on demand.

## Actual connectivity evidence

Checked December 23, 2026 UTC in this Cloud environment:

| Request | Result |
| --- | --- |
| USGS selected-station latest continuous observation, curl | HTTP 200; HTTPS CONNECT 200 |
| USGS selected-station request, Chromium browser | HTTP 200, readable `type: "cors"` |
| `https://api.water.noaa.gov/nwps/v1/gauges/14305500`, curl | `curl: (56) CONNECT tunnel failed, response 403`; origin HTTP **000**, proxy CONNECT **403** |
| Same NOAA request, Chromium | `TypeError: Failed to fetch`; request failure `net::ERR_TUNNEL_CONNECTION_FAILED` |
| Official NWPS bulk gauge metadata report | Origin HTTP **000**, proxy CONNECT **403** |

Proxy response:

```text
HTTP/1.1 403 Forbidden
content-length: 16
content-type: text/plain
date: Wed, 23 Dec 2026 01:03:18 GMT
server: envoy
connection: close
```

This establishes a development-environment egress restriction, not an origin HTTP error or NOAA outage. **NOAA CORS is unknown**, because the browser never reaches the origin. The `/stageflow`, `/stageflow/forecast`, and verified-reach `/streamflow` browser probes proceed only after metadata succeeds; that prerequisite failed. Their response shapes and values have not been verified against live NOAA responses here.

The saved, unapplied Cloud network draft adds `api.water.noaa.gov` and `water.noaa.gov`, plus existing map-data hosts `tile.openstreetmap.org`, `basemap.nationalmap.gov`, and `apps.fs.usda.gov`. It preserves the previous rules. Applying these rules is needed for full external validation. Saving the draft did not apply/publish it or deploy the application.

Raw browser evidence: [browser-connectivity.json](docs/forecast-review/browser-connectivity.json).

## Coverage and requested rivers

The committed station inventory contains **296 gauges**, dated November 7, 2026. A full audit was attempted and stopped at the failed NOAA preflight. It did not infer matches or absence from network failures.

| Coverage category | Verified count |
| --- | --- |
| Gauges with current official NOAA forecasts | **Unknown** |
| Gauges with current NWM forecasts only | **Unknown** |
| Gauges confirmed without a verified supported forecast | **Unknown** |
| Inventory gauges still unassessed against NOAA | **296** |

Actual available forecast durations are also **unknown**. The UI supports up to seven days; that is not a claim that any particular station or model supplies seven days.

The deterministic browser scenarios exercise these existing station selections:

| River | USGS station | Live NOAA/hydrograph comparison |
| --- | --- | --- |
| Siletz | 14305500 | Blocked |
| Alsea | 14306500 | Blocked |
| McKenzie | 14162500 | Blocked |
| North Santiam | 14183000 | Blocked |
| South Santiam | 14187500 | Blocked |
| Deschutes | 14092500 | Blocked |
| Rogue | 14372300 | Blocked |

Their synthetic test NOAA identifiers and values exist only in test files. They are not a production crosswalk or evidence of NOAA coverage. Official hydrograph comparisons must still be completed after access is permitted.

## Bulk-product investigation

The [NOAA-OWP RaFTS source](https://github.com/NOAA-OWP/rafts/blob/main/pkg/proc.attr.hydfab/R/proc_hydfab.R) identifies the official [NWPS all-gauges metadata report](https://water.noaa.gov/resources/downloads/reports/nwps_all_gauges_report.csv) and uses NWPS metadata fields `lid` and `usgsId`. The report was tested directly and blocked by the proxy. Its current columns and contents could not be inspected.

The documented gauge-list endpoint is a candidate for bulk location/status discovery, but summary statuses alone cannot establish all 24/48/72-hour flows, gaps, and preferred-range transitions. No official bulk time-series product was verified in this environment. Bulk-product research, authoritative crosswalk construction, and statewide filtering remain unfinished; the app explicitly limits filtering to locations checked on demand rather than silently downloading every station's forecast.

Primary service documentation: [NOAA NWPS API](https://api.water.noaa.gov/nwps/v1/docs/). Direct government metadata and hydrographs remain the validation sources; third-party examples are not treated as station/datum evidence.

## Validation and screenshots

- `npm test`: all existing unit/data/geography/snapshot checks and the new forecast checks pass.
- `npm run build`: TypeScript and Vite production build pass. No new dependencies.
- Deterministic Chromium suite: **4 passed**, covering RFC flow/stage, NWM-only fallback, exact-ID rejection, missing intervals, stale forecasts, HTTP errors, failed USGS history with usable forecasts, preferences, filters without request fan-out, forecast hover/periods, existing expanded graph, hash navigation, map controls, mobile layout, and comparison with main.
- Existing live browser suite: **1 passed, 2 failed**. The mobile touch/pinch/geographic-alignment test passed with live USGS data. The other two stop at blocked basemap tile loading/browser fetches. Later assertions in those tests are not claimed as verified.
- Explicit live NOAA browser test: **failed** at the NOAA connectivity check above; its USGS HTTP/CORS and real observation-chart checks passed.
- Unchanged-main comparison: the map width and height are identical at all four tested sizes:

| Viewport | Map dimensions, main and feature |
| --- | --- |
| 1440 × 1050 | 1160 × 747.5 |
| 1366 × 900 | 1086 × 597.5 |
| 800 × 900 | 520 × 578 |
| 390 × 844 | 390 × 435.484375 |

Actual application with live USGS observations and unavailable NOAA access:

![Actual application; NOAA blocked, real USGS observations](docs/forecast-review/live-unavailable.png)

[Actual unavailable-forecast details](docs/forecast-review/live-unavailable-details.png).

The following screenshots are **synthetic automated test scenarios, not live government forecasts**. The visible banner is injected by the test and is not part of the shipped application:

![Desktop synthetic forecast UI test](docs/forecast-review/desktop-fixture.png)

![Mobile synthetic forecast UI test](docs/forecast-review/mobile-fixture.png)

## Finish validation after network access is applied

From `dashboard/` in Cloud or a permitted development environment:

```sh
npm ci
npm test
npm run build
npm run audit:forecasts -- --all
npx playwright test
VERIFY_NOAA_LIVE=1 npx playwright test noaa-live.spec.ts
```

The explicit audit is not part of application startup or the Pages workflow. It runs two workers, stops on rate limits/network failure, writes `test-results/noaa-coverage.json`, and keeps unassessed stations separate from confirmed results. Without `--all`, it checks the seven representative USGS stations above. Use the environment's existing managed proxy settings when required; do not bypass egress restrictions. An installed Chromium can be selected with `PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH` without changing production code.

Before merge, verify actual NOAA response contracts/CORS, enumerate and review official station associations and durations, compare returned values with official hydrographs for all requested rivers, research accessible bulk forecast products, and establish datum evidence before enabling any stage overlays. GitHub Pages remains the hosting target. No merge or deployment is authorized by this work.
