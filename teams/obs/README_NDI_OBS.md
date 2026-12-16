# Guia OBS Studio + NDI / Virtual Camera para Microsoft Teams (Nível 2)

Este guia descreve a configuração exata do **OBS Studio** para transmitir o treinamento da **DJI Osmo Pocket** com o **Lower-Third (dúvida destacada)** para dentro do Microsoft Teams como câmera virtual (**OBS Virtual Camera** ou **NDI Webcam Input**).

---

## 1. Configurações de Vídeo e Encoder no OBS Studio

Abra **Configurações (Settings)**:

### Vídeo (`Video`)
- **Resolução Base (Tela):** `1920x1080`
- **Resolução de Saída (Escala):** `1920x1080`
- **FPS Comum:** `30`

### Saída (`Output` -> Modo Avançado -> `Streaming`)
> Estas opções garantem compatibilidade total com WebRTC, SRS e RTMP-In do Teams sem latência de B-frames.

- **Encoder de Vídeo:** `x264` (ou `NVIDIA NVENC H.264`)
- **Controle de Taxa:** `CBR`
- **Taxa de Bits:** `4500` a `6000 Kbps`
- **Intervalo de Keyframe:** `2` segundos (`2s`)
- **Predefinição / Tune (x264):**
  - **Perfil:** `main` (ou `high`)
  - **Ajustar (Tune):** `zerolatency`
  - **Opções x264 personalizadas:** `bf=0` (desabilita B-frames; equivalente a `bframes=0` no NVENC)
- **Áudio:** AAC, `48000 Hz`, Estéreo, `128 Kbps` (ou `160 Kbps`)

---

## 2. Configurando a Cena com `/overlay?chroma=1` ou `/overlay`

### Opção A — Overlay Transparente / Chroma Key sobre câmera no OBS (`/overlay?chroma=1`)
Use esta opção quando a câmera (DJI Osmo Pocket via USB-C UVC ou RTMP local) já é uma fonte na cena do OBS e você quer sobrepor apenas o **Lower-Third** animado da plataforma:

1. Adicione a fonte da câmera (ex.: **Dispositivo de Captura de Vídeo** para USB-C UVC ou **Fonte de Mídia** apontando para `rtmp://localhost:1935/live/treinamento?key=<STREAM_KEY>`).
2. Adicione uma **Fonte de Navegador (Browser Source)**:
   - **URL:** `http://localhost:3000/overlay?chroma=1`
   - **Largura:** `1920`
   - **Altura:** `1080`
   - **FPS:** `30`
   - Marque **"Desligar a fonte quando não visível"** se desejar economizar recursos.
3. Clique com o botão direito na Browser Source -> **Filtros** -> **+** -> **Chroma Key**:
   - **Tipo de Cor Chave:** `Verde` (`#00FF00`) — caso o fundo da página esteja em chroma verde.
   - *(Dica: se a versão do `/overlay?chroma=1` renderizar fundo transparente via alpha nativo do Chromium/OBS, não é necessário adicionar filtro Chroma Key — basta deixar CSS customizado vazio).*

### Opção B — Palco Completo da Plataforma (`/overlay`)
Use esta opção se a Osmo Pocket já está enviando para o servidor **SRS** e você quer que o OBS apenas repasse o player WebRTC + Lower-Third:

1. Adicione uma **Fonte de Navegador (Browser Source)**:
   - **URL:** `http://localhost:3000/overlay`
   - **Largura:** `1920`
   - **Altura:** `1080`
   - **FPS:** `30`
2. Marque **"Controlar áudio via OBS"** caso queira rotear o áudio da transmissão pelo mixer do OBS.

---

## 3. Enviando do OBS para o Microsoft Teams

### Método 1: OBS Virtual Camera (Nativo, Zero Plugins)
1. No painel **Controles** do OBS, clique em **Iniciar Câmera Virtual**.
2. No Microsoft Teams (antes ou durante a reunião), clique em **Câmera** -> selecione **OBS Virtual Camera**.
3. **Importante para treinamentos:**
   - Peça ao organizador para colocar o apresentador em **Destaque (Spotlight)** na reunião, garantindo que todos os participantes vejam o vídeo em tela cheia (1080p quando disponível na largura de banda).
   - No Teams, em **Configurações de Dispositivo -> Vídeo**, desative **"Espelhar meu vídeo"** para não confundir sua leitura do Lower-Third (os participantes sempre veem sem espelhamento, mas desativar evita confusão ao conferir o retorno).

### Método 2: NDI Webcam Input (OBS em outra máquina na LAN)
1. Instale o plugin **DistroAV (obs-ndi)** no OBS Studio e habilite **Ferramentas -> Configurações de Saída NDI -> Saída Principal**.
2. Na máquina que roda o Microsoft Teams, instale o **NDI Tools** e abra o aplicativo **NDI Webcam Input**, selecionando a origem NDI do OBS.
3. No Microsoft Teams, selecione **NDI Video** como câmera e **NDI Audio** como microfone.
4. Aplique **Spotlight** no apresentador dentro da reunião do Teams.
