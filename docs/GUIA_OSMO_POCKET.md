# Guia Operacional — DJI Osmo Pocket, Celular Dual-Camera (`/mobile-cam`) e Fallbacks

Este guia detalha todas as formas de capturar e transmitir vídeo para a plataforma **Osmo Training Live**, garantindo latência abaixo de 1 segundo e estabilidade em redes corporativas.

---

## 1. Correção Importante: RTMP vs. SMTP

É comum confundir siglas ao configurar transmissões:
- **RTMP (*Real-Time Messaging Protocol*):** Protocolo padrão de streaming de vídeo/áudio em tempo real (porta TCP `1935`). É o protocolo utilizado pela DJI Osmo Pocket, OBS Studio e pela nossa plataforma.
- **SMTP (*Simple Mail Transfer Protocol*):** Protocolo exclusivo para envio de **e-mails** (portas 25/465/587). Nunca funciona para vídeo.

Sempre utilize endereços iniciados por `rtmp://` (ou `https://` no modo WebRTC WHIP pelo celular).

---

## 2. DJI Osmo Pocket (2, 3 e 4) via Wi-Fi LAN (RTMP)

### Comparativo Rápido de Hardware

| Modelo | Conexão RTMP | Resolução Máxima Recomendada (Live) | Observações |
| :--- | :--- | :--- | :--- |
| **Osmo Pocket 2** | Via **Do-It-All Handle** (Wi-Fi) + App DJI Mimo | 1080p @ 30fps (3–4 Mbps) | Sem Do-It-All Handle, use o adaptador USB-C direto no celular com DJI Mimo. |
| **Osmo Pocket 3** | Wi-Fi integrado + App DJI Mimo (ou modo Webcam USB-C nativo) | 1080p @ 30fps ou 60fps (4–6 Mbps) | Sensor 1" excelente em baixa luz; suporta UVC plug-and-play no Windows sem drivers. |
| **Osmo Pocket 4** | Wi-Fi integrado + App DJI Mimo / UVC | 1080p @ 30/60fps (4–6 Mbps) | Mantenha o firmware e o app DJI Mimo atualizados para estabilidade de bitstream. |

### Passo a Passo no App DJI Mimo
1. Conecte o smartphone (e a câmera) à mesma **rede Wi-Fi corporativa** onde está o servidor Docker.
2. Abra o **DJI Mimo** e entre no modo câmera.
3. Deslize até **Livestream** e selecione **RTMP**.
4. Preencha a URL exata (substituindo `<HOST_LAN_IP>` pelo IPv4 do servidor e usando o `STREAM_KEY` do `.env`):
   ```text
   rtmp://<HOST_LAN_IP>:1935/live/treinamento?key=osmo-treino-2026
   ```
5. Configure **Resolução: 1080p**, **Bitrate: 4 Mbps (ou 6 Mbps em Wi-Fi 5 GHz)** e inicie a transmissão.
6. O SRS validará a chave via webhook `on_publish` e o vídeo aparecerá automaticamente no estúdio (`/`).

---

## 3. Nova Opção: Câmera do Celular (`/mobile-cam` — Frontal + Traseira via WebRTC WHIP)

Se você não estiver com a Osmo Pocket em mãos, ou quiser mostrar **o instrutor (câmera frontal) e o equipamento/bancada (câmera traseira) ao mesmo tempo**, utilize o estúdio móvel integrado em `/mobile-cam`.

### Como funciona
- O navegador do celular captura as câmeras via `getUserMedia`, compõe ambos os fluxos em um `<canvas>` em tempo real nos modos **PiP (Picture-in-Picture)** ou **Split Screen**, e envia diretamente ao SRS via **WebRTC WHIP** (`POST /rtc/v1/whip/?app=live&stream=treinamento`).
- No SRS (`infra/srs/srs.conf`), a opção `rtc_to_rtmp on;` converte o fluxo WebRTC do celular para RTMP/HLS/HTTP-FLV e gravação DVR automaticamente, mantendo compatibilidade total com o restream para o Microsoft Teams.

### Requisito Obrigatório: HTTPS na Rede Local (LAN)
Navegadores móveis (**Chrome no Android** e **Safari no iOS**) **bloqueiam o acesso às câmeras (`getUserMedia`)** em endereços `http://` que não sejam `localhost`.

Para usar `/mobile-cam` pelo celular na rede da empresa:
1. No `.env`, defina `PUBLIC_DOMAIN=<HOST_LAN_IP>` (ex.: `192.168.1.50`) ou o seu FQDN corporativo para que o Caddy gere o certificado TLS para o endereço acessado pelo celular.
2. Suba a stack com o perfil de túnel HTTPS do Caddy:
   ```powershell
   docker compose --profile tunnel up -d
   ```
   *(Ou configure um túnel HTTPS via `cloudflared` usando `infra/cloudflared/config.example.yml`.)*
2. No celular, acesse `https://<HOST_LAN_IP>/mobile-cam` (aceite o certificado interno do Caddy na primeira vez, se estiver usando `tls internal`).
3. Informe o PIN/Chave se solicitado e toque em **Iniciar Transmissão**.

### Nota Técnica de Hardware e Sistema Operacional (Dual-Camera)
- Nem todos os smartphones permitem abrir **câmera frontal e traseira simultaneamente** no nível de driver/navegador (limitação de ISP/HAL do fabricante no Android ou políticas do WebKit/iOS).
- Caso o dispositivo bloqueie a abertura do segundo sensor, o modo `/mobile-cam` ativa **fallback automático para 1 câmera** e libera o botão de **troca ao vivo (Frontal ↔ Traseira)** sem derrubar a transmissão.

---

## 4. Fallback via Cabo USB-C (Modo UVC / Webcam)

Se o Wi-Fi estiver congestionado ou com isolamento de clientes (*AP Isolation* bloqueando a porta `1935`):
1. Conecte a **Osmo Pocket 3/4** ao computador via **cabo USB-C**.
2. Na tela da câmera, selecione **Webcam (UVC)**.
3. No computador, você pode:
   - Enviar via **OBS Studio** para `rtmp://127.0.0.1:1935/live/treinamento?key=osmo-treino-2026` usando as configurações de baixa latência abaixo; **ou**
   - Usar a câmera UVC diretamente como entrada do **Microsoft Teams** (Nível 1/2).

---

## 5. Alternativa iPhone em Campo: Moblin + SRTLA

Para treinamentos externos (pátio, fábrica, 4G/5G onde RTMP oscila):
- Utilize o aplicativo **Moblin** (iOS) configurado com **SRT / SRTLA** apontando para um bridge local ou diretamente para um encoder OBS no estúdio, que por sua vez publica via RTMP no SRS.
- O SRTLA agrega conexões Wi-Fi + 5G e evita congelamentos de quadro em deslocamentos.

---

## 6. Parâmetros Críticos de Encoder (B-frames = 0 e Áudio Opus)

Para garantir latência WebRTC `< 1s` sem engasgos:
- **B-frames = 0 (`bf=0`):** O WebRTC não tolera bem reordenação de quadros (B-frames geram atraso de buffer e *jitter* no navegador). No OBS Studio, use **Profile: Baseline** ou adicione `bframes=0` / `tune=zerolatency` nas opções do `x264`.
- **Keyframe Interval:** `2 segundos` (ou `1 segundo` para troca rápida de câmera).
- **Áudio:** O SRS realiza o **transcode nativo do SRS 6** (`opus_bitrate 128000` de RTMP→RTC para navegadores via WebRTC WHEP, e `aac_bitrate 128000` de WebRTC WHIP→RTMP/HLS/DVR).
