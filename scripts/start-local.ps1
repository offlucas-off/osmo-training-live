<#
.SYNOPSIS
  Sobe a plataforma no Windows sem Docker e sem admin: SRS nativo + backend Node (que serve o frontend).

.DESCRIPTION
  - Le o .env da raiz do repositorio (se existir).
  - Detecta o IP da LAN quando HOST_LAN_IP estiver vazio ou "auto".
  - Gera data/srs.windows.conf a partir de infra/srs/srs.windows.conf.template.
  - Builda backend e frontend se ainda nao houver dist/.
  - Inicia SRS e Node em segundo plano, com logs em data/logs e PIDs em data/pids.
  Para parar: scripts/stop-local.ps1

.PARAMETER SrsHome
  Pasta do SRS portatil (contem objs\srs.exe). Padrao: $env:SRS_HOME ou
  %LOCALAPPDATA%\Programs\SRS\SRS-Windows-x86_64-8.0-d4

.PARAMETER Rebuild
  Forca npm run build no backend e no frontend.
#>
[CmdletBinding()]
param(
  [string]$SrsHome = $env:SRS_HOME,
  [switch]$Rebuild
)

$ErrorActionPreference = 'Stop'
$Root = Split-Path -Parent $PSScriptRoot
$Data = Join-Path $Root 'data'
$Logs = Join-Path $Data 'logs'
$Pids = Join-Path $Data 'pids'
$Dvr  = Join-Path $Data 'dvr'
foreach ($d in @($Data, $Logs, $Pids, $Dvr)) { if (-not (Test-Path $d)) { New-Item -ItemType Directory -Path $d | Out-Null } }

# ---------- .env ----------
$envFile = Join-Path $Root '.env'
$cfg = @{}
if (Test-Path $envFile) {
  foreach ($line in Get-Content $envFile) {
    $t = $line.Trim()
    if ($t -eq '' -or $t.StartsWith('#')) { continue }
    $i = $t.IndexOf('=')
    if ($i -lt 1) { continue }
    $cfg[$t.Substring(0, $i).Trim()] = $t.Substring($i + 1).Trim().Trim('"')
  }
}
function Get-Cfg([string]$name, [string]$default) {
  if ($cfg.ContainsKey($name) -and $cfg[$name] -ne '') { return $cfg[$name] }
  return $default
}

# ---------- IP da LAN ----------
$lanIp = Get-Cfg 'HOST_LAN_IP' 'auto'
if ($lanIp -eq 'auto' -or $lanIp -eq '192.168.1.50') {
  $route = Get-NetRoute -DestinationPrefix '0.0.0.0/0' -ErrorAction SilentlyContinue |
    Sort-Object -Property RouteMetric, InterfaceMetric | Select-Object -First 1
  $detected = $null
  if ($route) {
    $detected = (Get-NetIPAddress -InterfaceIndex $route.InterfaceIndex -AddressFamily IPv4 -ErrorAction SilentlyContinue |
      Select-Object -First 1).IPAddress
  }
  if ($detected) { $lanIp = $detected } else { $lanIp = '127.0.0.1' }
}

$port   = Get-Cfg 'PORT' '3000'
$app    = 'live'
$stream = 'treinamento'

# ---------- SRS ----------
if (-not $SrsHome -or $SrsHome -eq '') {
  $SrsHome = Join-Path $env:LOCALAPPDATA 'Programs\SRS\SRS-Windows-x86_64-8.0-d4'
}
$srsExe = Join-Path $SrsHome 'objs\srs.exe'
if (-not (Test-Path $srsExe)) {
  throw "srs.exe nao encontrado em '$srsExe'. Baixe o zip portatil SRS-Windows-x86_64-*.zip em https://github.com/ossrs/srs/releases e extraia em $SrsHome (ou passe -SrsHome)."
}

$fwd = { param($p) ($p -replace '\\', '/') }
$template = Get-Content (Join-Path $Root 'infra\srs\srs.windows.conf.template') -Raw
$conf = $template.
  Replace('{{HTML_DIR}}', (& $fwd (Join-Path $SrsHome 'objs\nginx\html'))).
  Replace('{{DVR_DIR}}',  (& $fwd $Dvr)).
  Replace('{{CANDIDATE}}', $lanIp).
  Replace('{{APP_PORT}}', $port)
$confPath = Join-Path $Data 'srs.windows.conf'
[System.IO.File]::WriteAllText($confPath, $conf, (New-Object System.Text.UTF8Encoding($false)))

# ---------- Build ----------
$server = Join-Path $Root 'web-app\server'
$client = Join-Path $Root 'web-app\client'
foreach ($dir in @($server, $client)) {
  if (-not (Test-Path (Join-Path $dir 'node_modules'))) {
    Write-Host "npm install em $dir ..."
    Push-Location $dir; try { npm install --no-audit --no-fund | Out-Host } finally { Pop-Location }
  }
  if ($Rebuild -or -not (Test-Path (Join-Path $dir 'dist'))) {
    Write-Host "npm run build em $dir ..."
    Push-Location $dir; try { npm run build | Out-Host; if ($LASTEXITCODE -ne 0) { throw "build falhou em $dir" } } finally { Pop-Location }
  }
}

# ---------- Processos ----------
function Test-Running([string]$name) {
  $f = Join-Path $Pids "$name.pid"
  if (-not (Test-Path $f)) { return $false }
  $procId = [int](Get-Content $f)
  return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue)
}
if ((Test-Running 'srs') -or (Test-Running 'app')) {
  throw 'Ja existe uma instancia rodando. Rode scripts/stop-local.ps1 antes.'
}

$srs = Start-Process -FilePath $srsExe -ArgumentList @('-c', "`"$confPath`"") -WorkingDirectory $SrsHome `
  -RedirectStandardOutput (Join-Path $Logs 'srs.log') -RedirectStandardError (Join-Path $Logs 'srs.err.log') `
  -WindowStyle Hidden -PassThru
Set-Content -Path (Join-Path $Pids 'srs.pid') -Value $srs.Id

# Variaveis do backend (herdadas pelo processo node)
$env:PORT              = $port
$env:STREAM_KEY        = Get-Cfg 'STREAM_KEY' 'osmo-treino-2026'
$env:MODERATOR_PIN     = Get-Cfg 'MODERATOR_PIN' '1234'
$env:WHEP_URL          = "http://${lanIp}:1985/rtc/v1/whep/?app=$app&stream=$stream"
$env:WHIP_URL          = "http://127.0.0.1:1985/rtc/v1/whip/?app=$app&stream=$stream"
$env:HLS_FALLBACK_URL  = "http://${lanIp}:8080/$app/$stream.m3u8"
$env:FLV_FALLBACK_URL  = "http://${lanIp}:8080/$app/$stream.flv"
$env:SRS_API_URL       = 'http://127.0.0.1:1985'
$env:SRS_RTMP_LOCAL_URL = "rtmp://127.0.0.1:1935/$app/$stream"
$env:DB_PATH           = Join-Path $Data 'training.sqlite'
$env:DVR_DIR           = $Dvr

$node = Start-Process -FilePath 'node' -ArgumentList 'dist/index.js' -WorkingDirectory $server `
  -RedirectStandardOutput (Join-Path $Logs 'app.log') -RedirectStandardError (Join-Path $Logs 'app.err.log') `
  -WindowStyle Hidden -PassThru
Set-Content -Path (Join-Path $Pids 'app.pid') -Value $node.Id

# ---------- Espera ficar de pe ----------
$ok = $false
for ($i = 0; $i -lt 30; $i++) {
  Start-Sleep -Milliseconds 500
  try {
    Invoke-RestMethod "http://127.0.0.1:$port/api/health" -TimeoutSec 2 | Out-Null
    Invoke-RestMethod 'http://127.0.0.1:1985/api/v1/versions' -TimeoutSec 2 | Out-Null
    $ok = $true; break
  } catch { }
}
if (-not $ok) {
  Write-Warning "Algo nao subiu. Veja os logs em $Logs"
  exit 1
}

$key = $env:STREAM_KEY
Write-Host ''
Write-Host 'Plataforma no ar (sem Docker).' -ForegroundColor Green
Write-Host "  Neste notebook    : http://localhost:$port/"
Write-Host "  Na LAN            : http://${lanIp}:$port/"
Write-Host "  Overlay (OBS)     : http://${lanIp}:$port/overlay?chroma=1"
Write-Host "  RTMP (Osmo/OBS)   : servidor rtmp://${lanIp}:1935/$app  chave $stream`?key=<STREAM_KEY>"
Write-Host "  Logs              : $Logs"
Write-Host '  Parar             : scripts\stop-local.ps1'
Write-Host ''
Write-Host 'Obs.: /mobile-cam no celular exige HTTPS; sem admin, outras maquinas da LAN so acessam' -ForegroundColor Yellow
Write-Host 'se o Firewall do Windows ja permitir node.exe e srs.exe (veja docs/RODAR_SEM_DOCKER.md).' -ForegroundColor Yellow
