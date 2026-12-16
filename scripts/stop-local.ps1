<#
.SYNOPSIS
  Para o SRS e o backend iniciados por scripts/start-local.ps1.
#>
$Root = Split-Path -Parent $PSScriptRoot
$Pids = Join-Path $Root 'data\pids'
foreach ($name in @('tunnel', 'app', 'srs')) {
  $f = Join-Path $Pids "$name.pid"
  if (-not (Test-Path $f)) { continue }
  $procId = [int](Get-Content $f)
  $p = Get-Process -Id $procId -ErrorAction SilentlyContinue
  if ($p) {
    Stop-Process -Id $procId -Force -Confirm:$false
    Write-Host "Parado: $name (PID $procId)"
  }
  Remove-Item $f -Force -Confirm:$false
}
