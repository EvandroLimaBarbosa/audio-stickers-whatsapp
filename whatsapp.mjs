import { fileURLToPath } from 'node:url';

function hideSignalSessionLogs() {
  const info = console.info;
  const warn = console.warn;
  const sensitive = new Set(['Closing session:', 'Opening session:', 'Removing old closed session:', 'Session already closed']);
  console.info = (...args) => { if (!sensitive.has(args[0])) info(...args); };
  console.warn = (...args) => { if (!sensitive.has(args[0])) warn(...args); };
  return () => {
    console.info = info;
    console.warn = warn;
  };
}

export async function relayWithConfirmation(socket, jid, message, options, status, timeoutMs = 25_000) {
  let accepted = false;
  let timer;
  let cleanup;
  const confirmation = new Promise((resolve, reject) => {
    const rejected = code => reject(new Error(`O WhatsApp rejeitou a figurinha${/^\d+$/.test(code) ? ` (código ${code})` : ''}.`));

    function onAck({ attrs }) {
      if (attrs.id !== options.messageId) return;
      if (attrs.error) {
        rejected(attrs.error);
        return;
      }
      if (!accepted) {
        accepted = true;
        clearTimeout(timer);
        timer = setTimeout(() => resolve('accepted'), timeoutMs);
      }
    }

    function onMessageUpdate(updates) {
      for (const { key, update } of updates) {
        if (key.id !== options.messageId) continue;
        if (update.status === status.ERROR) rejected(update.messageStubParameters?.[0]);
        if (update.status >= status.DELIVERY_ACK) resolve('delivered');
      }
    }

    function onClose(update) {
      if (update.connection !== 'close') return;
      if (accepted) resolve('accepted');
      else reject(new Error('A conexão encerrou antes de o WhatsApp confirmar o envio.'));
    }

    socket.ws.on('CB:ack,class:message', onAck);
    socket.ev.on('messages.update', onMessageUpdate);
    socket.ev.on('connection.update', onClose);
    timer = setTimeout(() => reject(new Error('O WhatsApp não confirmou o recebimento da figurinha no servidor.')), timeoutMs);
    cleanup = () => {
      clearTimeout(timer);
      socket.ws.off('CB:ack,class:message', onAck);
      socket.ev.off('messages.update', onMessageUpdate);
      socket.ev.off('connection.update', onClose);
    };
  });

  try {
    const [, outcome] = await Promise.all([
      Promise.resolve().then(() => socket.relayMessage(jid, message, options)),
      confirmation,
    ]);
    return outcome;
  } finally {
    cleanup();
  }
}

function waitForConnection(socket, qr) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => finish(new Error('Tempo esgotado ao conectar ao WhatsApp.')), 180_000);

    function finish(error) {
      clearTimeout(timer);
      socket.ev.off('connection.update', onUpdate);
      if (error) reject(error);
      else resolve();
    }

    function onUpdate(update) {
      if (update.qr) {
        console.log('No WhatsApp, abra Aparelhos conectados → Conectar um aparelho e escaneie o QR.');
        qr.generate(update.qr, { small: true });
      }
      if (update.connection === 'open') finish();
      if (update.connection === 'close') {
        finish(update.lastDisconnect?.error ?? new Error('O WhatsApp encerrou a conexão.'));
      }
    }

    socket.ev.on('connection.update', onUpdate);
  });
}

export async function sendToSelf(clip) {
  const restoreLogs = hideSignalSessionLogs();
  try {
    await sendStickerToSelf(clip);
  } finally {
    restoreLogs();
  }
}

async function sendStickerToSelf(clip) {
  let baileys, pino, qr, soundSticker;
  try {
    [baileys, { default: pino }, { default: qr }, soundSticker] = await Promise.all([
      import('@whiskeysockets/baileys'), import('pino'), import('qrcode-terminal'), import('wa-sound-sticker'),
    ]);
  } catch (error) {
    if (error.code === 'ERR_MODULE_NOT_FOUND') {
      throw new Error('Para usar --enviar, execute npm ci na pasta do projeto.');
    }
    throw error;
  }

  const {
    default: makeSocket, DisconnectReason, fetchLatestWaWebVersion,
    jidNormalizedUser, proto, useMultiFileAuthState,
  } = baileys;
  const { version, isLatest, error: versionError } = await fetchLatestWaWebVersion({
    signal: AbortSignal.timeout(12_000),
  });
  if (!isLatest) {
    const detail = versionError?.cause?.code ?? versionError?.message;
    throw new Error(`Não consegui consultar a versão do WhatsApp Web${detail ? ` (${detail})` : ''}. Verifique se web.whatsapp.com abre nesta rede.`);
  }

  soundSticker.installSoundStickerCodec(proto);
  const sessionPath = fileURLToPath(new URL('./.sessao-whatsapp/', import.meta.url));
  const { state, saveCreds } = await useMultiFileAuthState(sessionPath);
  let pendingSave = Promise.resolve();

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const ownJids = new Set();
    let pendingMessage;
    const socket = makeSocket({
      version,
      auth: state,
      logger: pino({ level: 'silent' }),
      markOnlineOnConnect: false,
      async getMessage(key) {
        if (pendingMessage && key.id === pendingMessage.id && ownJids.has(jidNormalizedUser(key.remoteJid))) {
          return pendingMessage.message;
        }
        return undefined;
      },
    });
    socket.ev.on('creds.update', () => {
      pendingSave = pendingSave.then(saveCreds);
      pendingSave.catch(() => {});
    });

    try {
      await waitForConnection(socket, qr);
    } catch (error) {
      await socket.end(undefined);
      await pendingSave;
      const status = error.output?.statusCode;
      if (status === DisconnectReason.restartRequired && attempt === 0) continue;
      if (status === DisconnectReason.loggedOut) {
        throw new Error('O aparelho foi desvinculado. Renomeie .sessao-whatsapp e execute novamente para gerar outro QR.');
      }
      const code = status ? `, código ${status}` : '';
      throw new Error(`Falha ao conectar ao WhatsApp Web (versão ${version.join('.')}${code}): ${error.message}`, { cause: error });
    }

    try {
      const ownLid = jidNormalizedUser(socket.user?.lid);
      const ownPhoneJid = jidNormalizedUser(socket.user?.id);
      const ownId = ownLid || ownPhoneJid;
      if (!ownId) throw new Error('Não foi possível identificar sua própria conversa.');
      if (ownLid) ownJids.add(ownLid);
      if (ownPhoneJid) ownJids.add(ownPhoneJid);

      let confirmation;
      const confirmedSocket = {
        ...socket,
        async relayMessage(jid, message, options) {
          pendingMessage = { id: options.messageId, message };
          confirmation = await relayWithConfirmation(socket, jid, message, {
            ...options,
            useUserDevicesCache: false,
          }, proto.WebMessageInfo.Status);
        },
      };
      const result = await soundSticker.sendSoundSticker(confirmedSocket, ownId, {
        baileys,
        filePath: clip,
        useVideoAudio: true,
        fit: 'contain',
        mediaUploadTimeoutMs: 60_000,
      });
      if (!result.hasAudio) throw new Error('O envio não informou uma faixa de áudio.');
      if (confirmation === 'delivered') {
        console.log('O WhatsApp confirmou a entrega da figurinha. Abra sua própria conversa e toque no ícone de som.');
      } else {
        console.warn('O servidor do WhatsApp aceitou a figurinha, mas a entrega ao celular não foi confirmada.');
      }
    } finally {
      await socket.end(undefined);
      await pendingSave;
    }
    return;
  }
}
