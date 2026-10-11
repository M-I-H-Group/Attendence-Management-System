# Task Plan: AMS Remote Gateway Phased Delivery

## Goal
Deliver a verified Windows Desktop application with secure remote-K40 capability implemented, while deferring public relay hosting and real cross-network rollout.

## Next Step
Build/install Desktop 0.3.5 on the receiving PC, choose the same real transfer file, import selected users, then use **View imported records** to verify the package date range.

## Current Phase
Phase 4 - Real environment verification

## Phases

### Phase 1: Remote command reliability
- [x] Trace Office Gateway -> relay -> remote Desktop command flow
- [x] Identify timeout and unknown-outcome risks
- [x] Add regression tests for long-running remote commands
- [x] Implement action-specific command deadlines consistently across relay and client
- [x] Run focused Desktop/relay checks
- **Status:** complete

### Phase 2: Remote workflow completeness and UX
- [x] Validate every exposed remote action and error state
- [x] Add progress/operation state where long device work needs it
- [x] Decide and implement the intended remote user-management surface
- **Status:** complete

### Phase 3: Reproducibility and automated gates
- [x] Commit verified Desktop and relay lockfiles
- [x] Add Desktop, relay, and Bridge checks to CI
- [x] Add one documented full-software verification command
- **Status:** complete

### Phase 4: Desktop end-to-end validation
- [x] Exercise two independent Desktop identities through a real local relay
- [x] Verify pairing, gateway discovery, progress/result routing, and revocation
- [x] Verify isolated Electron Desktop startup without using the real AMS database
- [ ] Visually inspect the remote-access UI in a native-window-capable session
- [x] Move device-user details from the page bottom into an accessible modal shared by web/Desktop
- [x] Document the remaining physical K40 verification boundary
- **Status:** in_progress

### Phase 5: Windows release
- [x] Run the complete release gate on supported Node 22
- [x] Build and inspect the Windows installer
- [ ] Perform install/update/uninstall smoke tests
- [x] Produce the final EXE only after prior phases pass
- **Status:** in_progress

### Phase 6: GUI private relay test workflow
- [x] Trace Desktop packaging, relay lifecycle, and Remote Access UI boundaries
- [x] Add a narrow main-process service for bundled relay and Tailscale Serve lifecycle/status
- [x] Add user-friendly Office PC controls, diagnostics, and actionable error states
- [x] Add regression tests and update packaging/runtime documentation
- [x] Run focused checks, full verification, and rebuild the installer if all gates pass
- **Status:** complete

### Phase 7: Offline device-data transfer
- [x] Confirm which K40 datasets the current connector can read safely
- [x] Define a versioned, bounded export package and validation contract
- [x] Add office-PC export and receiving-PC preview/import flows
- [x] Reuse raw-event staging so repeated imports do not duplicate attendance
- [x] Add regression tests, UI states, and operator documentation
- [x] Run the complete Desktop verification gate on supported Node 22
- **Status:** complete (physical K40 transfer remains an environment smoke test)

### Phase 8: Offline import diagnosis and user selection
- [x] Trace package preview/import through employee mapping, raw-event staging, final attendance, and Records queries
- [x] Reproduce why a successful real import can show no new Records
- [x] Add selectable device-user import plus an Import all path using existing device-user UI conventions
- [x] Make import outcomes and required follow-up actions explicit in the UI
- [x] Add regression coverage and run relevant backend/frontend/Desktop checks
- **Status:** complete (real package re-import remains an environment smoke test)

### Deferred: Public remote rollout
- [ ] Deploy relay behind public WSS with persistent state
- [ ] Test two installed Desktop applications on separate internet connections
- [ ] Verify real K40 Pull Logs, recovery, and revocation across networks
- **Status:** deferred at user request

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Keep the EXE in Phase 5 | The user explicitly wants packaging at the end. |
| Preserve the office database boundary | Remote Pull Logs must execute and persist on the office Gateway; the relay must not become an attendance database. |
| Use action-specific deadlines | Short commands should fail quickly while K40 pulls need the documented multi-minute budget. |
| Defer public hosting | The current priority is the Desktop application; localhost end-to-end coverage will validate the software path without choosing infrastructure. |
| Make the Tailscale test path GUI-managed | The office user should not need Node.js, repository files, or PowerShell; the app may invoke an installed Tailscale client through a narrow fixed command surface. |
| Hide local K40 controls in remote-PC mode | A remote PC cannot reach an office `192.168.x.x` address directly; exposing those controls caused misleading failures instead of using the paired Gateway. |
| Add offline transfer without copying the whole AMS database | A portable device-data package can remove the live-connection dependency while preserving each installation's users, authentication, settings, and historical data. |

## Errors Encountered
| Error | Resolution |
|-------|------------|
| Current host runs Node 24.19.0 while the repository supports Node 22 only | Locate a supported Node 22 runtime before claiming full verification; focused checks may be informative but must be labeled if run under Node 24. |
| One repository search command contained an invalid quoted regex | Re-ran the inventory with fixed-string searches; no source change was involved. |
| The first installer attempt added the repository root as a local Desktop dependency and began embedding the checkout | Stopped the invalid build before distribution; switch release refreshes to deterministic `npm ci` and reject `file:`/`link:` Desktop dependencies before packaging. |
| A repo-local Electron development process locked `dxcompiler.dll` during clean install | Stopped only that development process tree and retried `npm ci` successfully. |
| Windows PowerShell did not expose `Get-FileHash` after the clean installer compiled | Use a cross-version .NET SHA-256 helper and rerun packaging so the final EXE and manifest are generated together. |
| A paired remote Desktop still exposed its local device workspace and attempted the office K40 LAN address directly | Detect remote-PC mode from the persisted Gateway configuration and show only Gateway-routed office devices. |
| `zkteco-js` can reject a failed socket connection without an Error message | Normalize device-library failures to a concrete, actionable error before returning them to the UI. |
