// ESP32-C3 Super Mini <-> FPGA UART test (protocol v2)
// FPGA esp_tx (JA4) -> GPIO3 (RX)
// FPGA esp_rx (JA7) <- GPIO4 (TX)
// GND <-> GND (common ground is required)
//
// Arduino IDE: Board "ESP32C3 Dev Module", Tools > USB CDC On Boot: "Enabled"
// Serial Monitor: 115200 baud, line ending "Newline"

#include <Arduino.h>

#define FPGA_RX_PIN 3
#define FPGA_TX_PIN 4
#define FPGA_BAUD   115200
#define ADD_CHECKSUM_TO_COMMANDS true   // set false if the FPGA expects plain "C\n"

HardwareSerial FPGA(1);

String fpgaLine, pcLine;
uint32_t bytesIn = 0, linesOk = 0, linesBad = 0, lastStats = 0;

uint8_t xorSum(const String &s) {
  uint8_t c = 0;
  for (size_t i = 0; i < s.length(); i++) c ^= (uint8_t)s[i];
  return c;
}

// Returns true if "...*XX" checksum matches (or if the line has no checksum)
bool checkLine(const String &line, String &body) {
  int star = line.lastIndexOf('*');
  if (star < 0) { body = line; return true; }
  body = line.substring(0, star);
  uint8_t want = (uint8_t)strtoul(line.substring(star + 1).c_str(), nullptr, 16);
  return xorSum(body) == want;
}

void sendToFpga(const String &cmd) {
  String out = cmd;
  if (ADD_CHECKSUM_TO_COMMANDS) {
    char cs[4];
    snprintf(cs, sizeof(cs), "%02X", xorSum(cmd));
    out += "*";
    out += cs;
  }
  FPGA.print(out);
  FPGA.print('\n');
  Serial.printf("ESP -> FPGA: %s\n", out.c_str());
}

void handleFpgaLine(const String &line) {
  String body;
  if (!checkLine(line, body)) {
    linesBad++;
    Serial.printf("BAD CHECKSUM: %s\n", line.c_str());
    return;
  }
  linesOk++;

  char type = body.length() ? body[0] : '?';
  switch (type) {
    case 'D': Serial.printf("[TELEMETRY] %s\n", body.c_str()); break;
    case 'H': Serial.printf("[HEARTBEAT] %s\n", body.c_str()); break;
    case 'E': Serial.printf("[EVENT]     %s\n", body.c_str()); break;
    case 'S': Serial.printf("[SAMPLE]    %s\n", body.c_str()); break;
    case 'Z': Serial.printf("[DUMP END]  %s\n", body.c_str()); break;
    case 'K': Serial.printf("[CONFIG]    %s\n", body.c_str()); break;
    case 'O': Serial.printf("[ACK]       %s\n", body.c_str()); break;
    case 'N': Serial.printf("[NAK]       %s\n", body.c_str()); break;
    default:  Serial.printf("[?]         %s\n", body.c_str()); break;
  }
}

void setup() {
  Serial.begin(115200);
  delay(1500);  // give USB serial time to connect
  FPGA.setRxBufferSize(1024);
  FPGA.begin(FPGA_BAUD, SERIAL_8N1, FPGA_RX_PIN, FPGA_TX_PIN);

  Serial.println();
  Serial.println("=== ESP32-C3 <-> FPGA UART test ===");
  Serial.printf("RX=GPIO%d  TX=GPIO%d  %d baud\n", FPGA_RX_PIN, FPGA_TX_PIN, FPGA_BAUD);
  Serial.println("Type a command and press Enter: C, P, Q, Y, T,150,300, B,1, V,10, G,1 ...");
}

void loop() {
  // FPGA -> ESP
  while (FPGA.available()) {
    char c = (char)FPGA.read();
    bytesIn++;
    if (c == '\r') continue;
    if (c == '\n') {
      if (fpgaLine.length()) handleFpgaLine(fpgaLine);
      fpgaLine = "";
    } else if ((uint8_t)c < 0x20 || (uint8_t)c > 0x7E) {
      // non-text byte: maybe the old binary AA 55 protocol or wrong baud
      Serial.printf("[RAW 0x%02X] ", (uint8_t)c);
    } else if (fpgaLine.length() < 200) {
      fpgaLine += c;
    }
  }

  // PC (Serial Monitor) -> FPGA
  while (Serial.available()) {
    char c = (char)Serial.read();
    if (c == '\r') continue;
    if (c == '\n') {
      pcLine.trim();
      if (pcLine.length()) sendToFpga(pcLine);
      pcLine = "";
    } else {
      pcLine += c;
    }
  }

  // Stats every 5 s
  if (millis() - lastStats >= 5000) {
    lastStats = millis();
    if (bytesIn == 0) {
      Serial.println("FPGA: NO DATA - check JA4 -> GPIO3, common GND, baud 115200");
    } else {
      Serial.printf("FPGA:OK lines:%lu bad:%lu bytes:%lu\n",
                    (unsigned long)linesOk, (unsigned long)linesBad, (unsigned long)bytesIn);
    }
  }
}
