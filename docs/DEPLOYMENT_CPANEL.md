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
DEVICE_TRANSPORT=bridge
BRIDGE_TOKEN=<long-random-secret>
BRIDGE_PATH=/device-bridge
```

Never commit the real bridge token.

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
npm run dev
```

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

1. `GET /api/health` responds.
2. Frontend can call `/api`.
3. Socket.IO browser connection works over HTTPS.
4. Office bridge reports connected.
5. Device **Test Connection** succeeds without importing attendance.
6. Device Overview reads live metadata.
7. Users & Mappings reads physical user ID, UID, name, privilege, card and mapping state.
8. Create a non-production test device user and verify it appears on the terminal.
9. Edit the test user's name and verify physical read-back.
10. Delete the test user from the device and confirm the AMS employee/history remain unchanged.
11. Pull attendance and verify existing attendance behavior remains unchanged.
12. Run backend tests and frontend lint/build.

## Important production blocker

The existing application still has no real user authentication/authorization layer. The bridge channel itself is protected by `BRIDGE_TOKEN`, but the normal AMS HTTP and browser Socket.IO interfaces must be protected before an internet-facing production launch.

Do not treat a successful cPanel deployment as security approval.
