@echo off
rem Escolhe a camera (Osmo no USB ou webcam) e comeca a transmitir. Feche a janela para parar.
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -File ".\scripts\publish-usb-camera.ps1"
echo.
pause
