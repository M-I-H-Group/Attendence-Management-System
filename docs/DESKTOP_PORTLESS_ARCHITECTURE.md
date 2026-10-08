# AMS Portless Desktop Architecture

## Direction

AMS will remain one codebase with separate runtime targets:

- Web: React + Express over HTTPS
- Desktop: React + Electron IPC, no localhost HTTP server
- Bridge: lightweight standalone gateway when Desktop is not installed

The Desktop edition keeps its database local. Remote K40 access uses a separate gateway/relay channel and does not make the local AMS database remote.

## Desktop runtime

```text
AMS Desktop.exe
  |
  +-- ams://app React UI
  |
  +-- secure preload IPC
  |
  +-- shared AMS services/repositories
  |
  +-- local ams.db
  |
  +-- direct K40 driver
  |
  +-- built-in Gateway Agent (later phase)
```

The Electron renderer has:
- `contextIsolation: true`
- `nodeIntegration: false`
- `sandbox: true`

The renderer does not receive direct filesystem, database, Node, or device access.

## Web compatibility

The frontend continues importing the existing `services/api.js`.

- Browser/Web runtime: Axios calls `/api` exactly as before.
- Desktop runtime: the Axios adapter forwards the same request shape through Electron IPC.

This keeps page components shared and allows APIs to move from Express controllers to shared services incrementally without duplicating the UI.

## Phase plan

### Phase 1 — Portless foundation

Status: implemented; pending/covered by local Desktop verification on `feature/desktop-portless-foundation`.

Current scope:
- custom `ams://app` protocol serves the production React build
- no localhost backend/server is started
- existing local AMS database is used during development
- shared database migration function is used by Web and Desktop
- Desktop uses the same local auth user/password records
- Desktop IPC implements login/session plus Dashboard read APIs
- Socket.IO is intentionally disabled in Desktop Phase 1; realtime events move to IPC later
- Web remains on the existing HTTP/Socket.IO path

Supported Desktop API calls in Phase 1:
- `POST /auth/login`
- `GET /auth/me`
- `POST /auth/logout`
- `GET /health`
- `GET /attendance/stats`
- `GET /attendance/summary`
- `GET /attendance`
- `GET /settings`
- `GET /devices`

Unsupported Desktop endpoints return `DESKTOP_API_NOT_IMPLEMENTED` rather than silently falling back to HTTP.

Commands:

```powershell
npm run desktop:install
npm run verify:desktop
npm run desktop:dev
```

### Phase 2 — Core desktop API coverage

Status: implemented; pending local verification.

The current Desktop IPC adapter now covers every API call used by the routed AMS pages:

- Departments: list/create/update/delete
- Employees: list/create/update/archive/get/push-to-device
- Records: raw list, daily summary/stats, formatted attendance, slot mapping, manual punch, edits/deletes, bulk mark/delete, day status, punctuality
- Holidays: list/create/update/delete
- Leaves: attendance-driven leave list and sandwich details
- Reports: monthly summary plus Attendance/Formatted/Monthly Excel and CSV exports
- Settings: read/write
- Devices: list/create/update/delete, bridge status, test, connect/disconnect, status/info, pull/sync logs, auto-sync controls

Report/download buffers are transported as bytes through IPC; no localhost download endpoint is introduced.

No Web endpoint was removed or changed to Desktop-only behavior.

Remaining Desktop-specific limitation after Phase 2:
- Socket.IO is still intentionally disabled in Desktop. Live attendance/device events will move to IPC event subscriptions in Phase 4.
- automatic device reconnect on Desktop startup is deferred to Phase 4; explicit Connect/Test/Pull actions are available now.

### Phase 3 — Desktop local data packaging

Status: implemented; pending local installer verification.

Implemented:
- packaged database path: `%APPDATA%\MIH Group\AMS\data\ams.db`
- rotating backups under `%APPDATA%\MIH Group\AMS\backups`
- forced pre-migration backup when the Desktop app version changes
- crash-recovery behavior remains provided by the shared sql.js database layer
- fresh-install administrator setup in the existing login UI
- optional first-run import of an existing AMS `.db` file
- database import is queued and applied only before the database is opened
- Electron Builder NSIS x64 installer
- application runtime staging includes backend source + built React frontend, but no database or `.env`
- installer/uninstaller does not delete AppData
- release output copied to `Documents\AMS-Releases` with SHA-256 manifest

Commands:

```powershell
npm run desktop:install
npm run verify:desktop
npm run desktop:dev
npm run release:desktop
```

The installed application is still portless: React is loaded through `ams://app` and application calls use Electron IPC rather than a localhost Express listener.

### Phase 4 — Direct device + realtime IPC

- direct K40 connection from Desktop
- device lifecycle and log pull through shared device services
- replace Socket.IO usage in Desktop with narrow IPC event subscriptions

### Phase 5 — Built-in Gateway Agent

Reuse the existing Bridge runtime protocol behind the Desktop process first, then evolve machine authentication.

The office PC opens an outbound encrypted WSS connection. No public port 4370, router forwarding or general LAN access is exposed.

### Phase 6 — Cryptographic gateway identity

Target:
- per-installation asymmetric key pair
- private key protected by Windows credential storage
- public key registered with relay
- temporary pairing codes for authorized remote clients
- command IDs, timestamps, expiry and replay protection
- explicit remote command allowlist

User login/password hashes are never used as gateway credentials.

### Phase 7 — Relay service

Small provider-independent WSS service:
- gateway registry/presence
- authenticated command routing
- request/response correlation
- no AMS attendance database
- no arbitrary network proxying

### Phase 8 — Remote K40 client

Authorized remote Desktop/Web client can address an online gateway and invoke approved K40 commands through the office Desktop.

### Phase 9 — Release targets

Target commands:

```powershell
npm run release:desktop
npm run release:web
npm run release:bridge
```

The Web package remains independent of whichever hosting provider is selected.

## Safety rules

- Existing Web behavior is preserved during migration.
- Never expose K40 port 4370 publicly.
- Never expose arbitrary Node/OS execution over IPC or relay.
- Never duplicate business rules between Web and Desktop; move shared rules into services.
- Never overwrite the local AMS database during Desktop updates.
- Each phase must pass the existing backend tests, frontend lint/build, and Desktop-specific checks before the next phase.
