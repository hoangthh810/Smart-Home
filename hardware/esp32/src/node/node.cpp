// Firmware node (dùng chung 2 phòng) – WiFi + MQTT tới Raspberry Pi (bảng topic trong CLAUDE.md)
//   Env node_phong_bep (-D NODE_KITCHEN): thêm MQ-2 + còi · env node_phong_khach: chỉ DHT22, PIR, đèn, quạt
//   Gửi sensors mỗi 2 giây, state khi thay đổi (retained) · nhận cmd (web) và config (cài đặt nhà)
//   Auto (PIR) và cảnh báo gas chạy ngay trên node → mất WiFi/Pi vẫn bật còi, giữ nguyên đèn/quạt
//   Nút tại chỗ: ĐÈN D19, QUẠT D18, CHẾ ĐỘ TX2 (GPIO17) – trạng thái đổi bằng nút cũng gửi state lên web như lệnh từ web
//   Giữ CHẾ ĐỘ 3 giây = cài ID node: ĐÈN tăng, QUẠT giảm, bấm CHẾ ĐỘ để lưu
//   Chân: xem hardware/so-do-node-phong-bep.html, so-do-node-phong-khach.html (2 phòng cùng chân)
//   WiFi, ID nhà, Pi: giữ nút SET 5 giây → cài qua trình duyệt trên máy tính/điện thoại (portal.h); include/secrets.h chỉ là giá trị mặc định
#include <Arduino.h>
#include <WiFi.h>
#include <ESPmDNS.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <DHT.h>
#include <Preferences.h>
#include <driver/gpio.h>

#if __has_include("secrets.h")
#include "secrets.h"
#else  // không có secrets.h: node tự vào chế độ cài đặt khi khởi động
#define WIFI_SSID ""
#define WIFI_PASS ""
#define WIFI2_SSID ""
#define WIFI2_PASS ""
#define MQTT_HOSTNAME "pi"
#define MQTT_HOST ""
#define MQTT_HOST2 ""
#define MQTT_PORT 1883
#define MQTT_USER "smarthome"
#define MQTT_PASS ""
#define HOME_ID ""
#endif
#ifndef MQTT_HOST2  // secrets.h cũ chưa có dòng này
#define MQTT_HOST2 ""
#endif
#include "portal.h"

#ifdef NODE_KITCHEN
const char *ROOM = "kitchen", *ROOM_LCD = "Phong bep", *ROOM_TITLE = "Phòng bếp", *AP_PREFIX = "SmartHome-Bep", *MDNS_NAME = "esp32-bep";
const bool HAS_GAS = true;
const int DEFAULT_ID = 2;
#else
const char *ROOM = "living", *ROOM_LCD = "Phong khach", *ROOM_TITLE = "Phòng khách", *AP_PREFIX = "SmartHome-Khach", *MDNS_NAME = "esp32-khach";
const bool HAS_GAS = false;  // không có MQ-2, còi → gasAlarm luôn false
const int DEFAULT_ID = 1;
#endif

// ---------- Chân ----------
const int DHT_PIN = 4;
const int PIR_PIN = 27;
const int MQ2_PIN = 34;     // chỉ phòng bếp
const int FAN_PIN = 26;    // relay 1
const int LIGHT_PIN = 25;  // relay 2
const int BUZZER_PIN = 23;  // chỉ phòng bếp
const int SET_PIN = 32;  // bấm = đổi ID node, giữ 5 giây = cài đặt mạng
const int LIGHT_BTN_PIN = 19, FAN_BTN_PIN = 18, MODE_BTN_PIN = 17;  // 3 nút điều khiển tại chỗ (MODE = TX2)

const unsigned long SENSOR_EVERY_MS = 2000;
const unsigned long STATE_EVERY_MS = 30000;  // gửi lại state định kỳ phòng khi mất bản tin
const unsigned long PIR_WARMUP_MS = 30000;   // HC-SR501 cần 30–60 giây ổn định sau khi cấp điện
const unsigned long PRESENCE_HOLD_MS = 2000; // + ~3 giây PIR tự giữ (núm Tx nhỏ nhất) = hết chuyển động ~5 giây mới báo "không có người"
const unsigned long GAS_WARMUP_MS = 60000;   // sợi đốt MQ-2 chưa nóng thì số đo chưa đúng
const unsigned long RETRY_MS = 10000;
const unsigned long WIFI_SWITCH_MS = 15000;
const int MAX_ID = 10;

DHT dht(DHT_PIN, DHT22);
LiquidCrystal_I2C *lcd = nullptr;
Preferences prefs;
WiFiClient net;
PubSubClient mqtt(net);
String base;  // smarthome/{homeId}/{room}/
NetConfig cfg;

// Cài đặt (nhận từ Pi qua topic config, lưu flash)
int gasThreshold = 400;
unsigned long offDelayMs = 5 * 60000UL;

// Trạng thái
int nodeId = DEFAULT_ID;
bool autoMode = true, light = false, fan = false, gasAlarm = false;
float temperature = NAN, humidity = NAN;
int gas = 0;
bool presence = false, stateDirty = true;
unsigned long lastMotion = 0, lastSensors = 0, lastState = 0, lastRetry = 0, lastLcd = 0;

// Nút SET: bấm = tăng ID (tự lưu) + hiện thông tin node, giữ 5 giây = cài đặt mạng
bool setWasDown = false, setLong = false;
unsigned long infoUntil = 0, msgUntil = 0;

// Cài ID bằng 3 nút: giữ CHẾ ĐỘ 3 giây → ĐÈN tăng, QUẠT giảm, bấm CHẾ ĐỘ để lưu; 20 giây không bấm thì huỷ
const unsigned long ID_HOLD_MS = 3000, ID_EDIT_TIMEOUT_MS = 20000;
bool modeWasDown = false, modeLong = false, idEdit = false;
int idDraft = 1;
unsigned long idEditAt = 0;
char msg[17] = "";

struct Button {
  int pin;
  bool stable = true, raw = true;
  unsigned long changedAt = 0, downAt = 0;
  Button(int p) : pin(p) {}
  bool held(unsigned long ms) { return !stable && millis() - downAt >= ms; }
  // true đúng 1 lần khi vừa nhấn (lọc nhiễu 30 ms)
  bool pressed() {
    bool r = digitalRead(pin);
    if (r != raw) { raw = r; changedAt = millis(); }
    if (millis() - changedAt > 30 && raw != stable) {
      stable = raw;
      if (!stable) downAt = millis();
      return !stable;
    }
    return false;
  }
};
Button setBtn{SET_PIN}, lightBtn{LIGHT_BTN_PIN}, fanBtn{FAN_BTN_PIN}, modeBtn{MODE_BTN_PIN};

// ---------- Thiết bị ----------
void applyOutputs() {
  digitalWrite(LIGHT_PIN, light ? HIGH : LOW);
  digitalWrite(FAN_PIN, fan ? HIGH : LOW);
  if (HAS_GAS) digitalWrite(BUZZER_PIN, gasAlarm ? HIGH : LOW);  // kêu liền (không nhấp nháy) để kẹt kết nối cũng không tắt còi
}

void setDevices(bool lightOn, bool fanOn) {
  if (light == lightOn && fan == fanOn) return;
  light = lightOn;
  fan = fanOn;
  stateDirty = true;
}

void setMode(bool isAuto) {
  autoMode = isAuto;
  if (autoMode) lastMotion = millis();  // về Auto coi như vừa thấy người, không tắt ngay
  prefs.putBool("auto", autoMode);
  stateDirty = true;
}

// ---------- MQTT ----------
String topic(const char *kind) { return base + kind; }

void publishJson(const char *kind, JsonDocument &doc, bool retained) {
  char buf[256];
  size_t n = serializeJson(doc, buf);
  mqtt.publish(topic(kind).c_str(), (const uint8_t *)buf, n, retained);
}

void publishState() {
  JsonDocument d;
  d["nodeId"] = nodeId;
  d["mode"] = autoMode ? "auto" : "manual";
  JsonObject dev = d["devices"].to<JsonObject>();
  dev["light"] = light;
  dev["fan"] = fan;
  dev["buzzer"] = gasAlarm;
  d["alarm"] = gasAlarm;
  publishJson("state", d, true);
}

void publishSensors() {
  JsonDocument d;
  if (!isnan(temperature)) d["temperature"] = serialized(String(temperature, 1));
  if (!isnan(humidity)) d["humidity"] = serialized(String(humidity, 0));
  if (HAS_GAS) d["gas"] = gas;
  d["presence"] = presence;
  publishJson("sensors", d, false);
}

void onMqtt(char *t, byte *payload, unsigned int len) {
  JsonDocument doc;
  if (deserializeJson(doc, payload, len)) return;

  if (String(t).endsWith("/config")) {
    gasThreshold = constrain(doc["gasThreshold"] | gasThreshold, 100, 4095);
    long sec = doc["offDelaySec"] | (long)(offDelayMs / 1000);
    offDelayMs = constrain(sec, 6L, 7200L) * 1000UL;
    prefs.putInt("gas", gasThreshold);
    prefs.putULong("off", offDelayMs);
    Serial.printf("Config: nguong gas %d, tu tat sau %lus\n", gasThreshold, offDelayMs / 1000);
    return;
  }

  // cmd: {mode} hoặc {device, value}
  const char *mode = doc["mode"];
  const char *device = doc["device"];
  if (mode && (!strcmp(mode, "auto") || !strcmp(mode, "manual"))) {
    setMode(!strcmp(mode, "auto"));
    Serial.printf("Lenh: che do %s\n", mode);
  } else if (device && !autoMode && !gasAlarm) {  // đang Auto hoặc đang báo gas → bỏ qua lệnh bật/tắt
    bool v = doc["value"];
    if (!strcmp(device, "light")) setDevices(v, fan);
    else if (!strcmp(device, "fan")) setDevices(light, v);
    Serial.printf("Lenh: %s = %d\n", device, v);
  }
  stateDirty = true;  // luôn gửi lại state để web khớp với node (kể cả khi lệnh bị từ chối)
}

// WiFi: thử 1 mạng 15 giây, không vào được thì đổi sang mạng còn lại
// (không dùng WiFiMulti vì nó chặn vòng lặp vài giây mỗi lần quét → trễ báo gas)
int wifiIdx = 0;
unsigned long lastWifiTry = 0;

void keepWifi(unsigned long now) {
  if (WiFi.status() == WL_CONNECTED) return;
  if (lastWifiTry && now - lastWifiTry < WIFI_SWITCH_MS) return;
  if (lastWifiTry && cfg.ssid2.length()) wifiIdx = 1 - wifiIdx;
  lastWifiTry = now;
  const String &ssid = wifiIdx ? cfg.ssid2 : cfg.ssid1;
  // status lần trước: 1 = không thấy mạng, 4 = sai mật khẩu/bị từ chối, 6 = mất kết nối
  Serial.printf("WiFi: ket noi \"%s\"... (truoc: status %d)\n", ssid.c_str(), WiFi.status());
  WiFi.disconnect();
  WiFi.begin(ssid.c_str(), (wifiIdx ? cfg.pass2 : cfg.pass1).c_str());
}

// Tìm Pi theo tên (pi.local) để đổi mạng nhà ↔ hotspot không phải sửa IP; không thấy thì dùng IP dự phòng.
// Ở trang cài đặt có thể nhập thẳng IP thay cho tên
IPAddress piIp;
bool mdnsOk = false;
void showMsg(const char *text);

void keepConnected(unsigned long now) {
  if (mqtt.connected() || WiFi.status() != WL_CONNECTED) return;
  if (lastRetry && now - lastRetry < RETRY_MS) return;
  lastRetry = now;
  if (!mdnsOk) mdnsOk = MDNS.begin(MDNS_NAME);
  if (piIp == IPAddress() && !piIp.fromString(cfg.piHost)) {
    String host = cfg.piHost;
    if (host.endsWith(".local")) host.remove(host.length() - 6);
    if (mdnsOk) piIp = MDNS.queryHost(host.c_str(), 2000);  // chặn tối đa 2 giây
    // Không thấy theo tên → thử luân phiên 2 IP dự phòng (WiFi nhà / hotspot) mỗi lần kết nối lại
    static bool useHost2 = false;
    if (piIp == IPAddress()) piIp.fromString(useHost2 && strlen(MQTT_HOST2) ? MQTT_HOST2 : MQTT_HOST);
    useHost2 = !useHost2;
  }
  mqtt.setServer(piIp, MQTT_PORT);
  String id = "esp32-" + String(ROOM) + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);
  Serial.printf("MQTT: ket noi %s (%s) ... ", cfg.piHost.c_str(), piIp.toString().c_str());
  if (mqtt.connect(id.c_str(), MQTT_USER, cfg.mqttPass.c_str())) {
    Serial.println("OK");
    showMsg("Da ket noi Pi");
    mqtt.subscribe(topic("cmd").c_str(), 1);
    mqtt.subscribe(topic("config").c_str(), 1);
    stateDirty = true;
  } else {
    Serial.printf("loi %d (-2: khong thay Pi, 5: sai user/mat khau MQTT)\n", mqtt.state());
    piIp = IPAddress();  // lần sau tìm lại (Pi có thể đã đổi IP)
  }
}

// ---------- Cảm biến & logic ----------
void readSensors() {
  float t = dht.readTemperature(), h = dht.readHumidity();
  if (!isnan(t) && !isnan(h)) { temperature = t; humidity = h; }

  if (!HAS_GAS) return;
  long sum = 0;
  for (int i = 0; i < 16; i++) sum += analogRead(MQ2_PIN);
  gas = sum / 16;
}

void runLogic(unsigned long now) {
  // PIR hay rớt LOW ngắn giữa các lần bắt chuyển động → giữ "có người" thêm PRESENCE_HOLD_MS sau lần cuối thấy
  static unsigned long lastPir = 0;
  if (digitalRead(PIR_PIN) == HIGH) lastPir = now;
  presence = now >= PIR_WARMUP_MS && lastPir && now - lastPir < PRESENCE_HOLD_MS;

  // Gas: vượt ngưỡng → báo; xuống dưới 90% ngưỡng mới hết (tránh bật tắt liên tục quanh ngưỡng)
  if (HAS_GAS && now >= GAS_WARMUP_MS) {
    if (!gasAlarm && gas >= gasThreshold) {
      gasAlarm = true;
      stateDirty = true;
      Serial.printf("!!! GAS %d >= %d: bat coi, khoa dieu khien\n", gas, gasThreshold);
    } else if (gasAlarm && gas < gasThreshold * 9 / 10) {
      gasAlarm = false;
      stateDirty = true;
      Serial.println("Gas ve muc an toan: tat coi");
    }
  }

  // Auto: có người → bật; không còn người sau offDelay → tắt. Đang báo gas thì giữ nguyên
  if (autoMode && !gasAlarm) {
    if (presence) {
      lastMotion = now;
      setDevices(true, true);
    } else if ((light || fan) && now - lastMotion >= offDelayMs) {
      setDevices(false, false);
    }
  }
}

// ---------- Nút ----------
void showMsg(const char *text) {
  snprintf(msg, sizeof msg, "%s", text);
  msgUntil = millis() + 2000;
}

void handleButtons(unsigned long now) {
  setBtn.pressed();  // cập nhật trạng thái nút (lọc nhiễu)
  bool down = !setBtn.stable;
  if (!portal::active && !setLong && setBtn.held(5000)) {
    setLong = true;
    infoUntil = 0;
    mqtt.disconnect();
    portal::start();
  }
  // Đổi ID khi nhả nút (giữ để vào cài đặt thì không đổi), quá MAX_ID quay về 1
  if (setWasDown && !down) {
    if (!setLong) {
      nodeId = nodeId % MAX_ID + 1;
      prefs.putInt("id", nodeId);
      stateDirty = true;
      infoUntil = now + 5000;
    }
    setLong = false;
  }
  setWasDown = down;

  // 3 nút điều khiển: Đèn/Quạt bấm khi đang Auto thì chuyển sang Thủ công; đang báo gas thì khoá
  bool lightPressed = lightBtn.pressed(), fanPressed = fanBtn.pressed();
  if (idEdit) {
    // Đang cài ID: Đèn/Quạt = tăng/giảm, không đụng tới thiết bị
    if (lightPressed || fanPressed) {
      idDraft = lightPressed ? idDraft % MAX_ID + 1 : (idDraft + MAX_ID - 2) % MAX_ID + 1;
      idEditAt = now;
    } else if (now - idEditAt >= ID_EDIT_TIMEOUT_MS) {
      idEdit = false;
      showMsg("Huy cai ID");
    }
  } else if (lightPressed || fanPressed) {
    if (gasAlarm) {
      showMsg("GAS: KHOA DK");
    } else {
      if (autoMode) setMode(false);
      setDevices(light != lightPressed, fan != fanPressed);
      showMsg(lightPressed ? (light ? "Nut: BAT den" : "Nut: TAT den") : (fan ? "Nut: BAT quat" : "Nut: TAT quat"));
      Serial.printf("Nut: den %d, quat %d (thu cong)\n", light, fan);
    }
  }
  // Nút CHẾ ĐỘ: xử lý khi nhả (giữ 3 giây = vào cài ID, khi đó nhả ra không đổi chế độ)
  modeBtn.pressed();
  bool modeDown = !modeBtn.stable;
  if (!idEdit && !modeLong && modeBtn.held(ID_HOLD_MS)) {
    modeLong = idEdit = true;
    idDraft = nodeId;
    idEditAt = now;
    Serial.println("Nut: vao cai ID node");
  }
  if (modeWasDown && !modeDown) {
    if (modeLong) {
      // vừa nhả sau khi giữ để vào cài ID
    } else if (idEdit) {
      idEdit = false;
      nodeId = idDraft;
      prefs.putInt("id", nodeId);
      stateDirty = true;
      char text[17];
      snprintf(text, sizeof text, "Da luu ID #%02d", nodeId);
      showMsg(text);
      Serial.printf("Nut: luu ID %02d\n", nodeId);
    } else {
      setMode(!autoMode);
      showMsg(autoMode ? "Che do: TU DONG" : "Che do: THU CONG");
      Serial.printf("Nut: che do %s\n", autoMode ? "auto" : "manual");
    }
    modeLong = false;
  }
  modeWasDown = modeDown;
}

// ---------- LCD ----------
void lcdLine(int row, const char *text) {
  static char shown[2][17];  // chữ đang hiện, giống thì không ghi lại (ghi liên tục làm LCD nháy)
  char buf[17];
  snprintf(buf, sizeof buf, "%-16s", text);  // đệm khoảng trắng để xoá chữ cũ
  if (!strcmp(buf, shown[row])) return;
  strcpy(shown[row], buf);
  lcd->setCursor(0, row);
  lcd->print(buf);
}

void updateLcd(unsigned long now) {
  if (!lcd) return;
  char l1[24], l2[24];

  if (portal::active) {
    snprintf(l1, sizeof l1, "%s", portal::apName.c_str());
    if (gasAlarm) snprintf(l2, sizeof l2, "!! CANH BAO GAS");
    else if ((now / 2000) % 2) snprintf(l2, sizeof l2, "MK: %s", portal::AP_PASS);
    else snprintf(l2, sizeof l2, "Vao 192.168.4.1");
  } else if (idEdit) {
    if (modeLong) snprintf(l1, sizeof l1, "Cai ID: nha nut");
    else snprintf(l1, sizeof l1, "Cai ID node: %02d", idDraft);
    snprintf(l2, sizeof l2, "+Den -Quat OK:CD");
  } else if (now < infoUntil) {
    snprintf(l1, sizeof l1, "ID %02d %s", nodeId, ROOM_LCD);
    if (WiFi.status() != WL_CONNECTED) snprintf(l2, sizeof l2, "WiFi: dang noi..");
    else if (!mqtt.connected()) snprintf(l2, sizeof l2, "Pi: chua ket noi");
    else snprintf(l2, sizeof l2, "%s", WiFi.localIP().toString().c_str());
  } else {
    if (isnan(temperature)) snprintf(l1, sizeof l1, "#%02d DHT22 loi!", nodeId);
    else snprintf(l1, sizeof l1, "#%02d %4.1f%cC %2.0f%%", nodeId, temperature, 0xDF, humidity);

    if (gasAlarm) snprintf(l2, sizeof l2, (now / 500) % 2 ? "!! CANH BAO GAS" : "G:%d KHOA DK", gas);
    else if (now < msgUntil) snprintf(l2, sizeof l2, "%s", msg);
    // Chưa nối mạng: hiện rõ đang kết nối (trước đây hiện "MQ-2 nong" dễ tưởng đã kết nối xong)
    else if (WiFi.status() != WL_CONNECTED) snprintf(l2, sizeof l2, "WiFi: dang noi..");
    else if (!mqtt.connected()) snprintf(l2, sizeof l2, "Pi: dang noi...");
    else {
      const char *net = !mqtt.connected() ? "OFF" : autoMode ? "AUTO" : "MAN";
      // phòng khách giống bếp nhưng không có "G:xxxx"
      if (!HAS_GAS) snprintf(l2, sizeof l2, "%c %s", presence ? 'P' : '-', net);
      else if (now < GAS_WARMUP_MS) snprintf(l2, sizeof l2, "MQ-2 nong %2lus", (GAS_WARMUP_MS - now) / 1000 + 1);
      else snprintf(l2, sizeof l2, "G:%-4d %c %s", gas, presence ? 'P' : '-', net);
    }
  }
  lcdLine(0, l1);
  lcdLine(1, l2);
}

void setupLcd() {
  for (uint8_t a : {0x27, 0x3F, 0x20, 0x38}) {
    Wire.beginTransmission(a);
    if (Wire.endTransmission() == 0) {
      lcd = new LiquidCrystal_I2C(a, 16, 2);
      lcd->init();
      lcd->backlight();
      return;
    }
  }
  Serial.println("LOI: khong tim thay LCD (SDA D21, SCL D22)");
}

void setup() {
  Serial.begin(115200);
  delay(300);
  Serial.printf("\n=== Node %s ===\n", ROOM_LCD);

  pinMode(LIGHT_PIN, OUTPUT);
  pinMode(FAN_PIN, OUTPUT);
  if (HAS_GAS) {
    pinMode(BUZZER_PIN, OUTPUT);
    gpio_set_drive_capability((gpio_num_t)BUZZER_PIN, GPIO_DRIVE_CAP_3);  // buzzer nối thẳng GPIO, cho dòng lớn nhất
    analogReadResolution(12);
    analogSetPinAttenuation(MQ2_PIN, ADC_11db);
  }
  applyOutputs();
  pinMode(PIR_PIN, INPUT_PULLDOWN);
  for (int p : {SET_PIN, LIGHT_BTN_PIN, FAN_BTN_PIN, MODE_BTN_PIN}) pinMode(p, INPUT_PULLUP);

  prefs.begin("node", false);
  nodeId = constrain(prefs.getInt("id", DEFAULT_ID), 1, MAX_ID);
  autoMode = prefs.getBool("auto", true);
  gasThreshold = prefs.getInt("gas", gasThreshold);
  offDelayMs = prefs.getULong("off", offDelayMs);
  Serial.printf("ID %02d, che do %s, nguong gas %d, tu tat %lus\n", nodeId, autoMode ? "auto" : "manual", gasThreshold, offDelayMs / 1000);

  dht.begin();
  Wire.begin(21, 22);
  setupLcd();

  portal::load(cfg, prefs, WIFI_SSID, WIFI_PASS, WIFI2_SSID, WIFI2_PASS, HOME_ID, MQTT_HOSTNAME, MQTT_PASS);
  char ap[17];
  snprintf(ap, sizeof ap, "%s-%02X", AP_PREFIX, (uint8_t)(ESP.getEfuseMac() >> 40));  // phân biệt khi có nhiều node
  portal::setup(&cfg, &prefs, ap, (String("Cài đặt node ") + ROOM_TITLE).c_str());
  base = String("smarthome/") + cfg.home + "/" + ROOM + "/";
  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(false);  // keepWifi tự kết nối lại / đổi mạng
  WiFi.setTxPower(WIFI_POWER_11dBm);  // giảm dòng đỉnh khi phát: nguồn USB yếu bị sụt áp (brownout) → reset
  mqtt.setCallback(onMqtt);
  mqtt.setBufferSize(512);
  mqtt.setSocketTimeout(3);  // Pi tắt thì không treo vòng lặp lâu (logic gas vẫn chạy)
  Serial.printf("Topic: %s#\n", base.c_str());
  if (!cfg.ready()) portal::start();  // chưa có WiFi / ID nhà → mở cài đặt luôn
}

// Vừa lưu ở trang cài đặt → kết nối lại theo cài đặt mới
void applyNetConfig() {
  base = String("smarthome/") + cfg.home + "/" + ROOM + "/";
  wifiIdx = 0;
  lastWifiTry = 0;
  lastRetry = 0;
  piIp = IPAddress();
  showMsg("Da luu cai dat");
  Serial.printf("Cai dat moi: WiFi \"%s\", nha %s, Pi %s\n", cfg.ssid1.c_str(), cfg.home.c_str(), cfg.piHost.c_str());
}

void loop() {
  unsigned long now = millis();
  if (portal::active) {
    if (portal::loop(now)) applyNetConfig();
  } else {
    keepWifi(now);
    keepConnected(now);
    mqtt.loop();
  }
  handleButtons(now);
  runLogic(now);
  applyOutputs();

  // Gửi định kỳ, và gửi ngay khi có người/không có người đổi để web cập nhật tức thì
  static bool sentPresence = false;
  if (now - lastSensors >= SENSOR_EVERY_MS || presence != sentPresence) {
    lastSensors = now;
    sentPresence = presence;
    readSensors();
    if (mqtt.connected()) publishSensors();
  }
  if (mqtt.connected() && (stateDirty || now - lastState >= STATE_EVERY_MS)) {
    stateDirty = false;
    lastState = now;
    publishState();
  }
  if (now - lastLcd >= 500) {
    lastLcd = now;
    updateLcd(now);
  }
}
