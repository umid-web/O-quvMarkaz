import { Markup } from 'telegraf';
import { accountProfile, can, roleFor } from '../permissions.js';
import { codePattern, linkedAccount, redeemBindingCode } from './binding.js';
import { canReadFinance, financeData, financeListTable, financeSummaryTable, formatFinance, historyPeriodOptions, parseFinanceDateInput } from './finance.js';
import { financeMenu, financeSelection } from './financeMenu.js';
import { canSearch, parseSearch, paymentPeriods, paymentRange, searchAllTables, searchButtonKind,
  searchHelp, searchLabels, searchPage, searchTitle, studentGroups } from './search.js';
import { answerAI, assistantQuestion, assistantQuestionLabels, assistantTools, localQuestion, runAssistantTool } from './assistant.js';
import { alertSettings } from './notifications/recipients.js';
import { handleAnalyticsCommand } from './analytics.js';
import { reportDownloads } from './reportPdf.js';
import { appendMessageBlock, menuKeyboard, titledMessage } from './presentation.js';
import { canViewSchedule, scheduleButton, scheduleDays, schedulePage, scheduleSelection } from './schedule.js';
import { canEnterPayment, createPaymentEntry, paymentButton } from './paymentEntry.js';
import { canViewStaff, installStaffAccounts, staffButton } from './staffAccounts.js';

const welcome = 'Botdan foydalanish uchun rasmiy EduControl Pro xodim akkaunti kerak.\n\n1. EduControl Pro tizimiga kiring.\n2. Sozlamalar → Telegram bot bo‘limidan bir martalik kod oling.\n3. Kodni shu shaxsiy chatga yuboring.';
const help = '/start — akkaunt holatini tekshirish\n/menu — joriy menyuni ochish\n/help — yordam\n/alerts — Telegram bildirishnomalarini sozlash\nBog‘lanishni EduControl Pro tizimidagi Sozlamalar → Telegram bot bo‘limidan uzish mumkin.';
const helpButton = '❓ Yordam';
const helpAccountButton = '👤 Akkaunt holati';
const helpAlertsButton = '🔔 Bildirishnoma yordami';
const helpCommandsButton = '⌨️ Bot buyruqlari';
const linkedStatus = '✅ Telegram EduControl Pro akkauntingizga bog‘langan.\n\nBog‘lanishni boshqarish uchun EduControl Pro → Sozlamalar → Telegram bot bo‘limini oching.';
const settingsButton = '⚙️ Sozlamalar';
const alertsButton = '🔔 Bildirishnomalar';
const accountButton = '🔗 Akkaunt bog‘lanishi';
const photoButton = '🖼 Bot profil rasmi';
const canChangePhoto = (account) => ['admin', 'owner'].includes(account?.role_id);
const canOpenSettings = (account) => canChangePhoto(account) || roleFor(account).permissions.includes('settings.view');
const photoCommand = /^\/botphoto(?:@\w+)?$/i;
const photoPermissionMessage = 'Bot profil rasmini faqat Admin yoki Super admin o‘zgartira oladi.';

function linkedIdentity(account) {
  const profile = accountProfile(account);
  const name = [profile?.lastName, profile?.firstName].filter(Boolean).join(' ') || account.username;
  const role = roleFor(account);
  return `👤 ${name}\nLogin: ${account.username}\nRol: ${role.name || role.id}`;
}

export function installTelegramHandlers(bot, call, signal, sendDocument, setBotPhoto) {
  const pendingPhotos = new Map();
  const pendingFinanceDates = new Map();
  const paymentEntry = createPaymentEntry();
  const reply = (ctx, text, extra) => call('sendMessage', { chat_id: ctx.chat.id, text, ...extra });
  const panel = (ctx, title, body, extra, styling) => {
    const { text, entities } = titledMessage(title, body, styling);
    return reply(ctx, text, { entities, ...extra });
  };
  const paymentPanel = (ctx, account, body, keyboard) => {
    const message = titledMessage(paymentButton, body);
    const reply_markup = paymentEntry.inlineKeyboard(String(ctx.from.id), account.id, keyboard);
    if (ctx.callbackQuery) {
      return call('editMessageText', {
        chat_id: ctx.chat.id, message_id: ctx.callbackQuery.message.message_id, ...message, reply_markup,
      });
    }
    return reply(ctx, message.text, { entities: message.entities, reply_markup });
  };
  function tablePanel(ctx, title, result, { subtitle, pageLabel, back } = {}) {
    const message = titledMessage(title, subtitle ? `${subtitle}\n\n${result.text}` : result.text);
    appendMessageBlock(message, result.table, 'pre');
    if (result.total) appendMessageBlock(message, `💰 Jami qarz — ${result.total}`, 'bold');
    const keyboard = menuKeyboard(pageLabel ? result.pages.map(pageLabel) : [], 'Bo‘limni tanlang', back ?? '🔎 Smart Search');
    return sendReport(ctx, message.text, { entities: message.entities, ...keyboard });
  }
  function assistantMessage(title, result, note) {
    const message = titledMessage(title, result.report ? result.report.text : result.text);
    appendMessageBlock(message, result.report?.table, 'pre');
    appendMessageBlock(message, note);
    return message;
  }
  function replyAssistant(ctx, message) {
    return sendReport(ctx, message.text, { entities: message.entities });
  }
  bot.use(async (ctx, next) => {
    if (ctx.chat?.type === 'private' && ctx.from?.id === ctx.chat.id) await next();
  });
  const sendReport = sendDocument ? reportDownloads(bot, call, sendDocument) : reply;
  const staffAccounts = installStaffAccounts(bot, call, menu);
  function menu(ctx) {
    pendingPhotos.delete(String(ctx.from.id));
    paymentEntry.clear(String(ctx.from.id));
    const account = linkedAccount(String(ctx.from.id));
    if (!account) return panel(ctx, 'EduControl AI · Akkauntni bog‘lash', welcome, Markup.removeKeyboard());
    const labels = [
      ...(canReadFinance(account) ? ['💰 Moliya'] : []),
      ...(canViewSchedule(account) ? [scheduleButton] : []),
      ...(canEnterPayment(account) ? [paymentButton] : []),
      ...(canViewStaff(account) ? [staffButton] : []),
      ...(searchLabels(account).length ? ['🔎 Smart Search'] : []),
      ...(assistantTools(account).length ? ['🤖 AI Assistant'] : []),
      ...(canOpenSettings(account) ? [settingsButton] : []),
      helpButton,
    ];
    const keyboard = menuKeyboard(labels, 'Bo‘limni tanlang yoki savol yozing');
    if (canEnterPayment(account)) keyboard.reply_markup.one_time_keyboard = true;
    return panel(ctx, 'EduControl AI menyusi', linkedIdentity(account), keyboard);
  }
  bot.start(menu);
  bot.command('menu', menu);
  function helpMenu(ctx) {
    pendingPhotos.delete(String(ctx.from.id));
    const account = linkedAccount(String(ctx.from.id));
    if (!account) return panel(ctx, 'EduControl AI · Yordam', `${welcome}\n\n${help}`, Markup.removeKeyboard());
    return panel(ctx, helpButton, null, menuKeyboard(
      [helpAccountButton, helpAlertsButton, helpCommandsButton], 'Yordam bo‘limini tanlang', '⬅️ Asosiy menyu'));
  }
  bot.help(helpMenu);
  bot.hears(helpButton, helpMenu);
  bot.action(/^pay:([\da-f-]{36}):(\d+)$/, async (ctx) => {
    const telegramId = String(ctx.from.id);
    const account = linkedAccount(telegramId);
    const answer = (text) => call('answerCallbackQuery', { callback_query_id: ctx.callbackQuery.id, ...(text && { text }) });
    const selection = account && paymentEntry.takeAction(telegramId, account.id, ctx.match[1], Number(ctx.match[2]));
    if (!selection) return answer('To‘lov bo‘limini qayta oching.');
    await answer();
    const current = linkedAccount(telegramId);
    if (current?.id !== account.id || selection === '⬅️ Asosiy menyu') {
      await call('editMessageReplyMarkup', { chat_id: ctx.chat.id, message_id: ctx.callbackQuery.message.message_id, reply_markup: { inline_keyboard: [] } });
      return menu(ctx);
    }
    try {
      return await paymentEntry.handle(current, telegramId, selection, (body, keyboard) => paymentPanel(ctx, current, body, keyboard));
    } catch (error) {
      if (error.code && [400, 403, 404, 409, 413].includes(error.status)) return reply(ctx, error.message);
      throw error;
    }
  });

  bot.on('photo', async (ctx) => {
    const telegramId = String(ctx.from.id);
    const pending = pendingPhotos.get(telegramId);
    pendingPhotos.delete(telegramId);
    if (!pending || !setBotPhoto) return;
    if (pending.expiresAt <= Date.now()) return reply(ctx, 'Vaqt tugadi. Bot profil rasmi tugmasini qayta bosing.');
    const account = linkedAccount(telegramId);
    if (account?.id !== pending.accountId || !canChangePhoto(account)) return reply(ctx, photoPermissionMessage);
    const photo = ctx.message.photo.at(-1);
    if (!photo?.file_id) return reply(ctx, 'Bot profil rasmi tugmasini qayta bosib, rasm yuboring.');
    let changed;
    try {
      changed = await setBotPhoto(photo.file_id, () => {
        const current = linkedAccount(telegramId);
        return current?.id === account.id && canChangePhoto(current);
      });
    } catch {
      return reply(ctx, 'Profil rasmini yangilab bo‘lmadi. Bot profil rasmi tugmasini qayta bosib, rasmni foto sifatida yuboring.');
    }
    return reply(ctx, changed ? '✅ Bot profil rasmi yangilandi.' : photoPermissionMessage);
  });

  bot.on('text', async (ctx) => {
    const text = ctx.message.text.trim();
    const attempt = /^\/link(?:@\w+)?(?:\s|$)/i.test(text) || /^EDU-/i.test(text);
    if (!attempt) {
      try { return await handleRequest(ctx, text); }
      catch (error) {
        if (error.code && [400, 403, 404, 409, 413, 502, 503].includes(error.status)) return reply(ctx, error.message);
        throw error;
      }
    }
    const code = text.replace(/^\/link(?:@\w+)?\s*/i, '');
    let result;
    try {
      result = redeemBindingCode(String(ctx.from.id), codePattern.test(code) ? code : '');
    } finally {
      await call('deleteMessage', { chat_id: ctx.chat.id, message_id: ctx.message.message_id }).catch(() => {});
    }
    if (result === 'linked') return menuAfterLink();
    const message = {
      limited: 'Urinishlar chegarasiga yetdingiz. Keyinroq qayta urinib ko‘ring.',
      conflict: 'Bu bog‘lanishni bajarib bo‘lmadi. Avval mavjud bog‘lanishni Sozlamalar → Telegram bot bo‘limidan uzing.',
      invalid: 'Kod yaroqsiz yoki muddati tugagan. Sozlamalar → Telegram bot bo‘limidan yangi kod oling.',
    }[result];
    return reply(ctx, message);

    async function menuAfterLink() {
      await reply(ctx, 'Telegram akkauntingiz muvaffaqiyatli bog‘landi.');
      return menu(ctx);
    }
  });

  async function handleRequest(ctx, text) {
    const currentAccount = () => linkedAccount(String(ctx.from.id));
    const account = currentAccount();
    if (!account || text === '⬅️ Asosiy menyu') return menu(ctx);
    const telegramId = String(ctx.from.id);
    pendingPhotos.delete(telegramId);
    if ([helpAccountButton, helpAlertsButton, helpCommandsButton].includes(text)) {
      const back = menuKeyboard([], 'Yordamga qaytish', helpButton);
      if (text === helpAccountButton) return panel(ctx, text, `${linkedIdentity(account)}\n\n${linkedStatus}`, back);
      if (text === helpAlertsButton) return panel(ctx, text, alertSettings(account), back);
      const analytics = can(account, 'reports', 'view')
        ? '\n\nHisobotlar\n/staffreport · /teacherreport · /kpireport · /financereport · /export' : '';
      const scheduleHelp = canViewSchedule(account) ? '\n/schedule — dars jadvali' : '';
      const paymentHelp = canEnterPayment(account) ? '\n/pay — to‘lov qabul qilish' : '';
      const staffHelp = canViewStaff(account) ? '\n/staff — xodimlarni boshqarish' : '';
      return panel(ctx, text, help + scheduleHelp + paymentHelp + staffHelp + analytics, back);
    }
    const staffResponse = staffAccounts(ctx, account, text);
    if (staffResponse) return staffResponse;
    const paymentResponse = paymentEntry.handle(account, telegramId, text, (body, keyboard) => paymentPanel(ctx, account, body, keyboard));
    if (paymentResponse) return paymentResponse;
    const dateRequest = pendingFinanceDates.get(telegramId);
    if (dateRequest) {
      pendingFinanceDates.delete(telegramId);
      if (dateRequest.accountId !== account.id) return menu(ctx);
      const range = parseFinanceDateInput(text, dateRequest.range);
      if (!range) return panel(ctx, 'To\u2018lovlar tarixi', dateRequest.range
        ? 'Oraliqni YYYY-MM-DD \u2013 YYYY-MM-DD ko\u2018rinishida kiriting. Masalan, 2026-11-01 \u2013 2026-11-28.'
        : 'Sanani YYYY-MM-DD yoki DD.MM.YYYY ko\u2018rinishida kiriting. Masalan, 2026-11-28.',
      menuKeyboard(['Tarix \u00b7 Bugun', 'Tarix \u00b7 Oxirgi 7 kun', 'Tarix \u00b7 Shu oy', 'Tarix \u00b7 Sana kiritish', 'Tarix \u00b7 Sana oralig\u2018i'], 'Davrni tanlang', '\ud83d\udcb0 Moliya'));
      return tablePanel(ctx, '\ud83d\udcca To\u2018lovlar tarixi', financeListTable('history', financeData(account, 'history', range)), { back: '\ud83d\udcb0 Moliya' });
    }
    if (text === 'Tarix \u00b7 Sana kiritish' || text === 'Tarix \u00b7 Sana oralig\u2018i') {
      const isRange = text.endsWith('oralig\u2018i');
      pendingFinanceDates.set(telegramId, { accountId: account.id, range: isRange });
      return panel(ctx, 'To\u2018lovlar tarixi', isRange
        ? 'Boshlanish va tugash sanalarini YYYY-MM-DD \u2013 YYYY-MM-DD ko\u2018rinishida yozing.'
        : 'Sanani YYYY-MM-DD yoki DD.MM.YYYY ko\u2018rinishida yozing.');
    }
    const historyPeriods = historyPeriodOptions();
    if (text === 'Tarix \u00b7 Oy tanlash' || text === 'Tarix \u00b7 Hafta tanlash') {
      const choices = text.endsWith('Oy tanlash') ? historyPeriods.months : historyPeriods.weeks;
      return panel(ctx, '\ud83d\udcca To\u2018lovlar tarixi', 'Kerakli davrni tanlang.',
        menuKeyboard(choices.map(({ label }) => label), 'Oy yoki haftani tanlang', 'To\u2018lovlar tarixi'));
    }
    const selectedHistoryPeriod = [...historyPeriods.months, ...historyPeriods.weeks].find(({ label }) => label === text);
    if (selectedHistoryPeriod) return tablePanel(ctx, '\ud83d\udcca To\u2018lovlar tarixi',
      financeListTable('history', financeData(account, 'history', selectedHistoryPeriod.range)), { back: 'To\u2018lovlar tarixi' });
    const requestedSchedule = scheduleSelection(text);
    if (requestedSchedule) {
      if (!canViewSchedule(account)) return reply(ctx, 'Dars jadvalini ko‘rish huquqi yo‘q.');
      const { text: body, navigation } = schedulePage(account, requestedSchedule);
      return panel(ctx, scheduleButton, body, menuKeyboard(
        ['Jadval · Bugun', ...scheduleDays.map((day) => `Jadval · ${day}`), ...navigation], 'Dars kunini tanlang', '⬅️ Asosiy menyu'));
    }
    if ([settingsButton, alertsButton, accountButton].includes(text)) {
      if (!canOpenSettings(account)) return menu(ctx);
      if (text === alertsButton) return panel(ctx, alertsButton, alertSettings(account),
        menuKeyboard([], 'Sozlamalarga qaytish', settingsButton));
      if (text === accountButton) return panel(ctx, accountButton,
        `${linkedIdentity(account)}\n\n${linkedStatus}`,
        menuKeyboard([], 'Sozlamalarga qaytish', settingsButton));
      const labels = [alertsButton, accountButton];
      if (setBotPhoto && canChangePhoto(account)) labels.push(photoButton);
      return panel(ctx, settingsButton, 'Qaysi sozlamani boshqarmoqchisiz?',
        menuKeyboard(labels, 'Sozlamani tanlang', '⬅️ Asosiy menyu'));
    }
    if (text === photoButton || photoCommand.test(text)) {
      if (!setBotPhoto || !canChangePhoto(account)) return reply(ctx, photoPermissionMessage);
      const now = Date.now();
      for (const [id, pending] of pendingPhotos) {
        if (pending.expiresAt <= now) pendingPhotos.delete(id);
      }
      await panel(ctx, photoButton, '5 daqiqa ichida yangi rasmni foto sifatida yuboring. U bot profilida barcha foydalanuvchilarga ko‘rinadi.',
        menuKeyboard([], 'Rasm yuboring', settingsButton));
      pendingPhotos.set(telegramId, { accountId: account.id, expiresAt: now + 5 * 60_000 });
      return;
    }
    if (await handleAnalyticsCommand(text, currentAccount, (message, extra) => (extra?.entities ? sendReport : reply)(ctx, message, extra),
      sendDocument && ((file) => sendDocument(ctx.chat.id, file)))) return;
    const alerts = /^\/alerts(?:@\w+)?(?:\s+(.+))?$/.exec(text);
    if (alerts) return reply(ctx, alertSettings(account, alerts[1]));
    const selection = financeSelection(text);
    const financeCommand = /^\/finance(?:@\w+)?(?:\s|$)/.test(text);
    if (text === '💰 Moliya' || selection?.action === 'expenseMenu' || financeCommand && !selection) {
      if (!canReadFinance(account) || selection?.action === 'expenseMenu' && !can(account, 'expenses', 'view')) {
        return reply(ctx, 'Bu moliyaviy bo‘limni ko‘rish huquqi yo‘q.');
      }
      const expenses = selection?.action === 'expenseMenu';
      const instructions = financeCommand && !/^\/finance(?:@\w+)?$/.test(text)
        ? 'Amal yoki davr yaroqsiz.' : null;
      return panel(ctx, expenses ? '💸 Xarajatlar' : '💰 Moliya', instructions, financeMenu(account, expenses));
    }
    if (selection) {
      const { action, period } = selection;
      if (action === 'historyMenu') return panel(ctx, '\ud83d\udcca To\u2018lovlar tarixi', 'Kerakli kun yoki davrni tanlang.',
        menuKeyboard(['Tarix \u00b7 Bugun', 'Tarix \u00b7 Oxirgi 7 kun', 'Tarix \u00b7 Shu oy', 'Tarix \u00b7 Hafta tanlash', 'Tarix \u00b7 Oy tanlash', 'Tarix \u00b7 Sana kiritish', 'Tarix \u00b7 Sana oralig\u2018i'], 'Davrni tanlang', '\ud83d\udcb0 Moliya'));
      const data = financeData(account, action, period);
      if (action === 'debt') {
        const { text: heading, table } = financeSummaryTable(action, data);
        const message = titledMessage('📊 Qarzdorlik holati', `${heading} holatiga`);
        appendMessageBlock(message, table, 'pre');
        const keyboard = menuKeyboard(['Qarzdorlar ro‘yxati'], 'Bo‘limni tanlang', '💰 Moliya');
        return sendReport(ctx, message.text, { entities: message.entities, ...keyboard });
      }
      if (data.list) {
        const title = { history: 'To‘lovlar tarixi', course: 'Kurslar bo‘yicha tushum', group: 'Guruhlar bo‘yicha tushum' }[action];
        return tablePanel(ctx, `📊 ${title}`, financeListTable(action, data), { back: '💰 Moliya' });
      }
      const message = titledMessage(action === 'net' ? '📊 Markazning sof foydasi' : '📊 Moliyaviy hisobot',
        formatFinance(action, data), { emphasizeTotals: true });
      return sendReport(ctx, message.text, { entities: message.entities });
    }
    if (text === '🔎 Smart Search' || /^\/search(?:@\w+)?$/.test(text)) {
      const labels = searchLabels(account);
      if (!labels.length) return panel(ctx, '🔎 Smart Search', 'Qidiruv huquqi yo‘q.');
      return panel(ctx, '🔎 Smart Search', searchHelp, menuKeyboard(labels, 'Bo‘limni tanlang yoki /search yozing', '⬅️ Asosiy menyu'));
    }
    const searchKind = text === 'Qarzdorlar ro‘yxati' ? 'debts' : searchButtonKind(text);
    if (searchKind === 'debts' && canSearch(account, 'debts')) {
      const labels = ['Barcha guruhlar', ...studentGroups(account).map((group) => `Qarzdorlik: ${group}`)];
      return panel(ctx, '⚠️ Qarzdorlik', 'Kerakli guruhni tanlang yoki barcha qarzdorlarni oching.',
        menuKeyboard(labels, 'Guruhni tanlang', '🔎 Smart Search'));
    }
    const debtSelection = /^(Barcha guruhlar|Qarzdorlik: (.+?))(?: · (\d+)-sahifa)?$/.exec(text);
    if (debtSelection) {
      const [, label, group, page = '1'] = debtSelection;
      const result = searchPage(account, { kind: 'debts', group }, Number(page));
      return tablePanel(ctx, '⚠️ Qarzdor o‘quvchilar', result, {
        subtitle: group ?? 'Barcha guruhlar', pageLabel: (number) => `${label} · ${number}-sahifa`, back: 'Qarzdorlik',
      });
    }
    if (searchKind === 'students') {
      const groups = studentGroups(account);
      return panel(ctx, '👥 O‘quvchilar', groups.length ? 'Kerakli guruhni tanlang.' : 'Guruh topilmadi.',
        menuKeyboard(groups.map((group) => `Guruh: ${group}`), 'Guruhni tanlang', '🔎 Smart Search'));
    }
    if (searchKind === 'payments' && canSearch(account, 'payments')) {
      return panel(ctx, '💳 To‘lovlar', 'Davrni tanlang yoki sanani yozing.',
        menuKeyboard([...Object.keys(paymentPeriods), 'Sana kiritish', 'Sana oralig‘i'], 'Davrni tanlang yoki sanani yozing', '🔎 Smart Search'));
    }
    if (canSearch(account, 'payments') && (text === 'Sana kiritish' || text === 'Sana oralig‘i')) {
      return panel(ctx, '💳 To‘lovlar', text === 'Sana kiritish'
        ? 'Sanani yozing. Masalan, 2026-11-28 yoki 28.11.2026.'
        : 'Boshlanish va tugash sanalarini yozing. Masalan, 2026-11-01 — 2026-11-28.');
    }
    const group = /^Guruh: (.+?)(?: · (\d+)-sahifa)?$/.exec(text);
    if (group) {
      const [, code, page = '1'] = group;
      const result = searchPage(account, { kind: 'students', group: code }, Number(page));
      return tablePanel(ctx, `👥 ${code} · O‘quvchilar`, result,
        { pageLabel: (number) => `Guruh: ${code} · ${number}-sahifa`, back: 'O‘quvchilar' });
    }
    const paymentPage = /^To‘lovlar: (.+) · (\d+)-sahifa$/.exec(text);
    if (canSearch(account, 'payments')) {
      const range = paymentRange(paymentPage?.[1] ?? text);
      if (range) {
        const dates = range.from === range.to ? range.from : `${range.from} — ${range.to}`;
        const result = searchPage(account, { kind: 'payments', range }, Number(paymentPage?.[2] ?? 1));
        return tablePanel(ctx, '💳 To‘lovlar', result, { subtitle: `📅 ${dates}`,
          pageLabel: (number) => `To‘lovlar: ${dates} · ${number}-sahifa`, back: 'To‘lovlar' });
      }
    }
    const categoryPage = /^(.+) · (\d+)-sahifa$/.exec(text);
    const category = searchKind ?? searchButtonKind(categoryPage?.[1]);
    if (category) {
      const title = searchTitle(category);
      return tablePanel(ctx, title, searchPage(account, { kind: category }, Number(categoryPage?.[2] ?? 1)),
        { pageLabel: (number) => `${title} · ${number}-sahifa` });
    }
    if (text === '🤖 AI Assistant' || /^\/ask(?:@\w+)?$/.test(text)) {
      const labels = assistantQuestionLabels(account);
      if (!labels.length) return reply(ctx, 'AI Assistant orqali ma’lumot olish huquqi yo‘q.');
      return panel(ctx, '🤖 AI Assistant', 'Qaysi ma’lumot kerak? Quyidagi tugmalardan birini bosing.',
        menuKeyboard(labels, 'Savolni tanlang', '⬅️ Asosiy menyu'));
    }
    const quickQuestion = assistantQuestion(text);
    if (quickQuestion) return replyAssistant(ctx, assistantMessage(text, runAssistantTool(account, quickQuestion)));
    const question = /^\/ask(?:@\w+)?\s+(.+)$/s.exec(text);
    if (question) {
      const answer = await answerAI(question[1], currentAccount, {
        signal, formatResult: (result, note) => assistantMessage('🤖 AI Assistant', result, note),
      });
      if (currentAccount()?.id !== account.id) return menu(ctx);
      return typeof answer === 'string' ? reply(ctx, answer) : replyAssistant(ctx, answer);
    }
    const directSearch = /^\/search(?:@\w+)?\s+(.+)$/s.exec(text);
    const local = !directSearch && localQuestion(text);
    if (local) return replyAssistant(ctx, assistantMessage('🤖 AI Assistant', runAssistantTool(account, local)));
    const queryPage = /^Natijalar: (.+) · (\d+)-sahifa$/.exec(text);
    const searchText = queryPage?.[1] ?? text;
    const query = parseSearch(searchText);
    if (query) return tablePanel(ctx, searchTitle(query.kind), searchPage(account, query, Number(queryPage?.[2] ?? 1)),
      { pageLabel: (number) => `Natijalar: ${searchText} · ${number}-sahifa` });
    if (directSearch) {
      const matches = searchAllTables(account, directSearch[1]);
      const message = titledMessage('🔎 Smart Search', matches.length ? null : 'Natija topilmadi.');
      for (const { title, count, table } of matches) {
        appendMessageBlock(message, `${title} · ${count > 2 ? `2/${count}` : count} ta`, 'bold');
        appendMessageBlock(message, table, 'pre');
      }
      return sendReport(ctx, message.text, { entities: message.entities });
    }
    return menu(ctx);
  }
}
