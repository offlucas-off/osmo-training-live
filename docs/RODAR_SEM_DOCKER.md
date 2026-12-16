# Rodar no Windows sem Docker e sem admin

Modo para um notebook corporativo onde não dá para instalar Docker, WSL nem nada que peça
UAC. Tudo roda na pasta do usuário.

## O que é preciso

| Item | Como obter sem admin |
|---|---|
| Node.js 24+ | instalador "per user" ou `winget install --scope user OpenJS.NodeJS` |
| ffmpeg | `winget install --scope user Gyan.FFmpeg` (só para restream e câmera USB) |
| SRS (servidor de mídia) | zip portátil oficial `SRS-Windows-x86_64-8.0-d4.zip` em <https://github.com/ossrs/srs/releases>, extraído em `%LOCALAPPDATA%\Programs\SRS\` |

> As versões estáveis do SRS 6 (6.0-r1 a r4) não têm build para Windows. O único SRS 6 para Windows
> (6.0-b0) vem num instalador que pede admin. Por isso usamos o zip portátil do 8.0-d4. Ele é de
> desenvolvimento, mas foi validado com este projeto: RTMP, WebRTC WHEP, HLS, FLV, DVR e hooks.

## Subir e parar

```powershell
.\scripts\start-local.ps1     # gera data\srs.windows.conf, builda se preciso e sobe SRS + app
.\scripts\stop-local.ps1
```

- Use `-SrsHome <pasta>` se o SRS estiver em outro lugar, e `-Rebuild` para forçar o build.
- O IP da LAN é detectado sozinho. Para fixar, defina `HOST_LAN_IP` no `.env`.
- Logs em `data\logs\`; gravações em `data\dvr\live\treinamento\*.mp4`.
- A config do SRS vem de `infra\srs\srs.windows.conf.template`. Ela é diferente da `srs.conf` do Docker:
  usa caminhos locais, hooks em `127.0.0.1` e não tem as diretivas `opus_bitrate`/`aac_bitrate`/`keep_bframe`,
  que o SRS 8 não usa. A conversão AAC↔Opus continua funcionando.

## Limite: firewall do Windows

Num notebook de domínio, o firewall costuma bloquear **conexões de entrada**. Sem admin, não dá
para liberar `node.exe` nem `srs.exe`. Se o aviso do firewall for fechado sem permissão, o Windows
cria regras de **bloqueio** para eles. Para conferir:

```powershell
Get-NetFirewallApplicationFilter -PolicyStore ActiveStore | Where-Object Program -match 'node\.exe|srs\.exe' | Get-NetFirewallRule | Select-Object DisplayName, Action, Enabled
```

Com isso bloqueado, **nada de fora do notebook alcança a plataforma**: Osmo pelo Wi-Fi, celular em
`/mobile-cam` ou outros espectadores na LAN. Tudo em `localhost` funciona normalmente.

## Fluxo 100% local (sem firewall, sem admin)

1. **Câmera:** ligue o Osmo Pocket no USB em modo webcam (ou use qualquer webcam) e publique:
   ```powershell
   .\scripts\publish-usb-camera.ps1 -List
   .\scripts\publish-usb-camera.ps1 -Video "<nome da câmera>" -Audio "<nome do microfone>"
   ```
   Se preferir pelo navegador, `http://localhost:3000/mobile-cam` também funciona no próprio notebook,
   porque `localhost` dispensa HTTPS.
2. **Estúdio:** abra `http://localhost:3000/`, ative o **Modo Apresentação** e entre como moderador
   para destacar dúvidas no lower-third.
3. **Plateia via Teams (Nível 1):** numa reunião do Teams, compartilhe a janela do navegador com
   "Incluir som do computador". O Teams sai do notebook pela internet, sem precisar de porta aberta.
4. **Nível 2 (opcional):** OBS (instalação "per user" ou portátil) com Browser Source em
   `http://localhost:3000/overlay?chroma=1` e Virtual Camera no Teams.

Para receber o Osmo por RTMP pelo Wi-Fi, ou espectadores direto na LAN, a TI precisa liberar a
entrada de `srs.exe` (TCP 1935, 1985, 8080 e UDP 8000) e de `node.exe` (TCP 3000), ou a stack
precisa rodar num servidor com Docker.

## O que foi validado (2026-12-16, SRS 8.0-d4 + Node 26)

- RTMP com chave correta aceito; chave errada recusada pelo hook (`403`).
- WebRTC WHEP no navegador: 1280x720 com faixas de áudio (Opus) e vídeo ativas.
- HLS (`.m3u8`) e HTTP-FLV respondendo; DVR `.mp4` gravado e listado em `/api/recordings`.
- Chat, fila de dúvidas, login de moderador, lower-third em `/` e em `/overlay?chroma=1`.
- Não testado: câmera física (Osmo/webcam) publicando de verdade, `/mobile-cam` com câmera real,
  restream RTMP-In do Teams.
