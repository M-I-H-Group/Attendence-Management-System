# Remote attendance transfer — experimental implementation and release gates

## Goal

The office AMS Desktop controls the ZKTeco K40, while each Desktop maintains its **own independent SQLite database**. An office-approved remote computer may download a bounded snapshot of already-imported attendance events and explicitly import locally matched records. Neither PC copies the other PC's complete database.

## Implemented on `feature/ams-cloud-relay` (local tests pending)

1. **Office snapshot** — `attendance.export.open` reads previously imported/duplicate raw K40 events joined with confirmed office attendance and employee codes. It does **not** operate the K40 or repeat `attendance.pull`. Up to 10,000 rows and 8 MiB per immutable in-memory snapshot, 30-minute TTL, four sessions globally and one per client.
2. **Bounded pages** — `attendance.export.page` returns at most 25 events / 24 KiB of event JSON; every request is independently authorized by the relay. Session ID is bound to the paired client and device. `attendance.export.close` expires the office snapshot.
3. **Integrity checks** — remote Desktop checks per-page hashes, page order/count, snapshot hash, event identifiers and unique source event keys before staging. Hashes detect accidental corruption; **they are not cryptographic proof of the office origin against a malicious/compromised relay**, because returned results do not yet have end-to-end gateway signatures.
4. **Independent SQLite staging** — after the complete snapshot verifies, remote Desktop atomically inserts an immutable ordered copy into `remote_attendance_staging` and `remote_attendance_transfers`. No attendance report rows change simply by receiving.
5. **Explicit local import** — user confirms on the remote PC. Records map by exact, active local `employees.employee_id` code, **not by office numeric employee IDs**. The importer checks existing attendance records and a persistent `remote_attendance_import_ledger` keyed by office gateway and event identity; it inserts only new records into local `attendance_records`. Unmatched employee codes remain staged, and reattempting an import is idempotent for ledgered events.
6. **UI** — `Pull to Office` updates only the office DB; `Receive records` stages an office snapshot locally; `Confirm local import` performs the separate insertion. UI distinguishes each effect.

## Known limitations / still required

- **Not production ready.** Automated gates for this new code, supported Node 22, real K40 and two actual Windows/Linux desktops have not been passed.
- The export is limited to events already imported into the office DB. First use still requires an office `Pull to Office` or an already functioning office auto-sync. Snapshot export does not fetch new punches from K40.
- Maximum 10,000 office event rows per snapshot. Larger histories fail explicitly, without silently truncating; pagination/cursor segmentation across larger histories remains future work.
- Receiving currently starts from the beginning after a network interruption; there is no persisted page-resume cursor. Completed, verified staged transfers can be rediscovered after an app restart while the office connection remains authorized. Unconfirmed staged transfers are deleted when that office revokes access during a live client connection.
- Employee-code collision across unrelated office/remote organizations could map an event to the wrong person. Before real use, require explicit organization binding or reviewed employee mapping; exact code matching by itself does not establish personnel identity.
- Exact duplicate detection does not yet implement the full local K40 near-duplicate/timezone policy. Confirm timezone consistency and align with the existing `syncService` duplicate-punch rules.
- Raw/source record counts and unmatched rows need careful audit and cleanup/retention policy. The staging/ledger tables are created only when the transfer feature is used.
- A malicious relay or manipulated remote Electron renderer may bypass client-side integrity/confirmation UI; additional end-to-end gateway-signed export manifests and stronger local session authorization/UI hardening remain required. Confirmation currently checks the live approved office gateway and requires an explicit IPC confirmation flag; these checks do not replace an authenticated local application user permission policy.
- In-flight commands are aborted on gateway revocation. On reconnect, the remote client **fails closed until a fresh complete authorization list arrives**, then reconciles local SQLite and atomically deletes unconfirmed staging for offices absent from that list, even after process restart. Offline-revocation test coverage was added but is **pending verification**. Remaining risks include revoked-then-reapproved authorization generations, interruptions mid-export, malicious relay/origin authenticity, expiry, concurrency, physical K40 arbitration and persistent durability.

## Required acceptance

Verify with **two separate SQLite databases** and office/remote installation identities: 10,000 events, multiple pages, missing employees, duplicate and near-duplicate punches, employee ID conflicts, rollback, malformed pages, timeout, network interruption, revocation, desktop restart, repeated import, different employee code mappings and a controlled real K40 cross-network test. Confirm office and remote database counts independently before any release.

**Do not enable a public Cloudflare Tunnel, weaken the feature flag, or merge into `master` until security and acceptance gates pass.**
