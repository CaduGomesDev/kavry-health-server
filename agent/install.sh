#!/usr/bin/env bash
# Instalador do agente Health Server para Linux com systemd (Ubuntu/Debian).
#
#   Instalar:    curl -fsSL https://SEU_PAINEL/agent/install.sh | sudo bash -s -- --server https://SEU_PAINEL --token TOKEN
#   Atualizar:   curl -fsSL https://SEU_PAINEL/agent/install.sh | sudo bash -s -- --update --server https://SEU_PAINEL
#   Rotacionar:  sudo bash install.sh --rotate           (troca o token deste servidor)
#   Remover:     sudo bash install.sh --uninstall [--purge]
#
# O TOKEN e o token de instalacao gerado no painel (uso unico, expira). Opcoes:
#   --name "Nome no painel"   --services nginx,docker   --skip-node   --allow-insecure
set -euo pipefail

# Os caminhos podem ser trocados por variaveis de ambiente (usado nos testes do instalador).
INSTALL_DIR="${HEALTH_AGENT_INSTALL_DIR:-/opt/health-agent}"
CONFIG_DIR="${HEALTH_AGENT_CONFIG_DIR:-/etc/health-agent}"
CONFIG="$CONFIG_DIR/config.json"
UNIT="${HEALTH_AGENT_UNIT:-/etc/systemd/system/health-agent.service}"
SERVICE_USER=healthagent
NODE_MAJOR=22

SERVER=""; TOKEN=""; NAME=""; SERVICES=""
ACAO=install; PURGE=0; SKIP_NODE=0; INSECURE=0

log()  { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
aviso(){ printf '\033[1;33maviso:\033[0m %s\n' "$*" >&2; }
erro() { printf '\033[1;31merro:\033[0m %s\n' "$*" >&2; exit 1; }

main() {
  while [ $# -gt 0 ]; do
    case "$1" in
      --server)         SERVER="${2:-}"; shift 2 ;;
      --token)          TOKEN="${2:-}"; shift 2 ;;
      --name)           NAME="${2:-}"; shift 2 ;;
      --services)       SERVICES="${2:-}"; shift 2 ;;
      --update)         ACAO=update; shift ;;
      --rotate)         ACAO=rotate; shift ;;
      --uninstall)      ACAO=uninstall; shift ;;
      --purge)          PURGE=1; shift ;;
      --skip-node)      SKIP_NODE=1; shift ;;
      --allow-insecure) INSECURE=1; shift ;;
      -h|--help)        sed -n '2,12p' "$0" 2>/dev/null || true; exit 0 ;;
      *) erro "opcao desconhecida: $1" ;;
    esac
  done

  [ "$(id -u)" -eq 0 ] || erro "execute como root (sudo)."

  # ---------- remover / rotacionar ----------

  if [ "$ACAO" = uninstall ]; then
    log "Removendo o agente"
    systemctl disable --now health-agent 2>/dev/null || true
    rm -f "$UNIT"; systemctl daemon-reload || true
    rm -rf "$INSTALL_DIR"
    if [ "$PURGE" -eq 1 ]; then
      rm -rf "$CONFIG_DIR"
      id "$SERVICE_USER" >/dev/null 2>&1 && userdel "$SERVICE_USER" 2>/dev/null || true
      log "Config e usuario de servico removidos."
    else
      log "Config mantido em $CONFIG_DIR (use --purge para apagar)."
    fi
    aviso "Revogue este servidor no painel (node admin.js revogar <id>) para invalidar o token dele."
    exit 0
  fi

  if [ "$ACAO" = rotate ]; then
    [ -f "$CONFIG" ] || erro "agente nao esta instalado ($CONFIG nao existe)."
    log "Rotacionando o token"
    runuser -u "$SERVICE_USER" -- "$(command -v node)" "$INSTALL_DIR/agent.js" rotate --config "$CONFIG"
    systemctl restart health-agent
    log "Pronto. O servico foi reiniciado com o novo token."
    exit 0
  fi

  # ---------- instalar / atualizar ----------

  [ -n "$SERVER" ] || erro "informe --server https://seu-painel"
  SERVER="${SERVER%/}"
  case "$SERVER" in
    https://*) ;;
    http://localhost*|http://127.0.0.1*) ;;
    http://*) [ "$INSECURE" -eq 1 ] || erro "o servidor deve usar https:// (ou passe --allow-insecure so para testes)." ;;
    *) erro "URL do servidor invalida: $SERVER" ;;
  esac
  if [ "$ACAO" = update ] && [ ! -f "$CONFIG" ] && [ -z "$TOKEN" ]; then
    erro "agente nao esta instalado; use --token para instalar."
  fi
  if [ "$ACAO" = install ] && [ ! -f "$CONFIG" ] && [ -z "$TOKEN" ]; then
    erro "informe --token (gere um no painel). Para so atualizar um agente ja instalado, use --update."
  fi
  command -v systemctl >/dev/null 2>&1 || erro "systemd nao encontrado: este instalador so suporta Linux com systemd."

  instalar_pacote() {
    command -v apt-get >/dev/null 2>&1 || erro "instale '$1' manualmente (apt-get nao encontrado)."
    DEBIAN_FRONTEND=noninteractive apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq "$@"
  }

  log "Conferindo dependencias"
  command -v curl >/dev/null 2>&1 || instalar_pacote curl ca-certificates
  command -v sha256sum >/dev/null 2>&1 || erro "sha256sum nao encontrado (coreutils)."

  versao_node() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
  if [ "$(versao_node)" -lt 18 ]; then
    [ "$SKIP_NODE" -eq 0 ] || erro "Node.js >= 18 e necessario (instale e rode de novo)."
    log "Instalando Node.js $NODE_MAJOR (repositorio oficial NodeSource)"
    instalar_pacote ca-certificates gnupg
    curl -fsSL "https://deb.nodesource.com/setup_${NODE_MAJOR}.x" | bash -
    instalar_pacote nodejs
  fi
  [ "$(versao_node)" -ge 18 ] || erro "Node.js >= 18 nao disponivel."
  NODE_BIN="$(command -v node)"
  command -v npm >/dev/null 2>&1 || instalar_pacote npm

  log "Conferindo o painel em $SERVER"
  curl -fsS --max-time 15 "$SERVER/healthz" >/dev/null || erro "nao foi possivel falar com $SERVER/healthz (DNS, firewall ou HTTPS?)."

  log "Baixando o agente"
  TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT
  curl -fsS --max-time 30 "$SERVER/agent/SHA256SUMS" -o "$TMP/SHA256SUMS"
  while read -r _ arquivo; do
    case "$arquivo" in install.ps1) continue ;; esac
    case "$arquivo" in /*|*..*) erro "caminho suspeito no manifesto: $arquivo" ;; esac
    mkdir -p "$TMP/novo/$(dirname "$arquivo")"
    curl -fsS --max-time 60 "$SERVER/agent/$arquivo" -o "$TMP/novo/$arquivo"
  done < "$TMP/SHA256SUMS"
  ( cd "$TMP/novo" && grep -vE '  install\.ps1$' "$TMP/SHA256SUMS" | sha256sum -c --quiet - ) || erro "falha na verificacao SHA-256 dos arquivos baixados."

  log "Instalando em $INSTALL_DIR"
  id "$SERVICE_USER" >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin "$SERVICE_USER"
  mkdir -p "$INSTALL_DIR" "$CONFIG_DIR"
  cp -a "$TMP/novo/." "$INSTALL_DIR/"
  ( cd "$INSTALL_DIR" && { npm ci --omit=dev --no-audit --no-fund --loglevel=error || npm install --omit=dev --no-audit --no-fund --loglevel=error; } )
  chown -R root:root "$INSTALL_DIR"
  chmod -R go-w "$INSTALL_DIR"

  if [ -n "$TOKEN" ]; then
    log "Registrando este servidor no painel"
    ARGS=(register --server "$SERVER" --token "$TOKEN" --config "$CONFIG")
    [ -n "$NAME" ] && ARGS+=(--name "$NAME")
    [ -n "$SERVICES" ] && ARGS+=(--services "$SERVICES")
    [ "$INSECURE" -eq 1 ] && ARGS+=(--allow-insecure)
    "$NODE_BIN" "$INSTALL_DIR/agent.js" "${ARGS[@]}"
  else
    log "Config existente mantido ($CONFIG)"
  fi
  chown -R "$SERVICE_USER:$SERVICE_USER" "$CONFIG_DIR"
  chmod 750 "$CONFIG_DIR"; chmod 600 "$CONFIG"

  # Docker: o agente le os containers pelo socket, entao o usuario precisa do grupo docker.
  DOCKER_GRP=""
  if getent group docker >/dev/null 2>&1; then DOCKER_GRP="SupplementaryGroups=docker"; fi

  log "Configurando o servico systemd"
  cat > "$UNIT" <<UNITEOF
[Unit]
Description=Health Server Monitor - agente
Documentation=$SERVER
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0

[Service]
Type=simple
User=$SERVICE_USER
Group=$SERVICE_USER
$DOCKER_GRP
ExecStart=$NODE_BIN $INSTALL_DIR/agent.js run --config $CONFIG
Restart=always
RestartSec=5
Nice=10
MemoryMax=256M
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
ReadWritePaths=$CONFIG_DIR
ProtectKernelTunables=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNITEOF

  systemctl daemon-reload
  systemctl enable health-agent >/dev/null 2>&1
  systemctl restart health-agent
  sleep 4

  if systemctl is-active --quiet health-agent; then
    log "Agente em execucao."
  else
    aviso "O servico nao ficou ativo. Veja: journalctl -u health-agent -n 50"
    exit 1
  fi
  journalctl -u health-agent -n 5 --no-pager 2>/dev/null || true
  cat <<FIM

Pronto! O servidor ja deve aparecer no painel.
  Logs:        journalctl -u health-agent -f
  Status:      systemctl status health-agent
  Config:      $CONFIG
  Rotacionar:  sudo bash $INSTALL_DIR/install.sh --rotate
FIM
}

# Tudo fica dentro de main() pra o bash ler o script inteiro antes de executar
# (senao, com "curl | bash", comandos que leem o stdin comeriam o resto do script).
main "$@" </dev/null
