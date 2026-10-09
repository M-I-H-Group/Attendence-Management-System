# Task Plan: AMS Remote Gateway Phased Delivery

## Goal
Deliver secure, reliable remote K40 access between Desktop installations on different networks, with packaging deferred until the final phase.

## Next Step
Select/provide a public host and TLS hostname with long-lived WebSocket support and persistent storage, deploy the hardened relay, then test two Desktop installations on separate internet connections with the office K40.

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

### Phase 4: Real environment verification
- [ ] Deploy relay behind public WSS with persistent state
- [ ] Test two Desktop installations on separate internet connections
- [ ] Verify real K40 connect, Pull Logs, recovery, revocation, and failure states
- **Status:** in_progress

### Phase 5: Windows release
- [ ] Run the complete release gate on supported Node 22
- [ ] Build and inspect the Windows installer
- [ ] Perform install/update/uninstall smoke tests
- [ ] Produce the final EXE only after prior phases pass
- **Status:** pending

## Decisions Made
| Decision | Rationale |
|----------|-----------|
| Keep the EXE in Phase 5 | The user explicitly wants packaging at the end. |
| Preserve the office database boundary | Remote Pull Logs must execute and persist on the office Gateway; the relay must not become an attendance database. |
| Use action-specific deadlines | Short commands should fail quickly while K40 pulls need the documented multi-minute budget. |

## Errors Encountered
| Error | Resolution |
|-------|------------|
| Current host runs Node 24.19.0 while the repository supports Node 22 only | Locate a supported Node 22 runtime before claiming full verification; focused checks may be informative but must be labeled if run under Node 24. |
