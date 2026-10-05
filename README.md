# ESP32 PC Monitor

Monitora se PCs em redes diferentes estão ligados ou desligados e avisa no **Telegram**, usando um **ESP32-S3**, um broker **MQTT (Mosquitto)** numa VPS e heartbeats enviados pelos próprios PCs.

## Arquitetura

```
PC Casa ─────┐  heartbeat MQTT a cada 1 min
             ├──► Mosquitto (Docker na VPS) ◄── ESP32-S3 escuta "pcs/#"
PC Serviço ──┘                                    │
                                                  ▼
                     sem sinal por 3 min → 🔴 Telegram  |  voltou → 🟢 Telegram
```

Nenhuma rede precisa abrir portas: PCs e ESP32 se conectam **de dentro para fora** até a VPS.

## Estrutura

```
vps/          Broker Mosquitto em Docker
esp32/        Código do ESP32-S3 (Arduino IDE)
pc/linux/     Heartbeat para Linux (cron)
pc/windows/   Heartbeat para Windows (Agendador de Tarefas)
```

## 1. VPS: broker MQTT

```bash
cd vps
docker compose run --rm mosquitto mosquitto_passwd -c -b /mosquitto/config/passwd monitor SENHA_FORTE
docker compose up -d
sudo ufw allow 1883/tcp
```

## 2. PCs: heartbeat

**Linux**

```bash
sudo apt install mosquitto-clients
chmod +x pc/linux/heartbeat.sh   # edite as variáveis no topo do arquivo
crontab -e
# * * * * * /caminho/pc/linux/heartbeat.sh
```

**Windows**

1. Instale o Mosquitto (https://mosquitto.org/download/) para ter o `mosquitto_pub.exe`.
2. Edite as variáveis em `pc/windows/heartbeat.ps1`.
3. No Agendador de Tarefas, crie uma tarefa:
   - Gatilho: **Ao iniciar o sistema**, repetir a cada **1 minuto** indefinidamente
   - Ação: `powershell.exe -ExecutionPolicy Bypass -WindowStyle Hidden -File C:\caminho\heartbeat.ps1`
   - Marque **Executar estando o usuário conectado ou não**

## 3. ESP32-S3

1. Na Arduino IDE, instale a biblioteca **PubSubClient** (Nick O'Leary).
2. Copie `esp32/monitor/config.example.h` para `esp32/monitor/config.h` e preencha Wi-Fi, MQTT e Telegram.
3. Para adicionar ou renomear PCs, edite o array `pcs[]` em `monitor.ino` (o tópico deve bater com o do heartbeat).
4. Grave no ESP32-S3.

### Bot do Telegram

1. Fale com o **@BotFather**, mande `/newbot` e copie o token.
2. Mande uma mensagem para o seu bot e acesse `https://api.telegram.org/bot<TOKEN>/getUpdates` para pegar o `chat.id`.

## Observações

- A conexão MQTT na porta 1883 não é criptografada. Para produção, configure **TLS na porta 8883**.
- Se a VPS cair, o ESP32 deixa de receber heartbeats e avisa que todos os PCs desligaram.
- No PC do trabalho, confirme com a TI antes de instalar o heartbeat.
