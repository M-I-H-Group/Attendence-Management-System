# Calendar consistency fix — 2026-11-24

Baseline: master 19f85efa363fbfecffbf6c4f03874be11056f4be. User-provided formatted attendance export: 49 dated rows, 23 distinct Gregorian dates, all 49 BS labels one day ahead, all 49 English weekday labels correct. No personal workbook data committed.

## Root cause
Backend and frontend duplicated a compressed BS month table. In 2083 Ashwin was 30 instead of 31 days, Mangsir 30 instead of 29, and Poush/Magh also differed. The legacy 2082 row likewise disagreed with published anchors. Separate cumulative arithmetic and guessed Gregorian month/day inversion allowed round-trip failures (e.g. 2024-04-12 -> 2080-12-29 -> 2024-04-11).

Published reference calendar anchors:
- https://www.hamropatro.com/en/calendar/2083/8 (Mangsir 1 = 2026-11-17; November 24 = Mangsir 8)
- https://www.hamropatro.com/calendar/2083/7 (Kartik 1 = 2026-10-18)
- https://www.hamropatro.com/en/calendar/2083/9 (Poush 1 = 2026-12-16)
- https://khatain.com/en/knowledge/nepali-calendar-2083 (year month lengths)
- https://www.hamropatro.com/en/calendar/2082/1, https://www.hamropatro.com/en/calendar/2082/6, https://www.hamropatro.com/en/calendar/2082/8 (2025-04-14, 2025-09-17, 2025-11-17)
- https://converter.thenepal.io/nepali-calendar-2082/ (2082 month lengths)
- https://www.hamropatro.com/en/calendar/2081/1 (2024-04-13)

## Implementation
Single dependency-free ESM calendar in backend/src/utils/calendar.mjs, with thin existing CJS/ESM entry points. It retains legacy table data outside verified overrides, precomputes one month-start index, uses UTC civil-day arithmetic for date strings, validates input, and uses the same index for both conversion directions and BS month ranges. Date objects retain existing local civil-date semantics; this is not a broader device timestamp or organization timezone migration. Frontend picker prevents unsupported year navigation. Existing release scripts copy backend/src; Vite bundles the shared module and explicitly allows the file in dev. Node 22.12+ is required by the project and supports require(ESM).

Existing Gregorian attendance dates, punches, device events, DB schema, employee identities and salary rules are unchanged. Do not shift stored dates or manually edit previous reports. Re-export after deployment; review historical BS-filtered reports and dates previously entered using the old picker against original evidence, especially around month boundaries. No automatic historical correction.

## Verification
Direct V8 execution of candidate core: 47849 supported date round trips, contiguous month boundaries, 17 reference anchors, all 23 distinct workbook dates, invalid input and weekday checks passed. This is arithmetic consistency, not verification of every legacy or future calendar date against official publications. Dates after 2083 remain provisional; verify official calendar year updates before payroll use. Legacy historical data outside verified anchors remains unverified. The contiguous index also eliminates inconsistent future month starts in legacy arithmetic; no guarantee future calendar dates are official.

Added backend/test/bikramSambat.test.js; full Node test suite, Vite lint/build/dev, actual UI/export and packaged runtime acceptance remain unrun in this review.
Run from clean isolated checkout on Node 22:
- node --test backend/test/bikramSambat.test.js
- npm --prefix backend test
- npm --prefix frontend run test:records
- npm --prefix frontend run lint
- npm --prefix frontend run build
- Repeat focused test under TZ=UTC, Asia/Kathmandu and America/Los_Angeles (PowerShell: $env:TZ = 'Asia/Kathmandu'; node --test backend/test/bikramSambat.test.js; Remove-Item Env:TZ).
- Verify actual picker, BS filter, Records table, monthly reports and regenerated Excel for Oct 18 / Nov 16 / Nov 17 / Nov 24 / Dec 16; test without real hardware or production DB. Do not assume older exports or deployed versions were fixed.

Separate open risk: date-only conversion is now consistent, but browser/host "today", absolute timestamp -> organization-local date, sync near-duplicate windows and historic payroll calculations require separate audit. No global calendar API, device or data migration in this fix.

## Follow-up checks from the same export (no payroll policy change)
- VERIFIED: sums of all seven duration columns (D1/D2/D3/E, both working-hour columns and Total Diff) exactly matched the workbook total row.
- VERIFIED: 38 Full day, 10 Needs review, 1 In progress rows. Two Full day rows have less than four reported working hours excluding lunch. Full day is the four-slot selection mode, not an earned full-day payroll decision. The existing reference formula intentionally separates extra time (E) from deficit-adjusted scheduled hours, so displayed Working Hour (Excl. Lunch) is not actual elapsed punch-session time; all 38 complete rows differ from the arithmetic sum of actual sessions. Example anonymized: punches 10:12/13:43/14:11/14:16 give 3h36m actual vs 3h34m reported. Existing tests explicitly preserve the reference formula. Do not silently alter salary calculations; review labeling and business rules, then add separate actual vs policy-adjusted values if approved.
- VERIFIED: Date.parse normalizes impossible dates such as February 30; shared civil-day validation now rejects impossible API range dates through daySpan. Formatted range uses shared addDays. Formatted export recomputes BS and weekday labels from canonical AD date rather than trusting stale labels. Monthly report defaults now use organization timezone (not host local date); report weekday uses the shared helper.
- Direct V8 execution of actual patched pagination and formatted projection (mocked dependency imports only): stale-label correction, invalid day rejection and valid leap day passed. Report source syntax parsed. Added regression tests; real DB/API/export/browser/Node22 suite remain pending.
- Other open risks: host/browser timezone today semantics outside report defaults, actual device timestamp interpretation, previously selected BS dates, duplicate punches, and full-day payroll eligibility. Audit those separately; no data rewrite.

### CI verification blocker
GitHub Actions for master (run 45408774783) and fix commit 3192671 (run 45409289831) reported failure across all five jobs with no recorded steps. Fetching job logs returned BlobNotFound (404). No test execution or specific regression can be established from these runs. Local Node and frontend checks plus isolated browser/export acceptance remain required before merge. Invalid Gregorian ranges now return a date-validation error rather than incorrectly reporting the 93-day range limit.
