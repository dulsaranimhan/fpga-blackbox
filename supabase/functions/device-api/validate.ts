// Input validation for device-api.
// Every request body from the ESP32 is checked here before it touches
// the database. A failed check throws ValidationError, which the main
// handler turns into a 400 response with a clear message.

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
  }
}

// Limits (units: 1/100 g, cm/s, ms)
export const G_MAX = 3200; // 32.00 g
export const MAX_SAMPLES = 4000; // per array in one event
export const MAX_TELEMETRY_ROWS = 60;
const EARLIEST_TS = Date.parse("2024-01-01T00:00:00Z"); // rejects 1970 (no NTP yet)
const FUTURE_SLACK_MS = 5 * 60 * 1000; // allow 5 min clock difference

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(v: unknown): v is string {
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
export interface TelemetryRow {
  ts: string;
  force_g100: number;
  max_force_g100: number;
  peak_g100: number;
  ax: number;
  ay: number;
  az: number;
  status: "N" | "W" | "A" | "S";
}

export function parseTelemetry(body: unknown): TelemetryRow[] {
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
export interface EventBody {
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

export function parseEvent(body: unknown): EventBody {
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
export interface CommandResult {
  status: "done" | "failed";
  result: string | null;
}

export function parseCommandResult(body: unknown): CommandResult {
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
export interface HealthBody {
  fw_version?: string;
  rssi?: number;
  uptime_s?: number;
  fpga_ok?: boolean;
  mpu_ok?: boolean;
  oled_ok?: boolean;
}

export function parseHealth(body: unknown): HealthBody {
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
