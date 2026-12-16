@echo off
rem Sobe a plataforma e o link publico. Duplo clique para usar.
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\start-local.ps1" -Tunnel
echo.
pause
