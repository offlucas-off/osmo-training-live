# Integração com Microsoft Teams — Osmo Training Live

A plataforma suporta **4 níveis progressivos de integração com o Microsoft Teams**, permitindo escolher entre simplicidade imediata (sem permissões extras) até experiência nativa no palco da reunião (**Share to Stage** / **RTMP-In**).

| Nível | Método | Complexidade | Latência | Qualidade / Recursos |
| :--- | :--- | :--- | :--- | :--- |
| **Nível 1** | Compartilhamento de Tela (`Modo Apresentação`) | Mínima | < 1s | Vídeo + Lower-Third em tela cheia |
| **Nível 2** | OBS Virtual Camera / NDI Webcam Input | Baixa | ~1s | Câmera virtual 1080p + Spotlight |
| **Nível 3** | RTMP-In Nativo do Teams | Média | ~3–5s | Ingestão direta no Teams (requer Teams Enterprise) |
| **Nível 4** | Teams App Customizado (Share to Stage) | Avançada | < 1s | Palco + Painel lateral com Chat e Fila de Dúvidas |

---

## Nível 1 — Compartilhamento de Tela com Modo Apresentação

Ideal para começar imediatamente sem instalar plugins no OBS nem publicar manifesto no Teams Admin Center.

1. Acesse a plataforma em `http://localhost:3000/` (ou no endereço da intranet).
2. Clique no botão **Modo Apresentação** no cabeçalho (a interface oculta barras e chat, deixando apenas o vídeo WebRTC + Lower-Third; pressione `ESC` para sair).
3. Na reunião do Microsoft Teams, clique em **Compartilhar** -> **Janela** (ou **Guia do navegador**).
4. **Obrigatório:** ative a chave **"Incluir som do computador"** antes de selecionar a janela, para que o áudio da DJI Osmo Pocket chegue aos participantes.
5. Um segundo operador/moderador pode gerenciar o chat e destacar dúvidas no Lower-Third a partir de outro navegador em `/`.

---

## Nível 2 — OBS Virtual Camera / NDI Webcam Input

Ideal quando você quer que a transmissão apareça como um participante em **Destaque (Spotlight)** no Teams, mantendo a tela livre.

1. Configure o OBS Studio conforme o guia detalhado em [obs/README_NDI_OBS.md](./obs/README_NDI_OBS.md) (`1920x1080`, `30 fps`, keyframe `2s`, `bf=0`, `tune=zerolatency`).
2. Adicione uma **Browser Source** (`1920x1080`) apontando para:
   - `http://localhost:3000/overlay?chroma=1` (apenas o Lower-Third sobre a câmera no OBS), **ou**
   - `http://localhost:3000/overlay` (player WebRTC + Lower-Third completos).
3. Inicie a **OBS Virtual Camera** (ou **NDI Webcam Input**).
4. No Teams, selecione **OBS Virtual Camera** como câmera e peça ao moderador para clicar com o botão direito no seu vídeo -> **Colocar em destaque para todos (Spotlight)**.

---

## Nível 3 — RTMP-In Nativo do Microsoft Teams

Permite enviar o stream diretamente do servidor **SRS** (ou do OBS) para dentro da reunião do Microsoft Teams via painel de **Restream** da própria plataforma.

### Pré-requisitos de Licenciamento e Rede (Migração Abril/2026)
- **Licença:** a partir da **migração de abril/2026**, a Microsoft exige licença **Teams Enterprise** para habilitar o recurso nativo de **RTMP-In** para organizadores de reunião.
- **Política no Tenant:** o administrador do Teams deve habilitar `AllowedStreamingMediaInput = "RTMP"` via `Set-CsTeamsMeetingPolicy`.
- **Firewall Corporativo:** liberar tráfego TCP de saída para `*.rtmpingest.mcr.teams.cloud.microsoft` nas portas:
  - `50118` e `50119` (RTMPS / RTMP seguro padrão do Teams)
  - `1935` e `1936` (RTMP / RTMPS)

### Passo a Passo
1. Execute o script de configuração e diagnóstico de rede (use `-WhatIf` primeiro para validar):
   ```powershell
   .\teams\scripts\Configure-TeamsRtmpIn.ps1 -Identity "Global" -WhatIf
   .\teams\scripts\Configure-TeamsRtmpIn.ps1 -Identity "Global" -Connect
   ```
2. Na reunião do Teams (como organizador), acesse **Mais ações (...)** -> **Configurações** -> **Opções de reunião** -> habilite **Permitir entrada de mídia de streaming (RTMP-In)**.
3. Copie a **URL de Ingestão (Server URL)** e a **Chave de Stream (Stream Key)** geradas pela reunião.
4. Na plataforma web (`/`), faça login como **Moderador** (PIN), abra a aba **Gravações / Moderação** e cole a URL + Chave no painel **Restream para Teams (RTMP-In)** para iniciar o push via `ffmpeg`.

---

## Nível 4 — Teams App Customizado (Share to Stage / Side Panel)

Integra o vídeo WebRTC/HLS no **Palco da Reunião** (`/teams-stage`) e o chat/fila de dúvidas no **Painel Lateral** (`/teams-sidepanel`) usando o SDK `@microsoft/teams-js`.

### 1. Expor a Plataforma em HTTPS Válido
O Microsoft Teams exige HTTPS válido para carregar abas/palcos customizados:
- **Intranet corporativa:** utilize o serviço `caddy` (`docker compose --profile tunnel up -d`) configurado em `infra/caddy/Caddyfile` com certificado interno confiável pela estação de trabalho.
- **Acesso externo / testes rápidos:** utilize **Cloudflare Tunnel** (`infra/cloudflared/config.example.yml`).

### 2. Gerar o Pacote `.zip` do Aplicativo
O manifesto base está em [app-manifest/manifest.json](./app-manifest/manifest.json) (Teams Schema `v1.17`, com `configurableTabs` para `meetingStage`, `meetingSidePanel`, `meetingChatTab`, permissões `identity` e `messageTeamMembers`, e RSC `MeetingStage.Write.Chat`).

Execute o script de empacotamento informando o domínio HTTPS público/intranet:
```powershell
.\teams\scripts\Build-TeamsAppZip.ps1 -Domain "treino.suaempresa.com.br"
```
O pacote validado será gerado em `teams/dist/osmo-training-teams-app.zip`.

### 3. Publicar e Usar na Reunião
1. No **Teams Admin Center** (`admin.teams.microsoft.com`) -> **Aplicativos do Teams** -> **Gerenciar aplicativos** -> **Carregar novo aplicativo**, envie `teams/dist/osmo-training-teams-app.zip`.
2. Adicione o aplicativo **Osmo Live** à reunião do Teams.
3. No painel lateral (`/teams-sidepanel`), clique em **Compartilhar no Palco** (`meeting.shareAppContentToStage`) para projetar o player `/teams-stage` com Lower-Third para todos os participantes.
