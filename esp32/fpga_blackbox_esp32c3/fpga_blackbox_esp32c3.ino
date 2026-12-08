/*
  FPGA Black Box - ESP32-C3 Super Mini bridge (local / offline version)

  Board  : ESP32C3 Dev Module  (Arduino IDE, "esp32" core by Espressif 3.x)
           Tools > USB CDC On Boot: Enabled (Super Mini, for the Serial Monitor)
  Wiring : FPGA esp_tx (Pmod JA4, G17) -> ESP32-C3 GPIO3 (RX)
           FPGA esp_rx (Pmod JA7, D17) <- ESP32-C3 GPIO4 (TX)
           FPGA GND                    -- ESP32-C3 GND   (common ground is required)
  UART   : 115200 baud, 8N1, ASCII lines, every line ends with *XX (XOR checksum)

  What it does
   - Reads the FPGA lines (D, H, E, S, Z, K, OK, NO) and checks the checksum.
   - Keeps the last 10 minutes of telemetry (1 row per second) in RAM.
   - Saves black-box events (header + waveform) as JSON files in LittleFS (last 20).
   - Saves the settings in NVS (Preferences = the ESP32 "EEPROM").
   - Starts a WiFi access point and a small JSON API for the web UI.
   - Serves the built web UI from LittleFS (/www) if you upload it.

  Libraries: ArduinoJson (Benoit Blanchon, v7) from the Library Manager.
             WiFi, WebServer, LittleFS, Preferences come with the ESP32 core.
  Partition : Tools > Partition Scheme > "Default 4MB with spiffs" (LittleFS uses it).
*/

#include <Arduino.h>
#include <WiFi.h>
#include <WebServer.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <ArduinoJson.h>
#include <time.h>
#include <sys/time.h>

// ---------------- settings you may change ----------------
#define FPGA_RX_PIN 3          // ESP32 receives on GPIO3
#define FPGA_TX_PIN 4          // ESP32 sends on GPIO4
#define FPGA_BAUD 115200

const char *AP_SSID = "FPGA-BLACKBOX";
const char *AP_PASS = "blackbox123";   // at least 8 characters
const char *FW_VERSION = "esp-local-1.0.0";

#define TELEMETRY_SECONDS 600  // RAM history: 10 minutes at 1 row/s
#define MAX_EVENTS 20          // events kept in LittleFS
#define MAX_SAMPLES 1200       // 3 s pre + 3 s post at 200 Hz
#define FPGA_TIMEOUT_MS 3000   // no line for 3 s -> FPGA link lost
// ----------------------------------------------------------

HardwareSerial FPGA(1);
WebServer server(80);
Preferences prefs;

// ---------- data kept in RAM ----------
struct Row {           // one second of telemetry (all forces in 1/100 g)
  uint32_t epoch;      // unix seconds (0 if the clock is not set)
  uint32_t uptimeS;
  int16_t force, maxForce, peak, ax, ay, az;
  char status;         // N, W, A, S
};
Row rows[TELEMETRY_SECONDS];
int rowHead = 0, rowCount = 0;

// current second being collected from the D lines
long secSum = 0;
int secCount = 0;
int secMax = 0;
int lastF = 0, lastP = 0, lastAx = 0, lastAy = 0, lastAz = 0;
char lastStatus = 'S';
char worstStatus = 'N';
unsigned long lastSecondMs = 0;

// device health
unsigned long lastFpgaLineMs = 0;
String fpgaFw = "";
bool mpuOk = false, oledOk = false;
uint32_t badLines = 0;

// settings (also stored in NVS)
struct Config {
  int warn = 200;   // 2.00 g
  int acc = 300;    // 3.00 g
  bool buzzer = true;
  bool rollover = true;
  bool freefall = true;
  int div = 10;     // stream divider 1..100
  uint32_t savedAt = 0;
  uint32_t appliedAt = 0;
} cfg;

// event capture (one at a time)
struct Capture {
  bool active = false;
  int fpgaId = -1;
  char type = 'A';
  uint32_t tMs = 0;
  int peak = 0, dv = 0, dur = 0, nPre = 0, nPost = 0, hz = 200;
  int got = 0;
  unsigned long startedMs = 0;
  int16_t ax[MAX_SAMPLES], ay[MAX_SAMPLES], az[MAX_SAMPLES], f[MAX_SAMPLES];
} cap;
int pendingDumpId = -1;   // E line seen, dump not requested yet
uint32_t nextEventId = 1; // our own id (stored in NVS)
uint32_t accidentsSinceClear = 0;

// last ACK / NAK from the FPGA
String lastAckCmd = "";
bool lastAckOk = false;
String lastAckReason = "";
unsigned long lastAckMs = 0;

// ---------- time ----------
// No internet in AP mode, so the web UI sends the phone/laptop time
// to POST /api/time once. Before that, epoch is 0 and only uptime is known.
bool clockSet() { return time(nullptr) > 1700000000; }
uint32_t nowEpoch() { return clockSet() ? (uint32_t)time(nullptr) : 0; }

String isoTime(uint32_t epoch) {
  if (!epoch) return "";
  time_t t = epoch;
  struct tm tmv;
  gmtime_r(&t, &tmv);
  char buf[25];
  strftime(buf, sizeof(buf), "%Y-%m-%dT%H:%M:%SZ", &tmv);
  return String(buf);
}

// ---------- UART helpers ----------
uint8_t xorSum(const String &s) {
  uint8_t x = 0;
  for (size_t i = 0; i < s.length(); i++) x ^= (uint8_t)s[i];
  return x;
}

void sendToFpga(const String &body) {
  char tail[5];
  snprintf(tail, sizeof(tail), "*%02X", xorSum(body));
  FPGA.print(body);
  FPGA.print(tail);
  FPGA.print('\n');
  Serial.printf("-> FPGA: %s%s\n", body.c_str(), tail);
}

// split "a,b,c" into parts; returns count
int splitCsv(const String &s, String *out, int maxParts) {
  int n = 0, start = 0;
  for (int i = 0; i <= (int)s.length() && n < maxParts; i++) {
    if (i == (int)s.length() || s[i] == ',') {
      out[n++] = s.substring(start, i);
      start = i + 1;
    }
  }
  return n;
}

int statusRank(char s) { return s == 'A' ? 3 : s == 'W' ? 2 : s == 'S' ? 1 : 0; }

// ---------- settings ----------
void loadConfig() {
  prefs.begin("blackbox", false);
  cfg.warn = prefs.getInt("warn", cfg.warn);
  cfg.acc = prefs.getInt("acc", cfg.acc);
  cfg.buzzer = prefs.getBool("buz", cfg.buzzer);
  cfg.rollover = prefs.getBool("rol", cfg.rollover);
  cfg.freefall = prefs.getBool("ff", cfg.freefall);
  cfg.div = prefs.getInt("div", cfg.div);
  cfg.savedAt = prefs.getUInt("saved", 0);
  nextEventId = prefs.getUInt("nextEv", 1);
  accidentsSinceClear = prefs.getUInt("accN", 0);
}

void saveConfig() {
  prefs.putInt("warn", cfg.warn);
  prefs.putInt("acc", cfg.acc);
  prefs.putBool("buz", cfg.buzzer);
  prefs.putBool("rol", cfg.rollover);
  prefs.putBool("ff", cfg.freefall);
  prefs.putInt("div", cfg.div);
  prefs.putUInt("saved", cfg.savedAt);
}

void pushConfigToFpga() {
  sendToFpga("T," + String(cfg.warn) + "," + String(cfg.acc));
  delay(20);
  sendToFpga(String("B,") + (cfg.buzzer ? "1" : "0"));
  delay(20);
  sendToFpga(String("M,") + (cfg.rollover ? "1" : "0") + "," + (cfg.freefall ? "1" : "0"));
  delay(20);
  sendToFpga("V," + String(cfg.div));
  delay(20);
  sendToFpga("Q");  // FPGA answers K,... -> marks the config as applied
}

// ---------- telemetry ----------
void closeSecond() {
  Row r;
  r.epoch = nowEpoch();
  r.uptimeS = millis() / 1000;
  r.force = secCount ? secSum / secCount : lastF;
  r.maxForce = secCount ? secMax : lastF;
  r.peak = lastP;
  r.ax = lastAx;
  r.ay = lastAy;
  r.az = lastAz;
  r.status = secCount ? worstStatus : lastStatus;
  rows[rowHead] = r;
  rowHead = (rowHead + 1) % TELEMETRY_SECONDS;
  if (rowCount < TELEMETRY_SECONDS) rowCount++;
  secSum = 0;
  secCount = 0;
  secMax = 0;
  worstStatus = 'N';
}

// ---------- events in LittleFS ----------
String eventPath(uint32_t id) { return "/ev/" + String(id) + ".json"; }

void deleteOldEvents() {
  // keep the newest MAX_EVENTS files (ids are increasing)
  if (nextEventId > MAX_EVENTS + 1) {
    uint32_t oldest = nextEventId - MAX_EVENTS - 1;
    for (uint32_t id = (oldest > 30 ? oldest - 30 : 1); id <= oldest; id++) {
      if (LittleFS.exists(eventPath(id))) LittleFS.remove(eventPath(id));
    }
  }
}

void saveCapture() {
  uint32_t id = nextEventId++;
  prefs.putUInt("nextEv", nextEventId);
  if (cap.type == 'A') {
    accidentsSinceClear++;
    prefs.putUInt("accN", accidentsSinceClear);
  }

  File f = LittleFS.open(eventPath(id), "w");
  if (!f) {
    Serial.println("LittleFS: cannot write event");
    return;
  }
  uint32_t ep = nowEpoch();
  // header (same field names as lib/types.ts BlackBoxEvent in the web UI)
  f.printf("{\"id\":%u,\"fpga_event_id\":%d,\"ts\":\"%s\",\"uptime_s\":%lu,\"type\":\"%c\",", id, cap.fpgaId,
           isoTime(ep).c_str(), millis() / 1000, cap.type);
  f.printf("\"peak_g100\":%d,\"delta_v_cms\":%d,\"duration_ms\":%d,\"pre_samples\":%d,\"post_samples\":%d,\"sample_hz\":%d,",
           cap.peak, cap.dv, cap.dur, cap.nPre, cap.nPost, cap.hz);
  f.print("\"acknowledged\":false,\"notes\":null,\"samples\":{");
  const char *names[4] = {"ax", "ay", "az", "force"};
  int16_t *arrs[4] = {cap.ax, cap.ay, cap.az, cap.f};
  for (int k = 0; k < 4; k++) {
    f.printf("%s\"%s\":[", k ? "," : "", names[k]);
    for (int i = 0; i < cap.got; i++) {
      if (i) f.print(',');
      f.print(arrs[k][i]);
    }
    f.print(']');
  }
  f.print("}}");
  f.close();
  Serial.printf("Event %u saved (%d samples)\n", id, cap.got);

  sendToFpga("X," + String(cap.fpgaId));  // FPGA may free that slot
  deleteOldEvents();
}

// ---------- line parser ----------
void handleLine(String line) {
  line.trim();
  if (line.length() < 3) return;
  int star = line.lastIndexOf('*');
  if (star < 0 || star + 3 > (int)line.length()) {
    badLines++;
    return;
  }
  String body = line.substring(0, star);
  uint8_t want = (uint8_t)strtol(line.substring(star + 1, star + 3).c_str(), nullptr, 16);
  if (xorSum(body) != want) {
    badLines++;
    return;
  }
  lastFpgaLineMs = millis();

  String p[12];
  int n = splitCsv(body, p, 12);
  const String &t = p[0];

  if (t == "D" && n >= 9) {               // D,t_ms,f,p,ax,ay,az,st,n_ev
    lastF = p[2].toInt();
    lastP = p[3].toInt();
    lastAx = p[4].toInt();
    lastAy = p[5].toInt();
    lastAz = p[6].toInt();
    lastStatus = p[7].length() ? p[7][0] : 'N';
    secSum += lastF;
    secCount++;
    if (lastF > secMax) secMax = lastF;
    if (statusRank(lastStatus) > statusRank(worstStatus)) worstStatus = lastStatus;
  } else if (t == "H" && n >= 5) {        // H,t_ms,fw,mpu_ok,oled_ok
    fpgaFw = p[2];
    mpuOk = p[3] == "1";
    oledOk = p[4] == "1";
    if (!mpuOk) lastStatus = 'S';
  } else if (t == "E" && n >= 10) {       // E,ev_id,type,t_ms,peak,dv,dur,n_pre,n_post,hz
    if (cap.active) return;               // one dump at a time
    cap.fpgaId = p[1].toInt();
    cap.type = p[2].length() ? p[2][0] : 'A';
    cap.tMs = p[3].toInt();
    cap.peak = p[4].toInt();
    cap.dv = p[5].toInt();
    cap.dur = p[6].toInt();
    cap.nPre = p[7].toInt();
    cap.nPost = p[8].toInt();
    cap.hz = p[9].toInt();
    pendingDumpId = cap.fpgaId;           // ask for the samples in loop()
  } else if (t == "S" && n >= 7) {        // S,ev_id,i,ax,ay,az,f
    if (!cap.active || p[1].toInt() != cap.fpgaId) return;
    int i = p[2].toInt();
    if (i < 0 || i >= MAX_SAMPLES) return;
    cap.ax[i] = p[3].toInt();
    cap.ay[i] = p[4].toInt();
    cap.az[i] = p[5].toInt();
    cap.f[i] = p[6].toInt();
    if (i + 1 > cap.got) cap.got = i + 1;
  } else if (t == "Z" && n >= 3) {        // Z,ev_id,count
    if (cap.active && p[1].toInt() == cap.fpgaId) {
      saveCapture();
      cap.active = false;
    }
  } else if (t == "K" && n >= 7) {        // K,warn,acc,buz,rol,ff,div
    bool same = p[1].toInt() == cfg.warn && p[2].toInt() == cfg.acc && (p[3] == "1") == cfg.buzzer &&
                (p[4] == "1") == cfg.rollover && (p[5] == "1") == cfg.freefall && p[6].toInt() == cfg.div;
    if (same) cfg.appliedAt = nowEpoch() ? nowEpoch() : 1;
  } else if (t == "OK" && n >= 2) {
    lastAckCmd = p[1];
    lastAckOk = true;
    lastAckReason = "";
    lastAckMs = millis();
  } else if (t == "NO" && n >= 2) {
    lastAckCmd = p[1];
    lastAckOk = false;
    lastAckReason = n >= 3 ? p[2] : "";
    lastAckMs = millis();
  }
}

String uartBuf;
void pollFpga() {
  while (FPGA.available()) {
    char c = FPGA.read();
    if (c == '\n') {
      handleLine(uartBuf);
      uartBuf = "";
    } else if (c != '\r') {
      uartBuf += c;
      if (uartBuf.length() > 200) uartBuf = "";  // garbage protection
    }
  }
}

// send a command and wait for OK/NO (keeps reading the UART while waiting)
bool commandAndWait(const String &body, const String &ackName, String &result) {
  unsigned long sentAt = millis();
  sendToFpga(body);
  while (millis() - sentAt < 1500) {
    pollFpga();
    if (lastAckMs >= sentAt && lastAckCmd == ackName) {
      result = lastAckOk ? "ok" : ("nak:" + lastAckReason);
      return lastAckOk;
    }
    delay(2);
  }
  result = "timeout";
  return false;
}

// ---------- HTTP API ----------
void cors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  server.sendHeader("Access-Control-Allow-Headers", "Content-Type");
}

void sendJson(int code, JsonDocument &doc) {
  String out;
  serializeJson(doc, out);
  cors();
  server.send(code, "application/json", out);
}

void sendError(int code, const char *err, const char *msg) {
  JsonDocument d;
  d["error"] = err;
  d["message"] = msg;
  sendJson(code, d);
}

bool fpgaOnline() { return lastFpgaLineMs && millis() - lastFpgaLineMs < FPGA_TIMEOUT_MS; }

void fillRow(JsonObject o, const Row &r) {
  o["ts"] = r.epoch ? isoTime(r.epoch) : "";
  o["uptime_s"] = r.uptimeS;
  o["force_g100"] = r.force;
  o["max_force_g100"] = r.maxForce;
  o["peak_g100"] = r.peak;
  o["ax"] = r.ax;
  o["ay"] = r.ay;
  o["az"] = r.az;
  o["status"] = String(r.status);
}

void fillConfig(JsonObject c) {
  c["warn_g100"] = cfg.warn;
  c["acc_g100"] = cfg.acc;
  c["buzzer_enabled"] = cfg.buzzer;
  c["rollover_enabled"] = cfg.rollover;
  c["freefall_enabled"] = cfg.freefall;
  c["stream_div"] = cfg.div;
  c["updated_at"] = isoTime(cfg.savedAt);
  c["applied_at"] = cfg.appliedAt > 1 ? isoTime(cfg.appliedAt) : (cfg.appliedAt ? "applied" : "");
}

// GET /api/live -> latest row, device health, config, accident count
void apiLive() {
  JsonDocument d;
  JsonObject dev = d["device"].to<JsonObject>();
  dev["name"] = "FPGA Black Box";
  dev["fw_version"] = FW_VERSION;
  dev["fpga_fw"] = fpgaFw;
  dev["uptime_s"] = millis() / 1000;
  dev["fpga_ok"] = fpgaOnline();
  dev["mpu_ok"] = mpuOk;
  dev["oled_ok"] = oledOk;
  dev["clients"] = WiFi.softAPgetStationNum();
  dev["clock_set"] = clockSet();
  dev["bad_lines"] = badLines;
  if (rowCount) {
    const Row &r = rows[(rowHead - 1 + TELEMETRY_SECONDS) % TELEMETRY_SECONDS];
    fillRow(d["latest"].to<JsonObject>(), r);
  } else {
    d["latest"] = nullptr;
  }
  fillConfig(d["config"].to<JsonObject>());
  d["accidents_since_clear"] = accidentsSinceClear;
  sendJson(200, d);
}

// GET /api/telemetry?sec=300 -> last N seconds, oldest first
void apiTelemetry() {
  int sec = server.hasArg("sec") ? server.arg("sec").toInt() : 300;
  if (sec < 1) sec = 1;
  if (sec > rowCount) sec = rowCount;
  JsonDocument d;
  JsonArray a = d["rows"].to<JsonArray>();
  for (int k = sec; k >= 1; k--) {
    const Row &r = rows[(rowHead - k + TELEMETRY_SECONDS * 2) % TELEMETRY_SECONDS];
    fillRow(a.add<JsonObject>(), r);
  }
  sendJson(200, d);
}

// GET /api/events -> list (headers only, newest first)
void apiEvents() {
  JsonDocument d;
  JsonArray a = d["events"].to<JsonArray>();
  uint32_t from = nextEventId > MAX_EVENTS ? nextEventId - MAX_EVENTS : 1;
  for (uint32_t id = nextEventId - 1; id >= from && id > 0; id--) {
    File f = LittleFS.open(eventPath(id), "r");
    if (!f) continue;
    JsonDocument filter;
    filter["samples"] = false;          // skip the big arrays
    for (const char *k : {"id", "fpga_event_id", "ts", "uptime_s", "type", "peak_g100", "delta_v_cms", "duration_ms",
                          "pre_samples", "post_samples", "sample_hz", "acknowledged", "notes"})
      filter[k] = true;
    JsonDocument ev;
    if (!deserializeJson(ev, f, DeserializationOption::Filter(filter))) a.add(ev);
    f.close();
  }
  sendJson(200, d);
}

// GET /api/event?id=5 -> full event with samples (streams the file)
void apiEvent() {
  String path = eventPath(server.arg("id").toInt());
  File f = LittleFS.open(path, "r");
  if (!f) return sendError(404, "not_found", "event not found");
  cors();
  server.streamFile(f, "application/json");
  f.close();
}

// POST /api/event/update {"id":5,"acknowledged":true,"notes":"..."}
void apiEventUpdate() {
  JsonDocument in;
  if (deserializeJson(in, server.arg("plain"))) return sendError(400, "bad_request", "invalid JSON");
  String path = eventPath(in["id"].as<uint32_t>());
  File f = LittleFS.open(path, "r");
  if (!f) return sendError(404, "not_found", "event not found");
  JsonDocument ev;
  DeserializationError e = deserializeJson(ev, f);
  f.close();
  if (e) return sendError(500, "internal", "cannot read event");
  if (in["acknowledged"].is<bool>()) ev["acknowledged"] = in["acknowledged"];
  if (in["notes"].is<const char *>()) ev["notes"] = in["notes"];
  f = LittleFS.open(path, "w");
  serializeJson(ev, f);
  f.close();
  JsonDocument ok;
  ok["ok"] = true;
  sendJson(200, ok);
}

// POST /api/command {"type":"clear|buzzer_test|ping|dump","payload":{"fpga_event_id":3}}
void apiCommand() {
  JsonDocument in;
  if (deserializeJson(in, server.arg("plain"))) return sendError(400, "bad_request", "invalid JSON");
  String type = in["type"] | "";
  String result;
  bool ok;
  if (type == "clear") {
    ok = commandAndWait("C", "C", result);
    if (ok) {
      accidentsSinceClear = 0;
      prefs.putUInt("accN", 0);
    }
  } else if (type == "buzzer_test") {
    ok = commandAndWait("Y", "Y", result);
  } else if (type == "ping") {
    ok = commandAndWait("P", "P", result);
  } else if (type == "dump") {
    int id = in["payload"]["fpga_event_id"] | -1;
    if (id < 0) return sendError(400, "bad_request", "payload.fpga_event_id is required");
    ok = commandAndWait("G," + String(id), "G", result);
  } else {
    return sendError(400, "bad_request", "type must be clear, buzzer_test, ping or dump");
  }
  JsonDocument d;
  d["type"] = type;
  d["status"] = ok ? "done" : "failed";
  d["result"] = result;
  sendJson(200, d);
}

// GET /api/config  |  POST /api/config {warn_g100, acc_g100, buzzer_enabled, rollover_enabled, freefall_enabled, stream_div}
void apiConfigGet() {
  JsonDocument d;
  fillConfig(d.to<JsonObject>());
  sendJson(200, d);
}

void apiConfigPost() {
  JsonDocument in;
  if (deserializeJson(in, server.arg("plain"))) return sendError(400, "bad_request", "invalid JSON");
  int warn = in["warn_g100"] | cfg.warn;
  int acc = in["acc_g100"] | cfg.acc;
  int div = in["stream_div"] | cfg.div;
  // same limits as the cloud version
  if (warn < 50 || warn > 1600) return sendError(400, "bad_request", "warn_g100 must be 50..1600");
  if (acc < 100 || acc > 1600) return sendError(400, "bad_request", "acc_g100 must be 100..1600");
  if (acc <= warn) return sendError(400, "bad_request", "acc_g100 must be higher than warn_g100");
  if (div < 1 || div > 100) return sendError(400, "bad_request", "stream_div must be 1..100");
  cfg.warn = warn;
  cfg.acc = acc;
  cfg.div = div;
  cfg.buzzer = in["buzzer_enabled"] | cfg.buzzer;
  cfg.rollover = in["rollover_enabled"] | cfg.rollover;
  cfg.freefall = in["freefall_enabled"] | cfg.freefall;
  cfg.savedAt = nowEpoch();
  cfg.appliedAt = 0;
  saveConfig();
  pushConfigToFpga();
  // wait a moment for the K line so the answer can already say "applied"
  unsigned long t0 = millis();
  while (!cfg.appliedAt && millis() - t0 < 1500) {
    pollFpga();
    delay(2);
  }
  apiConfigGet();
}

// POST /api/time {"epoch_ms": 1765190000000}  (the UI sends the phone/laptop clock)
void apiTime() {
  JsonDocument in;
  if (deserializeJson(in, server.arg("plain"))) return sendError(400, "bad_request", "invalid JSON");
  uint64_t ms = in["epoch_ms"] | (uint64_t)0;
  if (ms < 1700000000000ULL) return sendError(400, "bad_request", "epoch_ms looks wrong");
  struct timeval tv;
  tv.tv_sec = ms / 1000;
  tv.tv_usec = (ms % 1000) * 1000;
  settimeofday(&tv, nullptr);
  JsonDocument d;
  d["ok"] = true;
  d["now"] = isoTime(nowEpoch());
  sendJson(200, d);
}

void handleOptions() {
  cors();
  server.send(204);
}

// Single-page app: unknown non-API paths get index.html
void handleNotFound() {
  if (server.method() == HTTP_OPTIONS) return handleOptions();
  if (server.uri().startsWith("/api/")) return sendError(404, "not_found", "unknown route");
  if (LittleFS.exists("/www/index.html")) {
    File f = LittleFS.open("/www/index.html", "r");
    server.streamFile(f, "text/html");
    f.close();
  } else {
    server.send(200, "text/plain",
                "FPGA Black Box ESP32 is running. Upload the web UI to LittleFS /www, or use the JSON API under /api/.");
  }
}

void setupServer() {
  server.on("/api/live", HTTP_GET, apiLive);
  server.on("/api/telemetry", HTTP_GET, apiTelemetry);
  server.on("/api/events", HTTP_GET, apiEvents);
  server.on("/api/event", HTTP_GET, apiEvent);
  server.on("/api/event/update", HTTP_POST, apiEventUpdate);
  server.on("/api/command", HTTP_POST, apiCommand);
  server.on("/api/config", HTTP_GET, apiConfigGet);
  server.on("/api/config", HTTP_POST, apiConfigPost);
  server.on("/api/time", HTTP_POST, apiTime);
  server.serveStatic("/", LittleFS, "/www/", "max-age=3600");  // also serves *.gz files
  server.onNotFound(handleNotFound);
  server.begin();
}

// ---------- setup / loop ----------
void setup() {
  Serial.begin(115200);  // USB serial monitor (debug)
  delay(300);
  Serial.println("\nFPGA Black Box ESP32-C3 starting");

  FPGA.setRxBufferSize(2048);  // event dumps arrive fast
  FPGA.begin(FPGA_BAUD, SERIAL_8N1, FPGA_RX_PIN, FPGA_TX_PIN);

  if (!LittleFS.begin(true)) Serial.println("LittleFS mount failed");
  if (!LittleFS.exists("/ev")) LittleFS.mkdir("/ev");

  loadConfig();

  WiFi.mode(WIFI_AP);
  WiFi.softAP(AP_SSID, AP_PASS);
  Serial.printf("WiFi AP \"%s\"  ->  http://%s\n", AP_SSID, WiFi.softAPIP().toString().c_str());

  setupServer();

  delay(500);
  pushConfigToFpga();  // FPGA keeps the same thresholds after every ESP reboot
  lastSecondMs = millis();
}

void loop() {
  pollFpga();
  server.handleClient();

  // 1-second telemetry row
  if (millis() - lastSecondMs >= 1000) {
    lastSecondMs += 1000;
    if (fpgaOnline()) closeSecond();
  }

  // an E line arrived: ask the FPGA for the samples
  if (pendingDumpId >= 0 && !cap.active) {
    cap.active = true;
    cap.got = 0;
    cap.startedMs = millis();
    sendToFpga("G," + String(pendingDumpId));
    pendingDumpId = -1;
  }
  // dump never finished (cable pulled etc.): save what we have
  if (cap.active && millis() - cap.startedMs > 15000) {
    if (cap.got > 0) saveCapture();
    cap.active = false;
  }
}
