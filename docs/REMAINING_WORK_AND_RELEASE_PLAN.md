# AMS — remaining work, safety gates and next phases
**Updated:** 2026-10-13  
**Working branch:** `feature/ams-iot-transfer-hardening`  
**Baseline reviewed:** `d08951cee4e8df0f2baf61c231426ece8dd68a6b` (before this document)  
**Status:** NOT RELEASE-APPROVED. No live K40 writes, recovery operation, database import, deployment, Desktop installation or production acceptance were performed while preparing this plan.

## The incident and non-negotiable rules

An operator used an AMS employee Delete/Archive action and the application also deleted that employee's physical K40 user enrollment. Treat this as a **confirmed destructive behavior in the old release**. The new feature-branch code has removed direct/bridge physical roster Add/Edit/Delete, physical restart and device log-clearing implementations; old DELETE endpoints reject attempts. However **the old running backend or installed Desktop EXE remains dangerous until replaced**.

**Never**: connect a known-outdated backend/EXE to the real K40; auto-re-enroll, reset or clear a terminal; delete a physical biometric user when someone edits/unmaps/deactivates an AMS employee; overwrite the only SQLite DB; infer checkout from repeated check-in without raw evidence; call an untested button "working."

**Safety distinction:** "Unlink mapping" must preserve the AMS employee and attendance history as well as the physical terminal user. "Deactivate device" must preserve its configuration and mappings. Explicitly editing an AMS record must not silently perform K40 writes.

## Status key

- **[x] CODE COMMITTED:** present in the feature branch but not necessarily runtime-verified.
- **[ ] TODO:** incomplete or requires independent verification.
- **BLOCKER:** release cannot proceed until an objective acceptance check passes.

## Phase 0 — preserve evidence and stop further physical loss (IMMEDIATE)

- [x] Removed employee Delete/Archive UI and destructive employee controller; old DELETE returns HTTP 405.
- [x] Removed K40 roster Add/Edit/Delete, restart and clear-log implementations from both direct and bridge connectors and bridge dispatch; removed legacy Sync/Push entry points.
- [x] Replaced irreversible AMS device Delete with Deactivate/Reactivate; old hard-delete returns HTTP 405.
- [ ] **STOP-SHIP** — Verify the current **running** web backend and installed Desktop EXE are stopped/outdated; do not expose either old version again via Cloudflare.
- [ ] **RECOVERY EVIDENCE** — Safely copy and checksum the existing web/demo and installed-Desktop SQLite DBs **while their respective backends are stopped**. Document storage location, file size and checksum; keep originals unchanged. These are separate databases.
- [ ] **RECOVERY EVIDENCE** — Inventory the affected K40 enrollment(s) and available authorized device/template backup(s); establish whether attendance punches remain on K40 or in AMS. **No AMS command can reconstruct deleted fingerprint templates.** Only a validated authorized backup restore or a separately approved reenrollment could restore biometrics; do not test restoration on real employees.
- [ ] **CONFIRM** — Have an authorized administrator review the incident, identify which device/user was affected, and record a recovery decision before any device administration.

**Pass criteria:** no old code connected to the K40; immutable DB/backups and incident evidence secured; no accidental hardware mutation.

## Phase 1 — isolated code checks and CI (BLOCKER)

- [x] Added `scripts/verify-safety-release.ps1`, `backend/test/criticalSafetyActions.test.js`, inactive-device tests, frontend safety tests, and bridge read-only tests.
- [ ] **RUN on the Windows test checkout, NOT the production database**:
  ```powershell
  cd E:\AMS-cloud-relay-test
  git pull --ff-only
  powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\verify-safety-release.ps1
  ```
  This runs backend tests, frontend records/safety tests, lint, production frontend build and Desktop static checks against a disposable temp SQLite DB. **Do not start the AMS server to execute the script.**
- [ ] Save the complete console output, failing test names, and resulting commit SHA in `docs/PROJECT_STATE.md`. Fix **actual** failures; rerun the complete gate until green. Never skip failing tests to produce an installer.
- [ ] **CI infrastructure:** Investigate GitHub Actions runner availability/config/billing. For the latest baseline run `38428896822`, backend, frontend, relay, desktop and bridge jobs all failed with an **empty runner name and zero executed steps**. That is **not** a test pass, nor a test assertion failure. Re-run CI when runners actually start.
- [ ] Validate the source and generated bundles have no physical-user DELETE/SET, clear-log, restart routes, IPC handlers or bridge protocol actions. Run simulated requests against old-client endpoints and assert 405, with **zero device SDK calls**.
- [ ] Test both K40 access modes (direct and bridge) with a **fake connector only**, including failed/retried connection and inactive-device denial.
- [ ] **Security gate:** Review auth/CORS and public quick-tunnel workflows; AMS currently lacks RBAC, so any shared AMS credentials enable data-changing actions. Do not present a public demo as read-only.

**Pass criteria:** reproducible zero-failure Windows safety verification, CI jobs that actually execute, and explicit read-only K40 contract tests.

## Phase 2 — attendance integrity and device sync (HIGH)

- [x] Stop automatic Check In→Check Out reinterpretation; keep original raw punch type and mark uncertain sequences for review. Require an explicit reason and confirmation for formatted-table punch corrections/deletions.
- [x] Show raw K40 state in Exceptions; importer compares raw status to mapped type and rejects contradictions. Never automatically rewrite already-stored records.
- [x] Commit periodic dedicated-session catch-up reads even with a healthy realtime listener; use authenticated POST for manual Pull Logs.
- [ ] Test realistic time sequences (duplicate Check In, missing Check Out, overnight/multi-session, overtime/break status, single scan, misordered timestamps and duplicate device rows) against **Punch Details, Attendance Table, Daily Summary, Monthly Summary and Excel**. All screens must respect the same evidence policy and explain differences.
- [ ] Validate the disputed **2026-10-13 ~14:08** punch using linked raw `raw_device_events.raw_state` and K40 data; don't change employee records, payroll, or fingerprints based on a screenshot alone.
- [ ] Simulate dropped realtime events, auto-sync restarts, physical network disconnection and long pulls; ensure scheduled recovery fills gaps exactly once without creating duplicate attendance. Test operation status display, restore failures and deactivated-device isolation.
- [ ] Prove employee bulk-import/unmap behavior using a disposable SQLite copy: mapped employees, unmatched backfill, visible Results/Records, no stale `device_enroll_id`, and **no deletion of employee, historic attendance or physical K40 user**.
- [ ] Confirm the 93-day formatted range, From/To live filters, Settings → Attendance Table values and calculate/save workflows under real browser usage.

**Pass criteria:** cross-screen calculations reconcile with stored evidence; no invented checkout; no missing/duplicated punches under simulated stream/poll failure.

## Phase 3 — transfers, export, data preservation (HIGH)

- [ ] **Excel:** obtain the original problematic `.xlsx` and Microsoft's repair log; inspect the actual damaged XML part, then export and open new `.xlsx` files in desktop Excel, including large data, Unicode and different attendance ranges. Serializer roundtrip alone does **not** prove Excel acceptance.
- [x] Device-data transfer now reports partial import `committed_batches` and `partial_import` when batches have already been saved.
- [ ] **Redesign for whole-package atomicity** or explicitly retain resumable/partial-commit semantics with clear user choice. Test failures after employee/mapping prep, first/middle/final 50-record chunk, retry/idempotency, rollback/backup restore and duplicate/missing records. Never test imports on the sole production database.
- [ ] Verify **AMS Records Transfer** signed manifests, source identity approval, timezone check, fingerprint pinning, backup and deduplication using temporary independent databases.
- [ ] Validate archive/deactivate/unlink have **no cascading DELETE** of unrelated DB rows or device enrollment. Add DB invariant tests around cross-device mappings and accidental reactivation.
- [ ] Verify Reports exports, dashboards, punctuality and leave calculations on a controlled seeded dataset; record expected totals.

**Pass criteria:** Excel workbook opens without a repair prompt; import outcomes and data changes exactly match the UI preview and confirmation; restore/backup procedures are repeatable.

## Phase 4 — complete button-by-button behavior audit (HIGH)

The existing read-only inventory is `docs/ACTION_BUTTON_AUDIT_2026-10-13.md`. It is **not** an end-to-end test report and describes the original vulnerable implementation. Retain it as incident evidence; do not silently overwrite history.

- [ ] Create a structured acceptance matrix with **each actual visible button**, label, preconditions, network/API request, tables/rows affected, hardware effect (`none` unless separately authorized), success/error/rollback behavior and screenshot or test evidence.
- [ ] Cover: Login/Logout, Dashboard, Employees, Departments, Holidays, Leaves, Attendance Punch Details, four-slot Attendance Table, Exceptions, Daily Summary, Monthly Summary, Punctuality, Devices, Device Users/Mapping, Bulk Import, Data Transfer, Settings, Windows Desktop gateway and remote pairing.
- [ ] Add automated click tests for at least every destructive or sensitive button, including confirmation cancellation, offline state, double-clicks, races, stale filters and error recovery.
- [ ] Test **no write-capable K40 control can appear** anywhere in web, installed Desktop or remote client; verify server rejects old requests regardless of frontend.
- [ ] Confirm web and Desktop share the intended code but **not** silently the same SQLite DB. Record app version/build SHA visibly in test notes.

**Pass criteria:** every action is marked **PASS**, **FAIL (with issue ID)** or **UNTESTED**; no "appears wired" entry counts as PASS.

## Phase 5 — safe release and controlled deployment (FINAL GATE)

- [ ] Produce a new versioned Windows installer from the **exact fully tested commit**; record installer SHA256, dependencies/Node 22, build logs and rollback steps. Old `AMS-Desktop-Setup-0.3.5.exe` must **not** be assumed safe after code commits.
- [ ] Rebuild `frontend/dist` and restart only the newly verified backend; ensure old port 5001 processes are stopped, current `FRONTEND_URL` matches Cloudflare, and the real DB backup is complete. Never point the verification script at live DB.
- [ ] Test first in a disposable database/browser with no live K40. Restore a production backup only by explicit authorization and a documented plan.
- [ ] After authorized acceptance, consider a **read-only** K40 test first, confirming physical device roster and attendance counts without changing templates.
- [ ] Verify Excel and local/remote browser/desktop UI against a known seed; obtain explicit release sign-off before re-enabling shared access or broader rollout.
- [ ] Close the task only when tests, safety invariants and deployment checks have timestamped evidence in `docs/PROJECT_STATE.md`.

**Pass criteria:** no critical defect open; verified current installer/web version; protected backup; signed release evidence; no unauthorized K40 writes.

## Current known blockers (quick reference)

| Blocker | Current evidence | Next action |
| --- | --- | --- |
| Missing biometric enrollment | Historical Archive/Delete action called physical K40 deletion | Preserve evidence; authorized K40/template backup review; no automated recovery |
| Windows regression gate | No user Windows output for latest safety branch | Run `scripts/verify-safety-release.ps1` while backend stopped |
| GitHub CI | Latest run `38428896822`: five jobs, zero steps, runner unassigned | Fix Actions runner availability and rerun CI |
| Old installed app/backend | GitHub code changes do not update processes or EXE | Stop old instances; release only a validated replacement |
| Excel corruption warning | Original broken XLSX and repair log not independently inspected | Inspect provided files, reproduce, verify with actual Excel |
| Partial transfer commits | Per-chunk device transfer; partial-import reports added | Design/test atomicity or explicitly resumable semantics |
| Physical Check Out discrepancy | Device-reported raw 0/1 not yet verified for reported punch | Read evidence, don't guess or overwrite |
| Whole-app buttons | Source inventory exists, no complete runtime click matrix | Browser/Desktop automated and controlled acceptance suite |

## Resume point for the next session

1. Read **this document**, `docs/SAFETY_REMEDIATION_PHASES_2026-10-13.md` and `docs/ACTION_BUTTON_AUDIT_2026-10-13.md`.
2. Stay on `feature/ams-iot-transfer-hardening`; **do not merge, deploy, install or run live K40 writes by default**.
3. First ask for/read the **Windows safety script output**; fix any failing tests and rerun until green. If CI jobs show zero steps, classify as unrun and investigate the runners.
4. Continue through phases in order. Update the checkboxes with **proof**, not assumptions.
5. Record commits, test results, failures and changes in `docs/PROJECT_STATE.md`. **Do not delete the evidence/history of the original Archive/Delete incident.**

