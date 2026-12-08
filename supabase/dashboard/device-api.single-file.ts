// Single-file version of supabase/functions/device-api (index.ts + validate.ts)
// for pasting into the Supabase dashboard editor. Keep in sync with the originals.

// =====================================================================
// device-api  (Supabase Edge Function, Deno + TypeScript)
//
// The ONLY way the ESP32 (or the simulator) talks to the cloud.
// Contract: see docs/API.md. Keep it stable - the ESP32 firmware
// depends on it.
//
// Every request must carry:
//   x-device-id:  <uuid of the device>
//   x-device-key: <secret device key>
// The key is hashed (SHA-256) and compared with devices.key_hash.
// Wrong / missing -> 401. Right -> devices.last_seen = now().
//
// The function talks to Postgres through the Supabase REST API with
// the server-side secret key. That key exists only here (Supabase sets
// it automatically) - never in the web app or on the ESP32.
//
// Routes:
//   POST /telemetry       store 1-60 one-second rows
//   POST /event           store an event header + crash waveform
//   GET  /commands        pending commands (they become 'sent')
//   POST /commands/{id}   device reports done / failed
//   GET  /config          current device_config row
//   POST /health          RSSI, uptime, firmware, FPGA/MPU/OLED flags
// =====================================================================

// ---- validation (same as validate.ts) ----
// Input validation for device-api.
// Every request body from the ESP32 is checked here before it touches
// the database. A failed check throws ValidationError, which the main
// handler turns into a 400 response with a clear message.

class ValidationError extends Error {
  constructor(message: string) {
    super(message);
  }
}

// Limits (units: 1/100 g, cm/s, ms)
const G_MAX = 3200; // 32.00 g
const MAX_SAMPLES = 4000; // per array in one event
const MAX_TELEMETRY_ROWS = 60;
const EARLIEST_TS = Date.parse("2024-01-01T00:00:00Z"); // rejects 1970 (no NTP yet)
const FUTURE_SLACK_MS = 5 * 60 * 1000; // allow 5 min clock difference

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isUuid(v: unknown): v is string {
  return typeof v === "string" && UUID_RE.test(v);
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function int(obj: Record<string, unknown>, key: string, min: number, max: number, where = ""): number {
  const v = obj[key];
  if (typeof v !== "number" || !Number.isInteger(v)) {
    throw new ValidationError(`${where}${key} must be an integer`);
  }
  if (v < min || v > max) {
    throw new ValidationError(`${where}${key} must be between ${min} and ${max} (got ${v})`);
  }
  return v;
}

function num(obj: Record<string, unknown>, key: string, min: number, max: number, where = ""): number {
  const v = obj[key];
  if (typeof v !== "number" || !Number.isFinite(v)) {
    throw new ValidationError(`${where}${key} must be a number`);
  }
  if (v < min || v > max) {
    throw new ValidationError(`${where}${key} must be between ${min} and ${max} (got ${v})`);
  }
  return v;
}

function oneOf<T extends string>(obj: Record<string, unknown>, key: string, allowed: readonly T[], where = ""): T {
  const v = obj[key];
  if (typeof v !== "string" || !(allowed as readonly string[]).includes(v)) {
    throw new ValidationError(`${where}${key} must be one of ${allowed.join(", ")}`);
  }
  return v as T;
}

function timestamp(obj: Record<string, unknown>, key: string, where = ""): string {
  const v = obj[key];
  if (typeof v !== "string") throw new ValidationError(`${where}${key} must be an ISO 8601 string`);
  const t = Date.parse(v);
  if (Number.isNaN(t)) throw new ValidationError(`${where}${key} is not a valid timestamp`);
  if (t < EARLIEST_TS) {
    throw new ValidationError(`${where}${key} is before 2024 - is the ESP32 clock (NTP) set?`);
  }
  if (t > Date.now() + FUTURE_SLACK_MS) {
    throw new ValidationError(`${where}${key} is in the future`);
  }
  return new Date(t).toISOString();
}

function intArray(obj: Record<string, unknown>, key: string, len: number, min: number, max: number): number[] {
  const v = obj[key];
  if (!Array.isArray(v)) throw new ValidationError(`${key} must be an array`);
  if (v.length !== len) {
    throw new ValidationError(`${key} must have pre_samples + post_samples = ${len} items (got ${v.length})`);
  }
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (typeof x !== "number" || !Number.isInteger(x) || x < min || x > max) {
      throw new ValidationError(`${key}[${i}] must be an integer between ${min} and ${max}`);
    }
  }
  return v as number[];
}

// ---------------------------------------------------------------- telemetry
interface TelemetryRow {
  ts: string;
  force_g100: number;
  max_force_g100: number;
  peak_g100: number;
  ax: number;
  ay: number;
  az: number;
  status: "N" | "W" | "A" | "S";
}

function parseTelemetry(body: unknown): TelemetryRow[] {
  if (!isObject(body) || !Array.isArray(body.rows)) {
    throw new ValidationError('body must be {"rows":[...]}');
  }
  const rows = body.rows;
  if (rows.length < 1 || rows.length > MAX_TELEMETRY_ROWS) {
    throw new ValidationError(`rows must contain 1 to ${MAX_TELEMETRY_ROWS} items`);
  }
  return rows.map((r, i) => {
    const where = `rows[${i}].`;
    if (!isObject(r)) throw new ValidationError(`rows[${i}] must be an object`);
    return {
      ts: timestamp(r, "ts", where),
      force_g100: int(r, "force_g100", 0, G_MAX, where),
      max_force_g100: int(r, "max_force_g100", 0, G_MAX, where),
      peak_g100: int(r, "peak_g100", 0, G_MAX, where),
      ax: int(r, "ax", -G_MAX, G_MAX, where),
      ay: int(r, "ay", -G_MAX, G_MAX, where),
      az: int(r, "az", -G_MAX, G_MAX, where),
      status: oneOf(r, "status", ["N", "W", "A", "S"] as const, where),
    };
  });
}

// -------------------------------------------------------------------- event
interface EventBody {
  fpga_event_id: number;
  ts: string;
  type: "A" | "W" | "R" | "F";
  peak_g100: number;
  delta_v_cms: number;
  duration_ms: number;
  pre_samples: number;
  post_samples: number;
  sample_hz: number;
  ax: number[];
  ay: number[];
  az: number[];
  force: number[];
}

function parseEvent(body: unknown): EventBody {
  if (!isObject(body)) throw new ValidationError("body must be a JSON object");
  const pre = int(body, "pre_samples", 0, MAX_SAMPLES);
  const post = int(body, "post_samples", 0, MAX_SAMPLES);
  const len = pre + post;
  if (len < 1 || len > MAX_SAMPLES) {
    throw new ValidationError(`pre_samples + post_samples must be 1 to ${MAX_SAMPLES} (got ${len})`);
  }
  return {
    fpga_event_id: int(body, "fpga_event_id", 0, 65535),
    ts: timestamp(body, "ts"),
    type: oneOf(body, "type", ["A", "W", "R", "F"] as const),
    peak_g100: int(body, "peak_g100", 0, G_MAX),
    delta_v_cms: int(body, "delta_v_cms", 0, 100000),
    duration_ms: int(body, "duration_ms", 0, 600000),
    pre_samples: pre,
    post_samples: post,
    sample_hz: num(body, "sample_hz", 1, 10000),
    ax: intArray(body, "ax", len, -G_MAX, G_MAX),
    ay: intArray(body, "ay", len, -G_MAX, G_MAX),
    az: intArray(body, "az", len, -G_MAX, G_MAX),
    force: intArray(body, "force", len, 0, G_MAX),
  };
}

// --------------------------------------------------------- command result
interface CommandResult {
  status: "done" | "failed";
  result: string | null;
}

function parseCommandResult(body: unknown): CommandResult {
  if (!isObject(body)) throw new ValidationError("body must be a JSON object");
  const status = oneOf(body, "status", ["done", "failed"] as const);
  const r = body.result;
  if (r !== undefined && r !== null && typeof r !== "string") {
    throw new ValidationError("result must be a string");
  }
  if (typeof r === "string" && r.length > 200) {
    throw new ValidationError("result must be at most 200 characters");
  }
  return { status, result: (r as string | undefined) ?? null };
}

// ------------------------------------------------------------------ health
interface HealthBody {
  fw_version?: string;
  rssi?: number;
  uptime_s?: number;
  fpga_ok?: boolean;
  mpu_ok?: boolean;
  oled_ok?: boolean;
}

function parseHealth(body: unknown): HealthBody {
  if (!isObject(body)) throw new ValidationError("body must be a JSON object");
  const out: HealthBody = {};
  if (body.fw_version !== undefined) {
    if (typeof body.fw_version !== "string" || body.fw_version.length > 32) {
      throw new ValidationError("fw_version must be a string of at most 32 characters");
    }
    out.fw_version = body.fw_version;
  }
  if (body.rssi !== undefined) out.rssi = int(body, "rssi", -127, 0);
  if (body.uptime_s !== undefined) out.uptime_s = int(body, "uptime_s", 0, Number.MAX_SAFE_INTEGER);
  for (const k of ["fpga_ok", "mpu_ok", "oled_ok"] as const) {
    if (body[k] !== undefined) {
      if (typeof body[k] !== "boolean") throw new ValidationError(`${k} must be true or false`);
      out[k] = body[k] as boolean;
    }
  }
  if (Object.keys(out).length === 0) {
    throw new ValidationError("send at least one of fw_version, rssi, uptime_s, fpga_ok, mpu_ok, oled_ok");
  }
  return out;
}

// ---- end of validation ----

const SUPABASE_URL = Deno.env.get("SUPABASE_URL")!;
// Server-side key. Supabase provides SUPABASE_SERVICE_ROLE_KEY to every
// function. If your project uses the new secret keys only, set the
// function secret DEVICE_API_SECRET_KEY to an "sb_secret_..." key.
const DB_KEY = Deno.env.get("DEVICE_API_SECRET_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!;

const MAX_BODY_BYTES = 512 * 1024; // an event with 4000 samples x 4 arrays fits easily

// ------------------------------------------------------------- helpers

function json(status: number, data: unknown): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function error(status: number, code: string, message: string): Response {
  return json(status, { error: code, message });
}

async function sha256Hex(text: string): Promise<string> {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

class DbError extends Error {}

// Small wrapper around the Supabase REST API (PostgREST).
async function db(path: string, init: RequestInit & { prefer?: string } = {}): Promise<unknown> {
  const headers: Record<string, string> = {
    apikey: DB_KEY,
    "Content-Type": "application/json",
  };
  // Legacy service_role keys are JWTs and also go in Authorization.
  if (DB_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${DB_KEY}`;
  if (init.prefer) headers.Prefer = init.prefer;

  const res = await fetch(`${SUPABASE_URL}/rest/v1/${path}`, { ...init, headers });
  const text = await res.text();
  if (!res.ok) {
    console.error(`DB ${init.method ?? "GET"} ${path} -> ${res.status}: ${text}`);
    throw new DbError(text);
  }
  return text ? JSON.parse(text) : null;
}

function rpc(fn: string, args: Record<string, unknown>): Promise<unknown> {
  return db(`rpc/${fn}`, { method: "POST", body: JSON.stringify(args) });
}

async function readJson(req: Request): Promise<unknown> {
  const len = Number(req.headers.get("content-length") ?? "0");
  if (len > MAX_BODY_BYTES) throw new ValidationError(`body larger than ${MAX_BODY_BYTES} bytes`);
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) throw new ValidationError(`body larger than ${MAX_BODY_BYTES} bytes`);
  try {
    return JSON.parse(text);
  } catch {
    throw new ValidationError("body is not valid JSON");
  }
}

// -------------------------------------------------------------- routes

async function postTelemetry(deviceId: string, req: Request): Promise<Response> {
  const rows = parseTelemetry(await readJson(req)).map((r) => ({ device_id: deviceId, ...r }));
  // ignore-duplicates: rows already stored (same device + ts) are skipped,
  // so the ESP32 can safely resend its offline queue.
  const inserted = (await db("telemetry?on_conflict=device_id,ts&select=id", {
    method: "POST",
    body: JSON.stringify(rows),
    prefer: "return=representation,resolution=ignore-duplicates",
  })) as unknown[];
  return json(200, { inserted: inserted.length });
}

async function postEvent(deviceId: string, req: Request): Promise<Response> {
  const e = parseEvent(await readJson(req));
  const id = await rpc("device_ingest_event", {
    p_device_id: deviceId,
    p_fpga_event_id: e.fpga_event_id,
    p_ts: e.ts,
    p_type: e.type,
    p_peak_g100: e.peak_g100,
    p_delta_v_cms: e.delta_v_cms,
    p_duration_ms: e.duration_ms,
    p_pre_samples: e.pre_samples,
    p_post_samples: e.post_samples,
    p_sample_hz: e.sample_hz,
    p_ax: e.ax,
    p_ay: e.ay,
    p_az: e.az,
    p_force: e.force,
  });
  return json(200, { event_id: Number(id) });
}

async function getCommands(deviceId: string): Promise<Response> {
  const rows = (await rpc("device_claim_commands", { p_device_id: deviceId })) as {
    id: number;
    type: string;
    payload: unknown;
  }[];
  return json(200, { commands: rows.map((c) => ({ id: Number(c.id), type: c.type, payload: c.payload ?? {} })) });
}

async function postCommandResult(deviceId: string, idText: string, req: Request): Promise<Response> {
  if (!/^\d{1,18}$/.test(idText)) return error(400, "bad_request", "command id must be a positive integer");
  const r = parseCommandResult(await readJson(req));
  const outcome = await rpc("device_complete_command", {
    p_device_id: deviceId,
    p_command_id: Number(idText),
    p_status: r.status,
    p_result: r.result,
  });
  if (outcome === "not_found") return error(404, "not_found", `command ${idText} not found for this device`);
  return json(200, { ok: true });
}

async function getConfig(deviceId: string): Promise<Response> {
  const rows = (await db(`device_config?device_id=eq.${deviceId}&select=*`)) as unknown[];
  if (rows.length === 0) return error(404, "not_found", "this device has no config row");
  return json(200, rows[0]);
}

async function postHealth(deviceId: string, req: Request): Promise<Response> {
  const h = parseHealth(await readJson(req));
  await db(`devices?id=eq.${deviceId}`, { method: "PATCH", body: JSON.stringify(h), prefer: "return=minimal" });
  return json(200, { ok: true });
}

// ---------------------------------------------------------------- main

Deno.serve(async (req: Request): Promise<Response> => {
  try {
    // Path after ".../device-api", e.g. "/telemetry" or "/commands/5"
    const url = new URL(req.url);
    const i = url.pathname.indexOf("/device-api");
    const path = (i >= 0 ? url.pathname.slice(i + "/device-api".length) : url.pathname).replace(/\/+$/, "") || "/";

    // 1. Authenticate the device.
    const deviceId = req.headers.get("x-device-id") ?? "";
    const deviceKey = req.headers.get("x-device-key") ?? "";
    if (!isUuid(deviceId) || deviceKey.length < 16 || deviceKey.length > 200) {
      return error(401, "unauthorized", "missing or malformed x-device-id / x-device-key");
    }
    const ok = await rpc("device_auth", { p_device_id: deviceId, p_key_hash: await sha256Hex(deviceKey) });
    if (ok !== true) return error(401, "unauthorized", "unknown device or wrong device key");

    // 2. Route.
    const m = req.method;
    if (path === "/telemetry") return m === "POST" ? await postTelemetry(deviceId, req) : notAllowed("POST");
    if (path === "/event") return m === "POST" ? await postEvent(deviceId, req) : notAllowed("POST");
    if (path === "/commands") return m === "GET" ? await getCommands(deviceId) : notAllowed("GET");
    if (path.startsWith("/commands/")) {
      return m === "POST" ? await postCommandResult(deviceId, path.slice("/commands/".length), req) : notAllowed("POST");
    }
    if (path === "/config") return m === "GET" ? await getConfig(deviceId) : notAllowed("GET");
    if (path === "/health") return m === "POST" ? await postHealth(deviceId, req) : notAllowed("POST");
    return error(404, "not_found", `unknown route ${m} ${path}`);
  } catch (e) {
    if (e instanceof ValidationError) return error(400, "bad_request", e.message);
    if (e instanceof DbError) return error(500, "db_error", "database error, try again later");
    console.error(e);
    return error(500, "internal", "internal error");
  }
});

function notAllowed(allowed: string): Response {
  return new Response(JSON.stringify({ error: "method_not_allowed", message: `use ${allowed}` }), {
    status: 405,
    headers: { "Content-Type": "application/json", Allow: allowed },
  });
}
