# Figurinhas com áudio para WhatsApp

Este conversor local gera figurinhas sonoras a partir de um vídeo ou de uma foto e um áudio separados. A opção `--enviar` monta a figurinha e a envia para a conversa com você mesmo.

## Juntar foto e áudio

```powershell
node .\figurinha.mjs "C:\Videos\foto.jpg" --audio "C:\Videos\fala.mp3" --enviar
```

A duração padrão é de até cinco segundos. Use `--inicio 2 --duracao 3` para pegar três segundos de áudio a partir do segundo dois. Sem `--enviar`, o programa salva o clipe na pasta `saida`.

Quando restam mais de cinco segundos de áudio após o ponto inicial escolhido, o programa avisa e mostra o trecho que vai usar. O mesmo aviso vale para vídeos. Uma duração acima de cinco segundos passada em `--duracao` gera erro.

Para usar um WebP animado ou GIF, execute `npm ci` uma vez e passe o arquivo no lugar da foto. A animação é repetida enquanto o áudio toca.

```powershell
node .\figurinha.mjs "C:\Videos\animacao.webp" --audio "C:\Videos\fala.mpeg" --enviar
```

## Preparar um vídeo

No PowerShell, abra a pasta deste projeto. É preciso ter Node.js 22.12 ou mais recente e uma versão recente do FFmpeg com `ffmpeg` e `ffprobe` no `PATH`. A conversão aceita formatos que o FFmpeg da máquina consegue ler, como MP4, MOV, MKV e WebM.

```powershell
node .\figurinha.mjs "C:\Videos\meu video.mp4"
```

O programa recorta até cinco segundos e grava `clipe-com-som.mp4` em uma subpasta nova de `saida`. Passe o clipe para a galeria do celular. No WhatsApp, abra **Figurinhas → Criar**, selecione o clipe, toque no ícone de áudio e escolha manter o som original. Envie e toque no alto-falante da figurinha para conferir. A opção de áudio está em liberação gradual para as contas. [Demonstração do editor no Android](https://wabetainfo.com/whatsapp-is-rolling-out-new-sound-sticker-messages-on-android/)

```powershell
node .\figurinha.mjs "C:\Videos\meu video.mov" --inicio 12 --duracao 3
node .\figurinha.mjs "C:\Videos\meme.webm" --audio "C:\Videos\efeito.mp3"
node .\figurinha.mjs --ajuda
```

Use `--audio` para substituir o som ou adicionar uma faixa quando o vídeo estiver mudo. O áudio fornecido começa no início do trecho e é ajustado ao comprimento do vídeo.

## Escolher o formato

- `--formato quadrado` recorta o arquivo para preencher os 512 × 512 pixels. É o padrão, com recorte centralizado.
- `--formato normal` mantém a proporção original do clipe, sem bordas adicionadas. No envio direto, o espaço extra da moldura quadrada da figurinha fica transparente.

No quadrado, use `--alinhar esquerda` ou `--alinhar direita` para vídeos largos, e `--alinhar topo` ou `--alinhar baixo` para vídeos verticais. Para um ajuste fino, use qualquer valor de `0` a `100`. O `0` encosta na esquerda ou no topo, `50` centraliza e `100` encosta na direita ou embaixo. Funciona também com fotos e animações. Para conferir o recorte antes do envio, rode sem `--enviar` e abra o MP4 na pasta `saida`.

```powershell
node .\figurinha.mjs "C:\Videos\meu video.mp4" --formato normal --enviar
node .\figurinha.mjs "C:\Videos\vertical.mp4" --formato quadrado --alinhar topo
node .\figurinha.mjs "C:\Videos\foto.jpg" --audio "C:\Videos\fala.mp3" --formato quadrado --alinhar 25
```

## Enviar como figurinha diretamente

```powershell
npm ci
node .\figurinha.mjs "C:\Videos\meu video.mp4" --enviar
```

Na primeira execução, escaneie o QR pelo menu **Aparelhos conectados** usando a conta que vai receber a figurinha. O envio usa Baileys como dispositivo vinculado e a biblioteca `wa-sound-sticker` para empacotar o WebP e o áudio Opus. É uma integração experimental e depende da versão do WhatsApp e da disponibilidade do recurso na sua conta. Teste com um número secundário. A pasta `.sessao-whatsapp` guarda as credenciais do dispositivo vinculado e deve ficar local. [Biblioteca de figurinhas](https://github.com/alkhrzmy/wa-sound-sticker)

Ao enviar, o terminal informa se o servidor aceitou a figurinha e se a entrega foi confirmada. Se o WhatsApp rejeitar o envio, o terminal mostra o código que recebeu do servidor. O clipe com som continua disponível na pasta `saida` e pode ser usado no editor do WhatsApp.
