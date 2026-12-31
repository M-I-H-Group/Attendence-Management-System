# MIH Group Attendance: cPanel guide for ams.mihgroup.com.np

## 1. Do we need anything extra to connect the device?

**Being on the same internet is not enough.** `192.168.1.201` is a private address that exists only inside your office network. The cPanel server is in a data centre, so it cannot open `192.168.1.201:4370`, even when you browse from the office.

So the direction is reversed: **the device calls cPanel.** This is the ZKTeco "Cloud Server" (ADMS) mode, and support for it is now in the code.

```
K40 (192.168.1.201) --- office router --- internet ---> ams.mihgroup.com.np
```

| Your device | What you need |
|---|---|
| Has **Menu > COMM > Cloud Server Setting** (usual on K40 Pro) | Nothing extra. No PC, no router changes. Follow sections 2 to 7. |
| Does not have that menu (usual on the plain K40) | One office PC that stays on. Follow sections 2 to 4, then section 8. |

Do **not** forward port 4370 on your router. It would let anyone on the internet reach the device.

## 2. Before you start

- [ ] cPanel has **Setup Node.js App** with **Node.js 22.12 or newer (22.x)**. If it does not, ask your host. Older versions will not run this app.
- [ ] `ams.mihgroup.com.np` points to this cPanel account and has SSL (cPanel > SSL/TLS Status).
- [ ] You have the device **serial number** (Menu > System Info > Device Info).
- [ ] A site titled "MIH Group AMS" already answers at this address. If it holds real data, **back up its database first** (a file named `ams.db`).

## 3. Upload and start on cPanel

1. If an older app is running on the domain, stop it in **Setup Node.js App**.
2. **Moving existing data?** Copy your old `ams.db` to `/home/YOUR_USER/ams-data/ams.db` now, before the first start.
3. **File Manager:** upload `AMS-cpanel-deploy.zip` to your home folder and **Extract**. You get a folder `ams`.
4. **Setup Node.js App > Create Application:**

| Field | Value |
|---|---|
| Node.js version | 22 |
| Application mode | Production |
| Application root | `ams/backend` |
| Application URL | `ams.mihgroup.com.np` |
| Application startup file | `app.js` |

5. In File Manager open `ams/backend` (turn on **Show Hidden Files**). Copy `.env.cpanel.example` to `.env` and fill in:

| Line | What to put |
|---|---|
| `ZK_PUSH_SERIALS=` | the device serial number (two devices: separate with a comma) |
| `AUTH_ADMIN_PASSWORD=` | a strong password, 8 characters or more |
| `AMS_SECRET_KEY=` | 30 or more random letters and numbers. Keep a copy. |

6. Back in **Setup Node.js App** press **Run NPM Install**, then **Restart**.
7. Open `https://ams.mihgroup.com.np/api/health`. It must show `"status":"ok"`.

## 4. Let the device use plain HTTP

Most K40 firmware cannot use HTTPS and does not follow redirects.

1. **cPanel > Domains:** turn **Force HTTPS Redirect OFF** for `ams.mihgroup.com.np`.
2. Open the `.htaccess` file in the folder of that domain and add the lines from `ams/htaccess-add-this.txt` at the top. Browsers still go to HTTPS.
3. Test: open `http://ams.mihgroup.com.np/iclock/ping`. It must show `OK` and stay on **http**.

If your host uses Cloudflare or a firewall (ModSecurity) in front, ask them to allow `/iclock/` over HTTP.

## 5. Set up the device

**Menu > COMM > Ethernet**

| Setting | Value |
|---|---|
| IP Address | `192.168.1.201` |
| Subnet Mask | `255.255.255.0` |
| Gateway | your router address (often `192.168.1.1`) |
| DNS | `8.8.8.8` |

**Menu > COMM > PC Connection:** port `4370` (the default). Push mode does not use it.

**Menu > COMM > Cloud Server Setting** (names differ a little between firmware versions)

| Setting | Value |
|---|---|
| Server Mode | ADMS |
| Enable Domain Name | ON |
| Server Address | `ams.mihgroup.com.np` |
| Server Port | `80` |
| Enable Proxy Server | OFF |
| HTTPS | OFF |

Restart the device. You never need to press Connect again: after a power cut or internet cut it reconnects by itself and sends the punches it kept.

## 6. First sign-in and test

1. Sign in at `https://ams.mihgroup.com.np` as `admin`.
2. Delete the `AUTH_ADMIN_PASSWORD` value from `.env` and restart the app.
3. **Devices:** within about a minute a device named `K40 (serial)` appears as connected.
4. **Punch once, then check the time shown in AMS and on the device.** Both must be Nepal time. If the device clock jumps after connecting, stop and use section 8.

On first contact the device may send all the punches stored in it. AMS ignores repeats. Past days are calculated with the current office rules.

## 7. Add people now or later

Punches are **kept even when AMS does not know the person yet**. Link them whenever you like, using either way:

- **Import from the device:** Devices > Device Users > Bulk import. Names come from the device.
- **Type the ID:** Employees page > **Device enroll ID** = the person's user ID on the device. Waiting punches attach within about a minute. (With two or more devices, use Device Users > Link instead.)

If the user list looks empty, wait one minute and open it again. AMS asks the device for it.

**Pull logs** asks the device to send its history again. It is only needed if something looks missing.

In push mode you cannot add or rename users on the device from AMS. Enrol people at the device.

## 8. Backup method: device without Cloud Server menu

A small program on one office PC reads `192.168.1.201:4370` and sends punches to cPanel. It only reads the device.

1. In the server `.env` set `AGENT_TOKEN=` to 32 or more random characters. Keep `DEVICE_TRANSPORT=push`. Restart.
2. In AMS > Devices, add the device: IP `192.168.1.201`, port `4370`. The first device is number 1.
3. On the office PC install Node.js 22, unzip the source code, and set the PC clock to Kathmandu time.
4. Run in PowerShell, inside the source folder:

```powershell
npm --prefix backend install
copy backend\.env.agent.example backend\.env.agent
notepad backend\.env.agent
npm --prefix backend run agent
```

In `.env.agent` put the same `AGENT_TOKEN`, keep `AMS_URL=https://ams.mihgroup.com.np`, `K40_IP=192.168.1.201`, `K40_PORT=4370`, and set `AMS_DEVICE_ID` to the device number. The device Comm Key must be `0`.

5. **Keep it running:** Windows Task Scheduler > run `npm --prefix backend run agent` at startup, and stop the PC from sleeping.

Do not use both methods for the same device.

## 9. Security

- The push protocol has **no password**. AMS accepts only the serial numbers you listed, and those requests can only add punches and user names. Someone who learns your serial number could still send false punches, so keep it private.
- Over plain HTTP, user IDs, names and punch times are not encrypted. If your firmware has HTTPS and it works (port `443`, HTTPS ON), use it.
- Fingerprints and device passwords are not requested or stored.
- Use a strong admin password.

## 10. Backup and update

- Your data is in `/home/YOUR_USER/ams-data/`. Download `ams.db` at least once a week, preferably while the app is stopped.
- To update: stop the app, back up the data, extract the new zip over `ams` (your `.env` stays), Run NPM Install, restart.
- Ask your host to run **only one instance** of this app. The database allows one writer.

## 11. Problems and fixes

| What you see | What to do |
|---|---|
| Error 503 or "Application error" | Check the Node version is 22.12+. Read `stderr.log` in `ams/backend`. |
| "database writer marker already exists" | Stop the app, make sure no second copy runs, delete `ams-data/ams.db.writer.lock`, start. |
| `/iclock/ping` jumps to https | Redo section 4. |
| `/iclock/ping` shows Not Found | The domain is not pointing to this app, or the old app is still there. |
| Device never appears | Check DNS and gateway on the device. Check the serial number in `.env`. The log says `Refused unknown device SN=...` if it differs. |
| Device shows offline | It has not called for 2 minutes: check office internet and device power. |
| Punches arrive but no attendance | The person is not linked yet. See section 7. |
| Times are wrong by some hours | Check device clock and `ZK_PUSH_TIMEZONE_MINUTES=345`. If the clock keeps changing, use section 8. |

## 12. What has been tested

Tested: all automated tests, plus a **simulated** device against the running server (10,000 punches, user list, later import).

**Not tested:** your physical device and your cPanel account. Do section 6 with one person before relying on it.
