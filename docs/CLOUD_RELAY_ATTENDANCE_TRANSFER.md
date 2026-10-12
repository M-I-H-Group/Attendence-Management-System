# Remote attendance transfer — implementation contract (not yet implemented)

## Purpose

Office AMS Desktop owns the ZKTeco K40 connection; each Desktop retains its **own local SQLite database**. A paired, office-approved remote Desktop must be able to receive attendance events without using a shared DB, opening device port 4370 to the Internet, or allowing remote employee/device modification.

## Current implementation vs. required behavior

- `attendance.pull` invokes the office `syncService.pullLogsFromDevice`, which downloads K40 history and **imports into the office database**. Its response contains sync summaries and a *bounded/truncated* `records` preview (`DEVICE_PULL_RESPONSE_LIMIT`, default 2000); the remote device UI does not import those records into its own SQLite.
- The Cloud Relay caps inbound WebSocket frames at 64 KiB. The office gateway returns `REMOTE_RESULT_TOO_LARGE` for results over 48 KiB. This prevents oversized transport failure but does not transmit a large dataset.
- An additional, deliberately designed export/import protocol is required; changing the current pull command to silently copy or import records is unsafe.

## Recommended architecture

1. **Acquire once on the office PC.** The existing exclusive K40 pull imports to the office database and produces an immutable snapshot/watermark. A subsequent page request must **not** trigger another K40 download.
2. **Page from that snapshot**, using an opaque cursor bound to gateway, client, device, snapshot ID, expiration and page index. Each page should be bounded both by record count and serialized byte size (well below the 64 KiB frame limit). Never return an unbounded `users.list` or attendance result.
3. **End-to-end integrity and authorization.** All export requests use the existing signed, replay-resistant envelopes. Bind each page's hash and sequence to the export session. Check paired-client authorization for every page; deny immediately after revocation.
4. **Separate remote staging/import.** The remote Desktop stores pages into a local staging area, validates device/snapshot/sequence/hash, and imports through local service/transaction boundaries after explicit user confirmation. Never copy the complete office SQLite database.
5. **Deduplicate deterministically.** Use an immutable source key derived from the office gateway identity, device identity and source event ID/timestamp; build a locally unique ingestion key, with stable employee mapping. Re-fetching or retrying pages must not create duplicate punches or overwrite manually corrected attendance.
6. **Privacy and data minimization.** Export only allowed attendance event fields. Avoid device passwords, card IDs, staff contact details and credentials. Keep an audit record of who exported which time window and snapshot.
7. **Recovery and limits.** Expired snapshots fail closed; reconnect resumes only with the still-authorized cursor. Cap concurrent exports, page count, total snapshot bytes and lifetime. Delete expired staging data. Provide progress and an explicit `records_truncated` / remaining count.
8. **Acceptance tests.** Two different local SQLite databases; 10,000+ records; deterministic page ordering; retries/duplicates; simulated network drop; tampered page/hash; expiry and revocation midway; mismatched employee IDs; simultaneous office auto-sync; verify no lost, changed, or double-imported attendance. Perform a controlled real K40 test only after automated gates pass.

## Security/release gate

Do **not** enable a public Cloudflare Tunnel on the basis of this document or existing read-only tests. This is an architecture contract, **not an implemented transfer feature**. The current remote UI must accurately say when a command imports into the office DB only. Use the supported Node 22 runtime for release verification.
