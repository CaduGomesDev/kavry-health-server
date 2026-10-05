// Copie este arquivo para config.h e preencha com seus dados.
// O config.h está no .gitignore para não subir senhas para o GitHub.

#pragma once

#define WIFI_SSID "SUA_REDE"
#define WIFI_PASS "SUA_SENHA"

#define MQTT_HOST "IP_DA_VPS"
#define MQTT_PORT 1883
#define MQTT_USER "monitor"
#define MQTT_PASS "SENHA_FORTE"

#define BOT_TOKEN "TOKEN_DO_BOT"
#define CHAT_ID   "SEU_CHAT_ID"

// Tempo sem heartbeat para considerar o PC desligado (3 min)
const unsigned long TIMEOUT_MS = 3UL * 60 * 1000;
