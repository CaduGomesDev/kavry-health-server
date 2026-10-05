#!/usr/bin/env bash
# Envia um heartbeat MQTT para a VPS.
# Uso no cron (crontab -e):
#   * * * * * /caminho/heartbeat.sh

MQTT_HOST="IP_DA_VPS"
MQTT_USER="monitor"
MQTT_PASS="SENHA_FORTE"
TOPICO="pcs/casa"

mosquitto_pub -h "$MQTT_HOST" -u "$MQTT_USER" -P "$MQTT_PASS" -t "$TOPICO" -m vivo
