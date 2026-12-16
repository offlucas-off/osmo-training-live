# Arquitetura Técnica — Osmo Training Live

Este documento descreve a arquitetura de mídia, controle, persistência e rede da plataforma **Osmo Training Live**, incluindo detalhes críticos de execução no **Docker Desktop para Windows**.

---

## 1. Visão Geral do Fluxo de Dados

```text
+-----------------------+       RTMP (TCP 1935)        +---------------------------+
| DJI Osmo Pocket / OBS | ---------------------------> |                           |
+-----------------------+                              |        SRS v6             |
                                                       |    (media-server)         |
+-----------------------+    WebRTC WHIP (HTTPS/UDP)   |                           |
| Celular (/mobile-cam) | ---------------------------> |  - rtmp_to_rtc: on        |
+-----------------------+                              |  - rtc_to_rtmp: on        |
                                                       |  - opus/aac nativo 128k   |
                                                       |  - DVR: /data/dvr/*.mp4   |
                                                       +-------------+-------------+
                                                                     |
               +-----------------------------------------------------+-----------------------------------+
               |                                                     |                                   |
               v                                                     v                                   v
   WebRTC WHEP (< 1s)                                    HLS / HTTP-FLV (Fallback)           HTTP Hooks (on_publish /
   UDP 8000 + TCP 1985                                          TCP 8080                     on_unpublish) -> :3000
               |                                                     |                                   |
               +-------------------------+---------------------------+                                   |
                                         |                                                               v
                                         v                                                  +-------------------------+
                       +-----------------------------------+                                |  training-platform      |
                       |     Navegador / Microsoft Teams   | <----- Socket.io + REST -----> |  Node.js 24 + SQLite    |
                       |  (/, /overlay, /teams-stage, ...) |                                |  + FFmpeg Restream      |
                       +-----------------------------------+                                +-------------------------+
```

---

## 2. Componentes da Stack

### `media-server` (`ossrs/srs:6`)
Configurado em `infra/srs/srs.conf`:
- **RTMP (`1935/tcp`):** Recebe fluxos de DJI Osmo Pocket, OBS Studio e Moblin.
- **HTTP API & WebRTC Signaling (`1985/tcp`):** Expõe os endpoints `/rtc/v1/whep/` (playback) e `/rtc/v1/whip/` (publicação via navegador `/mobile-cam`).
- **WebRTC Media (`8000/udp`):** Transporte ICE/DTLS/SRTP de baixíssima latência (`candidate $CANDIDATE`, alimentado pela variável `CANDIDATE=${HOST_LAN_IP}`).
- **Conversão Bidirecional (`rtmp_to_rtc on` e `rtc_to_rtmp on`):**
  - Permite que um stream RTMP (Osmo Pocket) seja assistido em WebRTC (< 1s).
  - Permite que um stream WebRTC WHIP (`/mobile-cam`) seja convertido de volta para RTMP, alimentando HLS, HTTP-FLV, gravação DVR em MP4 e o restream FFmpeg para o Teams.
- **Transcodificação Nativa de Áudio e B-frames:** Transcode nativo do SRS 6 dentro do bloco `rtc` (`opus_bitrate 128000` para RTMP→RTC, `aac_bitrate 128000` para WHIP→RTMP, e `keep_bframe off`), sem necessidade de processo FFmpeg externo nem duplicação de stream.
- **HLS de Baixa Latência & HTTP-FLV (`8080/tcp`):** `hls_fragment 1s` e `hls_window 6s` para fallback automático caso a rede bloqueie UDP.
- **DVR MP4:** Gravação contínua por sessão em `/data/dvr/[app]/[stream]/[timestamp].mp4`.
- **HTTP Hooks:** Autenticação de `STREAM_KEY` no endpoint `POST http://training-platform:3000/api/srs/on-publish` e atualização de status no `on_unpublish`.

### `training-platform` (Node.js 24 + Express + Socket.io + `node:sqlite`)
- Gerencia autenticação de publicação RTMP (`STREAM_KEY`) e acesso de moderador (`MODERATOR_PIN`) sem jamais expor segredos em `GET /api/config`.
- Persiste mensagens do chat, fila de dúvidas e estado do Lower-Third em SQLite (`node:sqlite` `DatabaseSync`).
- Lista e serve downloads de gravações DVR com proteção contra *path traversal*.
- Controla processo `ffmpeg` para restream direto ao **Microsoft Teams RTMP-In** (Nível 3).

### `tunnel` (`caddy:2-alpine`, perfil opcional)
- Provê **HTTPS na intranet** (`tls internal`) para habilitar:
  1. **Teams Nível 4** (`Share to Stage` / `Side Panel`, que exige URL HTTPS).
  2. **Câmera do Celular (`/mobile-cam`)**, pois Chrome Android e Safari iOS bloqueiam `getUserMedia` em HTTP na LAN.

---

## 3. Notas Críticas: Docker no Windows (WSL2) e Tráfego WebRTC UDP

Ao rodar o **Docker Desktop no Windows (backend WSL2)**, o tráfego **UDP na porta 8000** exige atenção especial:

1. **Defina `HOST_LAN_IP` corretamente no `.env`:**
   - Nunca deixe `127.0.0.1` se outros computadores ou celulares na rede forem assistir/transmitir.
   - O SRS anuncia `CANDIDATE=${HOST_LAN_IP}` nos pacotes ICE. Se o IP estiver errado, o navegador recebe um candidato inalcançável e o player WebRTC cai no fallback HLS após alguns segundos.
2. **Firewall do Windows:**
   - Libere entrada nas portas **TCP 3000, 1935, 1985, 8080** (e **443** se usar Caddy) e **UDP 8000** no perfil de rede (Privada/Domínio).
3. **Limitação conhecida de Hairpin NAT / WSL2 UDP:**
   - Em algumas versões do Docker Desktop no Windows, o encaminhamento UDP da porta `8000/udp` pode falhar quando o cliente está na **mesma máquina** acessando via IP da LAN em vez de `localhost`, ou em redes VPN corporativas com inspeção de pacotes.
   - **Como a plataforma lida com isso:** O `VideoPlayer` tenta WebRTC WHEP primeiro (< 1s) e, caso o ICE falhe ou dê timeout, chaveia **automaticamente** para **HLS Fallback** (`:8080/live/treinamento.m3u8`), garantindo que nenhum participante fique sem vídeo.
4. **Alternativa de produção:** Para eventos grandes (> 50 espectadores simultâneos em WebRTC), recomenda-se hospedar o `media-server` em uma VM Linux nativa na mesma VLAN (sem camada NAT do WSL2).
