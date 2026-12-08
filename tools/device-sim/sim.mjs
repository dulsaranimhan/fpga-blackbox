#!/usr/bin/env node
// =====================================================================
// device-sim: a software stand-in for the ESP32-C3 + FPGA.
//
// It talks to the cloud ONLY through device-api, exactly like the real
// ESP32 will, so the backend cannot tell the difference. It lets the
// web app be developed and demonstrated without the hardware.
//
// What it does (same timing as the ESP32 firmware plan):
//   every 1 s   make one telemetry row (about 1.00 g + noise)
//   every 5 s   upload the queued rows (immediately if the status changes)
//   every 10 s  POST /health
//   every 1 s   GET /commands, act like the FPGA, POST /commands/{id}
//   crash       status A (latched) + a 600 + 600 sample waveform at 200 Hz,
//               uploaded with POST /event after the post-crash window
//
// The "FPGA" part (deciding N / W / A, using the thresholds) is
// simulated here only because there is no FPGA; in the real system that
// logic is in Verilog, never in the ESP32 or the cloud.
//
// Keys:  c = crash   w = harsh event (warning level)   o = network on/off
//        s = sensor missing on/off   q = quit
// Options:
//   --crash-every <s>     automatic crash every <s> seconds
//   --offline [s]         start with the network down for s seconds (default 30),
//                         data is queued and uploaded when it comes back
//   --sensor-missing      start with the MPU6050 "unplugged" (status S)
//   --env <file>          .env file (default: tools/device-sim/.env)
// .env:  DEVICE_ID, DEVICE_KEY, API_URL
// =====================================================================
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import readline from "node:readline";

// ------------------------------------------------------------- options
const args = process.argv.slice(2);
const opt = (name) => args.indexOf(name);
const here = dirname(fileURLToPath(import.meta.url));
const envFile = opt("--env") >= 0 ? args[opt("--env") + 1] : join(here, ".env");
if (existsSync(envFile)) process.loadEnvFile(envFile);

const { DEVICE_ID, DEVICE_KEY, API_URL } = process.env;
if (!DEVICE_ID || !DEVICE_KEY || !API_URL) {
  console.error("Set DEVICE_ID, DEVICE_KEY and API_URL in tools/device-sim/.env (see .env.example)");
  process.exit(1);
}

const crashEvery = opt("--crash-every") >= 0 ? Number(args[opt("--crash-every") + 1]) : 0;
let offlineSeconds = 0;
if (opt("--offline") >= 0) {
  const v = Number(args[opt("--offline") + 1]);
  offlineSeconds = Number.isFinite(v) && v > 0 ? v : 30;
}

// ------------------------------------------------------- FPGA-like state
const SAMPLE_HZ = 200;
const PRE = 600; // 3 s before the crash
const POST = 600; // 3 s after the crash
const FW = "sim-2.0.0";
const startedAt = Date.now();

const fpga = {
  status: "N", // N W A S (A is latched until CLEAR)
  peak: 0, // highest force since the last clear (1/100 g)
  warn: 200,
  acc: 300,
  buzzer: true,
  rollover: true,
  freefall: true,
  streamDiv: 10,
  sensorMissing: opt("--sensor-missing") >= 0,
  nextEventId: 1,
  events: [], // last 8 events kept for 'dump' (like the FPGA event_store)
  pendingPulse: null, // {peakG100, kind} for the current second
};

let online = offlineSeconds === 0;
const telemetryQueue = []; // like /queue.jsonl on the ESP32
const eventQueue = [];
let lastSentStatus = null;
let sending = false;

// ------------------------------------------------------------- helpers
const rnd = (a, b) => a + Math.random() * (b - a);
const gauss = (sd) => {
  // Box-Muller normal noise
  const u = 1 - Math.random();
  const v = Math.random();
  return sd * Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
};
const clamp = (x, lo, hi) => Math.max(lo, Math.min(hi, x));
const g = (v) => (v / 100).toFixed(2);
const time = () => new Date().toISOString().slice(11, 19);
const log = (...m) => console.log(`[${time()}]`, ...m);

class HttpError extends Error {
  constructor(status, body) {
    super(`HTTP ${status} ${body}`);
    this.status = status;
  }
}

async function api(method, path, body) {
  if (!online) throw new Error("network down (simulated)");
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { "x-device-id": DEVICE_ID, "x-device-key": DEVICE_KEY, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(10_000),
  });
  const text = await res.text();
  if (!res.ok) throw new HttpError(res.status, text);
  return text ? JSON.parse(text) : null;
}

// --------------------------------------------------- crash waveform
// Builds 600 pre + 600 post samples at 200 Hz. The impact is a half-sine
// deceleration pulse followed by a damped ringing, with sensor noise
// everywhere. Values in 1/100 g, axes clipped to +/-16 g like the MPU6050.
// Like the FPGA trigger, sample 600 (t = 0) is the FIRST sample whose
// force reaches the threshold (accident level for type A, warning level
// for type W).
function makeWaveform(targetPeak) {
  const EXTRA = 200; // generate a bit more, then cut the window around the trigger
  const total = PRE + POST + EXTRA;
  const pulseStart = PRE + EXTRA / 2;
  const X = new Array(total);
  const Y = new Array(total);
  const Z = new Array(total);
  const F = new Array(total);
  const pulseMs = rnd(60, 140);
  const pulseN = Math.round((pulseMs / 1000) * SAMPLE_HZ);
  const side = rnd(-0.35, 0.35); // part of the hit that is sideways
  const amp = targetPeak / Math.sqrt(1 + side * side + 0.04);
  const ringN = Math.round(0.35 * SAMPLE_HZ);

  for (let i = 0; i < total; i++) {
    const t = i / SAMPLE_HZ;
    // driving: small vibration + noise, gravity on Z
    let x = 3 * Math.sin(2 * Math.PI * 11 * t) + gauss(2);
    let y = 2 * Math.sin(2 * Math.PI * 7 * t) + gauss(2);
    let z = 100 + 2 * Math.sin(2 * Math.PI * 13 * t) + gauss(2);
    const k = i - pulseStart;
    if (k >= 0 && k < pulseN) {
      const s = Math.sin((Math.PI * k) / pulseN);
      x += -amp * s; // deceleration (car hits something in front)
      y += amp * side * s;
      z += amp * 0.2 * s;
    } else if (k >= pulseN && k < pulseN + ringN) {
      const r = (k - pulseN) / SAMPLE_HZ;
      const d = Math.exp(-r * 12) * Math.sin(2 * Math.PI * 9 * r);
      x += amp * 0.25 * d;
      y += -amp * 0.1 * d;
    }
    X[i] = Math.round(clamp(x, -1600, 1600));
    Y[i] = Math.round(clamp(y, -1600, 1600));
    Z[i] = Math.round(clamp(z, -1600, 1600));
    F[i] = Math.round(Math.sqrt(X[i] ** 2 + Y[i] ** 2 + Z[i] ** 2));
  }

  const peak = Math.max(...F);
  const type = peak >= fpga.acc ? "A" : peak >= fpga.warn ? "W" : null;
  if (!type) return { type: null, peak };
  const trigger = type === "A" ? fpga.acc : fpga.warn;
  let c = pulseStart;
  while (F[c] < trigger) c++;
  const from = c - PRE;
  const cut = (arr) => arr.slice(from, from + PRE + POST);

  // metrics (the FPGA event_metrics module would do this)
  let dv = 0; // integral of horizontal acceleration over the pulse
  let durN = 0;
  for (let i = pulseStart; i < pulseStart + pulseN + ringN; i++) {
    const h = Math.sqrt(X[i] ** 2 + Y[i] ** 2); // 1/100 g
    if (i < pulseStart + pulseN) dv += ((h / 100) * 9.81) / SAMPLE_HZ; // m/s
    if (h > 50) durN++; // above 0.5 g
  }
  return {
    type, peak,
    ax: cut(X), ay: cut(Y), az: cut(Z), force: cut(F),
    delta_v_cms: Math.round(dv * 100),
    duration_ms: Math.round((durN * 1000) / SAMPLE_HZ),
  };
}

// Called when a crash / harsh event happens. Like the FPGA: decide the
// type from the CURRENT thresholds, latch A, record, upload later.
function impact(targetPeak) {
  if (fpga.sensorMissing) {
    log("sensor missing - the FPGA cannot detect anything");
    return;
  }
  const crashTime = new Date();
  const w = makeWaveform(targetPeak);
  const type = w.type;

  fpga.pendingPulse = { peak: w.peak };
  fpga.peak = Math.max(fpga.peak, w.peak);
  if (type === "A") {
    fpga.status = "A";
    log(`CRASH  peak ${g(w.peak)} g  (accident >= ${g(fpga.acc)} g)  -> status A, ${fpga.buzzer ? "BUZZER ON" : "buzzer disabled"}`);
  } else if (type === "W") {
    log(`HARSH  peak ${g(w.peak)} g  (warning >= ${g(fpga.warn)} g, accident ${g(fpga.acc)} g)`);
  } else {
    log(`bump   peak ${g(w.peak)} g  below the warning threshold - no event`);
    return;
  }

  const ev = {
    fpga_event_id: fpga.nextEventId++,
    ts: crashTime.toISOString(), // computed ONCE and kept in the queue
    type,
    peak_g100: w.peak,
    delta_v_cms: w.delta_v_cms,
    duration_ms: w.duration_ms,
    pre_samples: PRE,
    post_samples: POST,
    sample_hz: SAMPLE_HZ,
    ax: w.ax, ay: w.ay, az: w.az, force: w.force,
  };
  fpga.events.push(ev);
  if (fpga.events.length > 8) fpga.events.shift();

  // The FPGA finishes the 3 s post-crash window, then the ESP uploads it.
  setTimeout(() => {
    eventQueue.push(ev);
    log(`event #${ev.fpga_event_id} (${type}) recorded: ${PRE}+${POST} samples, dv ${ev.delta_v_cms} cm/s, ${ev.duration_ms} ms`);
    flush();
  }, (POST / SAMPLE_HZ) * 1000);
}

// ------------------------------------------------- 1 Hz telemetry row
function makeRow() {
  const ts = new Date(Math.floor(Date.now() / 1000) * 1000).toISOString();
  if (fpga.sensorMissing) {
    return { ts, force_g100: 0, max_force_g100: 0, peak_g100: fpga.peak, ax: 0, ay: 0, az: 0, status: "S" };
  }
  const ax = Math.round(gauss(3));
  const ay = Math.round(gauss(3));
  const az = Math.round(100 + gauss(2));
  let force = Math.round(Math.sqrt(ax * ax + ay * ay + az * az));
  let max = force + Math.round(Math.abs(gauss(3)));
  if (fpga.pendingPulse) {
    max = fpga.pendingPulse.peak;
    force = Math.round(force + (max - force) * 0.15); // 1 s average includes a bit of the pulse
    fpga.pendingPulse = null;
  }
  fpga.peak = Math.max(fpga.peak, max);
  let status = "N";
  if (fpga.status === "A") status = "A"; // latched
  else if (max >= fpga.warn) status = "W";
  return { ts, force_g100: force, max_force_g100: max, peak_g100: fpga.peak, ax, ay, az, status };
}

function tick() {
  const row = makeRow();
  telemetryQueue.push(row);
  if (telemetryQueue.length > 3600) telemetryQueue.shift(); // keep the last hour if offline for long
  // send right away when the status changes (so the web turns red fast)
  if (row.status !== lastSentStatus && lastSentStatus !== null) {
    log(`status ${lastSentStatus} -> ${row.status}, uploading now`);
    flush();
  }
  lastSentStatus = row.status;
}

// ---------------------------------------------------------- uploader
async function flush() {
  if (sending || !online) return;
  sending = true;
  try {
    while (telemetryQueue.length > 0 && online) {
      const batch = telemetryQueue.slice(0, 60);
      try {
        const r = await api("POST", "/telemetry", { rows: batch });
        telemetryQueue.splice(0, batch.length);
        if (batch.length > 6) log(`uploaded ${batch.length} queued rows (${r.inserted} new)`);
      } catch (e) {
        if (e instanceof HttpError && e.status === 400) {
          log("telemetry rejected (dropped):", e.message);
          telemetryQueue.splice(0, batch.length);
        } else {
          log("telemetry upload failed, will retry:", e.message);
          break;
        }
      }
    }
    while (eventQueue.length > 0 && online) {
      const ev = eventQueue[0];
      try {
        const r = await api("POST", "/event", ev);
        eventQueue.shift();
        log(`event #${ev.fpga_event_id} uploaded -> event_id ${r.event_id}  (would send X,${ev.fpga_event_id} to the FPGA)`);
      } catch (e) {
        if (e instanceof HttpError && e.status === 400) {
          log("event rejected (dropped):", e.message);
          eventQueue.shift();
        } else {
          log("event upload failed, will retry:", e.message);
          break;
        }
      }
    }
  } finally {
    sending = false;
  }
}

// ----------------------------------------------------- health report
async function health() {
  if (!online) return;
  try {
    await api("POST", "/health", {
      fw_version: FW,
      rssi: Math.round(rnd(-72, -55)),
      uptime_s: Math.round((Date.now() - startedAt) / 1000),
      fpga_ok: true,
      mpu_ok: !fpga.sensorMissing,
      oled_ok: true,
    });
  } catch (e) {
    log("health failed:", e.message);
  }
}

// ------------------------------------------------ commands (FPGA side)
function applyConfig(p) {
  if (!(p.acc_g100 > p.warn_g100)) return { status: "failed", result: "NO,T,range" };
  fpga.warn = p.warn_g100;
  fpga.acc = p.acc_g100;
  fpga.buzzer = p.buzzer_enabled;
  fpga.rollover = p.rollover_enabled;
  fpga.freefall = p.freefall_enabled;
  fpga.streamDiv = p.stream_div;
  log(`config applied: warning ${g(fpga.warn)} g, accident ${g(fpga.acc)} g, buzzer ${fpga.buzzer ? "on" : "off"}, rollover ${fpga.rollover ? "on" : "off"}, free-fall ${fpga.freefall ? "on" : "off"}, div ${fpga.streamDiv}`);
  return { status: "done", result: "OK,V" };
}

async function execute(cmd) {
  switch (cmd.type) {
    case "clear":
      fpga.status = "N";
      fpga.peak = 0;
      log("CLEAR -> accident latch and peak cleared, status N");
      return { status: "done", result: "OK,C" };
    case "config":
      return applyConfig(cmd.payload);
    case "buzzer_test":
      log("BUZZER TEST -> beep 1 s");
      return { status: "done", result: "OK,Y" };
    case "ping":
      log("PING -> pong");
      return { status: "done", result: "OK,P" };
    case "dump": {
      const id = cmd.payload?.fpga_event_id;
      const ev = fpga.events.find((e) => e.fpga_event_id === id);
      if (!ev) {
        log(`DUMP #${id} -> not in the FPGA event store (keeps the last 8)`);
        return { status: "failed", result: "NO,G,notfound" };
      }
      const r = await api("POST", "/event", ev);
      log(`DUMP #${id} -> re-uploaded, event_id ${r.event_id}`);
      return { status: "done", result: "OK,G" };
    }
  }
  return { status: "failed", result: `NO,${cmd.type},unknown` };
}

async function pollCommands() {
  if (!online) return;
  try {
    const { commands } = await api("GET", "/commands");
    for (const cmd of commands) {
      let answer;
      try {
        answer = await execute(cmd);
      } catch (e) {
        answer = { status: "failed", result: `NO,${cmd.type},${String(e.message).slice(0, 40)}` };
      }
      await api("POST", `/commands/${cmd.id}`, answer);
    }
  } catch (e) {
    log("command poll failed:", e.message);
  }
}

// ----------------------------------------------------------- network
function setOnline(on) {
  online = on;
  if (on) {
    log(`NETWORK UP - flushing ${telemetryQueue.length} rows and ${eventQueue.length} events`);
    flush();
    health();
  } else {
    log("NETWORK DOWN - the FPGA keeps working, data is queued");
  }
}

// -------------------------------------------------------------- start
async function main() {
  log(`device-sim ${FW}  device ${DEVICE_ID}`);
  log(`API ${API_URL}`);
  if (online) {
    try {
      const c = await api("GET", "/config");
      applyConfig(c);
    } catch (e) {
      log("could not read /config, using defaults:", e.message);
    }
  }
  if (!online) {
    log(`starting OFFLINE for ${offlineSeconds} s`);
    setTimeout(() => setOnline(true), offlineSeconds * 1000);
  }
  if (fpga.sensorMissing) log("starting with the sensor missing (status S)");

  setInterval(tick, 1000);
  setInterval(flush, 5000);
  setInterval(health, 10_000);
  setInterval(pollCommands, 1000);
  if (crashEvery > 0) setInterval(() => impact(rnd(300, 600)), crashEvery * 1000);
  health();

  // For scripts / CI without a keyboard: kill -USR1 <pid> = crash, kill -USR2 <pid> = network on/off
  process.on("SIGUSR1", () => impact(rnd(300, 600)));
  process.on("SIGUSR2", () => setOnline(!online));

  if (process.stdin.isTTY) {
    readline.emitKeypressEvents(process.stdin);
    process.stdin.setRawMode(true);
    process.stdin.on("keypress", (_s, key) => {
      if (!key) return;
      if (key.name === "q" || (key.ctrl && key.name === "c")) {
        log("bye");
        process.exit(0);
      }
      if (key.name === "c") impact(rnd(300, 600));
      if (key.name === "w") impact(rnd(fpga.warn + 5, fpga.acc - 5));
      if (key.name === "o") setOnline(!online);
      if (key.name === "s") {
        fpga.sensorMissing = !fpga.sensorMissing;
        log(fpga.sensorMissing ? "SENSOR UNPLUGGED -> status S" : "SENSOR BACK");
      }
    });
    log("keys: c = crash, w = harsh event, o = network on/off, s = sensor on/off, q = quit");
  }
}

main();
