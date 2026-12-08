#!/usr/bin/env node
// =====================================================================
// api-test: checks every device-api route against a running backend.
// Uses the same .env as the simulator (DEVICE_ID, DEVICE_KEY, API_URL).
//
// Usage:  node tools/api-test/api-test.mjs [path/to/.env]
//
// It sends real data (a few telemetry rows, one test event with
// fpga_event_id 9999, one health report). Run it on a test device.
// It cannot create commands itself (only logged-in web users can), so
// the commands test only checks that GET /commands answers.
// =====================================================================
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const envFile = process.argv[2] ?? join(here, "..", "device-sim", ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { DEVICE_ID, DEVICE_KEY, API_URL } = process.env;
if (!DEVICE_ID || !DEVICE_KEY || !API_URL) {
  console.error("Need DEVICE_ID, DEVICE_KEY and API_URL (in tools/device-sim/.env or the environment)");
  process.exit(1);
}

let pass = 0;
let fail = 0;

async function call(method, path, body, key = DEVICE_KEY) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "x-device-id": DEVICE_ID, "x-device-key": key, "Content-Type": "application/json" },
    body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let data;
  try {
    data = JSON.parse(text);
  } catch {
    data = text;
  }
  return { status: res.status, data };
}

function check(name, cond, info) {
  if (cond) {
    pass++;
    console.log(`  PASS  ${name}`);
  } else {
    fail++;
    console.log(`  FAIL  ${name}  ->  ${JSON.stringify(info)}`);
  }
}

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
const row = (ms, extra = {}) => ({
  ts: iso(ms), force_g100: 101, max_force_g100: 108, peak_g100: 120, ax: 2, ay: -3, az: 100, status: "N", ...extra,
});

console.log(`device-api tests against ${API_URL}\n`);

// --- authentication
let r = await call("GET", "/config", undefined, "this-is-a-wrong-device-key");
check("wrong x-device-key -> 401", r.status === 401, r);
r = await fetch(`${API_URL}/config`);
check("no headers -> 401", r.status === 401, r.status);

// --- config
r = await call("GET", "/config");
check("GET /config -> 200 with thresholds", r.status === 200 && typeof r.data.warn_g100 === "number", r);

// --- telemetry
const base = Math.floor(now / 1000) * 1000 - 120_000; // 2 minutes ago, whole seconds
const rows = [row(base), row(base + 1000), row(base + 2000)];
r = await call("POST", "/telemetry", { rows });
check("POST /telemetry 3 rows -> inserted 3", r.status === 200 && r.data.inserted === 3, r);
r = await call("POST", "/telemetry", { rows });
check("same rows again -> inserted 0 (duplicates ignored)", r.status === 200 && r.data.inserted === 0, r);
r = await call("POST", "/telemetry", { rows: [] });
check("0 rows -> 400", r.status === 400, r);
r = await call("POST", "/telemetry", { rows: Array.from({ length: 61 }, (_, i) => row(base - 100_000 + i * 1000)) });
check("61 rows -> 400", r.status === 400, r);
r = await call("POST", "/telemetry", { rows: [row(base + 3000, { status: "X" })] });
check("bad status -> 400", r.status === 400, r);
r = await call("POST", "/telemetry", { rows: [row(base + 3000, { force_g100: 3201 })] });
check("force 3201 -> 400", r.status === 400, r);
r = await call("POST", "/telemetry", { rows: [row(base + 3000, { ax: -150 })] });
check("negative axis is allowed", r.status === 200 && r.data.inserted === 1, r);
r = await call("POST", "/telemetry", { rows: [{ ...row(0), ts: "1970-01-01T00:00:05Z" }] });
check("1970 timestamp (no NTP) -> 400", r.status === 400, r);
r = await call("POST", "/telemetry", "{not json");
check("invalid JSON -> 400", r.status === 400, r);

// --- event
const n = 10;
const ev = {
  fpga_event_id: 9999, ts: iso(base), type: "A", peak_g100: 412, delta_v_cms: 85, duration_ms: 120,
  pre_samples: 5, post_samples: 5, sample_hz: 200,
  ax: Array(n).fill(0), ay: Array(n).fill(0), az: Array(n).fill(100), force: Array.from({ length: n }, (_, i) => (i === 5 ? 412 : 100)),
};
r = await call("POST", "/event", ev);
check("POST /event -> event_id", r.status === 200 && Number.isInteger(r.data.event_id), r);
const firstId = r.data.event_id;
r = await call("POST", "/event", ev);
check("same event again -> same event_id (idempotent)", r.status === 200 && r.data.event_id === firstId, r);
r = await call("POST", "/event", { ...ev, force: ev.force.slice(1) });
check("array length != pre+post -> 400", r.status === 400, r);
r = await call("POST", "/event", { ...ev, type: "Q" });
check("bad event type -> 400", r.status === 400, r);
r = await call("POST", "/event", { ...ev, pre_samples: 2001, post_samples: 2000 });
check("more than 4000 samples -> 400", r.status === 400, r);

// --- commands
r = await call("GET", "/commands");
check("GET /commands -> list", r.status === 200 && Array.isArray(r.data.commands), r);
r = await call("POST", "/commands/999999999", { status: "done", result: "OK,P" });
check("unknown command id -> 404", r.status === 404, r);
r = await call("POST", "/commands/1", { status: "maybe" });
check("bad command status -> 400", r.status === 400, r);
r = await call("POST", "/commands/abc", { status: "done" });
check("non-numeric command id -> 400", r.status === 400, r);

// --- health
r = await call("POST", "/health", { fw_version: "2.0.0", rssi: -61, uptime_s: 5234, fpga_ok: true, mpu_ok: true, oled_ok: true });
check("POST /health -> ok", r.status === 200 && r.data.ok === true, r);
r = await call("POST", "/health", { rssi: "strong" });
check("bad rssi -> 400", r.status === 400, r);

// --- routing
r = await call("GET", "/telemetry");
check("wrong method -> 405", r.status === 405, r);
r = await call("GET", "/nothing-here");
check("unknown route -> 404", r.status === 404, r);

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
