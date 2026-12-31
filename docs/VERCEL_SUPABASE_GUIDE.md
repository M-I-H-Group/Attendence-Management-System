# Vercel + Supabase guide (for you and your AI coding tool)

**Status:** the app does **not** run on Vercel yet. This guide is the work needed to get it there.
Checked on 30 December 2026. Vercel and Supabase limits change, so the AI must re-check their docs.

| Already done and tested | Still to build |
|---|---|
| `supabase/schema.sql`: all 25 tables, indexes and protection rules | Moving the server code to Postgres |
| `scripts/supabase/copy-data.js`: copies your SQLite data | Buttons that act on the K40 from the cloud |
| Office agent that sends K40 punches to the server ([section below](#connecting-the-k40)) | |
| Both run on PGlite (Postgres in memory) with demo data, **not** on a real Supabase project | Vercel setup, live updates, email schedule |

## Connecting the K40
**Do you need anything extra for a server on Vercel? Yes: the office agent.** Your phone and PC can reach the K40 because they are on the office network. Vercel runs the code in its own data centres, so it cannot, even when your browser is in the office. The browser cannot read port 4370 itself either.

| Where the AMS server runs | Office agent needed? |
|---|---|
| A PC on the same network as the K40 | No. The server reads the terminal directly |
| Vercel, or any server outside the office | Yes, on one office PC that stays on |

**Can the terminal send by itself?** Some ZKTeco models and firmware have a push mode (menu **COMM → Cloud Server Setting**, also called ADMS). This project does not implement that protocol, and many of those terminals cannot use HTTPS, which Vercel requires. So use the agent even if you see the menu.

### Set up the agent
It works today with this app on any server, and will work with Vercel after Phases 1 to 3.

1. **Server:** set `AGENT_TOKEN` to 32 or more random characters and restart. To make one: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`
2. **AMS Devices page:** add the K40 with its office IP. The first device added is number 1, which the agent needs. The server stops dialling it by itself after the agent's first delivery.
3. **Employees page:** type each person's terminal ID in **Device enroll ID**. With more than one terminal, each employee record also needs its device set, which this page cannot do yet. Check it carefully: once punches are linked, correcting a wrong ID is not possible from a cloud server's screens yet.
4. **Office PC** (Node.js 22, this source code, clock set to Kathmandu time):
```powershell
npm --prefix backend install
copy backend\.env.agent.example backend\.env.agent
notepad backend\.env.agent     # server address, token, device number, K40 IP
npm --prefix backend run agent
```
5. **Test:** punch once. Within about a minute the agent prints `sent ..., new 1` and the day shows in AMS. `unlinked` means a terminal ID has no employee yet; type it in step 3 and the punch attaches by itself.
6. **Keep it running:** in Windows Task Scheduler, start `npm --prefix backend run agent` at startup, "run whether user is logged on or not", and restart it if it fails. Stop the PC from sleeping.

The agent only reads the terminal. If the internet or server is down it sends the punches later, and sending twice adds nothing. Its progress is in `backend/agent-state.json`. The first run sends the whole terminal history.

Not tested with a physical K40. Test, pull and user import buttons still need the server to be on the office network.

## 1. Target design
```
Browser ──> Vercel (React screens + Express API) ──> Supabase Postgres
K40 <──LAN──> Office agent (PC in the office) ──HTTPS──> Vercel API
Supabase Cron ──every minute──> Vercel /api/cron/alerts ──> your SMTP server
```
The office PC is still required. A cloud server cannot directly reach a K40 on your office network.

## 2. Prompt to paste into your AI tool
```
Read docs/VERCEL_SUPABASE_GUIDE.md completely, then README.md.
Do ONE phase at a time, on a new branch. Before changing code, show me your plan for that phase.
A phase is finished only when every "Done when" line is true. Show me the test output.
Obey section 3. If something in this guide disagrees with the code or with current
Vercel/Supabase documentation, stop and tell me. Never invent results you did not run.
```

## 3. Rules the AI must not break
1. Do not change the attendance rules in `backend/src/services/workday/workdayEngine.js`.
2. All existing tests keep passing (`npm run test:backend`, and in `frontend`, `npm run test:records`). Do not delete or weaken a test to make it pass.
3. Times stay as local text `YYYY-MM-DD HH:MM:SS` in Asia/Kathmandu. Do not convert them to UTC columns.
4. The database password, `AMS_SECRET_KEY` and Supabase secret keys stay on the server. Nothing secret in `VITE_` variables or Git.
5. Row Level Security stays on for every table. The browser never talks to the database directly.
6. The desktop app keeps working with SQLite.
7. Never open the K40 port 4370 to the internet. Clearing or deleting data on the terminal stays disabled.

## 4. Phases

### Phase 1: make database calls async (still SQLite)
- Today the database is synchronous: about 257 `.prepare()` calls in 46 files, plus transactions (`backend/src/config/database.js`).
- Create one async interface: `db.all`, `db.get`, `db.run`, `db.transaction(async (tx) => ...)`.
- The SQLite driver wraps the current code. It must keep other requests out of an open transaction, because `await` lets them in.
- Convert repositories first, then services, then controllers.

**Done when:** all tests pass on SQLite, and no code outside the driver calls `.prepare()`.

### Phase 2: add the Postgres driver
- Use `pg` with `DATABASE_URL`. Each transaction uses one client from start to end.
- Translate SQLite-only SQL:

| SQLite | Postgres |
|---|---|
| `?` | `$1, $2` (the driver can convert) |
| `lastInsertRowid` | `INSERT ... RETURNING id` |
| `INSERT OR IGNORE` | `ON CONFLICT DO NOTHING` |
| `datetime('now')`, `strftime` | the `to_char(...)` form used in `schema.sql` |
| `DATE(x)` compared with text | `substr(x, 1, 10)` |
| `GROUP_CONCAT` | `string_agg` |
| `LIKE` (ignores case) | `ILIKE` |
| `PRAGMA`, `sqlite_master` | `information_schema`, SQLite driver only |
| `COUNT(*)` returns a number | returns text; use `::int` |

- Schema comes from `supabase/schema.sql`. Do not run the SQLite migrations against Postgres. Default settings and the first admin must still be created.
- If two server instances edit the same day, only one may succeed: lock the employee row (`SELECT ... FOR UPDATE`) inside the day-edit and device-import transactions.
- Run the database tests a second time against PGlite.

**Done when:** tests pass on both drivers, including two day edits sent at the same moment.

### Phase 3: remove things that need a permanent server
Vercel runs the API as short-lived functions that do not share memory or keep files.

| Today | Replace with |
|---|---|
| Socket.IO live updates | Refresh every 30 seconds and on window focus (simplest) |
| Email timer in `emailAlerts.js` | Protected route `POST /api/cron/alerts` that calls `runOnce()` once |
| Sandwich-leave sync every 6 hours | Another protected cron route |
| Settings cache, login attempt counter, device and sync locks in memory | Database reads, a table, database locks |
| Database autosave, backup files, signing key file | Postgres, Supabase backups or `pg_dump`, a secret variable |
| `ams-secret.key` file | `AMS_SECRET_KEY` variable (required) |

Two senders must never send the same email: claim each outbox row with `FOR UPDATE SKIP LOCKED` or a status update.

**Done when:** the server starts with a read-only disk and no timers, and each email is sent once when the cron route is called twice together.

### Phase 4: finish the office agent
**Already built:** `backend/src/officeAgent.js`, `POST /api/agent/punches` (`backend/src/routes/agent.js`) and `backend/test/officeAgent.test.js`. In this phase, move `services/agent/agentIntake.js` to Postgres with the rest of the server, keep the test passing, and add the command table (last bullet).
- A small Node program on the office PC. Reuse the connector code in `backend/src/services/device` (see also `bridgeAgent.js`).
- It pulls logs every minute and sends them to `POST /api/agent/punches` with a long random token.
- The server imports them through the existing ingest logic (`ingest_key` stops duplicates, and deleted or corrected punches must not return).
- If the internet is down, the agent keeps unsent logs and retries.
- Screens that act on the device (test, pull, import users) add a row to a command table. The agent collects it and reports the result.

**Done when:** pulling twice adds nothing, unplugging the internet loses nothing, and a wrong token is refused.

### Phase 5: deploy
- One Vercel project: React build as static files, Express app exported as one function, `/api/*` sent to it.
- Vercel does not let you set a `TZ` variable. Set `process.env.TZ = 'Asia/Kathmandu'` in the first file the function loads, before any other import, and add a test that the server date is right at 00:30 Nepal time.
- Request bodies are limited to about 4.5 MB. Check Data Transfer uploads.

**Done when:** login, day edit, monthly Excel, test email and a device pull work on a preview deployment.

## 5. Your steps (the AI cannot do these for you)

### Supabase
1. Create a project in a region near Nepal (Mumbai or Singapore). Save the database password.
2. **SQL Editor:** paste `supabase/schema.sql` and run it once.
3. **Connect:** copy two strings:
   - **Transaction pooler, port 6543** for Vercel (no named prepared statements).
   - **Session pooler, port 5432** for copying data.

### Copy your existing data (stop the old app first)
Windows (PowerShell):
```powershell
copy backend\data\ams.db ams-backup.db
npm --prefix backend install
npm install --no-save pg
$env:DATABASE_URL="<session pooler string>"
node scripts/supabase/copy-data.js ams-backup.db
```
Linux or macOS:
```bash
cp backend/data/ams.db ams-backup.db
npm --prefix backend install && npm install --no-save pg
DATABASE_URL="<session pooler string>" node scripts/supabase/copy-data.js ams-backup.db
```
It copies everything in one transaction, refuses a database that already has data, and checks row counts. Then delete the old login sessions: `DELETE FROM auth_sessions;`

### Vercel
1. Import the GitHub repository.
2. Choose the function region near your Supabase region.
3. Add the variables below, then deploy a preview.

| Variable | Value |
|---|---|
| `DATABASE_URL` | transaction pooler string |
| `AMS_SECRET_KEY` | the same key as your old server, or re-enter the mail password |
| `CRON_SECRET` | long random text |
| `AGENT_TOKEN` | a different long random text |
| `FRONTEND_URL` | your Vercel address |
| `NODE_ENV` | `production` |
| `AUTH_ADMIN_PASSWORD` | first start on an empty database only |

If you have no old key, the old key is in `ams-secret.key` next to your database.

### Email schedule
Use **Supabase Cron** (with `pg_net`) to call `/api/cron/alerts` every minute with `CRON_SECRET` in a header. Keep the secret in Supabase Vault.

## 6. Go-live checklist
- [ ] Row counts match the old database
- [ ] One full month shows the same totals on the old and new system
- [ ] 10:00 punch shows as 10:00, not 04:15
- [ ] Wrong punch sends exactly one email
- [ ] Device pull matches the terminal for one day
- [ ] A restore from backup has been tried once
- [ ] Old system kept, read only, for one month

## 7. Cost and limits to check first
- Vercel's free Hobby plan is for non-commercial use, so a company needs a paid plan.
- Free Supabase projects can pause after about a week without activity and have a 500 MB database limit.

## Sources
- [Vercel functions and files](https://vercel.com/docs/functions/runtimes)
- [Vercel reserved variables](https://vercel.com/docs/environment-variables/reserved-environment-variables)
- [Express on Vercel](https://vercel.com/kb/guide/ship-a-express-app-on-vercel)
- [Supabase connection strings](https://supabase.com/docs/guides/database/connecting-to-postgres)
- [Supabase Cron](https://supabase.com/docs/guides/functions/schedule-functions)
