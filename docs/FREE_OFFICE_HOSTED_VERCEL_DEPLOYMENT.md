# Free office-hosted AMS runtime (no cPanel, no paid VPS)

## Why production pages fail

The Vercel frontend currently sends non-authentication /api requests to a placeholder that always returns HTTP 503. Supabase authentication is configured, but the linked database contains only AMS authentication tables, not the employee, attendance, device, settings, leave, or report data used by the application.

The existing business API is already implemented in backend/src and uses persistent SQLite. It needs a machine with durable disk storage. A serverless function filesystem is not a safe home for this single-writer SQLite database, and Vercel cannot reach a private 192.168.x.x biometric terminal.

## Free architecture

```text
Browser
  | HTTPS + existing ams_session cookie
  v
Vercel frontend + same-origin /api proxy
  | HTTPS
  v
Cloudflare Tunnel (outbound; no router port-forward)
  |
  v
Always-on office Windows PC
  | Express API + persistent SQLite
  +---- LAN ---- ZKTeco terminal 192.168.1.201:4370
```

This keeps Vercel as the frontend, uses Cloudflare's free Quick Tunnel for initial validation, and keeps the real database and device connection on the office PC. No cPanel, paid VPS, separate hosted database, or public biometric-device port is required. The office PC must remain powered on and connected to the office LAN and internet. The launcher binds the API only to 127.0.0.1; Cloudflare Tunnel is the only public ingress.

## One-time office PC setup

1. Reserve 192.168.1.201 for the biometric terminal and verify its actual communication port is 4370. A software setting cannot assign the physical terminal's IP; configure its network/DHCP reservation separately.
2. Install Node.js 22.12.x on the office Windows PC. Open PowerShell in the repository checkout.
3. Copy backend/.env.office.example to backend/.env. Keep FRONTEND_URL and AMS_AUTH_VERIFY_URL set to the current Vercel production origin.
4. Run ./scripts/start-office-ams.ps1. It installs backend dependencies from the lockfile if needed, starts Express and SQLite, installs cloudflared through winget if available, starts a free Quick Tunnel, and verifies the public /api/health endpoint.
5. The script prints a temporary https://....trycloudflare.com URL. In Vercel, open project mih-ams-attendance → Settings → Environment Variables and add AMS_BACKEND_URL for Production with only that URL (no /api suffix). Redeploy the production frontend.
6. Verify https://mih-ams-attendance.vercel.app/api/health returns {"status":"ok"}, then sign in and verify Dashboard, Employees, Attendance, Devices, Settings and Reports.

The browser continues to use its existing ams_session cookie. The office backend validates the same cookie against the existing Vercel /api/auth/me endpoint. No duplicate admin account or copied Supabase secret is needed.

## Database safety

The launcher first reuses an existing backend/data/ams.db file in the checkout. If that file is absent, it selects a persistent database under the Windows user's Local AppData. If a possible backend/data/ams.db.bak backup is present without its main DB, the launcher stops instead of creating an empty DB. For a database stored elsewhere, set AMS_DB_PATH to its verified path in backend/.env. Back up the database before switching paths; do not overwrite real records with a newly-created empty database.

The linked Supabase project contains authentication tables only; it does not contain historical employee or attendance records. This patch does not fabricate or silently delete records. If the original SQLite file is unavailable, the terminal may still contain punch history that can be imported after the API and device are online.

## Device defaults and safety

When the office database contains no device configuration, startup creates a terminal entry at 192.168.1.201:4370 with auto-connect disabled until an operator confirms the hardware. The Devices form defaults to the same address. Existing 192.168.1.72 placeholder rows are changed to 192.168.1.201; other explicitly configured IPs are preserved.

Do not expose TCP port 4370 to the public internet. The office backend reaches the terminal over the private LAN; only the HTTP API on localhost is exposed through the encrypted tunnel.

## Quick Tunnel limitation

Cloudflare Quick Tunnels require no Cloudflare account or domain, but the hostname is random, changes after a restart, and is intended for testing/development rather than guaranteed production uptime. Keep the launcher window open. If the tunnel restarts and gets a new URL, update AMS_BACKEND_URL in Vercel and redeploy.

For a stable free hostname, use a Cloudflare Named Tunnel with a domain already owned by MIH Group and added to Cloudflare DNS. The office PC must still remain online. A hosted website cannot reach a private office IP while the office PC or tunnel is off.

## Diagnostics

- Office-local health: http://127.0.0.1:5001/api/health
- Public tunnel health: https://<printed-quick-tunnel-host>/api/health
- Vercel proxy health: https://mih-ams-attendance.vercel.app/api/health
- SQLite path and logs: %LOCALAPPDATA%\MIH Group\AMS\

The global “Attendance data service unavailable” banner and the dashboard's six-source warning indicate genuine failed API calls. They will clear after the office API is online and all corresponding requests succeed. The UI warning is not hidden or replaced with fabricated zero-valued records.
