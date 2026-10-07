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

## Development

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

CI runs these gates on pushes and pull requests.

## Important security status

The office bridge channel is authenticated with `BRIDGE_TOKEN`.

However, the existing normal AMS HTTP API and browser Socket.IO interface still do **not** have a complete login/authorization layer. Do not expose this application as an internet-facing production system until authentication and authorization are implemented and verified.

## Repository safety

Runtime database files should not be committed. Treat `backend/data` and `*.db` files as private operational data.

The application code and Git history are the final source of truth. See `docs/PROJECT_STATE.md` when present for the latest audited architecture notes.
