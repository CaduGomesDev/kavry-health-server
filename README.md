# Health Server

Monitore em tempo real seus PCs e servidores (CPU, RAM, disco, rede, containers Docker e serviços), mesmo em redes diferentes e sem abrir nenhuma porta nelas.

Cada máquina roda um **agente** leve que envia as métricas por **HTTPS REST** a cada 10 segundos para o painel numa VPS. O painel mostra tudo em tempo real e avisa no Telegram quando algo cai ou passa dos limites.

![Painel Health Server Monitor](docs/dashboard.png)

> Captura com dados de exemplo (versão anterior do painel); os IPs aparecem borrados.

## Funcionalidades

- **Status em tempo real** por Server-Sent Events (SSE), com fallback automático para polling.
- **Métricas de cada servidor:** CPU, RAM, disco, rede (↓/↑), uptime, containers Docker e serviços monitorados, além de histórico de 1h em gráfico.
- **Histórico de estabilidade:** streak, quedas nas últimas 24h e barra dos últimos heartbeats.
- **Alertas no Telegram**, detectados no backend (funcionam com o painel fechado): servidor offline (🔴) e recuperação (🟢), CPU/RAM/disco acima do limite (⚠️) e normalização (✅), sem mensagens duplicadas.
- **Incidentes persistidos** em SQLite, com retenção configurável das métricas.
- **Limites por servidor** (CPU, RAM, disco, tempo até offline).
- **Instalação em um comando** (Ubuntu/Debian com systemd e Windows), com atualização, rotação de token e desinstalação.
- **Segurança:** token individual por agente (revogável, guardado só como hash), registro só com token de provisionamento de uso único, HTTPS obrigatório em produção, validação de payload e rate limiting.
- **Busca** por nome, hostname ou IP, botão para copiar o IP e **PWA** instalável.

## Arquitetura

```
Servidor 1 ─┐  POST /api/agents/metrics (HTTPS, a cada 10s, Bearer token do agente)
Servidor 2 ─┼──────────────► nginx (TLS) ──► Painel Node.js (Docker) ──► SQLite (volume)
PC 3 ───────┘                                    │        │
                                                 │        └──► Telegram (alertas do backend)
                                                 └──► SSE ──► navegador (dashboard)
```

Os agentes se conectam **de dentro para fora**: nenhuma rede monitorada precisa abrir portas.

## Estrutura

```
agent/                Agente (Node.js + systeminformation) e instaladores install.sh / install.ps1
vps/                  docker-compose, .env e o painel
vps/dashboard/        Servidor (Express + SQLite), dashboard web e CLI de administração (admin.js)
docs/                 Captura de tela e guia de migração/rollback (MIGRACAO.md)
```

## Início rápido

### 1. VPS: painel

Requisitos: Docker e Docker Compose, e um nginx (ou outro proxy) com TLS na frente.

```bash
cd vps
cp .env.example .env   # preencha DASHBOARD_USER e DASHBOARD_PASS (obrigatórios p/ gerar comandos de instalação)
docker compose up -d --build
```

O contêiner escuta na porta **3000** (sem publicá-la no host) e entra na rede Docker `proxy_edge` (`external`, definida em `docker-compose.yml`): troque pelo nome da rede do nginx que serve o seu domínio. No nginx:

```nginx
server {
    server_name monitor.seudominio.com;
    # listen 443 ssl; + certificado (certbot/Let's Encrypt)

    location / {
        proxy_pass http://dashboard:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;   # necessário: o painel exige HTTPS nas rotas dos agentes
        proxy_buffering off;                          # necessário para o SSE em tempo real
        proxy_read_timeout 1h;
    }
}
```

Em produção o painel **recusa** chamadas dos agentes que não cheguem por HTTPS (o proxy precisa mandar `X-Forwarded-Proto`). Os dados ficam no volume Docker `health_data` (`/data/health.db`).

### 2. Adicionar um servidor

No painel, no quadro **ADD A SERVER**, clique em **[GENERATE]**: ele gera um token de instalação de uso único (expira em 24h) e os comandos prontos. Ou pela linha de comando na VPS:

```bash
docker compose exec dashboard node admin.js provisionar --nome "Servidor 1"
```

**Linux (Ubuntu/Debian, systemd)** — como root no servidor monitorado:

```bash
curl -fsSL https://monitor.seudominio.com/agent/install.sh | sudo bash -s -- \
  --server https://monitor.seudominio.com --token TOKEN_DE_INSTALACAO
```

O instalador instala o Node.js (se faltar), baixa o agente conferindo o SHA-256, cria o usuário `healthagent`, registra o servidor, grava `/etc/health-agent/config.json` (modo 600) e cria o serviço `health-agent` (systemd, inicia no boot e reinicia após falhas). Opções: `--name "Nome"`, `--services nginx,docker`, `--skip-node`.

**Windows** — PowerShell como Administrador:

```powershell
& ([scriptblock]::Create((irm https://monitor.seudominio.com/agent/install.ps1))) -Server https://monitor.seudominio.com -Token TOKEN_DE_INSTALACAO
```

Instala o Node.js LTS via winget (se faltar), registra o servidor e cria a tarefa agendada `HealthServerAgent` (conta SYSTEM, inicia com o Windows, reinicia após falhas e é relançada a cada 5 min se morrer). Config e log ficam em `C:\ProgramData\HealthAgent`.

O servidor aparece no painel em segundos.

### Operação do agente

| Ação | Linux | Windows |
| --- | --- | --- |
| Logs | `journalctl -u health-agent -f` | `C:\ProgramData\HealthAgent\agent.log` |
| Status | `systemctl status health-agent` | `Get-ScheduledTask HealthServerAgent` |
| Atualizar | refaça o comando de instalação com `--update` (mantém o config) | `-Update` |
| Rotacionar token | `sudo bash /opt/health-agent/install.sh --rotate` | `& 'C:\Program Files\HealthAgent\install.ps1' -Rotate` |
| Remover | `sudo bash /opt/health-agent/install.sh --uninstall [--purge]` | `install.ps1 -Uninstall [-Purge]` |
| Diagnóstico | `node /opt/health-agent/agent.js check` | `node "C:\Program Files\HealthAgent\agent.js" check` |

Ao remover um servidor, revogue-o também no painel (`admin.js revogar <id>`), para invalidar o token.

### Administração (CLI)

```bash
docker compose exec dashboard node admin.js <comando>
```

| Comando | O que faz |
| --- | --- |
| `provisionar [--nome N] [--horas 24]` | Gera token de instalação (uso único) e os comandos prontos |
| `listar` | Lista servidores cadastrados |
| `revogar <id>` | Revoga o servidor (o token para de funcionar na hora) |
| `rotacionar <id>` | Gera novo token (o antigo para na hora) |
| `limites <id> cpu=85 ram=90 disco=95 amostras=3 offline_seg=60` | Limites por servidor (`cpu=off` desliga) |
| `incidentes` | Últimos incidentes |

O CLI usa `DASHBOARD_USER`/`DASHBOARD_PASS` do contêiner. Sem esse login configurado, a API de administração fica desativada.

## Configuração

Variáveis do `vps/.env`:

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `DASHBOARD_USER` / `DASHBOARD_PASS` | vazio | Login do painel (HTTP Basic). **Obrigatório** para a API/CLI de administração; se vazios, o painel fica público. |
| `PUBLIC_URL` | Host da requisição | URL pública (HTTPS) usada nos comandos de instalação. |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | vazio | Ativam os alertas no Telegram. |
| `OFFLINE_SEG` | `40` | Segundos sem sinal até o servidor ser considerado offline (substitui o antigo `TIMEOUT_MIN`). |
| `LIMITE_CPU` / `LIMITE_RAM` / `LIMITE_DISCO` | `90` | Limite de alerta em %. `off` desliga. Sobrescrito por servidor. |
| `LIMITE_AMOSTRAS` | `3` | Amostras seguidas (10s cada) acima do limite antes de alertar. |
| `RETENCAO_DIAS` | `30` | Dias de histórico de métricas (incidentes ficam 365 dias). |
| `TRUST_PROXY` | `1` | Quantos proxies existem na frente do painel (define o IP real e o HTTPS detectado). |

Em `config.json` do agente: `interval_sec` (5 a 300, padrão 10), `services` (serviços monitorados, ex.: `["nginx","docker"]`), `docker` (`false` desliga a leitura de containers) e `name`.

### Alertas no Telegram

1. No Telegram, fale com o [@BotFather](https://t.me/BotFather), use `/newbot` e guarde o token.
2. Mande qualquer mensagem para o seu bot (ou adicione-o a um grupo e escreva algo lá).
3. Descubra o `chat_id`: `curl -s "https://api.telegram.org/bot<TOKEN>/getUpdates"` e procure `"chat":{"id":...}` (em grupos o número é negativo).
4. Coloque os dois no `vps/.env` e rode `docker compose up -d`.

Mensagens: 🔴 servidor sem sinal / 🟢 voltou, ⚠️ métrica acima do limite / ✅ normalizou. Cada uma é enviada **uma vez por episódio**; os incidentes ficam no banco, então um reinício do painel não repete avisos. Logo após o painel subir, ele espera `OFFLINE_SEG` antes de acusar quedas, para os agentes se reapresentarem. A CPU/RAM/disco só alertam após `LIMITE_AMOSTRAS` amostras seguidas acima do limite e só normalizam 5 pontos abaixo dele (histerese).

## API

Tudo em JSON. Rotas dos agentes usam `Authorization: Bearer <token do agente>` e exigem HTTPS em produção.

| Método e rota | Auth | Descrição |
| --- | --- | --- |
| `POST /api/agents/register` | token de provisionamento (uso único) | Cadastra o agente; devolve `agent_id` e `token`. Reinstalar no mesmo host reaproveita o `agent_id`. |
| `POST /api/agents/heartbeat` | agente | Só confirma que está vivo (usado se a coleta de métricas falhar). |
| `POST /api/agents/metrics` | agente | Envia métricas (também conta como heartbeat). Reenvio do mesmo `ts` é ignorado. |
| `POST /api/agents/rotate` | agente | Troca o token; o antigo vale por mais 10 min. |
| `GET /api/agents/:id/status` | o próprio agente ou login do painel | Estado completo (containers, serviços, discos, incidentes). |
| `GET /api/agents/:id/metrics?de=&ate=&passo=` | idem | Histórico agregado (`de`/`ate` em ms, `passo` em segundos). |
| `GET /api/pcs`, `GET /api/stream` (SSE), `GET /api/incidentes` | login do painel | Dados do dashboard. |
| `POST /api/admin/provisionamentos`, `GET /api/admin/agentes`, `POST /api/admin/agentes/:id/revogar`, `POST .../rotacionar`, `PUT .../limites` | login do painel (obrigatório) | Administração. |
| `GET /healthz` | pública | Verificação de saúde. |

Payload de `POST /api/agents/metrics` (todos os campos são opcionais; o que não é conhecido é descartado):

```json
{
  "ts": 1790000000000, "nome": "Servidor 1", "host": "srv-01", "ip": "192.168.0.10", "so": "Ubuntu 22.04",
  "uptime": 86400, "cpu": 12.5, "ram": 40, "disco": 55,
  "rede": { "rx": 1200, "tx": 800 },
  "hw": { "cpu_modelo": "AMD Ryzen 5", "nucleos": 12, "ram_total": 33688031232, "disco_total": 239374807040 },
  "discos": [{ "ponto": "/", "usado": 55, "total": 239374807040 }],
  "containers": [{ "nome": "web", "estado": "running", "imagem": "nginx" }],
  "servicos": [{ "nome": "nginx", "ativo": true }]
}
```

`cpu`, `ram` e `disco` em %, `rede` em bytes/s. Erros: `401` (`token_invalido`, `token_revogado`, `token_usado`, `token_expirado`), `400` (`payload_invalido`, `https_obrigatorio`), `413`, `429` (com `Retry-After`).

## Segurança

- **Cadastro controlado:** só quem tem um token de provisionamento (gerado por um admin, uso único, expira) registra servidores. Não existe cadastro público.
- **Um token por agente**, guardado só como hash SHA-256; revogável na hora; rotação com 10 min de carência para o token antigo. Se um servidor for comprometido, revogue-o: só ele é afetado.
- **HTTPS obrigatório** nas rotas dos agentes em produção; o agente também recusa `http://` (exceto localhost) e nunca segue redirecionamentos com o token.
- **Validação estrita** do payload (tipos, faixas, tamanhos, limite de 128 KB), texto sanitizado e escapado no painel (sem XSS), CSP e demais headers de segurança.
- **Rate limiting:** por agente (30 req/min), por IP no registro (10/min) e para credenciais inválidas (20/min), além de timeouts de requisição.
- A API de administração só funciona com o login do painel configurado e rejeita requisições que não sejam JSON do mesmo site (defesa contra CSRF).
- O agente roda sem privilégios no Linux (usuário `healthagent`, com `NoNewPrivileges` e `ProtectSystem=strict`; entra no grupo `docker` só se ele existir) e como SYSTEM no Windows; o token fica em arquivo restrito e é mascarado nos logs.
- **Defina `DASHBOARD_USER` e `DASHBOARD_PASS`**: sem isso, qualquer pessoa com o link vê nomes, IPs e sistemas dos servidores.
- `vps/.env` e `config.json` estão no `.gitignore`. Nunca versione esses arquivos.
- Em PCs de trabalho, confirme com a TI antes de instalar o agente.

## Desenvolvimento e testes

```bash
cd vps/dashboard && npm ci && npm test     # servidor: API, segurança, alertas, persistência
cd agent && npm ci && npm test             # agente: backoff, trava, config, loop e ponta a ponta
```

Requer Node.js 24 (o servidor usa o `node:sqlite` embutido). O que exige ambiente externo (systemd real, Windows como serviço, Docker, Telegram real) está listado em [docs/MIGRACAO.md](docs/MIGRACAO.md), junto com o plano de implantação e de rollback.
