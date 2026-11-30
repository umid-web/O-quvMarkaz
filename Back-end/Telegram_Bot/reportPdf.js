import { randomBytes } from 'node:crypto';
import { accountProfile, roleFor, teacherGroupCodes } from '../permissions.js';
import { tashkentDate } from '../../Front-end/src/admin/utils/format.js';
import { linkedAccount } from './binding.js';

const lifetime = 60 * 60_000;
const limit = 250;
const printable = (text) => text.replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').trim();

export function pdfReportData(text, entities = [], date = new Date()) {
  const titleEnd = text.indexOf('\n');
  const title = printable(titleEnd < 0 ? text : text.slice(0, titleEnd)) || 'Telegram hisoboti';
  const tables = [];
  const notes = [];
  let cursor = titleEnd < 0 ? text.length : titleEnd;
  for (const entity of entities.filter(({ type }) => type === 'pre')) {
    const context = printable(text.slice(cursor, entity.offset));
    const lines = text.slice(entity.offset, entity.offset + entity.length).split('\n');
    const widths = lines[0].slice(1, -1).split('┬').map((part) => part.length);
    const rows = lines.filter((line) => line.startsWith('│')).map((line) => {
      const chars = [...line];
      let start = 1;
      return widths.map((width) => {
        const value = chars.slice(start, start + width).join('').trim();
        start += width + 1;
        return value;
      });
    });
    const [columns, ...body] = rows;
    if (context) notes.push(...context.split('\n').filter(Boolean));
    if (columns && body.length) tables.push({ title: tables.length ? `Jadval ${tables.length + 1}` : 'Natijalar',
      columns, rows: body, formats: {}, sums: [] });
    cursor = entity.offset + entity.length;
  }
  notes.push(...printable(text.slice(cursor)).split('\n').filter(Boolean));
  return { title, subtitle: `Telegram · ${tashkentDate(date)}`, tables, notes, metrics: [] };
}

function accessSignature(account) {
  const profile = accountProfile(account);
  return JSON.stringify([account.id, account.role_id, [...roleFor(account).permissions].sort(),
    profile?.teacherId, profile?.teacherType, account.role_id === 'teacher' ? [...teacherGroupCodes(account)].sort() : null]);
}

export function reportDownloads(bot, call, sendDocument) {
  const reports = new Map();
  const answer = (ctx, text) => call('answerCallbackQuery', { callback_query_id: ctx.callbackQuery.id, ...(text ? { text } : {}) });
  bot.action(/^report_pdf:([\w-]{16})$/, async (ctx) => {
    const report = reports.get(ctx.match[1]);
    const account = linkedAccount(String(ctx.from.id));
    if (!report || report.chatId !== ctx.chat.id || report.expires <= Date.now() || !account
        || report.access !== accessSignature(account)) {
      return answer(ctx, 'Hisobotni qayta oching va PDF tugmasini bosing.');
    }
    if (report.sending) return answer(ctx, 'PDF tayyorlanmoqda.');
    report.sending = true;
    try {
      await answer(ctx);
      const { createAnalyticsPdf } = await import('../analytics/export.js');
      const current = linkedAccount(String(ctx.from.id));
      if (!current || report.access !== accessSignature(current)) {
        return call('sendMessage', { chat_id: ctx.chat.id, text: 'Hisobotni qayta oching va PDF tugmasini bosing.' });
      }
      const buffer = createAnalyticsPdf(report.data);
      await sendDocument(ctx.chat.id, { buffer, filename: 'educontrol-hisobot.pdf', mime: 'application/pdf' });
    } catch {
      await call('sendMessage', { chat_id: ctx.chat.id, text: 'PDF yuborilmadi. Tugmani qayta bosing.' });
    } finally {
      report.sending = false;
    }
  });
  return async (ctx, text, extra = {}) => {
    const account = linkedAccount(String(ctx.from.id));
    const chatId = ctx.chat.id;
    if (!account) return call('sendMessage', { chat_id: chatId, text, ...extra });
    const now = Date.now();
    for (const [key, report] of reports) if (report.expires <= now) reports.delete(key);
    if (reports.size >= limit) reports.delete(reports.keys().next().value);
    const key = randomBytes(12).toString('base64url');
    reports.set(key, { chatId, access: accessSignature(account), expires: now + lifetime, data: pdfReportData(text, extra.entities) });
    const inline = { inline_keyboard: [[{ text: '📄 PDF yuklab olish', callback_data: `report_pdf:${key}` }]] };
    if (!extra.reply_markup) return call('sendMessage', { chat_id: chatId, text, ...extra, reply_markup: inline });
    const message = await call('sendMessage', { chat_id: chatId, text, ...extra });
    if (message?.message_id) {
      await call('sendMessage', { chat_id: chatId, text: 'PDF hisobot', reply_markup: inline,
        reply_parameters: { message_id: message.message_id, allow_sending_without_reply: true } });
    }
    return message;
  };
}
