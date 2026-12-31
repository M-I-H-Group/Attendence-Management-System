# Upgrade and deploy

## Before you replace a running system
1. Stop the app.
2. Copy the whole `backend/data` folder (or the file named in `AMS_DB_PATH`) to a safe place.
3. Export any month you have already paid. The new rules recalculate past days too.

## Install
Needs Node.js 22.12 or newer (22.x).

1. Unzip into a new folder.
2. Copy your old `backend/data` folder and `backend/.env` into it. New install: copy `backend/.env.example` to `backend/.env`.
3. Run `npm run install:all`
4. Run `npm run build`

## Settings in backend/.env
```
NODE_ENV=production
PORT=5001
SERVE_FRONTEND=true
FRONTEND_URL=http://YOUR-SERVER-IP:5001
AUTH_ADMIN_PASSWORD=choose-a-long-password   # first start only
AMS_SECRET_KEY=a-long-random-text            # protects the saved mail password
AUTH_COOKIE_SECURE=false                     # ONLY if you open it over plain http
```

## Start
The server clock decides what "10:00" means, so it must be Nepal time.

- Linux: `cd backend && TZ=Asia/Kathmandu npm start`
- Windows: set the Windows time zone to Kathmandu, then `cd backend` and `npm start`

Open `http://YOUR-SERVER-IP:5001`. For development use `npm run dev` and open port 5174.

## After the first start
1. Settings > Office hours and rules: check the times.
2. Settings > Email alerts: enter the mail account, press **Save and send test**, then switch alerts on.
3. Employees: add each person's email and joining date.
4. Devices: pull the attendance logs and compare one day with the terminal.

## Keep safe
- Keep `AMS_SECRET_KEY` (or `ams-secret.key` next to the database). Without it, type the mail password again.
- Never open the terminal's port 4370 to the internet.
- The desktop app must be rebuilt to get these changes.

## Not tested
A physical K40 terminal and your real mail provider. Tests used a simulated terminal and a local mail server.

## What changed
- One rule engine for every screen and report (`backend/src/services/workday`).
- New attendance screens: Day, Person, Needs fix, Monthly report.
- The four-slot table and multi-select delete are gone; you can still delete one person's punches for a date range.
- Office hours default changes from 09:00-17:00 to 10:00-18:00 if you never changed it.
- Email alerts for wrong punches. Settings page rebuilt as simple tabs.

## Vercel and Supabase: not supported yet
Do not deploy this to Vercel: it saves to a file that Vercel would not keep. The plan to get there is in `VERCEL_SUPABASE_GUIDE.md`.

Until then, run it on an office computer. The desktop app has a Cloudflare sharing option for access from outside (it must be rebuilt to include these changes).
