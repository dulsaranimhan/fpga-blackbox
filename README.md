# FPGA Black Box – cloud backend and web app

A vehicle accident detector and event data recorder built on a **Digilent Nexys A7-100T**.
The FPGA reads an **MPU6050** over I2C, computes force = √(ax² + ay² + az²) in hardware, detects
warning (≥ 2.00 g) and accident (≥ 3.00 g, latched) events, drives the OLED and buzzer, and
records the crash waveform. An **ESP32-C3** is only a WiFi bridge between the FPGA and the cloud.

This repository holds the **cloud and web part**:

| Folder | What it is |
|---|---|
| `supabase/migrations/` | Postgres schema, security (RLS), Realtime, data retention |
| `supabase/functions/device-api/` | Edge Function: the only API the ESP32 uses |
| `supabase/tests/` | Database tests (pgTAP) |
| `web/` | React + Vite + TypeScript web app (dashboard, history, events, settings) |
| `tools/create-device/` | Registers a new device and prints its id + secret key |
| `tools/device-sim/` | Simulator that behaves exactly like the ESP32 + FPGA |
| `tools/api-test/` | 25 automatic checks of `device-api` |
| `docs/` | Master plan, [`API.md`](docs/API.md) (contract for the ESP32 firmware) |

The `fpga/` and `esp32/` folders belong to the hardware team.

---

## 1. How it works (short version for the viva)

```
MPU6050 ──I2C──▶ FPGA (all detection) ──UART──▶ ESP32-C3 ──HTTPS──▶ device-api ──▶ Postgres
                                                     ▲                                │
                                                     └──── commands (poll every 1 s) ◀┤
                                                                                      │ Realtime
                                                              Web app (phone/laptop) ◀┘
```

1. **The FPGA decides everything.** Status `N`/`W`/`A`/`S`, events, thresholds, alarm. The cloud
   and the web app only store, display and forward commands. If WiFi or the ESP32 is missing, the
   FPGA still detects, beeps and records.
2. **The ESP32 talks only to `device-api`.** Every request carries `x-device-id` and
   `x-device-key`. The function hashes the key (SHA-256) and compares it with `devices.key_hash`,
   so the real key is never stored in the database. The function uses the server-side secret key,
   which exists only inside Supabase.
3. **The web app uses only the public key** plus the user's login. **Row Level Security** and
   **column privileges** decide what a logged-in user may read or change. Not-logged-in users
   (`anon`) get nothing.
4. **Realtime** pushes new telemetry, events, command updates and config changes to the browser.
   There is no page refresh.
5. **Commands** (CLEAR, TEST BUZZER, PING, settings, dump) are rows in the `commands` table.
   - The ESP32 polls them every second and gives them to the FPGA.
   - It reports `done` or `failed`.
   - The web app shows `pending → sent → done/failed` live.

### Units (same as the FPGA)

| Value | Unit |
|---|---|
| force, peak, ax, ay, az, thresholds | integers in **1/100 g** (102 = 1.02 g). Shown as `(v/100).toFixed(2)`, axes with a sign. |
| delta-V | integer cm/s |
| live status | `N` normal (green), `W` warning (amber), `A` accident, latched (red, flashing), `S` sensor missing (blue). **OFFLINE** (grey) when the device has not been seen for > 10 s. |
| event type | `A` accident/impact, `W` harsh event, `R` rollover, `F` free-fall |

---

## 2. Set up from zero

You need: **Node.js 20.12+**, a free **Supabase** account, a **GitHub** account, a free **Vercel**
account. Docker is only needed for running Supabase on your own computer (optional, section 4).

### 2.1 Create the Supabase project

1. Open <https://supabase.com/dashboard> → **New project**.
   Region: **Southeast Asia (Singapore)** (closest to Sri Lanka). Save the database password.
2. When it is ready, open **Project Settings → API Keys** and note:
   - **Project URL**: `https://<project-ref>.supabase.co`
   - **Publishable key** (`sb_publishable_…`). It is public and goes in the web app.
   - **Secret key** (`sb_secret_…`). It is **admin only**: use it only for `tools/create-device`,
     and never put it in the web app, the ESP32 or Git.

   If you only see the legacy `anon` / `service_role` keys, those work too
   (`anon` = publishable, `service_role` = secret).

### 2.2 Run the migrations (database)

```bash
git clone https://github.com/dulsaranimhan/fpga-blackbox.git
cd fpga-blackbox
npx supabase login                         # opens the browser once
npx supabase link --project-ref <project-ref>
npx supabase db push                       # runs supabase/migrations/001 … 006
```

Check it: in the dashboard, **Table Editor** shows the 6 tables, each with "RLS enabled".
**Integrations → Cron** shows the job `telemetry-retention`.

### 2.3 Deploy the Edge Function

```bash
npx supabase functions deploy device-api --no-verify-jwt
```

`--no-verify-jwt` is required. The ESP32 sends its device key, not a Supabase login token, and
the function checks the key itself. (The same setting is in `supabase/config.jsonc`.)

Quick test (should answer **401**):

```bash
curl -i https://<project-ref>.supabase.co/functions/v1/device-api/config
```

### 2.4 Turn off public sign-up and create your login

1. **Authentication → Sign In / Providers → Email**: keep Email enabled. Turn **off**
   "Allow new users to sign up", so strangers cannot create accounts.
2. **Authentication → Users → Add user → Create new user**: enter an email + password and tick
   "Auto Confirm User". Use this to log in to the web app. Add one for each team member.

### 2.5 Create a device

```bash
cd tools/create-device
cp .env.example .env        # fill SUPABASE_URL and SUPABASE_SECRET_KEY
node create-device.mjs --name "Nexys Black Box"
```

The output is printed **only once**:

```
DEVICE_ID=6f0e…
DEVICE_KEY=Xk3…
```

- Give these to the ESP32 firmware (stored in NVS).
- Also put them in the simulator `.env` (next step). One device can be used by either the
  simulator or the real ESP32. For a clean demo, create two devices: "Simulator" and
  "Nexys Black Box".

### 2.6 Run the simulator (no hardware needed)

```bash
cd tools/device-sim
cp .env.example .env
# DEVICE_ID=…  DEVICE_KEY=…  API_URL=https://<project-ref>.supabase.co/functions/v1/device-api
node sim.mjs
```

| Key / option | Effect |
|---|---|
| `c` | crash: status `A`, peak 3–6 g, 600 + 600 samples at 200 Hz uploaded as an event |
| `w` | harsh event (between warning and accident threshold) → `W` event |
| `o` | network down / up (data is queued, then uploaded, like the ESP32 LittleFS queue) |
| `s` | sensor unplugged / back (status `S`) |
| `q` | quit |
| `--crash-every 60` | automatic crash every 60 s |
| `--offline 30` | start with the network down for 30 s |
| `--sensor-missing` | start with status `S` |

Without a keyboard (scripts): `kill -USR1 <pid>` = crash, `kill -USR2 <pid>` = network on/off.

Check the whole API: `node tools/api-test/api-test.mjs` (uses `tools/device-sim/.env`).

### 2.7 Run the web app locally

```bash
cd web
cp .env.example .env.local
# VITE_SUPABASE_URL=https://<project-ref>.supabase.co
# VITE_SUPABASE_ANON_KEY=sb_publishable_…     (publishable/anon key only!)
npm install
npm run dev          # http://localhost:5173
```

To open it on your phone on the same WiFi, run `npm run dev -- --host` and open the shown
network address.

### 2.8 Deploy the web app to Vercel

1. Push this repository to GitHub (it already is).
2. <https://vercel.com/new> → **Import** `fpga-blackbox`.
3. **Root Directory:** `web`. Vercel detects **Vite**. Build command `npm run build`,
   output `dist`.
4. **Environment Variables:** `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (same as
   `.env.local`).
5. **Deploy.** `web/vercel.json` makes links like `/events/12` work after a refresh.
6. In Supabase, **Authentication → URL Configuration → Site URL**: set the Vercel URL.

Every `git push` to `main` redeploys automatically.

---

## 3. Before a demo: keep Supabase awake

Free Supabase projects are **paused after about 7 days without activity**. Then the API does not
answer until you press **Restore** in the dashboard, and that takes a few minutes.

- **The day before the demo**, open the dashboard and check the project is "Active".
- Run the simulator for a minute, or open the web app.
- During development, use it at least every few days.

Also keep in mind the Free plan has **500 000 Edge Function calls per month**. A device online
all the time uses about 110 000 per day (mostly the 1 s command poll). Run the simulator only
when you need it, and don't leave it running for days.

---

## 4. Local development with Docker (optional)

Everything can run on your own computer:

```bash
npx supabase start                   # Postgres, Auth, Realtime, Edge Functions in Docker
npx supabase db reset                # apply all migrations
npx supabase functions serve         # device-api on http://127.0.0.1:54321/functions/v1/device-api
npx supabase test db                 # 35 database tests
```

`supabase start` prints the local URL and keys; use them in the `.env` files.
Create a local login with the Studio UI (`http://127.0.0.1:54323`) → Authentication → Add user.

---

## 5. Database design

### Tables (exactly as in the plan, section 8.2)

| Table | One row = |
|---|---|
| `devices` | one black box (name, key hash, last seen, RSSI, firmware, FPGA/MPU/OLED flags) |
| `device_config` | the settings of one device (thresholds, enables, telemetry divider, `updated_at`, `applied_at`) |
| `telemetry` | one second of data (avg force, max force, peak, X/Y/Z, status) |
| `events` | one detected event (type, peak, delta-V, duration, pre/post samples, notes, acknowledged) |
| `event_samples` | the whole crash waveform of one event as 4 integer arrays |
| `commands` | one command from the web to the device, with its status and result |

### Schema additions (no column renamed or removed)

| Addition | Why |
|---|---|
| `CHECK (acc_g100 > warn_g100)`, `CHECK (stream_div BETWEEN 1 AND 100)` | Impossible settings can never reach the FPGA |
| `CHECK (status IN ('N','W','A','S'))` on `telemetry` | Only valid status codes |
| Unique index `telemetry (device_id, ts)` | The ESP32 offline queue may resend rows; duplicates are skipped |
| Unique index `events (device_id, fpga_event_id, ts)` | Event upload is idempotent (same event → same `event_id`) |
| Indexes on `commands` | Fast polling and command log |
| `commands.created_by DEFAULT auth.uid()` | Records which user sent the command |
| Trigger on `device_config` | `updated_at` changes only when a **setting** changes, not when the device sets `applied_at` |
| Trigger on `commands` | Checks command payloads (config ranges, dump needs `fpga_event_id`) |
| View `latest_telemetry` | Newest row per device for the Live page |
| View `device_accident_count` | Accidents since the last confirmed web CLEAR |
| `delete_old_telemetry()` + nightly pg_cron job | Telemetry older than **14 days** is deleted (86 400 rows/day). Events are kept forever. |
| Functions `device_auth`, `device_ingest_event`, `device_claim_commands`, `device_complete_command` | Used only by `device-api`. Each runs as one transaction, so an event can never be half-saved. |
| Function `save_device_config` | Settings **Save** updates `device_config` and queues a `config` command in one transaction |
| Function `telemetry_history` | History page: groups up to 7 days of rows into ≤ 1000 points inside Postgres |

### Rules agreed with the team

- A command still **pending after 2 minutes** is not delivered; it becomes `failed` / `expired`.
  This way an old CLEAR or BUZZER TEST never runs by surprise when the device comes back.
  A command **sent but not answered within 2 minutes** becomes `failed` / `timeout`.
- **"Applied on device ✓"** shows only when `applied_at ≥ updated_at`. `applied_at` is set only
  when the **newest** config command is `done`. If you save twice quickly, the first answer
  cannot mark the second change as applied.
- The **accident count** on the Live page counts `A` events since the last web CLEAR that the
  device confirmed. A clear with the BTNC button on the board is not known to the cloud.
- The simulator and the ESP32 **send telemetry immediately when the status changes**, and
  otherwise every 5 s. This is how the web turns red within 2 s of a crash.

### Security (RLS + column privileges)

| Role | Can do |
|---|---|
| `anon` (not logged in, public key only) | **nothing** on any table, view or function |
| `authenticated` (logged in) | read all tables except `devices.key_hash`; update only the 6 setting columns of `device_config`; insert `commands` (only `device_id`, `type`, `payload`, always `pending`); update only `notes` and `acknowledged` on `events` |
| `service_role` (secret key) | everything, used only inside `device-api` and `tools/create-device` |

---

## 6. Tests and what was verified

| Test | How to run | Result |
|---|---|---|
| Database (constraints, duplicates, idempotent events, command expiry, "applied" logic, retention, anon blocked, column privileges) | `npx supabase test db` | 35 / 35 pass (local Supabase) |
| `device-api` (401 on wrong key, validation, duplicates, idempotency, routing) | `node tools/api-test/api-test.mjs` | 25 / 25 pass (local Supabase) |
| Anon key via REST API | `curl` with the publishable key | `permission denied` on every table |
| End-to-end in a phone-size browser with the simulator | manual / automated browser run | crash → red alert 0.8 s; CLEAR pending→sent→done 1.3 s; settings "Waiting…" → "Applied ✓" 1.6 s; OFFLINE 10.8 s after stopping (rule is "> 10 s"); event waveform with marker at t = 0; event CSV 1200 rows; no console errors |
| Web build | `cd web && npm run build` | no TypeScript errors |

**Not tested yet:**
- The hosted Supabase project. Everything above ran on a local Supabase in Docker with the same
  migrations and function.
- The real ESP32 and FPGA. The UART link is still being fixed.
- Opening the CSV files in real Excel. The files have a UTF-8 BOM, CRLF line endings and
  `yyyy-mm-dd hh:mm:ss` dates, which Excel reads correctly.

### Acceptance criteria

- [x] Simulator only: Live page updates and shows OFFLINE about 10 s after stopping it
- [x] Simulated crash turns the Live page red within 2 s; new event with the crash marker at t = 0
- [x] CLEAR from the web returns the simulator to `N`; command shows pending → sent → done
- [x] Settings: "Waiting for device…" then "Applied on device ✓"; simulator uses the new thresholds
- [x] History and event CSV exports (Excel-friendly format)
- [x] Logged-out users and the anon key cannot read or write any table
- [x] Wrong `x-device-key` → 401
- [x] `npm run build` succeeds; layout works on a 390 px phone screen
- [x] This README covers setup from zero

---

## 7. Five-minute demo checklist (matches plan section 12)

**The day before**
- [ ] Supabase project is **Active** (not paused). Open the web app once.
- [ ] Phone hotspot set to **2.4 GHz** / "Maximize compatibility" (the ESP32-C3 has no 5 GHz).
      The ESP32 is saved to that hotspot.
- [ ] Bitstream is in **QSPI flash**, MODE jumper on QSPI. Power bank charged.
- [ ] Thresholds back to 2.00 g / 3.00 g. Old test events acknowledged.
- [ ] Simulator `.env` ready on the laptop as a **backup** if the hardware link fails.

**On stage**
1. **Block diagram.** All detection is inside the FPGA; the ESP32 is only a network bridge.
2. **Power the Nexys** from the power bank. Boot beep, OLED shows "MPU6050: OK".
3. **Open the web app** (phone or laptop). Live page shows NORMAL, device **online**,
   force ≈ 1.00 g.
4. **Change the accident threshold** (e.g. 3.50 g) in Settings → Save. Show
   "Waiting for device…" → **"Applied on device ✓"**, and the OLED shows the new value.
5. **Crash the toy car.** Buzzer + OLED ACCIDENT + the web turns **red** (phone vibrates).
6. **Open the new event.** Crash waveform with pre/post data, marker at t = 0, peak g, delta-V.
   Press "Zoom ±0.5 s" to show the impact pulse.
7. **Press CLEAR on the web.** pending → sent → done ✓; the FPGA latch clears; status NORMAL.
8. **Pull out the ESP32.** The web shows OFFLINE after about 10 s. Crash again: the FPGA still
   detects and records. Plug the ESP32 back in and the event uploads automatically
   (offline-first). With the simulator, press `o`, `c`, then `o`.

---

## 8. Notes for the hardware team

(The cloud side was built to the plan; these are things to check on the FPGA / ESP32 side.
Nothing in `fpga/` or `esp32/` was changed.)

1. **Two different protocols exist.** The older Vivado project (`FPGA_Accident_BlackBox_Vivado.zip`)
   is not the plan v2 design:

   | | Older Vivado ZIP | Plan v2 (this repo) |
   |---|---|---|
   | UART format | binary `AA 55` + 20-byte payload | ASCII lines (`D`/`H`/`E`/`S`) |
   | Units | milli-g | 1/100 g |
   | Status | codes 0–3 | letters N/W/A/S |
   | Recorder | 4096 records | per-event pre/post samples |
   | JA1/JA2 | UART | I2C |

   This cloud follows **plan v2**. Make sure the FPGA and ESP32 work are both on v2.
2. `n_ev` in the `D` line has no column in `telemetry`. The web counts accidents from the `events`
   table instead.
3. The ESP32 must compute each event's `ts` **once** and keep it in the offline queue. Duplicate
   detection uses `(device, fpga_event_id, ts)`.
4. **Wait for NTP before uploading.** Timestamps before 2024 are rejected with 400.
5. **Telemetry timing.** Send immediately when the status changes, and batch every 5 s otherwise.
6. **One web `config` command becomes `T`, `B`, `M`, `V` on the FPGA.** Report `done` only when
   all four answered `OK`.
7. **A 1200-sample event is about 25 KB of JSON.** On the ESP32-C3, stream it instead of
   building it in RAM.
8. **`dump` works only for events still in the FPGA `event_store`** (last 8). Otherwise report
   `failed`.
9. **Send `fpga_ok`, `mpu_ok`, `oled_ok` in `POST /health`** from the FPGA `H` heartbeat.
   `fpga_ok = false` if no `H` line for 3 s.

Full contract with curl examples: [`docs/API.md`](docs/API.md).
