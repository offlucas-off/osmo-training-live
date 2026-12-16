# Passo a passo: como fazer uma transmissão

Guia para quem vai operar no dia, sem precisar saber programação. Tudo roda neste notebook,
sem admin. Quem assiste usa só o link **https://lumen.dysco.com.br** no navegador.

Os atalhos ficam na pasta **`atalhos`** do projeto:

| Atalho | Para quê |
|---|---|
| `1 - INICIAR.cmd` | Liga a plataforma e o link público |
| `2 - TRANSMITIR CAMERA.cmd` | Escolhe a câmera e começa a mandar o vídeo |
| `3 - PARAR.cmd` | Desliga tudo no fim |
| `VER PIN.cmd` | Mostra o PIN de moderador |

> Para abrir: no Explorador de Arquivos, vá até
> `Desktop\01 - CENTRAL IA\00 - CLaude\01 - Modelos Plataforma\osmo-training-live\atalhos`
> e dê **duplo clique** no atalho. Uma janela preta abre e mostra o que está acontecendo.

---

## 1. Antes do dia (uma vez, uns 15 minutos)

1. **Faça um teste completo** seguindo as seções 2 a 4 abaixo, com alguém abrindo o link
   pelo celular no 4G (fora da rede da empresa).
2. **Anote o PIN de moderador:** dê duplo clique em `VER PIN.cmd`. O PIN aparece na janela.
   Guarde num lugar seguro (não mande no chat da turma).
3. **Confirme com a TI** que é permitido usar o túnel da Cloudflare a partir da rede da empresa.
4. **Divulgue o link** para a turma: `https://lumen.dysco.com.br`. Ele é sempre o mesmo.

---

## 2. No dia: ligar a plataforma (5 minutos antes)

1. Ligue o notebook na tomada e conecte à internet (cabo é melhor que Wi-Fi).
2. Dê duplo clique em **`1 - INICIAR.cmd`**.
3. Espere a janela mostrar **"Plataforma no ar"** e a linha
   **`LINK PUBLICO : https://lumen.dysco.com.br/`** (leva uns 20 segundos).
   - Se aparecer *"Ja existe uma instancia rodando"*, ela já estava ligada: pode seguir.
4. Pressione qualquer tecla para fechar essa janela. **A plataforma continua ligada.**

---

## 3. Ligar a câmera

### Osmo Pocket no USB (recomendado)

1. Ligue o Osmo Pocket.
2. Conecte o cabo **USB-C** do Osmo ao notebook.
3. Na tela do Osmo, quando ele perguntar o modo de conexão, escolha **Webcam**.
   (O nome exato muda conforme o modelo e o firmware. Se não aparecer, atualize o firmware
   pelo app DJI Mimo.)
4. Dê duplo clique em **`2 - TRANSMITIR CAMERA.cmd`**.
5. A janela lista as câmeras com números, por exemplo:
   ```
   Cameras encontradas:
     [1] Integrated Camera
     [2] OsmoPocket3
   Numero da camera:
   ```
   Digite o número do **Osmo** e tecle **Enter**.
6. Em seguida ela lista os microfones. Digite o número do microfone que vai usar (o do Osmo,
   um de lapela USB ou o do notebook) e tecle **Enter**. `0` transmite sem áudio.
7. Aparece *"Publicando ... (Ctrl+C para parar)"*. **Deixe essa janela aberta** durante toda a
   transmissão. Fechar a janela = cortar o vídeo.

### Sem o Osmo

O mesmo atalho funciona com a webcam do notebook ou qualquer webcam USB: é só escolher o número
dela no passo 5.

---

## 4. Conferir e abrir o estúdio

1. No navegador do notebook, abra **http://localhost:3000**.
2. No topo deve aparecer **AO VIVO** (vermelho) e o vídeo da câmera.
   - Se o vídeo estiver mudo, clique em **Ativar som** (o navegador começa mudo de propósito).
3. Clique em **Moderador**, digite o **PIN** e clique em **Entrar**.
   Agora você vê os controles de moderação.
4. Peça para alguém abrir **https://lumen.dysco.com.br** e confirmar que está vendo.
   Pela internet o vídeo chega com **3 a 6 segundos** de atraso. É normal.

---

## 5. Durante a transmissão

### Quem assiste (pelo link)
- Digita **Nome** e **Setor** e clica em **Entrar** para usar o chat.
- Para fazer uma pergunta, marca **"Marcar como Dúvida"** antes de enviar.

### Você, como moderador (em http://localhost:3000)
- **Fila de Dúvidas:** aba com todas as perguntas marcadas como dúvida.
  - **Destacar na Tela:** mostra a pergunta numa faixa sobre o vídeo, para todo mundo.
  - **Marcar Respondida:** tira da fila de pendentes.
  - **Remover:** apaga uma mensagem imprópria.
- Para tirar a faixa da tela: aba **Gravações / Moderação** → **Limpar Faixa da Tela**.
- **Modo Apresentação:** deixa só o vídeo em tela cheia. Tecle **Esc** para sair.

### Se também for passar no Teams (opcional)
1. Entre na reunião do Teams pelo notebook.
2. Em http://localhost:3000, clique em **Modo Apresentação**.
3. No Teams, clique em **Compartilhar** → escolha a **janela do navegador** e ligue
   **"Incluir som do computador"**.

---

## 6. Encerrar

1. Na janela da câmera, tecle **Ctrl+C** (ou feche a janela). O status muda para **OFFLINE**.
2. Se quiser guardar a gravação: em http://localhost:3000, aba **Gravações / Moderação** →
   **Baixar** ao lado do arquivo do dia. As gravações também ficam na pasta `data\dvr\live\lumen`.
3. Dê duplo clique em **`3 - PARAR.cmd`** para desligar tudo, inclusive o link público.

---

## Problemas comuns

| O que aparece | O que fazer |
|---|---|
| "Nenhuma camera encontrada" | Confira o cabo USB e se o Osmo está em modo **Webcam**. Feche o app DJI se estiver aberto. Tente de novo. |
| Status fica **OFFLINE** com a câmera "publicando" | Feche a janela da câmera, espere 5 segundos e abra o atalho `2` de novo. |
| Quem está fora não abre o link | Veja se a janela do `1 - INICIAR` mostrou o **LINK PUBLICO**. Rode `3 - PARAR` e depois `1 - INICIAR` de novo. |
| Vídeo travando para quem está fora | Internet do notebook fraca: use cabo, feche downloads e chamadas de vídeo paralelas. |
| "PIN inválido" | Abra `VER PIN.cmd` e copie de novo. Depois de **10 erros em 1 minuto**, o login fica bloqueado por esse minuto. |
| "Muitas tentativas" | Espere 1 minuto e tente de novo com o PIN certo. |
| Vídeo mudo | Clique em **Ativar som** no player. Se continuar, confira se escolheu o microfone certo no atalho `2`. |

### Onde estão os registros (para o suporte)
Pasta `data\logs`: `app.log` (plataforma), `srs.log` (vídeo), `tunnel.log` (link público).

---

## Limites que vale saber

- A câmera precisa estar **ligada no notebook** (USB). O Osmo pelo Wi-Fi e o celular em
  `/mobile-cam` não funcionam pelo link: o firewall da empresa bloqueia a entrada no notebook.
- Pela internet o atraso é de 3 a 6 segundos. No próprio notebook é menos de 1 segundo.
- Se o notebook dormir ou desligar, a transmissão cai. Desative a suspensão durante o evento
  (Configurações → Sistema → Energia).
