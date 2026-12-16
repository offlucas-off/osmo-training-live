<#
.SYNOPSIS
  Sobe a plataforma no Windows sem Docker e sem admin: SRS nativo + backend Node (que serve o frontend).

.DESCRIPTION
  - Le o .env da raiz do repositorio (se existir).
  - Detecta o IP da LAN quando HOST_LAN_IP estiver vazio ou "auto".
  - Gera data/srs.windows.conf a partir de infra/srs/srs.windows.conf.template.
  - Builda backend e frontend se ainda nao houver dist/.
  - Inicia SRS e Node em segundo plano, com logs em data/logs e PIDs em data/pids.
  - Com -Tunnel, abre um tunel Cloudflare (so conexoes de saida, sem conta e sem admin)
    e mostra o link publico https://*.trycloudflare.com.
  Para parar: scripts/stop-local.ps1

.PARAMETER SrsHome
  Pasta do SRS portatil (contem objs\srs.exe). Padrao: $env:SRS_HOME ou
  %LOCALAPPDATA%\Programs\SRS\SRS-Windows-x86_64-8.0-d4

.PARAMETER Rebuild
  Forca npm run build no backend e no frontend.

.PARAMETER Tunnel
  Publica a plataforma na internet via Cloudflare. Exige STREAM_KEY e MODERATOR_PIN
  fortes: se o .env estiver com os valores padrao, gera valores novos.
  - CF_TUNNEL_NAME (+ PUBLIC_URL) no .env: tunel nomeado criado com "cloudflared tunnel create"
    (credencial em %USERPROFILE%\.cloudflared, link fixo).
  - CF_TUNNEL_TOKEN (+ PUBLIC_URL) no .env: tunel criado no painel Zero Trust.
  - Nenhum dos dois: Quick Tunnel (sem conta, link aleatorio, sem garantia).

.PARAMETER CloudflaredPath
  Caminho do cloudflared.exe. Padrao: $env:CLOUDFLARED, o PATH ou
  %LOCALAPPDATA%\Programs\cloudflared\cloudflared.exe
#>
[CmdletBinding()]
param(
  [string]$SrsHome = $env:SRS_HOME,
  [switch]$Rebuild,
  [switch]$Tunnel,
  [string]$CloudflaredPath = $env:CLOUDFLARED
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

# ---------- Segredos fortes para o modo internet ----------
function New-Secret([int]$bytes) {
  $b = New-Object byte[] $bytes
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b)
  return (($b | ForEach-Object { $_.ToString('x2') }) -join '')
}
function Set-EnvValue([string]$name, [string]$value) {
  if (-not (Test-Path $envFile)) {
    $example = Join-Path $Root '.env.example'
    if (Test-Path $example) { Copy-Item $example $envFile } else { New-Item -ItemType File -Path $envFile | Out-Null }
  }
  $lines = @(Get-Content $envFile)
  $found = $false
  for ($k = 0; $k -lt $lines.Count; $k++) {
    if ($lines[$k] -match "^\s*$name\s*=") { $lines[$k] = "$name=$value"; $found = $true }
  }
  if (-not $found) { $lines += "$name=$value" }
  [System.IO.File]::WriteAllLines($envFile, $lines, (New-Object System.Text.UTF8Encoding($false)))
  $cfg[$name] = $value
}
$newSecrets = @()
if ($Tunnel) {
  $k = Get-Cfg 'STREAM_KEY' ''
  if ($k -eq '' -or $k -eq 'osmo-treino-2026' -or $k.Length -lt 16) { Set-EnvValue 'STREAM_KEY' (New-Secret 16); $newSecrets += 'STREAM_KEY' }
  $p = Get-Cfg 'MODERATOR_PIN' ''
  if ($p -eq '' -or $p -eq '1234' -or $p.Length -lt 8) {
    $digits = -join ((New-Secret 8).ToCharArray() | ForEach-Object { [string]([Convert]::ToInt32([string]$_, 16) % 10) })
    Set-EnvValue 'MODERATOR_PIN' $digits; $newSecrets += 'MODERATOR_PIN'
  }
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
# Avisos no stderr (ex.: tamanho de chunk do Vite) nao podem derrubar o script no PowerShell 5.1.
$ErrorActionPreference = 'Continue'
$server = Join-Path $Root 'web-app\server'
$client = Join-Path $Root 'web-app\client'
foreach ($dir in @($server, $client)) {
  if (-not (Test-Path (Join-Path $dir 'node_modules'))) {
    Write-Host "npm install em $dir ..."
    Push-Location $dir; try { cmd /c "npm install --no-audit --no-fund 2>&1" | Out-Host } finally { Pop-Location }
  }
  if ($Rebuild -or -not (Test-Path (Join-Path $dir 'dist'))) {
    Write-Host "npm run build em $dir ..."
    Push-Location $dir; try { cmd /c "npm run build 2>&1" | Out-Host; if ($LASTEXITCODE -ne 0) { throw "build falhou em $dir" } } finally { Pop-Location }
  }
}

$ErrorActionPreference = 'Stop'

# ---------- Processos ----------
function Test-Running([string]$name) {
  $f = Join-Path $Pids "$name.pid"
  if (-not (Test-Path $f)) { return $false }
  $procId = [int](Get-Content $f)
  return [bool](Get-Process -Id $procId -ErrorAction SilentlyContinue)
}
if ((Test-Running 'srs') -or (Test-Running 'app') -or (Test-Running 'tunnel')) {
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

# ---------- Tunel Cloudflare ----------
$publicUrl = $null
if ($Tunnel) {
  if (-not $CloudflaredPath -or $CloudflaredPath -eq '') {
    $cmd = Get-Command cloudflared -ErrorAction SilentlyContinue
    if ($cmd) { $CloudflaredPath = $cmd.Source } else { $CloudflaredPath = Join-Path $env:LOCALAPPDATA 'Programs\cloudflared\cloudflared.exe' }
  }
  if (-not (Test-Path $CloudflaredPath)) {
    throw "cloudflared.exe nao encontrado em '$CloudflaredPath'. Baixe cloudflared-windows-amd64.exe em https://github.com/cloudflare/cloudflared/releases (nao precisa instalar)."
  }
  $tunnelLog = Join-Path $Logs 'tunnel.log'
  if (Test-Path $tunnelLog) { Remove-Item $tunnelLog -Force -Confirm:$false }
  $tunnelToken = Get-Cfg 'CF_TUNNEL_TOKEN' ''
  $tunnelName  = Get-Cfg 'CF_TUNNEL_NAME' ''
  $fixedTunnel = ($tunnelToken -ne '' -or $tunnelName -ne '')
  # http2 (TCP 443) passa em redes corporativas que bloqueiam o QUIC/UDP 7844.
  if ($tunnelName -ne '') {
    $cfArgs = @('tunnel', '--no-autoupdate', '--protocol', 'http2', 'run', '--url', "http://127.0.0.1:$port", $tunnelName)
  } elseif ($tunnelToken -ne '') {
    # Token via variavel de ambiente, para nao aparecer na lista de processos.
    $env:TUNNEL_TOKEN = $tunnelToken
    $cfArgs = @('tunnel', '--no-autoupdate', '--protocol', 'http2', 'run')
  } else {
    $cfArgs = @('tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', "http://127.0.0.1:$port")
  }
  $cf = Start-Process -FilePath $CloudflaredPath `
    -ArgumentList $cfArgs `
    -RedirectStandardOutput (Join-Path $Logs 'tunnel.out.log') -RedirectStandardError $tunnelLog `
    -WindowStyle Hidden -PassThru
  Set-Content -Path (Join-Path $Pids 'tunnel.pid') -Value $cf.Id
  Remove-Item Env:\TUNNEL_TOKEN -ErrorAction SilentlyContinue
  for ($i = 0; $i -lt 60 -and -not $publicUrl; $i++) {
    Start-Sleep -Milliseconds 500
    if (-not (Test-Path $tunnelLog)) { continue }
    if ($fixedTunnel) {
      if (Select-String -Path $tunnelLog -Pattern 'Registered tunnel connection' -Quiet) {
        $publicUrl = (Get-Cfg 'PUBLIC_URL' '').TrimEnd('/')
        if ($publicUrl -eq '') { $publicUrl = '(defina PUBLIC_URL no .env com o hostname do tunel)' }
      }
    } else {
      $m = Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' | Select-Object -First 1
      if ($m) { $publicUrl = $m.Matches[0].Value }
    }
  }
  if (-not $publicUrl) {
    Write-Warning "O tunel nao respondeu em 30 s. Veja $tunnelLog (a rede pode bloquear a Cloudflare)."
  } else {
    # O endereco do Quick Tunnel e criado na hora; espera ele responder antes de anunciar.
    $reachable = $false
    for ($i = 0; $i -lt 15 -and $publicUrl.StartsWith('https://'); $i++) {
      try { Invoke-RestMethod "$publicUrl/api/health" -TimeoutSec 5 | Out-Null; $reachable = $true; break } catch { Start-Sleep -Seconds 2 }
    }
    if (-not $reachable) {
      Write-Warning "O tunel conectou, mas $publicUrl ainda nao responde daqui (DNS da Cloudflare ou da rede). Tente abrir de novo em alguns minutos, de outra rede (ex.: 4G), ou use um tunel fixo (CF_TUNNEL_TOKEN)."
    }
    Set-Content -Path (Join-Path $Data 'public-url.txt') -Value $publicUrl
  }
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
if ($publicUrl) {
  Write-Host ''
  Write-Host "  LINK PUBLICO      : $publicUrl/" -ForegroundColor Cyan
  Write-Host "  Overlay publico   : $publicUrl/overlay?chroma=1" -ForegroundColor Cyan
  if ($fixedTunnel) { Write-Host '  (link fixo; pela internet o player usa HLS, com 3 a 6 s de atraso)' }
  else { Write-Host '  (Quick Tunnel: o link muda a cada inicio e pode levar minutos para responder; pela internet o player usa HLS, com 3 a 6 s de atraso)' }
}
if ($newSecrets.Count -gt 0) {
  Write-Host ''
  Write-Host ("Gerei valores novos no .env para: " + ($newSecrets -join ', ') + '.') -ForegroundColor Yellow
  Write-Host "  PIN do moderador  : $($env:MODERATOR_PIN)" -ForegroundColor Yellow
  Write-Host '  A chave de stream nova ja vale para scripts\publish-usb-camera.ps1.' -ForegroundColor Yellow
}
Write-Host ''
Write-Host 'Obs.: /mobile-cam no celular exige HTTPS; sem admin, outras maquinas da LAN so acessam' -ForegroundColor Yellow
Write-Host 'se o Firewall do Windows ja permitir node.exe e srs.exe (veja docs/RODAR_SEM_DOCKER.md).' -ForegroundColor Yellow
