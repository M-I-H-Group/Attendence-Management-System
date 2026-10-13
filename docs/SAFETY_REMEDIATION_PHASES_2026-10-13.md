# AMS emergency safety remediation — phases (2026-10-13)

**Priority:** protect real K40 biometric enrollment and existing AMS history. **Branch:** `feature/ams-iot-transfer-hardening`.

This remediation follows the confirmed incident in which the UI's employee Archive/Delete action unexpectedly called a physical K40 user deletion. Hardware fingerprints/templates may have been irreversibly erased; code changes CANNOT recreate them. **No live database or K40 was used or modified during these patches.** Keep old backend and desktop builds stopped until new code and tests have been applied.

## Phase 0 — remove destructive biometric-user functionality — COMMITTED, local validation pending

- Removed the *implementation*, not merely the button or an if-check, from these production layers:
  `backend/src/services/device/connectors/zktecoAdapter.js`,
  `backend/src/services/device/connectors/bridgeZktecoAdapter.js`,
  `backend/src/services/device/bridgeRuntime.js`,
  `backend/src/services/device/deviceUserService.js`,
  `backend/src/controllers/deviceMappingController.js`,
  `backend/src/services/device/deviceMapping.js`,
  `backend/src/controllers/employeeController.js`.
- Removed employee **Delete / Archive** action from `frontend/src/pages/Employees.jsx`. Replaced old DELETE API routes with inert HTTP **405** responses so cached / older clients cannot delete any user. Physical K40 deletion and attendance-clear commands do not exist in the connector/office Bridge dispatch implementation.
- Removed legacy employee Sync Device / Push to Device buttons and legacy bulk sync implementation/endpoints/remote command. Employees **Edit** and AMS mapping **Edit** are **database-only**, not implicit physical K40 writes.
- Removed physical K40 user **Add/Edit** implementations and UI forms as well as deletion. Direct and Bridge connectors are now limited to reads, connection management, and log streaming. Old physical-user create/edit requests return HTTP 405. AMS-side employee edits, mappings, import and attendance records remain available. No terminal biometric enrollment can be created, edited or deleted from the current connector implementations.
- Removed **Delete Device** as an AMS configuration-destroying action: the prior UI and delete controller could drop K40 mappings. The replacement **Deactivate / Reactivate** uses `PUT /devices/:id`; mappings and local history are preserved. The old DELETE device API returns 405.

## Phase 1 — protect attendance evidence — COMMITTED, local validation pending

- Four-slot **Delete Punch** now requires a confirmation dialog, typed reason, and transactional audit through existing attendance controller.
- Editing an existing time in the four-slot grid no longer sends an immediate PUT with a generic reason. It opens the correction modal and requires a typed operator reason before saving; the backend audit preserves before/after evidence.
- `punchSession.normalizePunchSequence()` preserves **all original Check In/Out types**. No rule silently converts two Check Ins into an invented Check Out. Suspect sequences are marked `review`.
- `pairPunchSessions()` computes hours only from consecutive, non-ambiguous IN → OUT evidence. Consecutive same-type punches do not fabricate payable time. Monthly Summary and Excel export labels show review warnings rather than false "auto-fixed" claims.
- Employee Active/Inactive toggle now warns and confirms because deactivation can make new device punches unmatched.

## Phase 2 — recover missed punches and validate workflow — COMMITTED, local validation pending

- Automatic recovery now uses the connector's isolated `pullAttendanceLogsFresh()` reader at the configured timer, **even while realtime is active**, to catch packet losses. It shares the existing device lock with manual reads. Does not send commands on the realtime socket.
- Manual Pull Logs became authenticated **POST /api/devices/:id/pull-logs**, not a state-changing GET. Old GET explicitly returns HTTP 405; both UI callers updated. Installed older frontends must be rebuilt/upgraded with the backend.
- Settings API now validates input before saving the batch (known number ranges, HH:MM, booleans, enums, weekdays).
- Header device counts initialize from authoritative `GET /api/devices` instead of waiting for a realtime event.
- Added `backend/test/criticalSafetyActions.test.js`, adjusted bridge production safety tests, and added `frontend/test/safetyActions.test.mjs` to the frontend regression suite.
- Added `scripts/verify-safety-release.ps1` for isolated Windows safety tests using a temporary SQLite file and Node 22 (no backend startup, Cloudflare exposure, or physical device commands).

## Phase 3 — CI diagnosis and final read-only enforcement — IN PROGRESS
- GitHub isolated test diagnostics for commit `1939e468d8af` found backend **197 pass / 1 failure** and frontend **43 pass / 2 failures**. All three failures were stale test expectations for features intentionally removed: legacy K40 push, All Dates filter, and Unlink Mapping caption. Test files were updated accordingly.
- Current GitHub CI runs can fail **before runner initialization** (empty step lists, runner name empty). This is an infrastructure/gating failure, not evidence that tests were executed. No green post-remediation CI is yet available.
- Added explicit server-side refusal to remotely connect a device while it is deactivated, matching the local Connect route.

## Phase 4 — follow-up acceptance and remaining hardening — **NOT COMPLETED**

1. Run targeted tests, full backend suite, frontend lint/test/build. GitHub connector edits are **not test execution**; earlier projects had an intermittent backend auth integration startup timeout, so any test failure must be reviewed rather than ignored.
2. Verify the latest **Web build** and rebuild the **Electron Desktop installer**. An older running AMS server or installed `.exe` remains unsafe despite GitHub patches; do not restart it without upgrading.
3. Make a protected backup of the current AMS SQLite DB before any import, cleanup, or restoration attempts. The currently referenced web-demo file is `%LOCALAPPDATA%\AMS-Cloudflare-Demo\ams.db`; installed Desktop AMS uses a separate DB directory. **Do not overwrite either database in an attempt to restore device fingerprints.**
4. Verify physical K40 user roster and original biometric/template backups using the device's authorized admin workflow only. Fingerprint data cannot be restored from an AMS employee row or attendance export; re-enrollment may be necessary if no proper biometric backup exists.
5. **Still needs exact file/hardware evidence:** previous Excel "repair workbook" warning (original `.xlsx` + recovery log), device-data transfer's intentionally recoverable **per-chunk** commits (atomic whole-package behavior requires redesign), and real K40 checkout status `0/1` at 14:08. Do not silently correct/payroll-classify those punches.
6. Desktop-only remote gateway/pairing actions and all create/edit hardware workflows still need controlled end-to-end acceptance with **disposable test identities**; never use an existing employee's fingerprint as test data.

## Do not perform before Phase 3 passes

- Running an out-of-date AMS backend or installer against the production device;
- biometric enroll/delete/clear/reset/overwrite operations;
- bulk imports or historical attendance rewrites in the only copy of the database;
- claiming all buttons are verified simply because endpoints exist.

**Working assumption for every patch:** local AMS employee deletion must NEVER send K40 user deletion; changing mappings must NEVER silently write to K40; raw punch types are evidence, not a value to guess.

### Safe Windows verification command (backend stopped)

```powershell
cd E:\\AMS-cloud-relay-test
git pull --ff-only
powershell -NoProfile -ExecutionPolicy Bypass -File .\\scripts\\verify-safety-release.ps1
```

**Do not rebuild and launch the production Desktop installer or restart the live backend solely because a GitHub commit succeeded.** Confirm this test gate and a protected AMS database backup first. A passing gate is source/test verification, not proof of fingerprint restoration or real-device safety.
