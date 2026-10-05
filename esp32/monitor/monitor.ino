// Monitor de PCs com ESP32-S3
// Escuta heartbeats MQTT dos PCs e avisa no Telegram quando ligam ou desligam.

#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include "config.h"

struct Pc {
  const char* topico;
  const char* nome;
  unsigned long ultimoSinal;
  bool online;
};

Pc pcs[] = {
  {"pcs/casa",    "PC Casa",    0, false},
  {"pcs/servico", "PC Serviço", 0, false},
};
const int N = sizeof(pcs) / sizeof(pcs[0]);

WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

void enviarTelegram(const String& msg) {
  WiFiClientSecure client;
  client.setInsecure();
  HTTPClient http;
  http.begin(client, "https://api.telegram.org/bot" + String(BOT_TOKEN) + "/sendMessage");
  http.addHeader("Content-Type", "application/json");
  http.POST("{\"chat_id\":\"" + String(CHAT_ID) + "\",\"text\":\"" + msg + "\"}");
  http.end();
}

void aoReceber(char* topico, byte*, unsigned int) {
  for (int i = 0; i < N; i++) {
    if (strcmp(topico, pcs[i].topico) == 0) {
      pcs[i].ultimoSinal = millis();
      if (!pcs[i].online) {
        pcs[i].online = true;
        enviarTelegram("🟢 " + String(pcs[i].nome) + " ligou");
      }
    }
  }
}

void conectarMqtt() {
  while (!mqtt.connected()) {
    if (mqtt.connect("esp32-monitor", MQTT_USER, MQTT_PASS)) {
      mqtt.subscribe("pcs/#");
    } else {
      delay(5000);
    }
  }
}

void setup() {
  Serial.begin(115200);
  WiFi.begin(WIFI_SSID, WIFI_PASS);
  while (WiFi.status() != WL_CONNECTED) delay(500);
  Serial.println("WiFi conectado: " + WiFi.localIP().toString());

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(aoReceber);
  conectarMqtt();
  enviarTelegram("📡 Monitor ESP32 online");
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) { WiFi.reconnect(); delay(5000); return; }
  if (!mqtt.connected()) conectarMqtt();
  mqtt.loop();

  for (int i = 0; i < N; i++) {
    if (pcs[i].online && millis() - pcs[i].ultimoSinal > TIMEOUT_MS) {
      pcs[i].online = false;
      enviarTelegram("🔴 " + String(pcs[i].nome) + " desligou");
    }
  }
}
