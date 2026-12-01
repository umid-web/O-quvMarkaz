import { setTimeout as delay } from 'node:timers/promises';
import { Telegraf } from 'telegraf';
import { telegramConfig } from './config.js';
import { installTelegramHandlers } from './handlers.js';

let running;

export function startTelegramBot({ config = telegramConfig(), fetchRequest = fetch, logger = console, onDisconnect = () => {} } = {}) {
  if (!config.enabled || !config.token) return null;
  if (running) return running;
  const controller = new AbortController();
  const bot = new Telegraf(config.token);
  async function call(method, body = {}) {
    let response;
    let payload;
    try {
      const multipart = body instanceof FormData;
      response = await fetchRequest(`https://api.telegram.org/bot${config.token}/${method}`, {
        method: 'POST',
        headers: multipart ? undefined : { 'Content-Type': 'application/json' },
        body: multipart ? body : JSON.stringify(body),
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(method === 'getUpdates' || multipart ? 30_000 : 5_000)]),
        redirect: 'error',
      });
      if (['getMe', 'getUpdates'].includes(method) && [400, 401, 404, 409].includes(response.status)) {
        throw Object.assign(new Error('Telegram polling xatosi.'), { status: response.status });
      }
      payload = await response.json();
      if (typeof payload?.ok !== 'boolean' || (payload.ok && !Object.hasOwn(payload, 'result'))) {
        throw new Error('Telegram API javobi yaroqsiz.');
      }
    } catch (error) {
      const connectionFailed = ['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT'].includes(error?.cause?.code);
      if (['sendMessage', 'sendDocument'].includes(method) && !connectionFailed) {
        throw Object.assign(new Error('Telegram yuborish natijasi noma’lum.'), { deliveryUncertain: true });
      }
      throw error;
    }
    if (!response.ok || !payload.ok) {
      throw Object.assign(new Error('Telegram API xatosi.'), {
        status: payload.error_code || response.status,
        retryAfter: payload.parameters?.retry_after,
      });
    }
    return payload.result;
  }
  const sendDocument = (chatId, file) => {
    const body = new FormData();
    body.set('chat_id', String(chatId));
    body.set('document', new Blob([file.buffer], { type: file.mime }), file.filename);
    return call('sendDocument', body);
  };
  async function setBotPhoto(fileId, stillAllowed) {
    const maxBytes = 5 * 1024 * 1024;
    const file = await call('getFile', { file_id: fileId });
    if (!/^(?:[\w-]+\/)*[\w-]+\.jpe?g$/i.test(file?.file_path ?? '') || file.file_size > maxBytes) {
      throw new Error('Telegram rasmi yaroqsiz.');
    }
    const response = await fetchRequest(`https://api.telegram.org/file/bot${config.token}/${file.file_path}`, {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)]), redirect: 'error',
    });
    if (!response.ok || !response.body) throw new Error('Telegram rasmini yuklab bo‘lmadi.');
    const chunks = [];
    let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > maxBytes) throw new Error('Telegram rasmi 5 MB dan katta.');
      chunks.push(chunk);
    }
    const photo = Buffer.concat(chunks);
    if (photo[0] !== 0xff || photo[1] !== 0xd8 || photo[2] !== 0xff) throw new Error('JPEG rasmi yaroqsiz.');
    if (!stillAllowed()) return false;
    const body = new FormData();
    body.set('photo', JSON.stringify({ type: 'static', photo: 'attach://avatar' }));
    body.set('avatar', new Blob([photo], { type: 'image/jpeg' }), 'avatar.jpg');
    if (await call('setMyProfilePhoto', body) !== true) throw new Error('Telegram profil rasmini yangilamadi.');
    return true;
  }
  installTelegramHandlers(bot, call, controller.signal, sendDocument, setBotPhoto);
  bot.catch(() => { if (!controller.signal.aborted) logger.error('Telegram bot so‘rovni bajara olmadi.'); });

  async function poll() {
    let offset = 0;
    while (!controller.signal.aborted) {
      try {
        bot.botInfo ??= await call('getMe');
        const updates = await call('getUpdates', { timeout: 20, offset, allowed_updates: ['message', 'callback_query'] });
        for (const update of updates) {
          if (controller.signal.aborted) return;
          await bot.handleUpdate(update);
          offset = update.update_id + 1;
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        onDisconnect();
        if ([400, 401, 404, 409].includes(error.status)) {
          logger.error(`Telegram polling to‘xtadi (${error.status}). Token yoki boshqa polling instance holatini tekshiring.`);
          return;
        }
        logger.error('Telegram API bilan aloqa uzildi. Bot qayta urinadi.');
        await delay(Math.min(3600, Math.max(5, Number(error.retryAfter) || 5)) * 1000, undefined, { signal: controller.signal }).catch(() => {});
      }
    }
  }

  const done = poll().finally(() => { running = null; });
  running = {
    done,
    sendDocument,
    sendMessage: (chatId, text) => call('sendMessage', { chat_id: Number(chatId), text }),
    async stop() {
      controller.abort();
      await done;
    },
  };
  return running;
}
