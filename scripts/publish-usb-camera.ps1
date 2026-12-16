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

# cmd /c evita que o PowerShell 5.1 trate o stderr do ffmpeg como erro.
$devices = @(cmd /c 'ffmpeg -hide_banner -list_devices true -f dshow -i dummy 2>&1' |
  Select-String '"(.+)" \((video|audio)\)' | ForEach-Object {
    [pscustomobject]@{ Name = $_.Matches[0].Groups[1].Value; Kind = $_.Matches[0].Groups[2].Value }
  })
$cams = @($devices | Where-Object Kind -eq 'video')
$mics = @($devices | Where-Object Kind -eq 'audio')

if ($List) {
  Write-Host 'Cameras:';    $cams | ForEach-Object { "  $($_.Name)" }
  Write-Host 'Microfones:'; $mics | ForEach-Object { "  $($_.Name)" }
  return
}

if (-not $Video) {
  # Modo interativo (usado pelo atalho "2 - TRANSMITIR CAMERA.cmd").
  if ($cams.Count -eq 0) { throw 'Nenhuma camera encontrada. Ligue o Osmo no USB em modo Webcam e tente de novo.' }
  Write-Host ''
  Write-Host 'Cameras encontradas:'
  for ($i = 0; $i -lt $cams.Count; $i++) { Write-Host "  [$($i + 1)] $($cams[$i].Name)" }
  $n = 1
  if ($cams.Count -gt 1) { $n = [int](Read-Host 'Numero da camera') }
  if ($n -lt 1 -or $n -gt $cams.Count) { throw 'Numero de camera invalido.' }
  $Video = $cams[$n - 1].Name
  Write-Host ''
  Write-Host 'Microfones encontrados:'
  Write-Host '  [0] Sem microfone (audio mudo)'
  for ($i = 0; $i -lt $mics.Count; $i++) { Write-Host "  [$($i + 1)] $($mics[$i].Name)" }
  $m = [int](Read-Host 'Numero do microfone')
  if ($m -lt 0 -or $m -gt $mics.Count) { throw 'Numero de microfone invalido.' }
  if ($m -gt 0) { $Audio = $mics[$m - 1].Name }
  Write-Host ''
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
  '-f', 'flv', "rtmp://127.0.0.1:1935/live/lumen?key=$key"
)

Write-Host "Publicando '$Video' em rtmp://127.0.0.1:1935/live/lumen (Ctrl+C para parar)..."
& ffmpeg @ff
