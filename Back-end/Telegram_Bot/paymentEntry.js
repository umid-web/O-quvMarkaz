import { randomUUID } from 'node:crypto';
import { db } from '../database.js';
import { writeAudit } from '../audit.js';
import { readStoredData, writeStoredData } from '../dataStore.js';
import { fail } from '../http.js';
import { can, scopedState, teacherGroupCodes } from '../permissions.js';
import { validateCollection } from '../validation.js';
import { formatSom, tashkentDate } from '../../Front-end/src/admin/utils/format.js';
import { menuKeyboard } from './presentation.js';

export const paymentButton = '💳 To‘lov qabul qilish';
export const canEnterPayment = (account) => can(account, 'payments', 'create') && can(account, 'students', 'view');
const studentsKey = 'edu-students-v1';
const paymentsKey = 'edu-payments-v1';
const back = '⬅️ Asosiy menyu';
const cancel = 'To‘lovni bekor qilish';
const methods = new Map([['naqd', 'Naqd'], ['click', 'Click']]);
const methodButtons = [...methods.values()].map((method) => `Usul · ${method}`);
const pageSize = 12;
const studentName = ({ lastName, firstName }) => [lastName, firstName].filter(Boolean).join(' ');
const currentDebt = (student) => Math.max(0, Number(student.debt) || 0);
const normalize = (text) => text.trim().replace(/\s+/g, ' ').toLocaleLowerCase('uz');
const instructions = 'Summani, to‘lov usulini va o‘quvchi ID yoki ism-familiyasini yozing. Masalan, /pay 250000 Naqd S-101. Usullar — Naqd yoki Click.';

function visibleStudents(account, students) {
  if (account.role_id !== 'teacher') return scopedState(account, studentsKey, students);
  const assigned = teacherGroupCodes(account);
  return students.filter((student) => assigned.has(student.group));
}

function listChoices(items, page, label) {
  const totalPages = Math.max(1, Math.ceil(items.length / pageSize));
  const current = Math.min(Math.max(page, 1), totalPages);
  const offset = (current - 1) * pageSize;
  const choices = new Map(items.slice(offset, offset + pageSize).map((item, index) => [label(item, offset + index + 1), item]));
  const pages = [
    ...(current > 1 ? [`To‘lov · ${current - 1}-sahifa`] : []),
    ...(current < totalPages ? [`To‘lov · ${current + 1}-sahifa`] : []),
  ];
  return { choices, buttons: [...choices.keys(), ...pages], summary: totalPages > 1 ? ` (${current}/${totalPages})` : '' };
}

function savePayment(account, draft) {
  readStoredData(studentsKey);
  readStoredData(paymentsKey);
  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const students = readStoredData(studentsKey);
    const payments = readStoredData(paymentsKey);
    const student = visibleStudents(account, students.value).find(({ id }) => id === draft.studentId);
    if (!student || studentName(student) !== draft.name || student.group !== draft.group) {
      throw fail(409, 'student_changed', 'O‘quvchi ma’lumotlari o‘zgardi. To‘lovni qaytadan kiriting.');
    }
    const debt = currentDebt(student);
    const debtApplied = Math.min(debt, draft.amount);
    const date = tashkentDate();
    const payment = {
      id: `PAY-${draft.token}`, studentId: student.id, name: studentName(student).slice(0, 300),
      group: student.group || '', course: student.course || '', amount: draft.amount,
      debtApplied, method: draft.method, date, period: date.slice(0, 7),
    };
    validateCollection(paymentsKey, [payment]);
    writeStoredData(paymentsKey, [payment, ...payments.value], payments.version + 1, account.id, { capture: true });
    if (debtApplied > 0) {
      const updated = students.value.map((item) => item.id === student.id ? { ...item, debt: debt - debtApplied } : item);
      writeStoredData(studentsKey, updated, students.version + 1, account.id, { capture: true });
    }
    writeAudit(account, 'payments', 'create', 'Telegram orqali to‘lov qabul qilindi', payment.id);
    db.exec('COMMIT');
    committed = true;
    return payment;
  } finally {
    if (!committed) db.exec('ROLLBACK');
  }
}

export function createPaymentEntry() {
  const drafts = new Map();
  const keyboards = new Map();
  function inlineKeyboard(telegramId, accountId, keyboard) {
    const labels = keyboard?.reply_markup.keyboard.flat() ?? [];
    keyboards.delete(telegramId);
    if (!labels.length) return { inline_keyboard: [] };
    const now = Date.now();
    for (const [id, entry] of keyboards) if (entry.expiresAt <= now) keyboards.delete(id);
    const key = randomUUID();
    keyboards.set(telegramId, { key, labels, accountId, expiresAt: now + 5 * 60_000 });
    const buttonText = (label) => label.startsWith('To‘lovni tasdiqlash ') ? '✅ To‘lovni tasdiqlash'
      : label.replace(/^(?:To‘lov guruhi|To‘lov talabasi|Usul) · (?:\d+\. )?/, '');
    return { inline_keyboard: labels.map((label, index) => [{
      text: buttonText(label), callback_data: `pay:${key}:${index}`,
    }]) };
  }

  function takeAction(telegramId, accountId, key, index) {
    const keyboard = keyboards.get(telegramId);
    if (keyboard?.key !== key || keyboard.accountId !== accountId || keyboard.expiresAt <= Date.now()) return null;
    return keyboard.labels[index] ?? null;
  }
  function handle(account, telegramId, text, show) {
    const command = /^\/pay(?:@\w+)?(?:\s+(.+))?$/i.exec(text);
    const confirmation = /^To‘lovni tasdiqlash ([\da-f-]{36})$/.exec(text);
    const page = /^To‘lov · (\d+)-sahifa$/.exec(text);
    const choice = /^(?:To‘lov guruhi|To‘lov talabasi|Usul) · /.test(text);
    const now = Date.now();
    const stored = drafts.get(telegramId);
    const draft = stored?.accountId === account.id && stored.expiresAt > now ? stored : null;
    if (text !== paymentButton && text !== cancel && !command && !confirmation && !page && !choice && draft?.step !== 'amount') return null;
    if (!canEnterPayment(account)) {
      drafts.delete(telegramId);
      return show('To‘lov kiritish huquqi yo‘q.');
    }
    if (text === cancel) {
      drafts.delete(telegramId);
      return show('To‘lov kiritish bekor qilindi.', menuKeyboard([], 'Asosiy menyuga qaytish', back));
    }
    if (confirmation) {
      if (draft?.token !== confirmation[1]) {
        return show('Tasdiqlash kodi eskirgan yoki to‘lov allaqachon saqlangan. Yangi to‘lov uchun /pay yozing.');
      }
      const payment = savePayment(account, draft);
      drafts.delete(telegramId);
      return show(`To‘lov saqlandi.\n${payment.name} · ${formatSom(payment.amount)} · ${payment.method}\nGuruh: ${payment.group || 'Biriktirilmagan'}\nQarzdan yechildi: ${formatSom(payment.debtApplied)}\nKvitansiya raqami: ${payment.id}`,
        menuKeyboard([paymentButton], 'Keyingi amalni tanlang', back));
    }

    if (text === paymentButton || command && !command[1]) return showGroups(1);
    if (page && draft?.step === 'groups') return showGroups(Number(page[1]));
    if (page && draft?.step === 'students') return showStudents(draft.group, Number(page[1]));
    if (draft?.step === 'groups' && draft.choices.has(text)) return showStudents(draft.choices.get(text), 1);
    if (draft?.step === 'students' && draft.choices.has(text)) {
      const selected = draft.choices.get(text);
      const student = getStudents().find((item) => item.id === selected.id && (item.group || '') === draft.group);
      if (!student || studentName(student) !== studentName(selected)) {
        return show('Talaba ma’lumotlari o‘zgardi. Guruhdan qayta tanlang.', menuKeyboard([paymentButton], 'Guruhlarni ochish', back));
      }
      saveDraft({ step: 'amount', student });
      return show(`${studentName(student)} (${student.id})\nTo‘lanishi kerak: ${formatSom(currentDebt(student))}\n\nTo‘lov summasini so‘mda yozing.`,
        menuKeyboard([cancel], 'Summani yozing', back));
    }
    if (draft?.step === 'method' && methodButtons.includes(text)) {
      return preview(draft.student, draft.amount, text.slice('Usul · '.length));
    }
    if (choice || page) return show('Tanlov eskirgan. To‘lov bo‘limini qayta oching.', menuKeyboard([paymentButton], 'Guruhlarni ochish', back));
    if (!command && draft?.step === 'amount') {
      const amount = Number(text);
      if (!/^\d+$/.test(text) || !Number.isSafeInteger(amount) || amount <= 0) {
        return show('Summani musbat butun son bilan yozing. Masalan, 250000.', menuKeyboard([cancel], 'Summani yozing', back));
      }
      saveDraft({ step: 'method', student: draft.student, amount });
      return show(`${formatSom(amount)} uchun to‘lov usulini tanlang.`, menuKeyboard([...methodButtons, cancel], 'Usulni tanlang', back));
    }

    drafts.delete(telegramId);
    const [, rawAmount, rawMethod, query] = /^(\d+)\s+(\S+)\s+(.+)$/.exec(command[1]) ?? [];
    const amount = Number(rawAmount);
    const method = methods.get(rawMethod?.toLowerCase());
    if (!Number.isSafeInteger(amount) || amount <= 0 || !method || !query?.trim() || query.length > 180) return show(instructions);
    const students = getStudents();
    const search = normalize(query);
    const exactId = students.find(({ id }) => normalize(String(id)) === search);
    const matches = exactId ? [exactId] : students.filter((student) =>
      [studentName(student), `${student.firstName || ''} ${student.lastName || ''}`].some((name) => normalize(name).includes(search)));
    if (!matches.length) return show('O‘quvchi topilmadi. Ism yoki ID ni tekshirib, /pay buyrug‘ini qayta yuboring.');
    if (matches.length > 1) {
      const choices = matches.slice(0, 8).map((student) => `${student.id} · ${studentName(student).slice(0, 100)} · ${(student.group || '—').slice(0, 60)}`);
      return show(`Bir nechta o‘quvchi topildi. /pay buyrug‘ida kerakli ID ni yozing.\n\n${choices.join('\n')}`);
    }
    return preview(matches[0], amount, method);

    function getStudents() {
      return visibleStudents(account, readStoredData(studentsKey).value);
    }

    function saveDraft(data) {
      for (const [id, pending] of drafts) if (pending.expiresAt <= now) drafts.delete(id);
      drafts.set(telegramId, { ...data, accountId: account.id, expiresAt: now + 5 * 60_000 });
    }

    function showGroups(number) {
      const groups = [...new Set(getStudents().map(({ group }) => group || ''))].sort((a, b) => a.localeCompare(b, 'uz', { numeric: true }));
      const { choices, buttons, summary } = listChoices(groups, number,
        (group, index) => `To‘lov guruhi · ${index}. ${(group || 'Guruhsiz talabalar').slice(0, 80)}`);
      saveDraft({ step: 'groups', choices });
      return show(groups.length ? `Guruhni tanlang${summary}.` : 'To‘lov kiritish uchun talaba topilmadi.',
        menuKeyboard(buttons, 'Guruhni tanlang', back));
    }

    function showStudents(group, number) {
      const students = getStudents().filter((student) => (student.group || '') === group)
        .sort((a, b) => studentName(a).localeCompare(studentName(b), 'uz') || String(a.id).localeCompare(String(b.id)));
      const { choices, buttons, summary } = listChoices(students, number,
        (student, index) => `To‘lov talabasi · ${index}. ${studentName(student).slice(0, 64)} (${student.id})`);
      saveDraft({ step: 'students', group, choices });
      const heading = group || 'Guruhsiz talabalar';
      return show(students.length ? `${heading} · Talabani tanlang${summary}.` : `${heading} · Talaba topilmadi.`,
        menuKeyboard([...buttons, paymentButton], 'Talabani tanlang', back));
    }

    function preview(student, amount, method) {
      const token = randomUUID();
      const name = studentName(student);
      saveDraft({ token, studentId: student.id, name, group: student.group, amount, method });
      return show(`O‘quvchi: ${name} (${student.id})\nGuruh: ${student.group || '—'}\nSumma: ${formatSom(amount)}\nUsul: ${method}\n\nTasdiqlash uchun 5 daqiqa beriladi.`,
        menuKeyboard([`To‘lovni tasdiqlash ${token}`, cancel], 'To‘lovni tasdiqlang', back));
    }
  }
  return {
    handle, inlineKeyboard, takeAction,
    clear(telegramId) {
      drafts.delete(telegramId);
      keyboards.delete(telegramId);
    },
  };
}
