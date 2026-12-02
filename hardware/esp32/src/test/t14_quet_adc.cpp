// Bước 14: Dò xem chân AO của MQ-2 đang cắm vào chân nào – đọc ADC mọi chân analog, mỗi 0,5 giây
// Xả ga gần MQ-2: chân nào tăng mạnh là chân đang nối AO (đúng thiết kế là D34)
// Bỏ qua D25, D26 (relay) để không làm relay đóng ngắt bậy
#include <Arduino.h>

const int PINS[] = {34, 35, 32, 33, 36, 39, 27, 14, 12, 13, 15, 2, 4};
const char *NAMES[] = {"D34", "D35", "D32", "D33", "VP", "VN", "D27", "D14", "D12", "D13", "D15", "D2", "D4"};
const int N = sizeof(PINS) / sizeof(PINS[0]);

void setup() {
  Serial.begin(115200);
  delay(500);
  analogReadResolution(12);
  analogSetAttenuation(ADC_11db);
  Serial.println("\n=== Do chan ADC (0-4095) ===");
  for (int i = 0; i < N; i++) Serial.printf("%5s", NAMES[i]);
  Serial.println();
}

void loop() {
  Serial.printf("[%3lus]", millis() / 1000);
  for (int i = 0; i < N; i++) {
    long sum = 0;
    for (int k = 0; k < 8; k++) sum += analogRead(PINS[i]);
    Serial.printf("%5ld", sum / 8);
  }
  Serial.println();
  delay(500);
}
