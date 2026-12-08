#!/usr/bin/env node
// =====================================================================
// create-device: register a new black box in the database.
//
//  1. makes a random device key (32 bytes, base64url)
//  2. stores ONLY its SHA-256 hash in devices.key_hash
//  3. creates the default device_config row
//  4. prints device_id + key ONCE (put them in the ESP32 firmware /
//     simulator .env). The key cannot be shown again - if it is lost,
//     run this script again and use the new device.
//
// Needs (in tools/create-device/.env or the environment):
//   SUPABASE_URL=https://<project>.supabase.co
//   SUPABASE_SECRET_KEY=<secret / service_role key>   (admin only, never commit)
//
// Usage:  node create-device.mjs [--name "Nexys Black Box"]
// Node 20.12+ (uses built-in fetch, crypto and process.loadEnvFile).
// =====================================================================
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
for (const f of [join(here, ".env"), join(process.cwd(), ".env")]) {
  if (existsSync(f)) process.loadEnvFile(f);
}

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error("Set SUPABASE_URL and SUPABASE_SECRET_KEY (see .env.example).");
  process.exit(1);
}

const nameIdx = process.argv.indexOf("--name");
const name = nameIdx > 0 ? process.argv[nameIdx + 1] : "Nexys Black Box";

const headers = {
  apikey: key,
  "Content-Type": "application/json",
  Prefer: "return=representation",
  ...(key.startsWith("eyJ") ? { Authorization: `Bearer ${key}` } : {}),
};

async function post(table, body) {
  const res = await fetch(`${url}/rest/v1/${table}`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  if (!res.ok) throw new Error(`${table}: HTTP ${res.status} ${text}`);
  return JSON.parse(text);
}

const deviceKey = randomBytes(32).toString("base64url");
const keyHash = createHash("sha256").update(deviceKey, "utf8").digest("hex");

try {
  const [device] = await post("devices", { name, key_hash: keyHash });
  await post("device_config", { device_id: device.id });
  console.log("\nDevice created. Copy these now - the key is shown only once.\n");
  console.log(`DEVICE_ID=${device.id}`);
  console.log(`DEVICE_KEY=${deviceKey}`);
  console.log(`\nName: ${device.name}`);
  console.log("Put them in tools/device-sim/.env (simulator) or the ESP32 firmware.\n");
} catch (e) {
  console.error("Failed:", e.message);
  process.exit(1);
}
