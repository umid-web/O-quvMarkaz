import { writeAudit } from '../audit.js';
import { fail, json, readBody } from '../http.js';
import { requireAuth } from '../security.js';
import { linkedTelegramId } from '../Telegram_Bot/binding.js';
import { telegramConfig } from '../Telegram_Bot/config.js';
import { buildAnalytics } from './service.js';

export async function handleAnalytics(req, res, url, account, sendDocument) {
  const analysis = /^\/api\/analytics\/([a-z]+)$/.exec(url.pathname);
  const report = /^\/api\/reports\/(pdf|excel)$/.exec(url.pathname);
  if (!analysis && !report) return false;
  if (analysis) {
    if (req.method !== 'GET') throw fail(405, 'method_not_allowed', 'Faqat GET so‘roviga ruxsat beriladi.');
    const data = buildAnalytics(account, analysis[1], Object.fromEntries(url.searchParams));
    writeAudit(account, 'reports', 'analytics_view', data.title);
    json(res, 200, { ...data, telegramAvailable: Boolean(telegramConfig().enabled && sendDocument && linkedTelegramId(account)) });
    return true;
  }
  if (req.method !== 'POST') throw fail(405, 'method_not_allowed', 'Faqat POST so‘roviga ruxsat beriladi.');
  const { type = 'overview', destination = 'download', ...input } = await readBody(req);
  if (typeof type !== 'string' || !['download', 'telegram'].includes(destination)) throw fail(400, 'invalid_report', 'Hisobot yoki yuborish turi yaroqsiz.');
  const current = () => {
    req.assertAuthorized();
    return requireAuth(req);
  };
  let telegramId;
  if (destination === 'telegram') {
    if (!telegramConfig().enabled || !sendDocument) throw fail(503, 'telegram_disabled', 'Telegram bot hozir mavjud emas.');
    telegramId = linkedTelegramId(current());
    if (!telegramId) throw fail(409, 'telegram_unlinked', 'Avval Telegram akkauntingizni bog‘lang.');
  }
  const { prepareExport } = await import('./export.js');
  const file = await prepareExport(current, type, report[1], input);
  if (destination === 'telegram') {
    if (linkedTelegramId(current()) !== telegramId) throw fail(409, 'telegram_unlinked', 'Telegram bog‘lanishi o‘zgardi.');
    try { await sendDocument(telegramId, file); }
    catch { throw fail(502, 'telegram_failed', 'Telegramga yuborib bo‘lmadi. Faylni yuklab olishingiz mumkin.'); }
    writeAudit(account, 'reports', 'export_telegram', 'Hisobot Telegramga yuborildi', type);
    json(res, 200, { ok: true });
  } else {
    writeAudit(account, 'reports', 'export_download', 'Hisobot yuklab olindi', type);
    res.writeHead(200, { 'Content-Type': file.mime, 'Content-Length': file.buffer.length,
      'Content-Disposition': `attachment; filename="${file.filename}"`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(file.buffer);
  }
  return true;
}
