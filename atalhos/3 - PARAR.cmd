@echo off
rem Desliga tudo: tunel, plataforma e servidor de video.
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\stop-local.ps1"
echo.
pause
