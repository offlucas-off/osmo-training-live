@echo off
rem Mostra o PIN do moderador guardado no .env.
cd /d "%~dp0.."
powershell -NoProfile -ExecutionPolicy Bypass -Command "$l = Select-String -Path .\.env -Pattern '^MODERATOR_PIN=' -ErrorAction SilentlyContinue; if ($l) { 'PIN do moderador: ' + ($l.Line -split '=',2)[1] } else { 'Ainda nao ha .env: rode 1 - INICIAR primeiro.' }"
echo.
pause
