import { can, scopedState } from '../permissions.js';
import { readStoredData } from '../dataStore.js';
import { buildFinanceReport, canReadDebts, canReadPayrollOutflow, debtRecords } from '../reports.js';
import { fail } from '../http.js';
import { tashkentDate } from '../../Front-end/src/admin/utils/format.js';
import { boxedTable } from './presentation.js';

export const periods = ['day', 'week', 'month', 'year', 'last7', 'previousMonth'];
const dateString = (date) => date.toISOString().slice(0, 10);
const calendarDate = (text) => new Date(`${text}T00:00:00Z`);
function shift(text, days) {
  const date = calendarDate(text);
  date.setUTCDate(date.getUTCDate() + days);
  return dateString(date);
}

export function periodRange(period, now = new Date()) {
  const to = tashkentDate(now);
  switch (period) {
    case 'day': return { from: to, to };
    case 'week': return { from: shift(to, -((calendarDate(to).getUTCDay() + 6) % 7)), to };
    case 'month': return { from: `${to.slice(0, 7)}-01`, to };
    case 'year': return { from: `${to.slice(0, 4)}-01-01`, to };
    case 'last7': return { from: shift(to, -6), to };
    case 'previousMonth': {
      const end = shift(`${to.slice(0, 7)}-01`, -1);
      return { from: `${end.slice(0, 7)}-01`, to: end };
    }
    default: throw fail(400, 'invalid_period', 'Hisobot davri yaroqsiz.');
  }
}

export function historyPeriodOptions(now = new Date()) {
  const today = tashkentDate(now);
  const monthStart = calendarDate(`${today.slice(0, 7)}-01`);
  const months = Array.from({ length: 12 }, (_, index) => {
    const start = new Date(monthStart);
    start.setUTCMonth(start.getUTCMonth() - index);
    const from = dateString(start);
    const to = dateString(new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)));
    return { label: `Tarix · Oy · ${from.slice(0, 7)}`, range: { from, to } };
  });
  const weekStart = calendarDate(today);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
  const weeks = Array.from({ length: 8 }, (_, index) => {
    const start = new Date(weekStart);
    start.setUTCDate(start.getUTCDate() - index * 7);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    const from = dateString(start);
    const to = dateString(end);
    return { label: `Tarix · Hafta · ${from} – ${to}`, range: { from, to } };
  });
  return { months, weeks };
}

export function previousRange(current, period) {
  const end = shift(current.from, -1);
  if (['month', 'previousMonth', 'year'].includes(period)) {
    const from = period === 'year' ? `${end.slice(0, 4)}-01-01` : `${end.slice(0, 7)}-01`;
    const days = (calendarDate(current.to) - calendarDate(current.from)) / 86_400_000;
    return { from, to: [shift(from, days), end].sort()[0] };
  }
  const length = period === 'week' || period === 'last7' ? 7 : 1;
  return { from: shift(current.from, -length), to: shift(current.to, -length) };
}

const modules = { students: 'students', groups: 'groups', courses: 'courses', teachers: 'teachers', 'support-teachers': 'support-teachers', users: 'users-roles', payments: 'payments', expenses: 'expenses' };
export function visibleRows(account, key) {
  if (!Object.hasOwn(modules, key) || !can(account, modules[key], 'view')) {
    throw fail(403, 'forbidden', 'Ma’lumotni ko‘rish huquqi yo‘q.');
  }
  const collection = `edu-${key}-v1`;
  return scopedState(account, collection, readStoredData(collection).value ?? []);
}

export const canReadFinance = (account) => can(account, 'reports', 'view')
  && (can(account, 'payments', 'view') || can(account, 'expenses', 'view') || canReadDebts(account));
export const canReadNet = (account) => can(account, 'payments', 'view') && can(account, 'expenses', 'view') && canReadPayrollOutflow(account);

export function sumPaymentsBy(payments, labelFor) {
  const totals = new Map();
  for (const payment of payments) {
    const label = labelFor(payment) || 'Noma’lum';
    totals.set(label, (totals.get(label) ?? 0) + (Number(payment.amount) || 0));
  }
  return [...totals].sort((a, b) => b[1] - a[1]);
}

function normalizeFinanceDate(value) {
  const text = value.trim();
  let match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (match) {
    const [, year, month, day] = match;
    const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
    if (Number.isNaN(date.getTime())) return null;
    return date.toISOString().slice(0, 10) === text ? text : null;
  }
  match = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(text);
  if (!match) return null;
  const [, day, month, year] = match;
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  if (Number.isNaN(date.getTime())) return null;
  const result = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  return date.toISOString().slice(0, 10) === result ? result : null;
}

export function parseFinanceDateInput(text, range = false) {
  if (!range) {
    const date = normalizeFinanceDate(text);
    return date ? { from: date, to: date } : null;
  }
  const parts = text.trim().split(/\s+(?:-|–|—|to)\s+/i);
  if (parts.length !== 2) return null;
  const from = normalizeFinanceDate(parts[0]);
  const to = normalizeFinanceDate(parts[1]);
  return from && to && from <= to ? { from, to } : null;
}
export function financeData(account, action, period = 'month', now = new Date()) {
  if (!canReadFinance(account)) throw fail(403, 'forbidden', 'Moliyaviy hisobotni ko‘rish huquqi yo‘q.');
  const range = typeof period === 'object' && period !== null ? period : periodRange(period, now);
  const fromDate = calendarDate(range.from);
  const toDate = calendarDate(range.to);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(range.from) || !/^\d{4}-\d{2}-\d{2}$/.test(range.to)
    || range.from > range.to || Number.isNaN(fromDate.getTime()) || Number.isNaN(toDate.getTime())
    || fromDate.toISOString().slice(0, 10) !== range.from || toDate.toISOString().slice(0, 10) !== range.to) {
    throw fail(400, 'invalid_period', 'Sana yoki sanalar oraligвЂi yaroqsiz.');
  }
  const report = (interval, includeDebt = false) => buildFinanceReport(account, interval, { now, includeDebt }).finance;
  if (action === 'debt') {
    const totals = debtRecords(account, now).reduce((total, row) => ({
      debt: total.debt + row.debt,
      credit: total.credit + row.credit,
    }), { debt: 0, credit: 0 });
    return { ...totals, asOf: tashkentDate(now) };
  }
  if (['course', 'group', 'history'].includes(action)) {
    const list = visibleRows(account, 'payments').filter(({ date }) => typeof date === 'string'
      && date.slice(0, 10) >= range.from && date.slice(0, 10) <= range.to);
    const students = can(account, 'students', 'view') ? visibleRows(account, 'students') : [];
    const byId = new Map(students.map((student) => [student.id, student]));
    if (action === 'history') return { range, list: list.sort((a, b) => b.date.localeCompare(a.date)).map((payment) => {
      const student = byId.get(payment.studentId);
      return { ...payment, studentName: shortField([student?.firstName, student?.lastName].filter(Boolean).join(' ') || payment.name) };
    }) };
    return { range, list: sumPaymentsBy(list, (payment) => payment[action] || byId.get(payment.studentId)?.[action]) };
  }
  const current = report(range);
  if (action === 'summary') return { range, values: current };
  if (action === 'compare') {
    const previous = previousRange(range, period);
    const baseline = report(previous);
    const difference = Object.fromEntries(Object.keys(current).map((key) => [key, current[key] - baseline[key]]));
    return { range, values: current, previous, baseline, difference };
  }
  if (!['income', 'expenses', 'net'].includes(action) || !Object.hasOwn(current, action)) {
    throw fail(403, 'forbidden', 'Bu ko‘rsatkichni ko‘rish huquqi yo‘q.');
  }
  return { range, values: action === 'net' ? current : { [action]: current[action] } };
}

const number = new Intl.NumberFormat('uz-UZ', { maximumFractionDigits: 6 });
export const uzs = (amount) => `${number.format(Number(amount) || 0)} UZS`;
export const shortField = (value) => String(value ?? '').replace(/\s+/g, ' ').slice(0, 75);
const rangeLabel = ({ from, to }) => from === to ? from : `${from} — ${to}`;
const labels = { income: '💳 Tushum', expenses: '🧾 Jurnaldagi xarajatlar', payroll: '👥 To‘langan ish haqi va avans',
  outflow: '📤 Jami chiqim', net: '💰 Sof foyda' };
export const paymentLine = (p, name) => [shortField(p.date), name, shortField(p.group), shortField(p.course), uzs(p.amount)].filter(Boolean).join(' · ');

export function financeListTable(action, data) {
  const money = (amount) => uzs(amount).replace(/ UZS$/, '');
  const entries = data.list.slice(0, 10);
  const heading = `📅 ${rangeLabel(data.range)}`;
  if (!entries.length) return { text: `${heading}\n\nNatija topilmadi.`, pages: [] };
  const columns = action === 'history'
    ? [['Sana', 10], ['To‘lovchi', 18], ['Guruh / kurs', 16], ['Summa (UZS)', 11, true]]
    : [[action === 'course' ? 'Kurs' : 'Guruh', 24], ['Tushum (UZS)', 12, true]];
  const rows = action === 'history'
    ? entries.map((row) => [row.date.slice(0, 10), row.studentName || '—',
      [shortField(row.group), shortField(row.course)].filter(Boolean).join(' / ') || '—', money(row.amount)])
    : entries.map(([name, amount]) => [shortField(name), money(amount)]);
  return { text: `${heading}\n\n${data.list.length > entries.length ? `Jami ${data.list.length} ta · birinchi ${entries.length} ta` : `Jami ${entries.length} ta`}`,
    table: boxedTable(columns, rows), pages: [] };
}

export function financeSummaryTable(action, data) {
  const money = (amount) => uzs(amount).replace(/ UZS$/, '');
  const heading = `📅 ${data.asOf ?? rangeLabel(data.range)}`;
  if (action === 'debt') {
    return { text: heading, table: boxedTable([['Ko‘rsatkich', 19], ['Summa (UZS)', 11, true]], [
      ['Jami qarzdorlik', money(data.debt)], ['O‘quvchilar avansi', money(data.credit)],
    ]) };
  }
  const columns = data.previous
    ? [['Ko‘rsatkich (UZS)', 27], ['Joriy', 5, true], ['Oldingi', 7, true], ['Farq', 4, true]]
    : [['Ko‘rsatkich', 27], ['Summa (UZS)', 11, true]];
  const rows = Object.entries(data.values).map(([key, amount]) => {
    const label = key === 'net' && data.previous ? 'Sof natija'
      : key === 'net' && amount < 0 ? 'Sof zarar' : labels[key].split(' ').slice(1).join(' ');
    return data.previous ? [label, money(amount), money(data.baseline[key]), money(data.difference[key])]
      : [label, money(key === 'net' && amount < 0 ? -amount : amount)];
  });
  const text = data.previous ? `${heading}\n↔️ Oldingi davr: ${rangeLabel(data.previous)}` : heading;
  return { text, table: boxedTable(columns, rows) };
}

export function formatFinance(action, data) {
  if (action === 'debt') return `📅 ${data.asOf}\n\n⚠️ Jami qarzdorlik — ${uzs(data.debt)}\n💳 O‘quvchilar avansi — ${uzs(data.credit)}`;
  const heading = `📅 ${rangeLabel(data.range)}`;
  if (data.list) {
    const title = { course: 'Kurslar bo‘yicha tushum', group: 'Guruhlar bo‘yicha tushum', history: 'To‘lovlar tarixi' }[action];
    const lines = data.list.slice(0, 10).map((item) => action === 'history' ? paymentLine(item, item.studentName) : `${shortField(item[0])} — ${uzs(item[1])}`);
    if (data.list.length > 10) lines.push(`Jami ${data.list.length} ta. Birinchi 10 ta ko‘rsatildi.`);
    return [title, heading, '', ...(lines.length ? lines : ['Natija topilmadi.'])].join('\n');
  }
  const lines = Object.entries(data.values).map(([key, amount]) => {
    const delta = data.difference?.[key];
    const label = key === 'net' && amount < 0 ? '📉 Sof zarar' : labels[key];
    return `${label} — ${uzs(key === 'net' && amount < 0 ? -amount : amount)}${delta === undefined ? '' : `\n   Oldingi: ${uzs(data.baseline[key])} · Farq: ${delta > 0 ? '+' : ''}${uzs(delta)}`}`;
  });
  return [heading, ...(data.previous ? [`↔️ Oldingi davr: ${rangeLabel(data.previous)}`] : []), '', ...lines,
    ...(Object.hasOwn(data.values, 'net') ? ['', 'Sof foyda = tushum − jami chiqim. Hisob pul kelgan va to‘langan sana bo‘yicha.'] : [])].join('\n');
}
