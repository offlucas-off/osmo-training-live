# Osmo Training Live — Plataforma Corporativa de Treinamento ao Vivo

Plataforma completa e self-hosted para transmissões corporativas ao vivo com **baixa latência (< 1 segundo)** via **DJI Osmo Pocket** (ou câmera de celular em modo Dual-Camera `/mobile-cam`), servidor de mídia **SRS v6 (WebRTC WHEP/WHIP + RTMP + HLS + DVR)**, **chat e fila de dúvidas com moderação/lower-third**, e integração em **4 níveis com o Microsoft Teams**.

---

## Principais Recursos

- **Ingest Flexível:**
  - **DJI Osmo Pocket (2 / 3 / 4)** via **RTMP** na rede Wi-Fi corporativa ou **USB-C UVC** (modo Webcam).
  - **Câmera do Celular (`/mobile-cam`)** via **WebRTC WHIP** direto do navegador (Chrome Android / Safari iOS), com composição em tempo real **Frontal + Traseira** em **PiP (Picture-in-Picture)** ou **Split Screen** (com fallback automático para 1 câmera + troca ao vivo se o hardware bloquear dois sensores simultâneos).
  - **OBS Studio / Moblin (iPhone SRTLA)** para cenários avançados ou links móveis.
- **Playback Ultra-Low-Latency (< 1s):** WebRTC **WHEP** com fallback automático transparente para **HLS** / **HTTP-FLV** caso o firewall corporativo bloqueie UDP.
- **Gravação Automática (VOD/DVR):** Salva sessões em `.mp4` em `./data/dvr/` com listagem e download seguro pelo painel do moderador.
- **Interatividade em Tempo Real:** Chat corporativo (Nome + Setor), Fila de Dúvidas, **Lower-Third** animado sobre o vídeo e controle via PIN de moderador.
- **Integração Microsoft Teams (4 Níveis):** Do compartilhamento de tela em 1 clique até App Customizado nativo no Palco da Reunião (`Share to Stage`).

---

## Quick Start (Docker Compose)

### 1. Configurar variáveis de ambiente

```powershell
Copy-Item .env.example .env
```

Edite o `.env` e ajuste principalmente:
- `HOST_LAN_IP`: IPv4 da máquina host na rede local (use `ipconfig` no Windows). Essencial para o ICE candidate WebRTC e para a Osmo Pocket conectar via RTMP.
- `STREAM_KEY`: Chave secreta de transmissão (padrão: `osmo-treino-2026`).
- `MODERATOR_PIN`: PIN do moderador (padrão: `1234`).

### 2. Subir a stack principal (SRS + Plataforma Web)

```powershell
docker compose up -d --build
```

Acesse:
- **Estúdio Principal:** `http://localhost:3000`
- **Overlay OBS / NDI:** `http://localhost:3000/overlay` (ou `/overlay?chroma=1`)
- **Câmera do Celular (WHIP):** `https://<SEU_IP_OU_DOMINIO>/mobile-cam` *(requer HTTPS — veja abaixo)*

### 3. Perfis Opcionais (HTTPS Intranet & Owncast)

- **HTTPS na Intranet (obrigatório para `/mobile-cam` na LAN e Teams Nível 4):**
  ```powershell
  docker compose --profile tunnel up -d
  ```
  O Caddy (`infra/caddy/Caddyfile`) faz proxy reverso TLS para a plataforma (`:3000`), sinalização WebRTC (`/rtc/*` -> `:1985`) e HLS/FLV (`/live/*` -> `:8080`).
- **Owncast (portal público alternativo opcional):**
  ```powershell
  docker compose --profile owncast up -d
  ```

---

## Desenvolvimento Local (sem Docker para o Node.js)

Suba apenas o servidor de mídia SRS no Docker e rode backend/frontend localmente:

```powershell
# 1. Subir apenas o SRS
docker compose up -d media-server

# 2. Backend (Node.js 24 + TypeScript + SQLite nativo)
cd web-app/server
npm install
npm run dev

# 3. Frontend (React + Vite) em outro terminal
cd web-app/client
npm install
npm run dev
```

---

## Windows sem Docker e sem admin

> **Vai operar uma transmissão?** Siga o [passo a passo](docs/PASSO_A_PASSO.md) e use os atalhos
> de duplo clique da pasta [`atalhos/`](atalhos).


Para notebook corporativo, sem Docker, WSL nem UAC: SRS portátil + Node na pasta do usuário.

```powershell
.\scripts\start-local.ps1
.\scripts\stop-local.ps1
```

Pré-requisitos, limite do firewall e fluxo 100% local (Osmo no USB → plataforma → Teams Nível 1)
estão em [docs/RODAR_SEM_DOCKER.md](docs/RODAR_SEM_DOCKER.md).

---

## Configuração Rápida da DJI Osmo Pocket (RTMP)

No aplicativo **DJI Mimo** (conectado à rede Wi-Fi corporativa):
1. Vá em **Livestream -> RTMP**.
2. Insira a URL de ingest:
   ```text
   rtmp://<HOST_LAN_IP>:1935/live/lumen?key=osmo-treino-2026
   ```
3. Resolução recomendada: **1080p 30fps**, Bitrate **4–6 Mbps**.

> **Nota técnica:** O protocolo correto de streaming é **RTMP** (*Real-Time Messaging Protocol*), nunca SMTP (que é protocolo de e-mail). Consulte [docs/GUIA_OSMO_POCKET.md](docs/GUIA_OSMO_POCKET.md) para detalhes de Pocket 2/3/4, USB-C UVC, Moblin e `/mobile-cam`.

---

## Resumo dos 4 Níveis de Integração com o Microsoft Teams

| Nível | Modo | Quando usar | Documentação |
| :--- | :--- | :--- | :--- |
| **Nível 1** | **Compartilhar Tela (Modo Apresentação)** | Uso imediato sem permissões extras de TI. Oculta UI e inclui áudio do computador. | [teams/README.md](teams/README.md) |
| **Nível 2** | **OBS Virtual Camera / NDI** | Câmera virtual no Teams com Lower-Third transparente (`/overlay?chroma=1`) e Spotlight. | [teams/obs/README_NDI_OBS.md](teams/obs/README_NDI_OBS.md) |
| **Nível 3** | **RTMP-In Nativo do Teams** | Envio direto da plataforma (botão Restream) para reunião Teams Enterprise via `rtmp://`. | [teams/scripts/Configure-TeamsRtmpIn.ps1](teams/scripts/Configure-TeamsRtmpIn.ps1) |
| **Nível 4** | **Teams App Customizado (Stage / Side Panel)** | Experiência nativa dentro da janela do Teams (`Share to Stage` + chat lateral). Requer HTTPS. | [teams/app-manifest/manifest.json](teams/app-manifest/manifest.json) |

---

## Estrutura do Projeto

- `docker-compose.yml` — Orquestração SRS v6, Plataforma Web, Caddy TLS e Owncast.
- `infra/srs/srs.conf` — Configuração SRS v6 (RTMP, WebRTC WHEP/WHIP bidirecional, Opus 128k, HLS, HTTP-FLV, DVR, HTTP Hooks).
- `infra/caddy/Caddyfile` — Proxy reverso HTTPS para intranet.
- `infra/cloudflared/config.example.yml` — Modelo para exposição segura via Cloudflare Tunnel.
- `web-app/` — Backend (`server/`) e Frontend (`client/`).
- `teams/` — Manifest, ícones, scripts PowerShell e guia OBS/NDI.
- `docs/` — [Guia da Osmo Pocket e Mobile Cam](docs/GUIA_OSMO_POCKET.md) e [Arquitetura Técnica](docs/ARQUITETURA.md).
