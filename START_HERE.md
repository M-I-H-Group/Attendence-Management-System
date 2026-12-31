# Start here: MIH Group Attendance

This package is the full source code, the built web screens and all the guides.

## Which guide do you need?
| You want to | Read |
|---|---|
| **Put it on cPanel (ams.mihgroup.com.np) and connect the K40** | [docs/CPANEL_GUIDE.md](docs/CPANEL_GUIDE.md) |
| Upgrade your running system, or install on a new computer | [docs/UPGRADE_AND_DEPLOY.md](docs/UPGRADE_AND_DEPLOY.md) |
| See how every feature behaves, with examples | [docs/FEATURE_GUIDE.md](docs/FEATURE_GUIDE.md) |
| Move to Vercel and Supabase with an AI coding tool | [docs/VERCEL_SUPABASE_GUIDE.md](docs/VERCEL_SUPABASE_GUIDE.md) |
| Connect the K40 to a server outside the office | [Connecting the K40](docs/VERCEL_SUPABASE_GUIDE.md#connecting-the-k40) |
| Understand the original project, devices and desktop app | [README.md](README.md) |

The other files in `docs/` were already in the repository. Some describe the old screens.

## Quick start on your own computer
Needs Node.js 22.12 or newer (22.x). Already running the system? Follow the upgrade guide instead, so you keep your data.

Windows (PowerShell):
```powershell
npm run install:all
copy backend\.env.example backend\.env
notepad backend\.env      # set AUTH_ADMIN_PASSWORD (8 characters or more), save
npm run dev
```
Linux or macOS: use `cp` instead of `copy`, and any editor.

Open http://localhost:5174 and sign in as `admin` with that password.

## Folders
| Folder | What it is |
|---|---|
| `backend` | Server, attendance rules, email alerts, device connection |
| `frontend` | Web screens (`frontend/dist` is the built copy) |
| `desktop` | Windows and Ubuntu desktop app |
| `bridge-desktop`, `relay` | Office bridge and relay |
| `supabase`, `scripts/supabase` | Database tables and data copy script for the Supabase move |

## Before you rely on it
- **Device push (cPanel):** tested with a simulated terminal only.
- **Not tested:** a physical K40 terminal, your real mail server, a real Supabase project.
- **Vercel:** the app does not run there yet.
- **Past days** are recalculated with the new rules. Export paid months before upgrading.
- **Desktop app:** rebuild it to get these changes.
