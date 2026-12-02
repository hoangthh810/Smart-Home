// Bước 15: Kiểm tra 4 nút trên node – SET (D32), ĐÈN (D19), QUẠT (D18), CHẾ ĐỘ (TX2 = GPIO17)
// Mỗi nút: 1 chân vào GPIO, chân kia xuống GND (INPUT_PULLUP, nhấn = LOW)
// Bấm ĐÈN → relay 2 (D25) đảo trạng thái · QUẠT → relay 1 (D26) · CHẾ ĐỘ → đổi AUTO/MANUAL, LED trên board (GPIO2) sáng = AUTO
#include <Arduino.h>

struct Button {
  const char *name;
  int pin;
  bool stable, raw;
  unsigned long changedAt;
  int count;
};

Button buttons[] = {
  {"SET    (D32)", 32, true, true, 0, 0},
  {"DEN    (D19)", 19, true, true, 0, 0},
  {"QUAT   (D18)", 18, true, true, 0, 0},
  {"CHE DO (TX2)", 17, true, true, 0, 0},
};
const int LIGHT_PIN = 25, FAN_PIN = 26, LED_PIN = 2;
bool light = false, fan = false, autoMode = true;

void onPress(int i) {
  if (i == 1) digitalWrite(LIGHT_PIN, light = !light);
  if (i == 2) digitalWrite(FAN_PIN, fan = !fan);
  if (i == 3) digitalWrite(LED_PIN, autoMode = !autoMode);
  Serial.printf("%s: NHAN (lan %d)  ->  den %s | quat %s | che do %s\n", buttons[i].name, buttons[i].count,
                light ? "BAT" : "tat", fan ? "BAT" : "tat", autoMode ? "AUTO" : "MANUAL");
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\n=== Test 4 nut (SET, DEN, QUAT, CHE DO) ===");
  for (int p : {LIGHT_PIN, FAN_PIN, LED_PIN}) pinMode(p, OUTPUT);
  digitalWrite(LIGHT_PIN, LOW);
  digitalWrite(FAN_PIN, LOW);
  digitalWrite(LED_PIN, autoMode);
  for (auto &b : buttons) {
    pinMode(b.pin, INPUT_PULLUP);
    b.stable = b.raw = digitalRead(b.pin);
    Serial.printf("%s luc dau: %s\n", b.name, b.stable ? "nha (dung)" : "DANG NHAN -> chap GND hoac sai cap chan");
  }
  Serial.println("Bam thu tung nut...");
}

void loop() {
  for (int i = 0; i < 4; i++) {
    Button &b = buttons[i];
    bool r = digitalRead(b.pin);
    if (r != b.raw) { b.raw = r; b.changedAt = millis(); }
    if (millis() - b.changedAt > 30 && b.raw != b.stable) {
      b.stable = b.raw;
      if (!b.stable) { b.count++; onPress(i); }
    }
  }
}
