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

## Online pelo link (Cloudflare Tunnel)

O túnel só abre conexões de **saída** (HTTPS 443). Por isso ele passa pelo firewall do domínio sem
admin e sem porta aberta. Para usar, baixe `cloudflared-windows-amd64.exe` em
<https://github.com/cloudflare/cloudflared/releases>, salve como
`%LOCALAPPDATA%\Programs\cloudflared\cloudflared.exe` (não precisa instalar) e rode:

```powershell
.\scripts\start-local.ps1 -Tunnel
```

- **Segredos:** se o `.env` estiver com a chave de stream ou o PIN padrão, o script gera valores
  fortes, grava no `.env` (que não é versionado) e mostra o PIN uma vez no terminal.
- **Plateia pela internet:** vai direto para o **HLS** servido pelo próprio app em
  `/live/treinamento.m3u8`, com 3 a 6 s de atraso. O WebRTC (< 1 s) segue só para quem está no
  notebook ou na LAN, porque a mídia dele usa UDP 8000, que o túnel não carrega.
- **Protegido pela internet:** gravações (listar e baixar) só para moderador; os hooks do SRS só
  aceitam chamadas locais; o login de moderador aceita 10 tentativas por minuto por IP; do SRS, só
  o HLS/FLV do canal fica exposto (o console dele, não).
- **Câmera:** continua local (Osmo no USB, `publish-usb-camera.ps1`). RTMP e `/mobile-cam` não
  passam pelo túnel.

### Quick Tunnel (sem conta) × túnel fixo

| | Quick Tunnel | Túnel fixo |
|---|---|---|
| Conta Cloudflare | não | sim (grátis) + domínio na Cloudflare |
| Link | aleatório `*.trycloudflare.com`, muda a cada início | fixo, ex. `treinamento.suaempresa.com.br` |
| Garantia | nenhuma ("para testes") | uptime normal da Cloudflare |
| Configuração | nada | `CF_TUNNEL_NAME` (ou `CF_TUNNEL_TOKEN`) e `PUBLIC_URL` no `.env` |

**Túnel fixo pela linha de comando (recomendado, sem admin):**

```powershell
$cf = "$env:LOCALAPPDATA\Programs\cloudflared\cloudflared.exe"
& $cf tunnel login                      # abre o navegador: escolha o domínio e clique em Authorize
& $cf tunnel create <nome>              # credencial em %USERPROFILE%\.cloudflared\<id>.json (segredo)
& $cf tunnel route dns <nome> <sub>.<seu-dominio>
```

Depois, no `.env`, defina `CF_TUNNEL_NAME=<nome>` e `PUBLIC_URL=https://<sub>.<seu-dominio>`, e rode
`.\scripts\start-local.ps1 -Tunnel`. Para desfazer: `& $cf tunnel delete <nome>` e apague o CNAME
no painel de DNS.

**Alternativa pelo painel:** vá em Cloudflare Zero Trust → Networks → Tunnels → *Create tunnel*
(Cloudflared). Em **Public hostname**, aponte o seu hostname para `http://127.0.0.1:3000`. Copie
o token do conector para `CF_TUNNEL_TOKEN` no `.env` e o hostname para `PUBLIC_URL`. O script
passa o token por variável de ambiente, sem expô-lo na linha de comando.

> **Política da empresa:** o túnel publica a plataforma na internet a partir da rede corporativa.
> Confirme com a TI se isso é permitido antes de um treinamento real.

## O que foi validado (2026-12-16, SRS 8.0-d4 + Node 26)

- RTMP com chave correta aceito; chave errada recusada pelo hook (`403`).
- WebRTC WHEP no navegador: 1280x720 com faixas de áudio (Opus) e vídeo ativas.
- HLS (`.m3u8`) e HTTP-FLV respondendo; DVR `.mp4` gravado e listado em `/api/recordings`.
- Chat, fila de dúvidas, login de moderador, lower-third em `/` e em `/overlay?chroma=1`.
- Modo remoto (simulando o header `Cf-Connecting-Ip`): o player vai direto para o HLS pelo proxy
  `/live/*` e toca 720p; gravações sem token dão `401`; hook remoto dá `403`; o PIN é bloqueado com
  `429` depois de 10 tentativas.
- Túnel: o `cloudflared` 2026.12.0 conecta em GRU. Pelo link público `*.trycloudflare.com`, o
  player tocou HLS 720p; gravações sem token deram `401`, o hook deu `403` e o console do SRS, `404`.
  **Atenção:** nesse dia o link levou **cerca de 8 minutos** para existir no DNS (NXDOMAIN antes
  disso, com incidente da Cloudflare em São Paulo aberto). Suba o túnel **com antecedência** antes
  de divulgar o link, ou use um túnel fixo.
- Túnel fixo (nomeado, via `cloudflared tunnel create`): respondeu na hora, sem atraso de DNS.
  Mesmo resultado pelo link fixo: HLS 720p "AO VIVO", `401`, `403` e `404` nos mesmos pontos.
- Não testado: câmera física (Osmo/webcam) publicando de verdade, `/mobile-cam` com câmera real,
  restream RTMP-In do Teams.
