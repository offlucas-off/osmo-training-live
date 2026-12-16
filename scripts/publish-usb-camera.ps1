<#
.SYNOPSIS
  Publica uma camera USB (ex.: DJI Osmo Pocket em modo webcam) no SRS local via RTMP,
  usando o ffmpeg. Tudo em 127.0.0.1: nao depende do firewall nem de admin.

.EXAMPLE
  .\scripts\publish-usb-camera.ps1 -List
  .\scripts\publish-usb-camera.ps1 -Video "OsmoPocket3" -Audio "Microfone (OsmoPocket3)"
#>
[CmdletBinding()]
param(
  [string]$Video,
  [string]$Audio,
  [string]$Resolution = '1920x1080',
  [int]$Fps = 30,
  [string]$Bitrate = '4500k',
  [switch]$List
)

$ErrorActionPreference = 'Stop'
if (-not (Get-Command ffmpeg -ErrorAction SilentlyContinue)) {
  throw 'ffmpeg nao encontrado no PATH. Instale sem admin com: winget install --scope user Gyan.FFmpeg'
}

if ($List -or -not $Video) {
  Write-Host 'Dispositivos DirectShow disponiveis:'
  # cmd /c evita que o PowerShell 5.1 trate o stderr do ffmpeg como erro.
  cmd /c 'ffmpeg -hide_banner -list_devices true -f dshow -i dummy 2>&1' |
    Select-String '\((video|audio)\)' | ForEach-Object { '  ' + ($_.Line -replace '^\[.*?\]\s*', '') }
  if (-not $Video) { Write-Host ''; Write-Host 'Passe -Video "<nome>" (e opcionalmente -Audio "<nome>").' }
  return
}

$Root = Split-Path -Parent $PSScriptRoot
$key = 'osmo-treino-2026'
$envFile = Join-Path $Root '.env'
if (Test-Path $envFile) {
  $line = Get-Content $envFile | Where-Object { $_ -match '^\s*STREAM_KEY\s*=' } | Select-Object -First 1
  if ($line) { $key = ($line -split '=', 2)[1].Trim().Trim('"') }
}

$device = "video=$Video"
if ($Audio) { $device += ":audio=$Audio" }

$ff = @('-hide_banner', '-loglevel', 'warning',
  '-f', 'dshow', '-rtbufsize', '256M', '-video_size', $Resolution, '-framerate', "$Fps", '-i', $device)
if ($Audio) {
  $ff += @('-map', '0:v', '-map', '0:a')
} else {
  # Sem microfone: audio silencioso, porque o player espera uma faixa de audio.
  $ff += @('-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo', '-map', '0:v', '-map', '1:a')
}
$ff += @(
  '-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', '-bf', '0',
  '-g', "$Fps", '-b:v', $Bitrate, '-maxrate', $Bitrate, '-bufsize', $Bitrate, '-pix_fmt', 'yuv420p',
  '-c:a', 'aac', '-b:a', '128k', '-ar', '48000',
  '-f', 'flv', "rtmp://127.0.0.1:1935/live/treinamento?key=$key"
)

Write-Host "Publicando '$Video' em rtmp://127.0.0.1:1935/live/treinamento (Ctrl+C para parar)..."
& ffmpeg @ff
