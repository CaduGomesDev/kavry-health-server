<p align="center">
  <img src="vps/dashboard/public/icons/icon-192.png" width="96" alt="Kavry Monitor" />
</p>

<h1 align="center">Kavry Monitor</h1>

<p align="center">
  Monitoramento em tempo real de PCs e servidores, mesmo em redes diferentes e <b>sem abrir portas</b> nelas.
</p>

<p align="center">
  <img src="https://img.shields.io/badge/Node.js-24-339933?logo=nodedotjs&logoColor=white" alt="Node.js 24" />
  <img src="https://img.shields.io/badge/React-Vite-61DAFB?logo=react&logoColor=black" alt="React + Vite" />
  <img src="https://img.shields.io/badge/SQLite-banco-003B57?logo=sqlite&logoColor=white" alt="SQLite" />
  <img src="https://img.shields.io/badge/Docker-pronto-2496ED?logo=docker&logoColor=white" alt="Docker" />
</p>

![Painel Kavry Monitor com dados de exemplo](docs/dashboard.png)

## ✨ O que faz

| Área | O que tem |
| --- | --- |
| 📊 **Métricas ao vivo** | CPU, RAM, disco, rede, containers Docker e serviços, com histórico e gráficos |
| 🔔 **Alertas no Telegram** | 🔴 offline / 🟢 voltou, ⚠️ acima do limite / ✅ normalizou, um por episódio |
| ⚡ **Instalação em um comando** | Linux e Windows |
| 🔐 **Um token por agente** | Guardado só como hash, revogável e rotacionável |
| 📱 **PWA** | O painel pode ser instalado no celular ou no computador |

## 🧭 Como funciona

```mermaid
flowchart LR
  A[Servidor / PC<br/>agente] -- HTTPS a cada 10s --> N[nginx<br/>TLS]
  N --> P[Painel<br/>Node.js + Docker]
  P --> D[(SQLite)]
  P -- tempo real --> B[Navegador]
  P -- alertas --> T[Telegram]
```

Os agentes se conectam de dentro para fora, por isso nenhuma porta precisa ser aberta nas máquinas monitoradas.

## 🚀 Instalação

### 1. Painel na VPS

Requisitos: Docker, Docker Compose e um proxy com TLS (ex.: nginx).

```bash
cd vps
cp .env.example .env    # preencha ao menos DASHBOARD_USER e DASHBOARD_PASS
docker compose up -d --build
```

O contêiner escuta na porta `3000` dentro de uma rede Docker externa: ajuste o nome dela em `vps/docker-compose.yml` para a rede do seu nginx.

<details>
<summary>Bloco mínimo do nginx</summary>

```nginx
location / {
    proxy_pass http://dashboard:3000;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;   # obrigatório: agentes só via HTTPS
    proxy_buffering off;                          # obrigatório para o SSE
    proxy_read_timeout 1h;
}
```

</details>

### 2. Adicionar um servidor

No painel, clique em **Add system** para gerar um token de instalação (uso único, expira em 24h) com os comandos prontos.

**Linux (Ubuntu/Debian):**

```bash
curl -fsSL https://monitor.seudominio.com/agent/install.sh | sudo bash -s -- \
  --server https://monitor.seudominio.com --token TOKEN_DE_INSTALACAO
```

**Windows (PowerShell como Administrador):**

```powershell
& ([scriptblock]::Create((irm https://monitor.seudominio.com/agent/install.ps1))) -Server https://monitor.seudominio.com -Token TOKEN_DE_INSTALACAO
```

O agente vira um serviço, inicia no boot e reinicia após falhas. Em segundos o servidor aparece no painel.

## ⚙️ Configuração (`vps/.env`)

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `DASHBOARD_USER` / `DASHBOARD_PASS` | — | Login do painel. **Obrigatório** (sem ele o painel fica público e a administração desativada) |
| `PUBLIC_URL` | host da requisição | URL HTTPS usada nos comandos de instalação |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | — | Ativam os alertas no Telegram |
| `OFFLINE_SEG` | `40` | Segundos sem sinal até considerar offline |
| `LIMITE_CPU` / `LIMITE_RAM` / `LIMITE_DISCO` | `90` | Limite de alerta em % (`off` desliga) |
| `LIMITE_AMOSTRAS` | `3` | Amostras seguidas acima do limite antes de alertar |
| `RETENCAO_DIAS` | `30` | Dias de histórico de métricas |
| `TRUST_PROXY` | `1` | Quantidade de proxies na frente do painel |

**Telegram:** crie um bot com o [@BotFather](https://t.me/BotFather), mande uma mensagem a ele, pegue o `chat_id` em `https://api.telegram.org/bot<TOKEN>/getUpdates` e coloque os dois no `.env`.

## 🛠️ Operação

<details>
<summary>Comandos do agente (Linux e Windows)</summary>

| Ação | Linux | Windows |
| --- | --- | --- |
| Logs | `journalctl -u health-agent -f` | `C:\ProgramData\HealthAgent\agent.log` |
| Atualizar | instalador com `--update` | `-Update` |
| Rotacionar token | `sudo bash /opt/health-agent/install.sh --rotate` | `install.ps1 -Rotate` |
| Remover | `install.sh --uninstall [--purge]` | `install.ps1 -Uninstall [-Purge]` |
| Diagnóstico | `node /opt/health-agent/agent.js check` | `node "C:\Program Files\HealthAgent\agent.js" check` |

</details>

<details>
<summary>CLI de administração</summary>

`docker compose exec dashboard node admin.js <comando>`

| Comando | O que faz |
| --- | --- |
| `provisionar [--nome N] [--horas 24]` | Gera token de instalação |
| `listar` | Lista servidores |
| `revogar <id>` / `rotacionar <id>` | Revoga ou troca o token do servidor |
| `excluir <id>` | Apaga o servidor e todo o histórico dele (também pelo botão **Excluir servidor** na página do servidor) |
| `limites <id> cpu=85 ram=90 disco=95` | Limites por servidor (`off` desliga) |
| `incidentes` | Últimos incidentes |

</details>

## 🔐 Segurança

- Cadastro só com token de provisionamento (uso único, expira); sem cadastro público.
- HTTPS obrigatório nas rotas dos agentes; validação estrita do payload, rate limiting, CSP e proteção contra CSRF.
- Agente sem privilégios no Linux (usuário `healthagent`, systemd endurecido).
- Nunca versione `vps/.env` nem `config.json` (já estão no `.gitignore`).

## 💻 Desenvolvimento

Requer Node.js 24.

```bash
cd vps/dashboard && npm ci && npm test        # servidor
cd vps/dashboard/web && npm ci && npm run dev # front (Vite)
cd agent && npm ci && npm test                # agente
```

| Pasta | Conteúdo |
| --- | --- |
| `agent/` | Agente (Node.js) e instaladores `install.sh` / `install.ps1` |
| `vps/` | `docker-compose.yml` e `.env` |
| `vps/dashboard/` | Servidor (Express + SQLite), CLI `admin.js` e front em `web/` (React + Vite) |
| `docs/` | Captura de tela e [guia de migração/rollback](docs/MIGRACAO.md) |

Rotas dos agentes (Bearer token, HTTPS): `POST /api/agents/register`, `/metrics`, `/heartbeat` e `/rotate`. Saúde: `GET /healthz`.
