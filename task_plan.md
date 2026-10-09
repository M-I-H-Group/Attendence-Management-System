# Task Plan: AMS Remote Gateway Phased Delivery

## Goal
Deliver a verified Windows Desktop application with secure remote-K40 capability implemented, while deferring public relay hosting and real cross-network rollout.

## Next Step
Replace the inline device-user detail strip with a shared modal for web/Desktop, verify the UI build, then run the supported Node 22 release gate and package the Windows installer.

## Current Phase
Phase 4 - Desktop end-to-end validation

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
- [ ] Build and inspect the Windows installer
- [ ] Perform install/update/uninstall smoke tests
- [ ] Produce the final EXE only after prior phases pass
- **Status:** pending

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

## Errors Encountered
| Error | Resolution |
|-------|------------|
| Current host runs Node 24.19.0 while the repository supports Node 22 only | Locate a supported Node 22 runtime before claiming full verification; focused checks may be informative but must be labeled if run under Node 24. |
| One repository search command contained an invalid quoted regex | Re-ran the inventory with fixed-string searches; no source change was involved. |
| The first installer attempt added the repository root as a local Desktop dependency and began embedding the checkout | Stopped the invalid build before distribution; switch release refreshes to deterministic `npm ci` and reject `file:`/`link:` Desktop dependencies before packaging. |
| A repo-local Electron development process locked `dxcompiler.dll` during clean install | Stopped only that development process tree and retried `npm ci` successfully. |
| Windows PowerShell did not expose `Get-FileHash` after the clean installer compiled | Use a cross-version .NET SHA-256 helper and rerun packaging so the final EXE and manifest are generated together. |
