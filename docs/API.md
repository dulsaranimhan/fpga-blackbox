# device-api – contract for the ESP32 firmware

`device-api` is a Supabase Edge Function. It is the **only** way the ESP32 (or the
simulator in `tools/device-sim`) talks to the cloud. The ESP32 never connects to the
database directly and never holds a Supabase key.

**Keep this contract stable.** The web app, the simulator and the ESP32 firmware all
depend on it. Any change must be agreed first and written here.

## Base URL

```
https://<project-ref>.supabase.co/functions/v1/device-api
```

Local development (`supabase start`): `http://127.0.0.1:54321/functions/v1/device-api`

## Authentication

Every request carries two headers:

| Header | Value |
|---|---|
| `x-device-id` | the device UUID printed by `tools/create-device` |
| `x-device-key` | the secret device key printed by `tools/create-device` (16–200 chars) |

The function computes `SHA-256(x-device-key)` (lower-case hex) and compares it with
`devices.key_hash`. If the device is unknown or the key is wrong, the answer is
**401**. Every accepted request sets `devices.last_seen = now()`. The web app shows
the device as **OFFLINE** when `last_seen` is more than 10 s old, so the ESP32 should
make at least one request every few seconds. The 1 s command poll already does this.

No `Authorization` / `apikey` header is needed. The function is deployed with JWT
checking turned off (`verify_jwt = false`) because it checks the device key itself.

## Units

| Value | Unit |
|---|---|
| `force_g100`, `max_force_g100`, `peak_g100`, `ax`, `ay`, `az`, thresholds | integer, **1/100 g** (102 = 1.02 g). Axes are signed. |
| `delta_v_cms` | integer, cm/s |
| `duration_ms` | integer, ms |
| `ts` | ISO 8601 UTC string, e.g. `2026-12-08T08:30:01Z` |

Timestamps before 2024 (ESP32 clock not set by NTP yet) or more than 5 min in the
future are rejected with 400. **Wait for NTP before uploading.**

## Errors

Every error is JSON:

```json
{ "error": "bad_request", "message": "rows[0].status must be one of N, W, A, S" }
```

| HTTP | `error` | Meaning | What the ESP32 should do |
|---|---|---|---|
| 400 | `bad_request` | body failed validation (message says what) | drop the item (resending will fail again) and log it |
| 401 | `unauthorized` | missing / wrong device id or key | stop, check the NVS credentials |
| 404 | `not_found` | unknown route, or command id not for this device | log |
| 405 | `method_not_allowed` | wrong HTTP method | fix the firmware |
| 500 | `db_error` / `internal` | server problem | keep the item in the offline queue and retry later |

Network errors and 5xx → keep the data in the LittleFS queue and retry (oldest first).

---

## `POST /telemetry`

Upload 1–60 one-second rows (the ESP32 aggregates the FPGA `D,...` lines).

```json
{
  "rows": [
    { "ts": "2026-12-08T08:30:01Z", "force_g100": 102, "max_force_g100": 130,
      "peak_g100": 412, "ax": 0, "ay": -20, "az": 100, "status": "N" }
  ]
}
```

| Field | Rule |
|---|---|
| `ts` | ISO 8601, see above |
| `force_g100`, `max_force_g100`, `peak_g100` | integer 0 … 3200 |
| `ax`, `ay`, `az` | integer −3200 … 3200 |
| `status` | `N` normal, `W` warning, `A` accident (latched), `S` sensor missing |

Response: `{"inserted": n}`. Rows whose `(device, ts)` already exists are skipped, so
resending the offline queue is safe (`inserted` then counts only new rows).

**Timing rule:** batch every 5 s normally, but **send immediately when `status`
changes** (e.g. N→A). The web app must turn red within 2 s of a crash.

```bash
curl -X POST "$API_URL/telemetry" \
  -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"rows":[{"ts":"2026-12-08T08:30:01Z","force_g100":102,"max_force_g100":130,"peak_g100":412,"ax":0,"ay":-20,"az":100,"status":"N"}]}'
# {"inserted":1}
```

## `POST /event`

Upload one event header + its whole waveform (after the FPGA `E` line and the
`G` dump `S ... Z`).

```json
{
  "fpga_event_id": 3, "ts": "2026-12-08T08:30:01Z", "type": "A",
  "peak_g100": 412, "delta_v_cms": 85, "duration_ms": 120,
  "pre_samples": 600, "post_samples": 600, "sample_hz": 200,
  "ax": [ ... 1200 ints ... ], "ay": [ ... ], "az": [ ... ], "force": [ ... ]
}
```

| Field | Rule |
|---|---|
| `fpga_event_id` | integer 0 … 65535 (the FPGA event slot / id) |
| `ts` | time of the crash moment (sample index `pre_samples`) |
| `type` | `A` accident/impact, `W` harsh event, `R` rollover, `F` free-fall |
| `peak_g100` | integer 0 … 3200 |
| `delta_v_cms` | integer 0 … 100000 |
| `duration_ms` | integer 0 … 600000 |
| `pre_samples`, `post_samples` | integers ≥ 0, sum 1 … 4000 |
| `sample_hz` | number 1 … 10000 |
| `ax`, `ay`, `az` | arrays of exactly `pre_samples + post_samples` integers, −3200 … 3200 |
| `force` | same length, integers 0 … 3200 |

Response: `{"event_id": 123}`.

**Idempotent:** the same `(device, fpga_event_id, ts)` always returns the same
`event_id`; a second upload replaces the stored waveform (used by the `dump` command).
The ESP32 must compute `ts` once and store it with the queued event, so a retry after a
reboot sends the **same** `ts`. After a 200, send `X,<ev_id>` to the FPGA.

Size: 1200 samples × 4 arrays ≈ 25 KB of JSON. On the ESP32-C3, stream the body
instead of building it in RAM. Max body size is 512 KB.

```bash
curl -X POST "$API_URL/event" \
  -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"fpga_event_id":3,"ts":"2026-12-08T08:30:01Z","type":"A","peak_g100":412,"delta_v_cms":85,"duration_ms":120,"pre_samples":2,"post_samples":2,"sample_hz":200,"ax":[0,5,300,10],"ay":[0,0,-40,0],"az":[100,100,150,100],"force":[100,101,412,101]}'
# {"event_id":1}
```

## `GET /commands`

Poll every 1 s. Returns the pending commands (oldest first, max 20) and marks them
`sent`.

```json
{ "commands": [ { "id": 5, "type": "clear", "payload": {} } ] }
```

| `type` | `payload` | FPGA lines to send | Report |
|---|---|---|---|
| `clear` | `{}` | `C` | `done` + `OK,C` |
| `config` | `{"warn_g100":200,"acc_g100":300,"buzzer_enabled":true,"rollover_enabled":true,"freefall_enabled":true,"stream_div":10}` | `T,<warn>,<acc>` `B,<0/1>` `M,<rol>,<ff>` `V,<div>` | `done` only when **all four** got `OK`; otherwise `failed` with the `NO` line |
| `buzzer_test` | `{}` | `Y` | `OK,Y` |
| `dump` | `{"fpga_event_id":3}` | `G,3` then upload with `POST /event` | `done` after the upload, `failed` if the FPGA no longer has it (it keeps the last 8 events) |
| `ping` | `{}` | `P` | `OK,P` |

Command lifetime (server rules):
- a command still `pending` 2 minutes after it was created is not delivered any more;
  it becomes `failed` with result `expired` (so an old CLEAR or BUZZER TEST never runs
  by surprise when the device comes back online);
- a command `sent` but not answered within 2 minutes becomes `failed` / `timeout`.

```bash
curl "$API_URL/commands" -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY"
# {"commands":[{"id":5,"type":"clear","payload":{}}]}
```

## `POST /commands/{id}`

Report the FPGA answer for a command.

```json
{ "status": "done",   "result": "OK,C" }
{ "status": "failed", "result": "NO,T,range" }
```

`status` is `done` or `failed`; `result` is an optional string (≤ 200 chars), normally
the FPGA `OK,...` / `NO,...` line without the checksum.

Response: `{"ok": true}`. Unknown id (or an id of another device) → 404.
If a `config` command is `done` **and** it is the newest config command for the device,
the server sets `device_config.applied_at = now()` and the web app shows
"Applied on device ✓".

```bash
curl -X POST "$API_URL/commands/5" \
  -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY" \
  -H "Content-Type: application/json" -d '{"status":"done","result":"OK,C"}'
# {"ok":true}
```

## `GET /config`

The current settings for this device (use on boot to push them to the FPGA with
`T`, `B`, `M`, `V`, then read back with `Q`).

```json
{
  "device_id": "0d6c…", "warn_g100": 200, "acc_g100": 300,
  "buzzer_enabled": true, "rollover_enabled": true, "freefall_enabled": true,
  "stream_div": 10, "updated_at": "2026-12-08T08:00:00+00:00", "applied_at": null
}
```

```bash
curl "$API_URL/config" -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY"
```

## `POST /health`

Every 10 s. All fields optional, but send at least one.

```json
{ "fw_version": "2.0.0", "rssi": -61, "uptime_s": 5234,
  "fpga_ok": true, "mpu_ok": true, "oled_ok": true }
```

| Field | Rule |
|---|---|
| `fw_version` | string ≤ 32 chars |
| `rssi` | integer −127 … 0 (dBm) |
| `uptime_s` | integer ≥ 0 (ESP32 uptime) |
| `fpga_ok` | `true` if an FPGA `H` heartbeat arrived in the last 3 s |
| `mpu_ok`, `oled_ok` | from the last `H` line |

Response: `{"ok": true}`.

```bash
curl -X POST "$API_URL/health" \
  -H "x-device-id: $DEVICE_ID" -H "x-device-key: $DEVICE_KEY" \
  -H "Content-Type: application/json" \
  -d '{"fw_version":"2.0.0","rssi":-61,"uptime_s":5234,"fpga_ok":true,"mpu_ok":true,"oled_ok":true}'
```

---

## Request budget (Supabase Free plan)

The Free plan includes 500 000 Edge Function calls per month. A device online all the
time makes about 1 (command poll) + 0.2 (telemetry) + 0.1 (health) ≈ 1.3 calls/s
≈ 112 000 per day, so the free quota lasts about 4–5 days of non-stop running. For
demos this is fine; do not leave the device (or the simulator) running for weeks.

## Testing the API

`tools/api-test/api-test.mjs` runs 25 checks against a running backend (wrong key → 401,
duplicates ignored, validation errors, idempotent events, …):

```bash
node tools/api-test/api-test.mjs            # uses tools/device-sim/.env
```
