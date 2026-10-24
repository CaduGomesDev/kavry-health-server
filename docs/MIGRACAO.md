# Migração de MQTT para HTTPS REST

Este guia cobre o que mudou, como implantar de forma controlada, como voltar atrás e o que foi (e o que não foi) testado.

## O que mudou

| Antes (MQTT) | Agora (HTTPS REST) |
| --- | --- |
| Mosquitto + `mosquitto_pub` em cron / Agendador de Tarefas | Agente Node.js (`agent/`) como serviço systemd / tarefa agendada |
| Um usuário no Mosquitto por PC, ACL por tópico | Um token por agente (hash no banco, revogável), cadastro por token de provisionamento de uso único |
| Estado só em memória (perdido ao reiniciar) | SQLite no volume `health_data`: agentes, métricas, incidentes |
| Alerta de queda em memória (repetia/perdia estado no reinício) | Incidentes persistidos; reinício não repete avisos |
| Atualização do painel por polling a cada 4s | SSE em tempo real, com fallback para polling |
| `TIMEOUT_MIN` (padrão 3 min) | `OFFLINE_SEG` (padrão 40 s) |
| Variável `MQTT_PASS`, portas 1883/8883 | Removidas |

Preservado: Telegram (`telegram.js` intacto, mesmas mensagens 🔴/🟢), visual do dashboard, busca, filtros, streak, PWA.

**Histórico existente:** o painel antigo guardava tudo em memória e não havia banco, então não existe histórico anterior a migrar. O histórico passa a ser persistido a partir da implantação.

## Plano de implantação (controlada)

Premissa: os PCs atuais continuam enviando por MQTT até serem migrados um a um; o painel novo **não lê MQTT**, então quem ainda não migrou não aparece nele. Por isso, valide o painel novo ao lado do antigo antes de trocar.

1. **Antes de tudo: rollback.** A tag `pre-https-migration` aponta para o último commit com MQTT. Faça backup do `vps/.env` e do `vps/mosquitto/config/passwd` atuais (não estão no git).
2. **Suba o painel novo em paralelo** (outro diretório e outra porta/domínio, sem tocar no Mosquitto nem no painel atual):
   ```bash
   git clone <repo> health-server-novo && cd health-server-novo/vps
   cp .env.example .env     # DASHBOARD_USER/PASS, TELEGRAM_*, PUBLIC_URL (domínio novo ou temporário)
   docker compose -p health-novo up -d --build
   ```
   Ajuste o `container_name`/rede no compose novo se for usar o mesmo host do nginx que o painel antigo (os nomes `dashboard` e a rede não podem colidir).
   Configure um `server {}` no nginx para ele, com `X-Forwarded-Proto` e `proxy_buffering off` (veja o README).
3. **Valide** com 1 ou 2 servidores de teste: gere o comando no painel, instale, confira métricas, derrube o agente (`systemctl stop health-agent`) e veja o alerta 🔴 no Telegram em ~40 s; religue e veja o 🟢.
4. **Migre os servidores um a um:** instale o agente novo e, só depois de aparecer no painel novo, desative o heartbeat antigo (cron `@reboot`/tarefa `HealthServerHeartbeat`):
   - Linux: `crontab -e` e remova a linha do `heartbeat.sh`; `pkill -f heartbeat.sh`.
   - Windows: `schtasks /delete /tn "HealthServerHeartbeat" /f` e encerre o PowerShell do heartbeat.
5. **Cutover:** quando todos estiverem migrados, aponte o domínio principal para o painel novo.
6. **Só então remova o MQTT:** `docker compose down` no diretório antigo (o `down` **não** apaga volumes), `sudo ufw delete allow 1883/tcp` (e 8883, se usada) e apague o diretório antigo depois de alguns dias de observação. O Mosquitto deste projeto é só o container `mosquitto` do compose antigo; não mexa em brokers compartilhados com outros projetos.

## Plano de rollback

Enquanto o painel antigo e o Mosquitto existirem (passos 1 a 5), o rollback é imediato: aponte o domínio de volta ao painel antigo e reative o heartbeat antigo nos servidores migrados.

Depois do passo 6:

```bash
git checkout pre-https-migration        # código antigo (Mosquitto + painel em memória)
# restaure vps/.env e vps/mosquitto/config/passwd do backup
cd vps && docker compose up -d --build
sudo ufw allow 1883/tcp
```

Reinstale os heartbeats antigos (`pc/linux/heartbeat.example.sh`, `pc/windows/heartbeat.example.ps1`, presentes na tag) e remova o agente novo com `install.sh --uninstall` / `install.ps1 -Uninstall`. O volume `health_data` do painel novo pode ficar guardado; ele não interfere no painel antigo.

## Backup

O banco é o arquivo `/data/health.db` do volume `health_data`. Backup consistente, sem parar o painel:

```bash
docker compose exec dashboard node -e "const {DatabaseSync}=require('node:sqlite');new DatabaseSync('/data/health.db').exec(\"VACUUM INTO '/data/backup.db'\")"
docker cp dashboard:/data/backup.db ./health-backup.db
```

## Resultado dos testes

Executados nesta migração (Windows 10, Node 24):

| Área | Como foi validado | Resultado |
| --- | --- | --- |
| Cadastro e autenticação de agentes | testes automatizados: token de uso único, expirado, inválido, reinstalação, revogação, rotação (com e sem carência), tokens só como hash, força bruta (429) | OK |
| Envio e recebimento de métricas | testes automatizados + agente real contra o servidor real (coletor `systeminformation` real, HTTP real) | OK |
| Validação e limites | payloads inválidos/grandes, rate limit por agente, HTTPS obrigatório via `X-Forwarded-Proto` | OK |
| Duplicidade e timestamps | reenvio do mesmo `ts`, relógio do agente errado | OK |
| Heartbeat e detecção de queda | relógio simulado e execução real (agente encerrado à força → incidente aberto em ~40 s → fechado ao voltar) | OK |
| Alertas Telegram (lógica) | mensagens 🔴/🟢/⚠️/✅ sem duplicidade, histerese, limite por servidor, reinício do servidor sem repetir aviso; envio simulado | OK |
| Recuperação após falha de rede | backoff exponencial com jitter, Retry-After (429), queda para heartbeat em 400, recarga de token no 401 | OK |
| Reinício do agente | trava de instância única (viva, morta, de outro boot), religar após encerramento forçado | OK |
| Dashboard | SSE (snapshot + eventos) e fallback para polling, carregados num DOM simulado (jsdom): cards, detalhes, geração de comando, sem erros de JS | OK |
| Múltiplos servidores simultâneos | 15 agentes × 3 rodadas em paralelo, 45 amostras gravadas sem perda | OK |
| Persistência e retenção | gravação em lote, poda por retenção, reinício carregando agentes e incidentes abertos | OK |
| Instalador Linux (`install.sh`) | sintaxe, e execução real do script com `systemctl`/`useradd` simulados: download + SHA-256, `npm ci`, registro, config, unit systemd gerado, uninstall, validações | OK (parcial, veja abaixo) |
| Imagem do painel | arquivos empacotados como no Dockerfile e iniciados com `NODE_ENV=production` (HTTPS exigido, `/agent` servido) | OK (parcial, veja abaixo) |

Total: 38 testes do servidor e 13 do agente (incluindo um ponta a ponta), todos passando.

### Pendências que exigem ambiente externo

Não foram executados aqui e devem ser validados na implantação:

- **Ubuntu real com systemd:** o `install.sh` foi exercitado com `systemctl`/`useradd` simulados. Falta rodar de verdade (instalação do Node via NodeSource, usuário `healthagent`, sandbox do unit, leitura de containers Docker via grupo `docker`, reinício automático com `kill -9` no processo).
- **Windows como serviço:** o `install.ps1` só teve a sintaxe validada (exige Administrador). Falta instalar de verdade, reiniciar a máquina e confirmar que a tarefa `HealthServerAgent` sobe sozinha e é relançada. O agente em si (coleta e envio) foi testado no Windows 10.
- **Build e execução do Docker:** o daemon estava parado, então `docker compose up --build` não foi executado (a imagem foi simulada, veja a tabela). Confirme que a `node:24-alpine` traz o `node:sqlite` (traz nas versões oficiais atuais) e o `HEALTHCHECK`.
- **Telegram real:** a lógica e o envio foram testados com um Telegram simulado; falta uma mensagem real com o seu bot e chat.
- **Nginx/TLS reais:** SSE sem buffering, `X-Forwarded-Proto` e IP real do cliente atrás do seu proxy.
- **Docker no agente:** a leitura de containers foi testada no Windows com Docker Desktop parado (lista vazia/indisponível); falta um host Linux com containers rodando.
- **Carga prolongada:** 24h contínuas com vários agentes reais (consumo de CPU/RAM do agente, crescimento do banco). Referência medida: ~70 MB de RAM e ~1,2 s de coleta a cada 10 s no Windows (a coleta é mais barata no Linux).
