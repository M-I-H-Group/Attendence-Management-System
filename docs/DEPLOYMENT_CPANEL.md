# AMS Deployment: Local Wi-Fi and cPanel

## Deployment modes

The application supports two device transports without changing attendance tables or attendance business rules.

### Direct mode

Use direct mode when the Node backend runs on a computer/server that can directly reach the biometric terminal over the same reachable Wi-Fi/network.

```env
DEVICE_TRANSPORT=direct
```

Flow:

```text
Browser -> AMS Node backend -> office Wi-Fi/router -> ZKTeco device
```

### Bridge mode

Use bridge mode when the AMS backend is hosted remotely (for example on cPanel) and the biometric terminal remains on a private office Wi-Fi address such as `192.168.x.x`.

```env
DEVICE_TRANSPORT=bridge
BRIDGE_TOKEN=<long-random-secret>
BRIDGE_PATH=/device-bridge
```

Flow:

```text
Browser
   |
   v
cPanel / cloud AMS
   ^
   | authenticated outbound WebSocket (WSS)
   |
Office bridge process
   |
   v
ZKTeco device on office Wi-Fi
```

Do not expose the biometric device's port 4370 to the public internet.

## cPanel backend

Prerequisites:

- hosting provider enables Node.js / Passenger application support
- supported Node.js version compatible with this project
- HTTPS enabled for the public AMS domain
- WebSocket upgrade/proxy support enabled by the provider
- persistent writable storage available for `backend/data` if the current sql.js database is retained

Recommended application root: the repository's `backend` directory.

Startup file:

```text
src/server.js
```

The backend already uses:

```js
const PORT = process.env.PORT || 5001;
```

so Passenger/cPanel can provide the runtime port.

Production environment example:

```env
NODE_ENV=production
FRONTEND_URL=https://ams.example.com

# Required on the first startup when the database has no auth user yet.
AUTH_ADMIN_USERNAME=admin
AUTH_ADMIN_PASSWORD=<strong-unique-password>
AUTH_SESSION_HOURS=12

# Typical Passenger / reverse-proxy deployment.
TRUST_PROXY=1

DEVICE_TRANSPORT=bridge
BRIDGE_TOKEN=<long-random-secret>
BRIDGE_PATH=/device-bridge
```

Production authentication cookies are `Secure`, so HTTPS is required. Never commit the real authentication password or bridge token. After the initial auth user has been created, `AUTH_ADMIN_PASSWORD` is not used to overwrite that user on later restarts. After the first successful authenticated startup, remove `AUTH_ADMIN_PASSWORD` from the persistent environment/configuration; the password hash is already stored in the AMS database.

## Office bridge installation

Use a Windows computer that stays on and can reach every configured biometric device.

From PowerShell:

```powershell
cd E:\AMS\backend
npm ci

Copy-Item .env.bridge.example .env.bridge
notepad .env.bridge
```

Set:

```env
AMS_BRIDGE_URL=wss://ams.example.com/device-bridge
BRIDGE_TOKEN=<same-secret-as-cloud>
```

Then start:

```powershell
$env:BRIDGE_ENV_FILE=".env.bridge"
npm run bridge
```

Expected startup sequence:

```text
[BridgeAgent] connecting to wss://...
[BridgeAgent] connected to AMS cloud bridge endpoint
```

The bridge connects outbound. No inbound router port-forward to the biometric device is required.

## Local development

Backend:

```powershell
cd E:\AMS\backend
npm ci
Copy-Item .env.example .env
notepad .env
npm run dev
```

For the first authenticated startup, set `AUTH_ADMIN_PASSWORD` in `.env` to a unique password of at least 12 characters. The default username is `admin` unless `AUTH_ADMIN_USERNAME` is changed.

Frontend:

```powershell
cd E:\AMS\frontend
npm ci
npm run dev
```

Direct device mode is the default.

## Bridge-mode local test

Terminal 1:

```powershell
cd E:\AMS\backend
$env:DEVICE_TRANSPORT="bridge"
$env:BRIDGE_TOKEN="replace-with-a-long-test-token"
npm run dev
```

Terminal 2:

```powershell
cd E:\AMS\backend
$env:AMS_BRIDGE_URL="ws://localhost:5001/device-bridge"
$env:BRIDGE_TOKEN="replace-with-a-long-test-token"
npm run bridge
```

Then use **Test Connection** on the Devices page. The command should travel from the browser to the cloud-style backend, through the bridge process, and finally to the ZKTeco device.

## Deployment verification checklist

1. `GET /api/health` responds without authentication.
2. A protected endpoint such as `GET /api/employees` returns HTTP 401 before login.
3. Sign in through the AMS login screen.
4. The protected API works after login using the HttpOnly session cookie.
5. Socket.IO connects only after login and works over HTTPS.
6. Sign out and confirm protected API requests return HTTP 401 again.
7. Office bridge reports connected.
8. Device **Test Connection** succeeds without importing attendance.
9. Device Overview reads live metadata.
10. Users & Mappings reads physical user ID, UID, name, privilege, card and mapping state.
11. Pull attendance and verify existing attendance behavior remains unchanged.
12. Run backend tests and frontend lint/build.

## Authentication scope

The AMS now has a login/session security baseline for the normal HTTP API and browser Socket.IO interface. The office bridge remains independently protected by `BRIDGE_TOKEN`.

This project intentionally has no RBAC layer: every authenticated AMS user has the same application access. Deploy only where that access model is appropriate for the organization.


### Emergency authentication password reset

The password-reset command must only be run while the AMS backend is stopped. The current `sql.js` persistence model keeps the database in memory and writes the complete database file, so running a second writer beside the live server is unsafe.

```powershell
cd E:\AMS\backend
$env:AUTH_RESET_USERNAME="admin"
$env:AUTH_RESET_PASSWORD="<new-strong-password>"
npm run auth:reset-password
Remove-Item Env:AUTH_RESET_PASSWORD
Remove-Item Env:AUTH_RESET_USERNAME
```

Restart the backend after the reset. Existing sessions are invalidated by the reset.
