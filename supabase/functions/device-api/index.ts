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

import {
  isUuid,
  parseCommandResult,
  parseEvent,
  parseHealth,
  parseTelemetry,
  ValidationError,
} from "./validate.ts";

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
