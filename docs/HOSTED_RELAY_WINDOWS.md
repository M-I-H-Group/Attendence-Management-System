# AMS hosted relay — Windows-only rollout

**Status: Hosted relay code and container setup are implemented on `feature/ams-cloud-relay`; not deployed or verified with actual K40 hardware.** Linux Desktop packaging, audit logs and >10,000 record transfers are **deferred**, not prerequisites to development. No public URL has been activated.

## Architecture

```text
K40 terminal (private LAN port 4370)
   ↕
Office Windows AMS Desktop (owns independent SQLite database and private Ed25519 key)
   ↕ outbound WSS
Hosted relay (Railway, TLS endpoint; stores only approved PUBLIC identities and grants)
   ↕ outbound WSS
Remote Windows AMS Desktop (separate SQLite DB; manual employee review before importing)
```

The relay **never** receives K40 network access, fingerprint templates, attendance DB files, private keys, or SQL credentials. **Important:** it *does forward* attendance-event payloads in memory, so the hosting provider can potentially observe those payloads. WSS protects network transport; Ed25519 signatures authenticate office messages, but this design does **not** provide end-to-end encryption against the host itself. Use a trusted, MIH Group-controlled hosting account and review data-processing/privacy requirements before live use.

## Hosted setup (Railway team project)

1. Use the **MIH Group team workspace** for the company service. Do not silently deploy organization data into a personal workspace.
2. Create a Railway service connected to `M-I-H-Group/Attendence-Management-System` on the `feature/ams-cloud-relay` branch for staging. Select repository-root build context and `relay/Dockerfile` (already configured in `railway.json`). Disable automatic production promotion.
3. Attach a **persistent volume** to this service at `/data`. Keep a **single replica**; one file store is not shared across multiple replicas. Railway provides `RAILWAY_VOLUME_MOUNT_PATH`; hosted startup rejects a missing/mismatched mount.
4. On the actual office Windows Desktop, open **Devices → Remote Access → Share this office PC → Hosted relay**. Click **Copy office public provisioning values**. These contain *only* the office installation ID and base64-encoded SPKI public key; never export `gateway-identity.json` or its encrypted private key. Copy the two values into Railway variables and independently compare the fingerprint on office PC when authorizing remote import.
5. Set the hosted service variables:
   - `AMS_RELAY_MODE=hosted`
   - `HOST=0.0.0.0`
   - `AMS_RELAY_DATA_DIR=/data`
   - `AMS_RELAY_GATEWAY_ID=<copied office PUBLIC installation ID>`
   - `AMS_RELAY_GATEWAY_PUBLIC_KEY_B64=<copied office PUBLIC SPKI PEM in base64>`
   - `PORT` (Railway normally supplies it; if not, configure the Railway service port explicitly)
6. Complete a staging deployment using the correct company's authorized Railway account and validate `GET https://<host>/health`. **This endpoint alone proves process availability, not authorization, signed attendance, or physical K40 connectivity.**
7. When staging authorization and real-device checks pass, authorize the WSS service domain. TLS is terminated by Railway: desktop URL becomes `wss://<host>`, never `ws://<internet-host>`. No public raw TCP proxy and no K40 4370 port-forwarding.

## On the office Windows Desktop

- Under **Hosted relay**, paste the assigned `wss://` address and choose **Connect this office to hosted relay**. This updates `gateway_enabled=true`, `relay_url=wss://...`, and `cloud_relay_enabled=false`; no local loopback relay or Cloudflare tunnel is required.
- Once **Office connected**, create an 8-digit pairing invitation. The pairing code expires. Review each pending remote computer before granting access.
- Give the same WSS address to the remote operator. On the remote Windows PC choose **Connect to the office PC**, paste the address, and enter the code. Confirm the office identity fingerprint **independently from the office PC** before receiving attendance.
- **Pull to Office** writes only to the office attendance DB; **Receive records** is staging-only on the remote PC; local import requires a signed-in user, per-employee identity approval and native confirmation.
- To stop new connections from office use **Disconnect hosted sharing**, but separately **revoke previously approved clients** before retiring the hosted relay; disconnecting does not erase host-side authorizations.

## Fail-closed safeguards

- Publicly hosted mode refuses startup without a real persistent volume and a preapproved Ed25519 public identity. Local mode cannot expose a public listener via `HOST=0.0.0.0`.
- Another installation cannot replace the pinned office key. Damaged store files cause startup failure rather than authorizations reset.
- Unapproved remote clients are not persisted to durable storage before office confirmation. Relay WebSocket payload, concurrent sockets, handshake time and pairing attempts are bounded.
- The relay serves only `/health` over HTTP. WebSocket messages require signed installation identities; remote device commands are action-allowlisted.
- Back up `/data/relay-store.json` securely and test restoration. Never wipe it automatically on startup failures.
- Version limitations: 10,000 records/8 MiB snapshot cap, no cross-session page resume, no independently attested historical K40 timezone data, and no organization-level role administration.

## Development verification (no Linux, no Node switching)

In Windows PowerShell from `E:\AMS-cloud-relay-test`:

```powershell
git switch feature/ams-cloud-relay
git pull --ff-only
npm --prefix relay ci
npm --prefix relay run check
npm --prefix desktop run check
npm --prefix frontend run test:records
npm --prefix frontend run lint
npm --prefix frontend run build
```

Passing these checks on Node 24 is useful for development, but does not replace the supported Node 22 **Windows** installer build or actual remote WSS/K40 acceptance. Linux is excluded from the current release target.

## Windows staging build without installing Node 22 locally

The feature branch now includes `.github/workflows/ams-windows-staging.yml`. Pushes changing Desktop, frontend, backend, relay or shared code automatically start a **Windows 2022 / Node 22** staging job. It runs the full remote software check, builds the NSIS setup executable, validates its SHA-256 manifest and retains the installer as a GitHub Actions artifact for seven days. It **does not** create a GitHub Release, deploy to Railway, or contact production K40 hardware.

To find the result: open GitHub repository → **Actions** → **AMS Windows Desktop Staging** → latest run → **Artifacts**. A workflow artifact is not a signed installer and may be accessible to users who have repository artifact access. Confirm the run's SHA and perform Windows SmartScreen/manual installer verification before distribution.

For a shorter development gate using your existing Node 24 installation:

```powershell
cd E:\AMS-cloud-relay-test
git pull --ff-only
npm run verify:hosted:windows
```

The quick check includes relay, Desktop, frontend attendance/hosted UI regression tests, lint and frontend build; it is not a release certification.

The office Desktop no longer connects both its Gateway and remote client with the same installation identity. WSS configuration, pairing, client listing and revocation are restricted to signed-in trusted Desktop renderer sessions. Hosted relay store writes use owner-only permissions and the runtime-mounted Railway volume is prepared by a short-lived root entrypoint before launching Node as an unprivileged user.

**Production blockers remain:** deployment must be MIH Group-owned; the relay needs the office public provisioning ID and key; real Railway WSS and separate-network Windows/K40 verification must pass. No live company service was created in the connected personal Railway account.
