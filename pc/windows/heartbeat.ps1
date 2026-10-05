# Envia um heartbeat MQTT para a VPS.
# Agende no Agendador de Tarefas: ao iniciar o sistema, repetindo a cada 1 minuto.
# Ação: powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\caminho\heartbeat.ps1

$MqttHost = "IP_DA_VPS"
$MqttUser = "monitor"
$MqttPass = "SENHA_FORTE"
$Topico   = "pcs/servico"

& "C:\Program Files\mosquitto\mosquitto_pub.exe" -h $MqttHost -u $MqttUser -P $MqttPass -t $Topico -m vivo
