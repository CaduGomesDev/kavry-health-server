<#
Instalador do agente Health Server para Windows.
Execute no PowerShell como Administrador.

Instalar:
  & ([scriptblock]::Create((irm https://SEU_PAINEL/agent/install.ps1))) -Server https://SEU_PAINEL -Token TOKEN

Atualizar:   ... -Update -Server https://SEU_PAINEL
Rotacionar:  .\install.ps1 -Rotate          (troca o token deste servidor)
Remover:     .\install.ps1 -Uninstall [-Purge]

TOKEN e o token de instalacao gerado no painel (uso unico, expira).
Opcoes: -Name "Nome no painel"  -Services "nginx,docker"  -SkipNode  -AllowInsecure
#>
[CmdletBinding()]
param(
    [string]$Server = "",
    [string]$Token = "",
    [string]$Name = "",
    [string]$Services = "",
    [switch]$Update,
    [switch]$Rotate,
    [switch]$Uninstall,
    [switch]$Purge,
    [switch]$SkipNode,
    [switch]$AllowInsecure
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12

$InstallDir = Join-Path $env:ProgramFiles "HealthAgent"
$DataDir    = Join-Path $env:ProgramData "HealthAgent"
$Config     = Join-Path $DataDir "config.json"
$TaskName   = "HealthServerAgent"

function Log($m)   { Write-Host "==> $m" -ForegroundColor Green }
function Aviso($m) { Write-Host "aviso: $m" -ForegroundColor Yellow }
function Falha($m) { Write-Host "erro: $m" -ForegroundColor Red; exit 1 }

$principal = New-Object Security.Principal.WindowsPrincipal([Security.Principal.WindowsIdentity]::GetCurrent())
if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Falha "execute o PowerShell como Administrador."
}

function Find-Node {
    $cmd = Get-Command node.exe -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    $padrao = Join-Path $env:ProgramFiles "nodejs\node.exe"
    if (Test-Path $padrao) { return $padrao }
    return $null
}

function Node-Major($node) {
    try { return [int](& $node -p "process.versions.node.split('.')[0]") } catch { return 0 }
}

# ---------- remover ----------

if ($Uninstall) {
    Log "Removendo o agente"
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false
    }
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
        Where-Object { $_.CommandLine -like "*$InstallDir*agent.js*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
    if (Test-Path $InstallDir) { Remove-Item $InstallDir -Recurse -Force }
    if ($Purge -and (Test-Path $DataDir)) { Remove-Item $DataDir -Recurse -Force; Log "Config e logs removidos." }
    elseif (Test-Path $DataDir) { Log "Config mantido em $DataDir (use -Purge para apagar)." }
    Aviso "Revogue este servidor no painel (node admin.js revogar <id>) para invalidar o token dele."
    exit 0
}

# ---------- rotacionar ----------

if ($Rotate) {
    if (-not (Test-Path $Config)) { Falha "agente nao esta instalado ($Config nao existe)." }
    $node = Find-Node
    if (-not $node) { Falha "Node.js nao encontrado." }
    Log "Rotacionando o token"
    & $node (Join-Path $InstallDir "agent.js") rotate --config $Config
    if ($LASTEXITCODE -ne 0) { Falha "a rotacao falhou." }
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    Start-Sleep -Seconds 2
    Start-ScheduledTask -TaskName $TaskName
    Log "Pronto. A tarefa foi reiniciada com o novo token."
    exit 0
}

# ---------- instalar / atualizar ----------

if (-not $Server) { Falha "informe -Server https://seu-painel" }
$Server = $Server.TrimEnd("/")
$ehLocal = $Server -match "^http://(localhost|127\.0\.0\.1)"
if ($Server -notmatch "^https://" -and -not $ehLocal -and -not $AllowInsecure) {
    Falha "o servidor deve usar https:// (ou passe -AllowInsecure so para testes)."
}
if (-not (Test-Path $Config) -and -not $Token) {
    Falha "informe -Token (gere um no painel)."
}

Log "Conferindo dependencias"
$node = Find-Node
if (-not $node -or (Node-Major $node) -lt 18) {
    if ($SkipNode) { Falha "Node.js >= 18 e necessario (instale e rode de novo)." }
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        Falha "Node.js >= 18 nao encontrado e o winget nao esta disponivel. Instale o Node.js LTS (https://nodejs.org) e rode de novo."
    }
    Log "Instalando Node.js LTS via winget"
    winget install -e --id OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements | Out-Null
    $env:Path = [Environment]::GetEnvironmentVariable("Path", "Machine") + ";" + [Environment]::GetEnvironmentVariable("Path", "User")
    $node = Find-Node
}
if (-not $node -or (Node-Major $node) -lt 18) { Falha "Node.js >= 18 nao disponivel." }
$npm = Join-Path (Split-Path $node) "npm.cmd"
if (-not (Test-Path $npm)) { Falha "npm nao encontrado junto do Node.js." }

Log "Conferindo o painel em $Server"
try { Invoke-RestMethod "$Server/healthz" -TimeoutSec 15 | Out-Null } catch { Falha "nao foi possivel falar com $Server/healthz (DNS, firewall ou HTTPS?)." }

Log "Baixando o agente"
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("healthagent-" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $tmp | Out-Null
try {
    $sums = (Invoke-WebRequest "$Server/agent/SHA256SUMS" -UseBasicParsing -TimeoutSec 30).Content -split "`n" | Where-Object { $_.Trim() }
    foreach ($linha in $sums) {
        $hash, $arquivo = $linha.Trim() -split "\s+", 2
        if ($arquivo -eq "install.sh") { continue }
        if ($arquivo -match "^/|\.\.") { Falha "caminho suspeito no manifesto: $arquivo" }
        $destino = Join-Path $tmp ($arquivo -replace "/", "\")
        New-Item -ItemType Directory -Path (Split-Path $destino) -Force | Out-Null
        Invoke-WebRequest "$Server/agent/$arquivo" -OutFile $destino -UseBasicParsing -TimeoutSec 60
        if ((Get-FileHash $destino -Algorithm SHA256).Hash.ToLower() -ne $hash.ToLower()) {
            Falha "falha na verificacao SHA-256 de $arquivo."
        }
    }

    Log "Instalando em $InstallDir"
    # Para a tarefa antes de trocar os arquivos (atualizacao)
    if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
        Start-Sleep -Seconds 2
    }
    New-Item -ItemType Directory -Path $InstallDir -Force | Out-Null
    New-Item -ItemType Directory -Path $DataDir -Force | Out-Null
    Copy-Item -Path (Join-Path $tmp "*") -Destination $InstallDir -Recurse -Force
} finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}

Push-Location $InstallDir
try {
    & $npm ci --omit=dev --no-audit --no-fund --loglevel=error
    if ($LASTEXITCODE -ne 0) { & $npm install --omit=dev --no-audit --no-fund --loglevel=error }
    if ($LASTEXITCODE -ne 0) { Falha "npm install falhou." }
} finally { Pop-Location }

if ($Token) {
    Log "Registrando este servidor no painel"
    $regArgs = @("register", "--server", $Server, "--token", $Token, "--config", $Config)
    if ($Name)          { $regArgs += @("--name", $Name) }
    if ($Services)      { $regArgs += @("--services", $Services) }
    if ($AllowInsecure) { $regArgs += "--allow-insecure" }
    & $node (Join-Path $InstallDir "agent.js") @regArgs
    if ($LASTEXITCODE -ne 0) { Falha "o registro falhou." }
} else {
    Log "Config existente mantido ($Config)"
}

# O config guarda o token: so SYSTEM e Administradores acessam.
icacls $DataDir /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F" | Out-Null
icacls $InstallDir /inheritance:r /grant:r "SYSTEM:(OI)(CI)F" "Administrators:(OI)(CI)F" "Users:(OI)(CI)RX" | Out-Null

Log "Configurando a tarefa agendada ($TaskName)"
# Inicia com o Windows e tambem a cada 5 min: se o processo morrer, e relancado
# (MultipleInstances=IgnoreNew + trava do proprio agente evitam duplicidade).
$action = New-ScheduledTaskAction -Execute $node -Argument "`"$InstallDir\agent.js`" run --config `"$Config`"" -WorkingDirectory $InstallDir
$triggers = @(
    (New-ScheduledTaskTrigger -AtStartup),
    (New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(1) -RepetitionInterval (New-TimeSpan -Minutes 5) -RepetitionDuration (New-TimeSpan -Days 3650))
)
$prin = New-ScheduledTaskPrincipal -UserId "SYSTEM" -LogonType ServiceAccount -RunLevel Highest
$conf = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew
Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Principal $prin -Settings $conf -Force | Out-Null
Start-ScheduledTask -TaskName $TaskName

Start-Sleep -Seconds 6
$estado = (Get-ScheduledTask -TaskName $TaskName).State
$logAgente = Join-Path $DataDir "agent.log"
if ($estado -ne "Running") { Aviso "a tarefa esta '$estado'. Veja o log: $logAgente" }
if (Test-Path $logAgente) { Get-Content $logAgente -Tail 5 }

Write-Host @"

Pronto! O servidor ja deve aparecer no painel.
  Log:         $logAgente
  Status:      Get-ScheduledTask -TaskName $TaskName
  Config:      $Config
  Rotacionar:  & '$InstallDir\install.ps1' -Rotate
"@
