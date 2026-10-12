# Attendance Management System

MIH Group Pvt Ltd attendance management platform with employee management, attendance records, reports, AD/BS date support, Socket.IO updates, and ZKTeco biometric-device integration.

## Stack

### Backend

- Node.js / CommonJS
- Express 4
- Socket.IO
- sql.js / SQLite file persistence
- ZKTeco integration through `zkteco-js`
- ExcelJS exports

### Frontend

- React 19
- Vite
- Tailwind CSS 4
- Motion for React
- Axios
- Socket.IO client
- Recharts

## One codebase: Windows, Ubuntu and Web

All platforms use this repository's attendance logic, UI and schema. `master` remains the stable target; the draft unified integration branch is `feature/ams-unified-platform`.

| Platform | Build command | Host |
|---|---|---|
| Windows desktop `.exe` | `npm run release:desktop` | Windows + PowerShell |
| Ubuntu `.deb` / `.AppImage` | `npm run release:linux` | Ubuntu x86_64 |
| Web bundle | `npm run release:web` | Windows + PowerShell packaging script |

One codebase **does not mean one shared database**: installed Desktop apps keep local SQLite data. Neither Git branch maintenance nor building installers migrates office attendance data. Ubuntu support and Phase 16 transfer acceptance are still unverified for production.

See [`docs/UNIFIED_BRANCH_STRATEGY.md`](docs/UNIFIED_BRANCH_STRATEGY.md) and [`docs/UBUNTU_DESKTOP.md`](docs/UBUNTU_DESKTOP.md).

## Development

### Runtime requirement

Use Node.js 22.12.0 or newer on the Node 22 line. Node 23+ is not part of the supported runtime contract for this release.

```powershell
node --version
# expected: v22.12.0 or another v22.x >= 22.12.0
```

The repository also pins `.nvmrc` to `22.12.0`, and CI uses the same version.

Install all packages from the repository root:

```powershell
cd E:\AMS
npm run install:all
```

Run backend and frontend together:

```powershell
npm run dev
```

Defaults:

- frontend: `http://localhost:5174`
- backend: `http://localhost:5001`
- health: `http://localhost:5001/api/health`

## Biometric devices

The Devices screen separates:

1. **Test Connection** — non-destructive IP/port + ZKTeco handshake
2. **Connect** — establishes managed device connectivity
3. **Overview** — reads live device metadata
4. **Users & Mappings** — reads physical user ID, UID, name, privilege, card number and AMS mapping state
5. **Attendance logs** — existing attendance import/sync workflow

Device-user management supports:

- create and verify a physical user
- edit user ID/name/privilege/card and verify read-back
- delete only from the physical device while preserving AMS employee/history by default
- link/unlink an existing AMS employee
- import one physical user as an AMS employee
- reconcile mapped, device-only, AMS-only and name-mismatch records
- realtime browser refresh through Socket.IO

Device passwords are not returned to the browser.

## Device transport modes

### Direct

Default for an AMS backend that can reach the device on the office Wi-Fi/network:

```env
DEVICE_TRANSPORT=direct
```

### Office bridge

Use when the backend is hosted remotely, including cPanel:

```env
DEVICE_TRANSPORT=bridge
BRIDGE_TOKEN=<long-random-secret>
```

Run the outbound bridge from a Windows computer that can reach the ZKTeco terminal:

```powershell
cd E:\AMS\backend
$env:BRIDGE_ENV_FILE=".env.bridge"
npm run bridge
```

See [docs/DEPLOYMENT_CPANEL.md](docs/DEPLOYMENT_CPANEL.md) for the complete cPanel and bridge runbook.

Do **not** expose biometric port 4370 directly to the public internet.

## Desktop remote device access (experimental)

AMS Desktop keeps an independent local SQLite database on each computer. The office PC can run a relay bound to `127.0.0.1:8787`. A separately configured named Cloudflare Tunnel may forward a stable HTTPS/WSS hostname to this relay. Remote PCs use the `wss://` address and an eight-digit pairing code.

This feature is NOT production-ready. It is disabled by default and requires `AMS_ENABLE_EXPERIMENTAL_CLOUD_RELAY=1` for isolated development only. Do not publish the relay before the security review. AMS does not install or manage Cloudflare Tunnel automatically. The office PC must remain online.

On this experimental branch, a remote AMS Desktop can request a bounded, read-only office attendance snapshot with **Receive records**, verify and stage it in its **own SQLite database**, then review each office-to-local employee identity and explicitly confirm import; matching employee codes alone are never enough for automatic import. **Before receiving records, a remote user must independently compare the office's Ed25519 fingerprint shown under Settings → Device Integration → Remote Access, then pin it on the remote Devices screen.** Attendance-export success responses are verified against the pinned office signature. New transfers also require the office-signed IANA timezone to match the receiving Desktop's configured AMS timezone; previous staging with no signed timezone must be re-received. Historical K40 timezone provenance still needs hardware validation. **Pull to Office** affects the office database only. The snapshot uses 25-record pages and rejects histories over 10,000 events rather than truncating; larger exports, employee identity reconciliation, signed export manifests, interrupted-transfer resume and real K40 acceptance are pending. See [`docs/CLOUD_RELAY_ATTENDANCE_TRANSFER.md`](docs/CLOUD_RELAY_ATTENDANCE_TRANSFER.md).

## Excel-only attendance exports — experimental feature branch

Attendance, Punch Details, Monthly Summary and Formatted Attendance Table now offer **Excel (.xlsx)** export only. Punch Details allows export while **All dates** is selected; the backend uses actual stored attendance bounds and rejects overly large ranges instead of returning truncated data. The download verifies XLSX ZIP bytes before saving, waits before releasing the temporary URL (important for Firefox), and displays server errors instead of downloading JSON as a corrupted workbook. See [Excel export repair and testing](docs/EXCEL_EXPORT_FIX.md). These changes still require local tests and a real Excel open check.

## K40 roster management — experimental feature branch

On the connected office Desktop, **Devices → Device Users → Bulk import to AMS** previews terminal users, lets you select eligible people, and adds only local AMS employees and device mappings. Existing or conflicting users are skipped; device logs and attendance history are not touched. The device-user editor supports name, user ID, privilege, card, and an optional write-only PIN. Password inputs provide a show/hide eye icon. Physical K40 user deletion in that workspace has been disabled.

For what remains planned (hardware capabilities, historical transfer limits, Node22 packaging and real pilot), see [IoT device feature phases](docs/IOT_DEVICE_FEATURE_PHASES.md). The latest feature changes still require backend tests and frontend lint/build; Node22 release testing is deferred, not waived.

## Hosted Windows-to-Windows remote K40 access (staging)

The AMS relay now has a dedicated Railway-ready single-instance Docker deployment (`relay/Dockerfile`, `railway.json`). Hosted startup requires a real persistent volume and an explicitly preapproved office Ed25519 **public** identity; random internet clients cannot provision the office Gateway, and unauthorised client identities are not saved before office approval.

On the office Windows Desktop select **Devices → Remote Access → Share this office PC → Hosted relay**, copy the public provisioning settings to the MIH Group-owned host, and configure its `wss://` address. Remote Windows PCs use the same address and still require office pairing and identity review. No Cloudflare tunnel or public K40 port on the office network is required.

**Code prepared, not deployed:** the connected Railway account currently has no MIH Group team workspace/service. See [Windows hosted relay deployment](docs/HOSTED_RELAY_WINDOWS.md) for required company ownership, secure variables, and two-PC acceptance. User-deferred items are audit logs, 10,000+ event transfers and Linux packaging.

## Experimental cloud relay pilot verification

For the cloud relay Desktop feature, after installing dependencies using the package lockfiles, use **Node.js >=22.12.0, <23** and run:

```powershell
node -v
npm run verify:cloud-relay:pilot
```

This runs relay, Desktop and backend tests, frontend lint/build, and validates staged Desktop runtime integrity. For real installers, separately run `npm run release:desktop` on Windows or `npm run release:linux` on Ubuntu x64. No public tunnel or remote WSS service is launched by the preflight command.

A real two-computer, two-network K40 pilot remains mandatory before deployment: [cloud relay pilot acceptance](docs/CLOUD_RELAY_PILOT_ACCEPTANCE.md). Do not merge this experimental branch into `master` or expose a public Cloudflare hostname just because software checks are green.

## Verification

Backend:

```powershell
cd E:\AMS\backend
npm ci
npm test
```

Frontend:

```powershell
cd E:\AMS\frontend
npm ci
npm run lint
npm run build
```

Full software verification after dependencies are installed:

```powershell
cd E:\AMS
npm run verify:all
```

This runs the backend tests, frontend lint/build, Desktop checks/tests, relay
checks/tests, and the Bridge syntax/bundle check. It does not build an installer
or replace the real two-network/K40 smoke test.

CI runs the same five component gates on master, feature, fix, security, and UX
branches, on pull requests to master, and through manual workflow dispatch.

## Authentication and security baseline

The normal AMS HTTP API and browser Socket.IO interface require an authenticated server-side session.

Authentication uses:

- `scrypt` password hashing through Node.js crypto
- a random opaque session token in an `HttpOnly`, `SameSite=Lax` cookie
- only a SHA-256 hash of the session token stored in SQLite
- `Secure` cookies automatically in production
- login throttling
- configured-origin checks for mutating browser requests
- authenticated Socket.IO handshakes
- baseline security headers
- the existing `BRIDGE_TOKEN` for the separate office bridge channel

This project intentionally does not implement RBAC. Every authenticated AMS user has the same application access.

### First authenticated startup

Before starting a database that does not yet contain an authentication user, set a strong password in `backend/.env`:

```env
AUTH_ADMIN_USERNAME=admin
AUTH_ADMIN_PASSWORD=<unique-password-with-at-least-8-characters>
```

The bootstrap values create the first user only. They do not overwrite an existing user's password on later startups.

After the first successful authenticated startup, remove `AUTH_ADMIN_PASSWORD` from the persistent environment/configuration; the password hash is already stored in the AMS database.

### Reset the authentication password

Stop the backend before running this emergency reset. The project uses an in-memory `sql.js` database image, so two Node processes must not write `ams.db` at the same time.

From PowerShell:

```powershell
cd E:\AMS\backend
$env:AUTH_RESET_USERNAME="admin"
$env:AUTH_RESET_PASSWORD="<new-strong-password>"
npm run auth:reset-password
Remove-Item Env:AUTH_RESET_PASSWORD
Remove-Item Env:AUTH_RESET_USERNAME
```

Resetting the password revokes existing browser sessions.

For production, use HTTPS, configure `FRONTEND_URL` to the real AMS origin, and keep the browser frontend and API on the intended trusted origin.

## Repository safety

Runtime database files should not be committed. Treat `backend/data` and `*.db` files as private operational data.

The application code and Git history are the final source of truth. See `docs/PROJECT_STATE.md` when present for the latest audited architecture notes.
