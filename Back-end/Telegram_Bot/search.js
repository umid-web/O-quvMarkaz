import { can } from '../permissions.js';
import { readStoredData } from '../dataStore.js';
import { canReadDebts, debtRecords } from '../reports.js';
import { fail } from '../http.js';
import { normalizeCourseText } from '../../Front-end/src/admin/pages/courses/courseMatching.js';
import { paymentLine, periodRange, shortField, uzs, visibleRows } from './finance.js';
import { boxedTable } from './presentation.js';

const entries = {
  students: ['O‘quvchilar', 'students', /\boquvchi(?:lar)?(?:ning|ni)?\b/],
  groups: ['Guruhlar', 'groups', /\bguruh(?:lar)?(?:ini|ni|i)?\b/],
  courses: ['Kurslar', 'courses', /\bkurs(?:lar)?(?:ini|ni|i)?\b/],
  teachers: ['O‘qituvchilar', 'teachers', /\b(?:oqituvchi|ustoz)(?:lar)?(?:ning|ni)?\b/],
  'support-teachers': ['Qo‘shimcha ustozlar', 'support-teachers', /\bqoshimcha\s+(?:ustoz|oqituvchi)(?:lar)?(?:ning|ni)?\b/],
  users: ['Xodimlar', 'users-roles', /\bxodim(?:lar)?(?:ni)?\b/],
  payments: ['To‘lovlar', 'payments', /\btolov(?:lar)?(?:ni)?\b/],
  debts: ['Qarzdorlik', 'debts', /\b(?:qarzdor(?:lik)?|qarz)(?:lar)?(?:ni)?\b/],
};

const normalize = (value) => normalizeCourseText(value).replace(/'/g, '');
const fullName = (record) => [record?.firstName, record?.lastName].filter(Boolean).join(' ');
const defaultPositions = new Map([['admin', 'Administrator'], ['reception', 'Qabul xodimi'], ['teacher', 'Ustoz']]);
export function canSearch(account, kind) {
  return Object.hasOwn(entries, kind) && (kind === 'debts' ? canReadDebts(account) : can(account, entries[kind][1], 'view'));
}

export const searchKinds = (account) => Object.keys(entries).filter((kind) => canSearch(account, kind));
export const searchLabels = (account) => searchKinds(account).map((kind) => entries[kind][0]);
export const searchButtonKind = (text) => Object.keys(entries).find((kind) => entries[kind][0] === text);
export const searchTitle = (kind) => entries[kind][0];
export const searchHelp = 'Ro‘yxatni ochish uchun tugmani bosing. Ism, telefon, guruh yoki kurs bo‘yicha qidirish uchun /search bilan yozing. Masalan, /search Aliyev.';
export const paymentPeriods = { 'Kunlik': 'day', 'Haftalik': 'week', 'Oylik': 'month' };

export function studentGroups(account) {
  const groups = new Set(visibleRows(account, 'students').map(({ group }) => group).filter(Boolean));
  if (canSearch(account, 'groups')) {
    for (const { code } of visibleRows(account, 'groups')) if (code) groups.add(code);
  }
  return [...groups].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}

const dateInput = '(?:\\d{4}-\\d{2}-\\d{2}|\\d{2}\\.\\d{2}\\.\\d{4})';
const paymentDates = new RegExp(`^(${dateInput})(?:(?:\\s*[-–—]\\s*|\\s+)(${dateInput}))?$`);

export function paymentRange(text, now = new Date()) {
  if (Object.hasOwn(paymentPeriods, text)) return periodRange(paymentPeriods[text], now);
  const match = paymentDates.exec(text);
  if (!match) return null;
  const toIso = (value) => value.includes('.') ? value.split('.').reverse().join('-') : value;
  const from = toIso(match[1]);
  const to = toIso(match[2] ?? match[1]);
  function valid(value) {
    const date = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
  }
  if (!valid(from) || !valid(to) || from > to) {
    throw fail(400, 'invalid_date', 'Sanani tekshiring. Boshlanish sanasi tugash sanasidan keyin bo‘lmasligi kerak.');
  }
  return { from, to };
}

export function parseSearch(text) {
  const source = normalize(text);
  const named = /^\/search(?:@\w+)?\s+(\S+)(?:\s+(.*))?$/.exec(source);
  if (named) return Object.hasOwn(entries, named[1]) ? { kind: named[1], query: named[2] ?? '' } : null;
  const order = ['debts', 'payments', 'support-teachers', 'teachers', 'students', 'groups', 'courses', 'users'];
  const kind = order.find((key) => entries[key][2].test(source));
  if (!kind) return null;
  const groupLookup = ['teachers', 'support-teachers'].includes(kind) && entries.groups[2].test(source);
  const active = kind === 'students' && /\bfaol\b/.test(source);
  const count = kind === 'students' && /\b(?:sonini|soni|nechta)\b/.test(source);
  const query = source.replace(entries[kind][2], '').replace(groupLookup ? entries.groups[2] : /$^/, '')
    .replace(kind === 'debts' ? entries.students[2] : /$^/, '')
    .replace(kind === 'payments' ? /\btarixi(?:ni)?\b/g : /$^/, '')
    .replace(/\b(?:top|toping|korsat|korsating|chiqar|ayt|ber|familiyali|ismli|royxati(?:ni)?|faol|soni|sonini|nechta)\b/g, '')
    .replace(/[?!,]+/g, '').trim();
  return { kind, query, groupLookup, active, count };
}

function searchResult(account, { kind, query = '', active = false, count = false, groupLookup = false, group, range }, now) {
  if (!canSearch(account, kind)) throw fail(403, 'forbidden', 'Bu turdagi ma’lumotlarni qidirish huquqi yo‘q.');
  if (typeof query !== 'string' || query.length > 180) throw fail(400, 'invalid_query', 'Qidiruv matni 180 belgidan oshmasligi kerak.');
  const words = normalize(query).split(/\s+/).filter(Boolean);
  const phone = /^[+\d()\s-]+$/.test(query) ? query.replace(/\D/g, '') : '';
  const matches = (fields) => {
    const haystack = normalize(fields.join(' '));
    return words.every((word) => haystack.includes(word));
  };
  const personMatches = (person, extras = []) => matches([fullName(person), person?.phone, person?.group, person?.course, ...extras])
    || (phone && String(person?.phone ?? '').replace(/\D/g, '').includes(phone));

  let rows;
  if (kind === 'debts') {
    const debtRows = debtRecords(account, now).filter(({ student, debt }) => debt > 0
      && (group === undefined || student.group === group) && personMatches(student))
      .map(({ student, debt }) => [shortField(fullName(student)), shortField(student.group) || '—', debt]);
    return { debtRows, rows: debtRows.map(([name, group, debt]) => [name, group, moneyCell(debt)]),
      list: debtRows.map(([name, group, debt]) => [name, group, uzs(debt)].join(' · ')) };
  } else if (kind === 'payments') {
    const students = canSearch(account, 'students') ? visibleRows(account, 'students') : [];
    const names = new Map(students.map((student) => [student.id, student]));
    const payments = visibleRows(account, kind)
      .filter((row) => !range || (typeof row.date === 'string' && row.date.slice(0, 10) >= range.from && row.date.slice(0, 10) <= range.to))
      .filter((row) => personMatches(names.get(row.studentId), [row.id, row.date, row.group, row.course, row.method, row.amount]))
      .sort((a, b) => String(b.date ?? '').localeCompare(String(a.date ?? '')));
    const payer = (row) => shortField(fullName(names.get(row.studentId)));
    return { rows: payments.map((row) => [String(row.date ?? '').slice(0, 10), payer(row),
      [shortField(row.group), shortField(row.course)].filter(Boolean).join(' / '), moneyCell(row.amount)]),
    list: payments.map((row) => paymentLine(row, payer(row))) };
  } else if (kind === 'groups' || kind === 'courses') {
    rows = visibleRows(account, kind).filter((row) => matches([row.code, row.name, row.course, row.subject]))
      .map((row) => [row.code || row.name, row.course || row.subject].map(shortField));
  } else {
    const roles = new Map();
    if (kind === 'users') {
      for (const role of readStoredData('edu-roles-v1').value ?? []) {
        if (typeof role?.name === 'string' && role.name.trim()) roles.set(role.id, role.name.trim());
      }
    }
    const position = (row) => row.roleId === 'teacher' && row.teacherType === 'support' ? 'Qo‘shimcha ustoz'
      : roles.get(row.roleId) || shortField(row.roleName) || defaultPositions.get(row.roleId) || row.roleId || 'Belgilanmagan';
    const people = visibleRows(account, kind).filter((row) => (kind !== 'users' || row.roleId !== 'owner')
      && (group === undefined || row.group === group)
      && (!active || row.status === 'active') && personMatches(row, [
      ...(Array.isArray(row.subjects) ? row.subjects : []), kind === 'users' ? position(row) : '',
    ]));
    if (count) return { count: `${active ? 'Faol o‘quvchilar' : entries[kind][0]} — ${people.length} ta` };
    const groups = groupLookup ? visibleRows(account, 'groups') : [];
    rows = people.map((row) => {
      const detail = groupLookup ? groups.filter((group) => row.groups?.includes(group.code)).map((group) => group.code).join(', ') || 'Guruh topilmadi'
        : kind === 'students' ? row.group : kind === 'users' ? position(row) : (Array.isArray(row.subjects) ? row.subjects.join(', ') : '');
      return [fullName(row), detail].map(shortField);
    });
  }
  return { rows, list: rows.map((row) => row.filter(Boolean).join(' · ')) };
}

const moneyCell = (amount) => uzs(amount).replace(/ UZS$/, '');
const person = ['Ism-familiya', 20];
const columns = {
  students: [person, ['Guruh', 15]],
  groups: [['Guruh', 16], ['Kurs', 20]],
  courses: [['Kurs', 20], ['Fan', 18]],
  teachers: [person, ['Fanlar', 20]],
  'support-teachers': [person, ['Fanlar', 20]],
  users: [person, ['Lavozim', 24]],
  payments: [['Sana', 10], ['O‘quvchi', 18], ['Guruh / kurs', 16], ['Summa (UZS)', 11, true]],
  debts: [person, ['Guruh', 12], ['Qarz (UZS)', 10, true]],
};
const tableFor = (request, rows) => boxedTable(request.groupLookup ? [person, ['Guruhlar', 20]] : columns[request.kind],
  rows.map((row) => row.map((value) => value || '—')));

function formatList(kind, list, limit) {
  return [entries[kind][0], ...(list.length ? list.slice(0, limit) : ['Natija topilmadi.']),
    ...(list.length > limit ? [`Jami ${list.length} ta. Birinchi ${limit} ta ko‘rsatildi.`] : [])].join('\n');
}

export function search(account, request, now = new Date()) {
  const result = searchResult(account, request, now);
  return result.count ?? formatList(request.kind, result.list, 10);
}

export function searchPage(account, request, page, now = new Date()) {
  const { rows, count, debtRows } = searchResult(account, request, now);
  if (count) return { text: count, pages: [] };
  const pageSize = 10;
  const pages = Math.max(1, Math.ceil(rows.length / pageSize));
  const current = Math.min(Math.max(1, page), pages);
  const pageRows = rows.slice((current - 1) * pageSize, current * pageSize);
  const result = {
    text: rows.length ? `Jami ${rows.length} ta · ${current}/${pages}-sahifa` : 'Natija topilmadi.',
    pages: [current > 1 && current - 1, current < pages && current + 1].filter(Boolean),
  };
  if (debtRows) result.total = uzs(debtRows.reduce((sum, [, , debt]) => sum + debt, 0));
  if (pageRows.length) result.table = tableFor(request, pageRows);
  return result;
}

export function searchAllTables(account, query, now = new Date()) {
  const kinds = searchKinds(account);
  if (!kinds.length) throw fail(403, 'forbidden', 'Qidiruv huquqi yo‘q.');
  return kinds.flatMap((kind) => {
    const { rows } = searchResult(account, { kind, query }, now);
    return rows.length ? [{ title: searchTitle(kind), count: rows.length, table: tableFor({ kind }, rows.slice(0, 2)) }] : [];
  });
}

export function searchAll(account, query, now = new Date()) {
  const kinds = searchKinds(account);
  if (!kinds.length) throw fail(403, 'forbidden', 'Qidiruv huquqi yo‘q.');
  const matches = kinds.map((kind) => [kind, searchResult(account, { kind, query }, now).list])
    .filter(([, list]) => list.length);
  return matches.map(([kind, list]) => formatList(kind, list, 2)).join('\n\n') || 'Natija topilmadi.';
}

export function largestGroupRecord(account) {
  const groups = visibleRows(account, 'groups');
  const counts = new Map();
  for (const { group, status } of visibleRows(account, 'students')) {
    if (status === 'active') counts.set(group, (counts.get(group) ?? 0) + 1);
  }
  const top = groups.map((group) => [group.code, counts.get(group.code) ?? 0]).sort((a, b) => b[1] - a[1])[0];
  return top?.[1] ? top : null;
}

