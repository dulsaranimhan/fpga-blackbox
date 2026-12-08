# FPGA Black Box – Cloud-Connected Accident Recorder

**Project plan and technical specification**
Platform: Digilent Nexys A7-100T (Artix-7 XC7A100T) · MPU6050 · SSD1306 0.96" OLED · active-low buzzer · ESP32-C3 SuperMini · Supabase · Web app

---

## 1. Goal

Build a vehicle "black box" (event data recorder) whose **sensing, signal processing, accident detection, alarm and crash recording all run in FPGA hardware**, and add:

- a **web interface** (accessible from anywhere over the internet),
- **cloud storage of all past data** (telemetry history, accident events with full crash waveforms),
- **remote control and setup** from the web (thresholds, buzzer, clear accident, download black-box data).

### Design principles

| Principle | Meaning |
|---|---|
| **FPGA-centric** | Sensor interface (I2C), maths (√, thresholds, delta-V), decisions, alarm, display and black-box recording are Verilog. The ESP32 never touches the sensors. |
| **ESP32 = network bridge only** | Like a WiFi Pmod: it forwards FPGA data to the cloud and forwards web commands to the FPGA. |
| **Offline-first** | With no WiFi / no internet / no ESP32, the FPGA still detects, beeps, shows on the OLED and keeps the black-box record. Data is uploaded later when the link returns. |
| **Cloud = history + control** | Supabase stores everything and is the single source of truth for settings and commands. |

---

## 2. Current status (done)

| Part | Status | Location |
|---|---|---|
| I2C master (Verilog, 100 kHz, clock stretching) | ✅ done, simulated | `fpga_accident_standalone/i2c_master.v` |
| MPU6050 config + read (±16 g, 44 Hz DLPF, hot-plug) | ✅ done | `accident_standalone_top.v` |
| Force = √(ax²+ay²+az²) in hardware (isqrt), warn ≥ 2.00 g, accident ≥ 3.00 g (latched) | ✅ done | `math_helpers.v` |
| SSD1306 OLED text UI (font ROM, 8 rows) | ✅ done | `font5x7.v` |
| Buzzer (boot beep, warning beep, accident alarm), 7-seg, LED bar, RGB status | ✅ done | top module |
| BTNC clear, CPU_RESET re-init | ✅ done | |
| UART telemetry FPGA → ESP (`D,...` line per sample) + `C` clear command | ✅ done in sim (12/12 tests pass) | |
| ESP32-C3 local WiFi AP dashboard (192.168.4.1), black-box capture in ESP | ✅ compiles | `esp32c3_blackbox_wifi/` |
| **FPGA → ESP UART link on real hardware** | ❌ **not working yet – fix first (Phase 0)** | |

---

## 3. System architecture

```mermaid
flowchart LR
    subgraph CAR["Vehicle / demo car"]
        MPU[MPU6050<br/>accel + gyro]
    end
    subgraph FPGA["Nexys A7 FPGA  (all detection logic)"]
        I2C[I2C master] --> PROC[Force / delta-V /<br/>rollover / free-fall]
        PROC --> DEC[Decision +<br/>event latch]
        PROC --> BB[(Black-box ring<br/>buffer in BRAM)]
        DEC --> BB
        DEC --> OUT[OLED · buzzer ·<br/>7-seg · LEDs]
        CFG[Config registers<br/>thresholds, enables] --> DEC
        UART[UART protocol<br/>engine] --- BB
        UART --- CFG
    end
    subgraph ESP["ESP32-C3  (network bridge)"]
        BR[UART ⇄ HTTPS bridge] --> Q[(Offline queue<br/>LittleFS)]
        BR --> LAP[Local AP dashboard<br/>fallback]
    end
    subgraph CLOUD["Supabase"]
        API[Edge Function<br/>device-api] --> DB[(Postgres)]
        DB --> RT[Realtime]
    end
    WEB[Web app<br/>dashboard · history · control]

    MPU -- I2C --> I2C
    UART -- UART 115200 --> BR
    BR -- HTTPS --> API
    RT -- live updates --> WEB
    WEB -- settings / commands --> DB
```

### Responsibility split

| Layer | Does | Does NOT do |
|---|---|---|
| **FPGA** | Read sensors, compute force/delta-V/tilt, detect events, alarm, OLED, record pre/post-crash samples, apply thresholds, answer commands | Networking |
| **ESP32-C3** | WiFi (home WiFi or phone hotspot), time (NTP), upload to Supabase, poll commands, buffer data when offline, local fallback dashboard | Any sensor reading or accident decision |
| **Supabase** | Store devices, settings, telemetry, events, crash waveforms, command queue; realtime push; auth | Logic that affects safety |
| **Web app** | Live view, history, event analysis, settings, remote commands, CSV export | Talks to the device directly (always via Supabase) |

---

## 4. Hardware and wiring

### Pmod JA pin map (final)

| JA pin | FPGA pin | Signal | Connects to |
|---|---|---|---|
| JA1 | C17 | I2C SCL | MPU6050 SCL + OLED SCL |
| JA2 | D18 | I2C SDA | MPU6050 SDA + OLED SDA |
| JA3 | E18 | `buzzer_n` (active low) | Buzzer IN |
| JA4 | G17 | `esp_tx` (FPGA → ESP) | ESP32-C3 **GPIO3** (RX) *(recommended; currently GPIO20)* |
| JA5 | – | GND | Module GNDs |
| JA6 | – | 3V3 | Module VCCs (**3.3 V only**, also the buzzer) |
| JA7 | D17 | `esp_rx` (ESP → FPGA) | ESP32-C3 **GPIO4** (TX) *(recommended; currently GPIO21)* |
| JA11 | – | GND | ESP32-C3 GND (**common ground is mandatory**) |

> Moving the ESP UART from GPIO20/21 to GPIO3/4 avoids any clash with the ESP32-C3's default UART0 / boot log pins.

### Board buttons

| Button | Function |
|---|---|
| BTNC | Clear accident + peak |
| CPU_RESET | Restart the whole design (re-inits OLED) |
| PROG | ⚠️ Erases the FPGA design (do not press during demo) |

### Demo rig (so a "real" crash can be shown)

1. **Sensor on a toy car (recommended):** only the MPU6050 rides on the car via a 1–1.5 m 4-wire cable (twist SDA with GND, SCL with VCC; I2C lowered to 50 kHz). Nexys, OLED, buzzer and ESP stay on the table. Crash the car into a wall/book stack.
2. **Standalone boot:** write the bitstream to the on-board **QSPI flash** and set the MODE jumper to QSPI, so the board works from a USB power bank without a PC.
3. **Internet at the venue:** use a phone hotspot. **The ESP32-C3 supports 2.4 GHz WiFi only** – set the hotspot to 2.4 GHz / "maximize compatibility".

---

## 5. FPGA design v2 (new work)

### 5.1 New / changed modules

| Module | Purpose |
|---|---|
| `cmd_parser` | Parses ESP → FPGA command lines (section 6.2), writes config registers, triggers dumps |
| `config_regs` | `warn_g100`, `acc_g100`, `buzzer_en`, `rollover_en`, `freefall_en`, `stream_div`; defaults on reset; readable back |
| `ms_timer` | Free-running millisecond counter (uptime), used to timestamp samples and events |
| `blackbox_ram` | BRAM ring buffer of samples `{t_ms, ax, ay, az, force}`; on event: freeze **N_pre** samples before + **N_post** after |
| `event_store` | Keeps the last **8 events** (header + samples) in BRAM until uploaded/acknowledged |
| `event_metrics` | Peak g, **delta-V** (∫ horizontal acceleration over the crash pulse), crash duration |
| `rollover_det` | Tilt from gravity vector: `|az| < 0.5 g` and `|ax| or |ay| > 0.8 g` for > 1 s |
| `freefall_det` | `force < 0.30 g` for > 100 ms |
| `tx_mux` | Serialises telemetry, event headers, sample dumps and ACKs onto one UART |
| `i2c_master` | Raise to **400 kHz** (or keep 100 kHz on long cables) → target ≥ 200 samples/s |

### 5.2 Event types

| Code | Event | Trigger (defaults, configurable from web) |
|---|---|---|
| `A` | Accident / impact | force ≥ 3.00 g |
| `W` | Harsh event / warning | force ≥ 2.00 g |
| `R` | Rollover | tilt rule above |
| `F` | Free-fall / drop | force < 0.30 g for > 100 ms |

### 5.3 Black-box sizing (BRAM)

- Sample = 5 × 16 bit = 80 bit → stored as 2 × 36-bit BRAM words or one 72-bit word (drop `t_ms` low bits).
- At 200 Hz: pre-crash 3 s + post-crash 3 s = **1 200 samples per event** ≈ 12 KB.
- 8 events ≈ 96 KB – fits easily (XC7A100T has 4.8 Mb ≈ 600 KB of BRAM).

---

## 6. UART protocol v2 (FPGA ⇄ ESP32)

115200 baud, 8N1, ASCII lines ending `\n`. Every line ends with `*XX` = XOR checksum of all characters before `*` (hex), so the ESP can drop corrupted lines.

### 6.1 FPGA → ESP

| Type | Format | When |
|---|---|---|
| Telemetry | `D,<t_ms>,<f>,<p>,<ax>,<ay>,<az>,<st>,<n_ev>*XX` | every `stream_div`-th sample (default 20 Hz) |
| Heartbeat | `H,<t_ms>,<fw>,<mpu_ok>,<oled_ok>*XX` | every 1 s (also when the sensor is missing) |
| Event header | `E,<ev_id>,<type>,<t_ms>,<peak>,<dv_cms>,<dur_ms>,<n_pre>,<n_post>,<hz>*XX` | when an event's post-window completes, and on request |
| Event sample | `S,<ev_id>,<i>,<ax>,<ay>,<az>,<f>*XX` | during a dump (`G` command) |
| Dump end | `Z,<ev_id>,<count>*XX` | after the last sample |
| Config | `K,<warn>,<acc>,<buz>,<rol>,<ff>,<div>*XX` | after any config change and on `Q` |
| ACK / NAK | `OK,<cmd>*XX` / `NO,<cmd>,<reason>*XX` | after each command |

All accelerations/forces are signed integers in **1/100 g**; `dv_cms` in cm/s.

### 6.2 ESP → FPGA commands

| Command | Meaning |
|---|---|
| `C` | Clear accident latch + peak |
| `T,<warn>,<acc>` | Set warning / accident thresholds (1/100 g) |
| `B,<0/1>` | Buzzer enable |
| `M,<rol>,<ff>` | Rollover / free-fall detection enable |
| `V,<div>` | Telemetry rate divider |
| `G,<ev_id>` | Dump event samples |
| `X,<ev_id>` | Event uploaded → FPGA may free that slot |
| `Q` | Query config (FPGA answers `K,...`) |
| `P` | Ping (FPGA answers `OK,P`) |
| `Y` | Buzzer test beep (1 s) |

---

## 7. ESP32-C3 firmware v2

### 7.1 Features

1. **WiFi provisioning:** first boot (or button held) → AP `FPGA-BLACKBOX-SETUP` with a small page to choose the home WiFi / phone hotspot and enter the password; saved in NVS (`Preferences`). Normal boot → station mode, auto-reconnect.
2. **Time:** NTP sync (`configTzTime`, Asia/Colombo) → converts FPGA `t_ms` to real timestamps.
3. **Uploader:**
   - telemetry: aggregate to **1 row per second** (avg, max force, last status) → batch upload every 5 s;
   - events: on `E` line → request `G` dump → upload header + samples → send `X` to FPGA.
4. **Command poller:** every 1 s ask the cloud for pending commands → send to FPGA → wait for `OK/NO` → report result.
5. **Config sync:** on boot and on change, push cloud config to the FPGA (`T`, `B`, `M`, `V`), read back with `Q`.
6. **Offline queue:** if HTTPS fails, append to LittleFS (`/queue.jsonl`), retry later, oldest first.
7. **Local fallback dashboard:** keep the current AP dashboard reachable when no internet.
8. **Health:** upload RSSI, uptime, free heap, firmware version, FPGA heartbeat in `devices`.

### 7.2 Libraries

Built-in only: `WiFi`, `HTTPClient`, `WiFiClientSecure`, `Preferences`, `LittleFS`, `WebServer`, `DNSServer`. JSON with **ArduinoJson**.

### 7.3 Device identity

Each ESP has a `device_id` (UUID) and a **device key** (random secret) stored in NVS. The key is sent as header `x-device-key` to the Edge Function. **Never put the Supabase service/secret key on the ESP.**

---

## 8. Cloud backend – Supabase

### 8.1 Why Supabase (vs Firebase)

| Need | Supabase | Firebase |
|---|---|---|
| Relational data (devices → events → samples), SQL queries for reports | ✅ Postgres | ⚠️ NoSQL documents |
| Simple HTTPS insert from ESP32 | ✅ REST / Edge Function | ✅ REST |
| Live updates to the web | ✅ Realtime | ✅ Firestore listeners |
| Auth + row-level security | ✅ | ✅ |
| Fits database coursework / viva | ✅ SQL schema, constraints, indexes | – |

**Decision: Supabase.**
⚠️ Free-plan projects are paused after about a week of low activity – open the project / send data a day before any demo, or schedule a keep-alive.

### 8.2 Database schema

```sql
create table devices (
  id            uuid primary key default gen_random_uuid(),
  name          text not null default 'Nexys Black Box',
  key_hash      text not null,                 -- sha256 of the device key
  fw_version    text,
  last_seen     timestamptz,
  rssi          int,
  uptime_s      bigint,
  fpga_ok       boolean,
  mpu_ok        boolean,
  oled_ok       boolean,
  created_at    timestamptz default now()
);

create table device_config (
  device_id         uuid primary key references devices on delete cascade,
  warn_g100         int  not null default 200 check (warn_g100 between 50 and 1600),
  acc_g100          int  not null default 300 check (acc_g100 between 100 and 1600),
  buzzer_enabled    boolean not null default true,
  rollover_enabled  boolean not null default true,
  freefall_enabled  boolean not null default true,
  stream_div        int  not null default 10,
  updated_at        timestamptz default now(),
  applied_at        timestamptz                  -- set when the FPGA confirmed it
);

create table telemetry (                          -- 1 row per second
  id            bigserial primary key,
  device_id     uuid references devices on delete cascade,
  ts            timestamptz not null,
  force_g100    int,
  max_force_g100 int,
  peak_g100     int,
  ax int, ay int, az int,
  status        char(1)                          -- N W A S
);
create index on telemetry (device_id, ts desc);

create table events (
  id            bigserial primary key,
  device_id     uuid references devices on delete cascade,
  fpga_event_id int,
  ts            timestamptz not null,
  type          char(1) check (type in ('A','W','R','F')),
  peak_g100     int,
  delta_v_cms   int,
  duration_ms   int,
  pre_samples   int,
  post_samples  int,
  sample_hz     real,
  acknowledged  boolean default false,
  notes         text,
  created_at    timestamptz default now()
);
create index on events (device_id, ts desc);

create table event_samples (                      -- whole crash waveform in one row
  event_id  bigint primary key references events on delete cascade,
  ax int[], ay int[], az int[], force int[]
);

create table commands (
  id          bigserial primary key,
  device_id   uuid references devices on delete cascade,
  type        text check (type in ('clear','config','buzzer_test','dump','ping')),
  payload     jsonb,
  status      text not null default 'pending'
              check (status in ('pending','sent','done','failed')),
  result      text,
  created_by  uuid references auth.users,
  created_at  timestamptz default now(),
  done_at     timestamptz
);
```

### 8.3 Edge Function `device-api` (used only by the ESP)

| Method + path | Body / result |
|---|---|
| `POST /telemetry` | array of 1 s rows |
| `POST /event` | header + sample arrays → returns `event_id` |
| `GET /commands` | pending commands (marks them `sent`) |
| `POST /commands/:id` | `{status, result}` |
| `GET /config` | current `device_config` |
| `POST /health` | RSSI, uptime, flags |

The function checks `x-device-key` against `devices.key_hash`, then writes with the server-side key.

### 8.4 Security (RLS)

- RLS **on** for every table.
- Signed-in users (Supabase Auth): `select` all device data; `update` `device_config`; `insert` into `commands`.
- No direct writes from anonymous clients; device writes only through `device-api`.

### 8.5 Data volume

- Telemetry at 1 row/s ≈ 86 400 rows/day → add a daily clean-up (keep 7–30 days) or upload only while "recording" is switched on from the web.
- Events are small (≈ 1 200 samples × 4 values) and kept forever.

---

## 9. Web application

### 9.1 Stack

React + Vite (or Next.js), `@supabase/supabase-js`, Chart.js (or Recharts), Tailwind. Hosted free on Vercel / Netlify. Login with Supabase Auth (email).

### 9.2 Pages

| Page | Content |
|---|---|
| **Live** | Status card (NORMAL / WARNING / ACCIDENT / NO SENSOR / OFFLINE), force gauge, peak, X/Y/Z, live chart (Realtime), device health, **CLEAR** and **TEST BUZZER** buttons |
| **History** | Telemetry chart by time range (hour / day / week), max-force table, CSV export |
| **Events** | List of events (time, type, peak g, delta-V), filters, "new" badge |
| **Event detail** | Crash waveform (ax, ay, az, force) with crash marker, pre/post windows, metrics, notes, CSV download, "acknowledge" |
| **Settings** | Warning / accident thresholds (sliders), buzzer on/off, rollover / free-fall enable, telemetry rate; shows "applied on device ✓" when the FPGA confirms |
| **Device** | Last seen, RSSI, firmware, FPGA/MPU/OLED status, command log |

### 9.3 Command flow

```mermaid
sequenceDiagram
    participant U as Web user
    participant S as Supabase
    participant E as ESP32-C3
    participant F as FPGA
    U->>S: insert commands(type='clear')
    loop every 1 s
        E->>S: GET /commands
    end
    S-->>E: pending: clear
    E->>F: C\n
    F-->>E: OK,C*XX
    E->>S: POST /commands/:id {status: done}
    S-->>U: Realtime update → "Cleared ✓"
```

### 9.4 Accident flow

```mermaid
sequenceDiagram
    participant F as FPGA
    participant E as ESP32-C3
    participant S as Supabase
    participant W as Web app
    F->>F: force ≥ threshold → latch, buzzer, OLED
    F-->>E: D,...,A,... (live status)
    E->>S: telemetry status A
    S-->>W: Realtime → red ACCIDENT screen
    F->>F: record post-crash window
    F-->>E: E,<id>,A,... (event header)
    E->>F: G,<id>
    F-->>E: S,... × N, Z,<id>
    E->>S: POST /event (header + waveform)
    E->>F: X,<id>
    S-->>W: new event in list + waveform
```

---

## 10. Roadmap

### Phase 0 – Fix the FPGA → ESP UART link (blocker)
- [ ] Check wiring: JA4 → ESP **RX** pin, common GND, JA4 is in the same row as JA1–JA3
- [ ] Move ESP UART to GPIO3 (RX) / GPIO4 (TX)
- [ ] Confirm `FPGA:OK lines:...` in the ESP Serial Monitor
- [ ] (If still failing) add a debug mirror of `esp_tx` to the Nexys USB-UART to see the FPGA output on the PC

### Phase 1 – FPGA v2
- [ ] Telemetry independent of sensor state + heartbeat (`H`)
- [ ] Command parser + config registers (`T B M V Q P Y C`)
- [ ] ms timer, BRAM ring buffer, event store, dump (`G/S/Z/X`)
- [ ] delta-V, rollover, free-fall detectors
- [ ] Checksums, 400 kHz I2C, ≥ 200 Hz sampling
- [ ] Testbench for every command + event type; build; write to QSPI flash

### Phase 2 – Supabase
- [ ] Create project, run schema SQL, enable RLS policies
- [ ] Edge Function `device-api` + device key
- [ ] Clean-up job for old telemetry

### Phase 3 – ESP32 firmware v2
- [ ] WiFi provisioning portal + NVS
- [ ] NTP, uploader, offline queue, command poller, config sync
- [ ] Keep local AP dashboard as fallback

### Phase 4 – Web app
- [ ] Auth, Live page with Realtime
- [ ] History, Events, Event detail with waveform + CSV
- [ ] Settings + command buttons with "applied ✓" feedback
- [ ] Deploy to Vercel / Netlify

### Phase 5 – Demo rig and polish
- [ ] Toy-car sensor mount with long cable (50 kHz I2C)
- [ ] Power bank + QSPI boot
- [ ] Phone hotspot (2.4 GHz) test at the venue
- [ ] Block diagram + demo video for the report

---

## 11. Test plan

| Level | Test |
|---|---|
| FPGA simulation | I2C model of MPU6050 + SSD1306; scripted crashes; check telemetry lines, events, dumps, every command, checksum errors, sensor unplug/replug |
| FPGA on board | Shake test vs. phone accelerometer app; drop test (free-fall); tilt test (rollover) |
| ESP | Feed recorded FPGA lines from a PC USB-UART; Wi-Fi drop and recovery; offline queue replay |
| Cloud | Insert/query with SQL editor; RLS: anonymous user cannot read/write |
| End-to-end | Crash → web shows ACCIDENT < 2 s → event waveform appears → CLEAR from web clears the FPGA latch → settings change applied on device |

---

## 12. Demo script (5 minutes)

1. Show the block diagram: **all detection inside the FPGA**, ESP32 only as a network bridge.
2. Power the Nexys from a power bank (QSPI boot) → boot beep, OLED "MPU6050: OK".
3. Open the web app on a laptop/phone → Live page, device online.
4. Change the accident threshold from the web → OLED / web show "applied".
5. Crash the toy car → buzzer + OLED ACCIDENT + web turns red.
6. Open the new event → crash waveform with pre/post data, peak g, delta-V.
7. Press CLEAR on the web → FPGA clears.
8. Pull the ESP32 out → crash again → FPGA still detects and records; plug ESP back → event uploads automatically (offline-first).

---

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| FPGA ⇄ ESP UART not working | Phase 0 checks, GPIO3/4, USB-UART debug mirror |
| No 2.4 GHz WiFi at venue | Phone hotspot in 2.4 GHz mode; local AP dashboard fallback |
| Supabase free project paused | Activity the day before; keep-alive schedule |
| Long I2C cable unreliable | 50 kHz, twisted pairs, short as possible, keep module pull-ups |
| MPU6050 saturates at 16 g in hard crashes | Use soft crashes for demo; note limitation; optional higher-range sensor (ADXL375 / H3LIS331) later |
| FPGA design lost on power cycle | Program QSPI flash |
| PROG button pressed during demo | Tape over it / tell the team |

---

## 14. Repository structure

```
fpga-blackbox/
├── fpga/
│   ├── rtl/            # top, i2c_master, uart_rx/tx, cmd_parser, blackbox_ram, ...
│   ├── sim/            # testbenches + I2C device models
│   ├── constraints/    # Nexys A7 XDC
│   └── scripts/        # create_project.tcl, build.tcl, program_flash.tcl
├── esp32/
│   └── blackbox_bridge/   # Arduino sketch
├── supabase/
│   ├── migrations/     # schema.sql, rls.sql
│   └── functions/device-api/
├── web/                # React app
└── docs/               # this plan, block diagrams, demo notes
```

---

## 15. Open decisions

- [ ] Final ESP UART pins (GPIO3/4 vs GPIO20/21)
- [ ] Sample rate target (100 Hz vs 200 Hz) and I2C speed with the long cable
- [ ] Telemetry upload rate (1 Hz always, or only while "recording" is on)
- [ ] Web framework (React + Vite vs Next.js) and hosting (Vercel vs Netlify)
- [ ] Add GPS (location + speed) and/or GSM SMS alert later?
