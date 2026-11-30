import { can, scopedState } from '../permissions.js';
import { readStoredData } from '../dataStore.js';
import { fail } from '../http.js';
import { buildFinanceReport } from '../reports.js';
import { payrollEmployees } from '../payrollReport.js';
import { canReadFinance, periodRange, sumPaymentsBy } from '../Telegram_Bot/finance.js';
import { entryMatchesEmployee, calcSalary } from '../../Front-end/src/admin/pages/finance/payroll.js';
import { tashkentDate } from '../../Front-end/src/admin/utils/format.js';
import { indicators, inRange, lessonData, percent } from './kpi.js';

export const titles = { overview: 'Umumiy markaz hisoboti', employees: 'Xodimlar hisoboti', teachers: 'O‘qituvchilar samaradorligi',
  groups: 'Guruhlar hisoboti', attendance: 'Davomat hisoboti', finance: 'Moliyaviy hisobot', kpi: 'KPI hisoboti', salary: 'Ish haqi hisoboti' };
const modules = { users: 'users-roles', teachers: 'teachers', 'support-teachers': 'support-teachers', groups: 'groups', courses: 'courses',
  students: 'students', payments: 'payments', attendance: 'attendance', salary: 'salaries' };
const dayMs = 86_400_000;
const iso = (day) => new Date(day).toISOString().slice(0, 10);
const stamp = (date) => Date.parse(`${date}T00:00:00Z`);
const preceding = ({ from, to }) => ({ from: iso(stamp(from) - (stamp(to) - stamp(from) + dayMs)), to: iso(stamp(from) - dayMs) });
const valid = (date) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) && Number.isFinite(stamp(date)) && iso(stamp(date)) === date;
const fullName = (row) => [row.firstName, row.lastName].filter(Boolean).join(' ');
const total = (items, pick) => items.reduce((sum, item) => sum + pick(item), 0);
const kinds = { main: 'O‘qituvchi', support: 'Qo‘shimcha o‘qituvchi' };
const states = { active: 'Faol', inactive: 'Nofaol', blocked: 'Bloklangan', vacation: 'Ta’tilda', left: 'Ishdan ketgan', archived: 'Arxivda', invited: 'Taklif qilingan' };
const table = (id, title, columns, rows, formats = {}, sums = []) => ({ id, title, columns, rows, formats, sums });

export function analyticsRange(input, now = new Date()) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw fail(400, 'invalid_report', 'Hisobot parametrlari yaroqsiz.');
  if (input.period && !['day', 'week', 'month', 'year'].includes(input.period)) throw fail(400, 'invalid_period', 'Davrni to‘g‘ri tanlang.');
  const range = input.from !== undefined || input.to !== undefined ? { from: input.from, to: input.to } : periodRange(input.period || 'month', now);
  if (!valid(range.from) || !valid(range.to) || range.from > range.to || range.to > tashkentDate(now)
    || stamp(range.to) - stamp(range.from) >= 366 * dayMs) throw fail(400, 'invalid_range', 'Sana oralig‘i yaroqsiz. Eng ko‘pi 366 kun va yakuniy sana bugundan kech bo‘lmasin.');
  for (const key of ['employee', 'teacher', 'group', 'course']) {
    if (input[key] !== undefined && (typeof input[key] !== 'string' || input[key].length > 160)) throw fail(400, 'invalid_filter', 'Filtr qiymati yaroqsiz.');
  }
  return range;
}

export function allowedReports(account) {
  if (!account?.active || !can(account, 'reports', 'view')) return [];
  const has = (...keys) => keys.some((key) => can(account, modules[key], 'view'));
  const types = { overview: true, employees: has('users', 'teachers', 'support-teachers'), teachers: has('teachers', 'support-teachers'),
    groups: has('groups'), attendance: has('groups') && has('attendance'), finance: canReadFinance(account),
    kpi: has('groups') && has('attendance'), salary: has('salary') };
  return Object.keys(types).filter((type) => types[type]);
}

function sources(account) {
  const read = (key) => {
    if (!can(account, modules[key], 'view')) return null;
    const collection = `edu-${key}-v1`;
    return scopedState(account, collection, readStoredData(collection).value ?? (key === 'attendance' ? {} : []));
  };
  const staff = [['teachers', 'main'], ['support-teachers', 'support']].flatMap(([key, kind]) => (read(key) ?? []).map((p) => ({
    id: `${kind}:${p.id}`, name: fullName(p), kind, role: kinds[kind], status: p.status, since: p.hiredAt || null,
    groups: Array.isArray(p.groups) ? p.groups : [],
  })));
  const personnel = (read('users') ?? []).filter((p) => !['teacher', 'student'].includes(p.roleId)).map((p) => ({
    id: `user:${p.id}`, name: fullName(p), kind: 'user', role: p.roleName || p.roleId, status: p.status,
    since: typeof p.createdAt === 'string' ? p.createdAt.slice(0, 10) : null, groups: [],
  }));
  return { read, staff, personnel };
}

function paymentOverview(account, read, input, data, range, now, groups, students, filtered) {
  const byId = new Map(students.map((student) => [student.id, student]));
  const codes = new Set(groups.map((group) => group.code));
  const groupFor = (p) => p.group || byId.get(p.studentId)?.group;
  const courseFor = (p) => p.course || byId.get(p.studentId)?.course;
  const match = (p) => !filtered || ((!input.teacher && !input.employee && !input.group || codes.has(groupFor(p)))
    && (!input.course || courseFor(p) === input.course));
  const selectPayments = (items) => items.filter(match);
  const previousRange = preceding(range);
  const options = { now, selectPayments, selectDebts: (items) => items.filter(({ student }) => match(student)), includeExpenses: !filtered };
  const current = buildFinanceReport(account, range, options);
  const previous = can(account, 'payments', 'view') || !filtered && can(account, 'expenses', 'view')
    ? buildFinanceReport(account, previousRange, { ...options, includeDebt: false }).finance : {};
  const metrics = [['income', 'Tushum'], ['expenses', 'Jurnaldagi xarajatlar'], ['payroll', 'To‘langan ish haqi va avans'],
    ['outflow', 'Jami chiqim'], ['net', 'Sof foyda'], ['debt', 'Jami qarzdorlik']];
  data.metrics.push(...metrics.filter(([key]) => Object.hasOwn(current.finance, key)).map(([key, label]) => [label, current.finance[key], 'money']));
  const financeRows = metrics.filter(([key]) => Object.hasOwn(current.finance, key)).map(([key, label]) => {
    const before = previous[key];
    return [label, current.finance[key], before ?? null, before === undefined ? null : current.finance[key] - before];
  });
  data.tables.push(table('Finance', 'Moliyaviy natija', ['Ko‘rsatkich', 'Joriy davr', 'Oldingi davr', 'Farq'], financeRows, { 1: 'money', 2: 'money', 3: 'money' }));
  const columns = metrics.filter(([key]) => ['income', 'expenses', 'payroll'].includes(key) && Object.hasOwn(current.finance, key));
  if (current.months.length && columns.length) data.tables.push(table('Monthly', 'Oylik moliyaviy dinamika', ['Oy', ...columns.map(([, label]) => label)],
    current.months.map((row) => [row.month, ...columns.map(([key]) => row[key])]), Object.fromEntries(columns.map((_, idx) => [idx + 1, 'money'])), columns.map((_, idx) => idx + 1)));
  const payments = selectPayments((read('payments') ?? []).filter((row) => inRange(row.date, range)));
  if (Object.hasOwn(current.finance, 'income')) data.tables.push(table('Payments', 'O‘quvchilar to‘lovlari',
    ['Sana', 'Guruh', 'Kurs', 'Summa'], payments.map((p) => [p.date.slice(0, 10), groupFor(p) || null, courseFor(p) || null, p.amount]), { 0: 'date', 3: 'money' }, [3]));
  for (const [id, label, pick] of [['CourseIncome', 'Kurslar bo‘yicha tushum', courseFor], ['GroupIncome', 'Guruhlar bo‘yicha tushum', groupFor]]) {
    if (!payments.length) continue;
    data.tables.push(table(id, label, ['Nomi', 'Tushum'], sumPaymentsBy(payments, pick), { 1: 'money' }, [1]));
  }
  data.notes.push(`Moliyaviy taqqoslash davri ${previousRange.from} — ${previousRange.to}. Qarz hisobot tuzilgan kundagi holatni aks ettiradi.`);
  if (Object.hasOwn(current.finance, 'net')) data.notes.push('Sof foyda hisobi pul kelgan va to‘langan sanaga asoslanadi.');
  if (filtered) data.notes.push('Xarajatlar markaz bo‘yicha yoziladi. Xodim, guruh yoki kursga bog‘langan xarajat ma’lumoti mavjud emas.');
}

export function buildAnalytics(account, type, input = {}, now = new Date()) {
  if (!Object.hasOwn(titles, type)) throw fail(404, 'report_not_found', 'Hisobot turi topilmadi.');
  const types = allowedReports(account);
  if (!types.includes(type)) throw fail(403, 'forbidden', 'Bu hisobotni ko‘rish huquqi yo‘q.');
  const range = analyticsRange(input, now);
  const { read, staff, personnel } = sources(account);
  const allGroups = read('groups') ?? [];
  const options = { employee: [...staff, ...personnel].map((p) => [p.id, p.name]), teacher: staff.map((p) => [p.id, p.name]),
    group: allGroups.map((row) => [row.code, row.code]), course: [...new Set([...(read('courses') ?? []).map((row) => row.name), ...allGroups.map((row) => row.course)].filter(Boolean))].map((name) => [name, name]) };
  for (const [key, list] of Object.entries(options)) if (input[key] && !list.some(([id]) => id === input[key])) {
    throw fail(403, 'forbidden', 'Tanlangan filtrni ko‘rish huquqi yo‘q yoki yozuv topilmadi.');
  }
  const people = [...staff, ...personnel].filter((p) => (!input.employee || p.id === input.employee) && (!input.teacher || p.id === input.teacher));
  const selected = Boolean(input.employee || input.teacher);
  const assigned = new Set(people.flatMap((p) => p.groups));
  const groups = allGroups.filter((g) => (!input.group || g.code === input.group) && (!input.course || g.course === input.course) && (!selected || assigned.has(g.code)));
  const codes = new Set(groups.map((g) => g.code));
  const filtered = selected || Boolean(input.group || input.course);
  const employees = people.filter((p) => (!input.group && !input.course) || p.groups.some((g) => codes.has(g)));
  const teachers = employees.filter((p) => p.kind !== 'user');
  const allStudents = read('students');
  const students = (allStudents ?? []).filter((s) => (!selected && !input.group || codes.has(s.group)) && (!input.course || s.course === input.course || codes.has(s.group)));
  const attendance = read('attendance');
  const attendanceData = attendance && can(account, 'groups', 'view') ? lessonData(groups, attendance, range, now) : null;
  const evaluate = (groupCodes) => attendanceData ? indicators(groupCodes, attendanceData) : {};
  const codesOf = (p) => [...new Set(p.groups.filter((code) => codes.has(code)))];
  const countStudents = (groupCodes) => allStudents ? students.filter((s) => s.status === 'active' && groupCodes.includes(s.group)).length : null;
  const mark = (label, value, format) => [label, value, format ?? null];
  const data = { type, title: titles[type], ...range, created: tashkentDate(now), types, options, canExport: can(account, 'reports', 'export'), metrics: [], tables: [], notes: [] };
  const includesSection = (section) => type === section || (type === 'overview' && types.includes(section));

  if (includesSection('employees')) {
    const employeeStats = (label, condition) => mark(label, employees.filter(condition).length);
    data.metrics.push(mark('Jami xodimlar', employees.length), employeeStats('Faol xodimlar', (p) => p.status === 'active'),
      employeeStats('Faoliyatini to‘xtatgan xodimlar', (p) => ['blocked', 'left', 'inactive'].includes(p.status)),
      employeeStats('Yangi xodimlar va ro‘yxatdan o‘tgan profillar', (p) => inRange(p.since, range)));
    if (can(account, 'teachers', 'view')) data.metrics.push(employeeStats('O‘qituvchilar', (p) => p.kind === 'main'));
    if (can(account, 'support-teachers', 'view')) data.metrics.push(employeeStats('Qo‘shimcha o‘qituvchilar', (p) => p.kind === 'support'));
    if (can(account, 'users-roles', 'view')) data.metrics.push(employeeStats('Boshqa lavozimlar', (p) => p.kind === 'user'));
    data.tables.push(table('Employees', 'Xodimlar', ['F.I.Sh.', 'Lavozim', 'Ish boshlagan yoki profil sanasi', 'Holat', 'Biriktirilgan guruhlar', 'Tasdiqlangan darslar'],
      employees.map((p) => [p.name, p.role, p.since, states[p.status] || p.status, codesOf(p).join(', '), evaluate(codesOf(p)).held ?? null]), { 2: 'date' }));
    data.notes.push('Ishdan ketish sanasi tizimda saqlanmaydi. Boshqa xodimlar uchun ko‘rsatilgan sana profil ochilgan sanadir.');
  }
  if (includesSection('teachers')) {
    const earlier = attendanceData ? lessonData(groups, attendance, preceding(range), now) : null;
    data.metrics.push(mark('Faol o‘qituvchilar', teachers.filter((p) => p.status === 'active').length));
    data.tables.push(table('Teachers', 'O‘qituvchilar', ['F.I.Sh.', 'Lavozim', 'Guruhlar soni', 'Faol o‘quvchilar', 'O‘tilgan', 'O‘tilmagan', 'Davomat %', 'Bajarilish %', 'Davomat farqi (foiz punkt)', 'Darslar farqi'],
      teachers.map((p) => {
        const groupCodes = codesOf(p);
        const kpi = evaluate(groupCodes);
        const prior = earlier ? indicators(groupCodes, earlier) : {};
        const delta = (key) => Number.isFinite(kpi[key]) && Number.isFinite(prior[key]) ? Math.round((kpi[key] - prior[key]) * 10) / 10 : null;
        return [p.name, p.role, can(account, 'groups', 'view') ? groupCodes.length : null, can(account, 'groups', 'view') ? countStudents(groupCodes) : null,
          kpi.held, kpi.notHeld, kpi.attendance, kpi.completion, delta('attendance'), delta('held')];
      }), { 6: 'percent', 7: 'percent' }));
    data.notes.push('O‘qituvchi tahlili joriy guruh biriktirishlariga tayangan. Tarixiy biriktirish va o‘zlashtirish baholari mavjud emas.');
  }
  if (includesSection('groups')) {
    data.metrics.push(mark('Jami guruhlar', groups.length));
    if (allStudents) data.metrics.push(mark('O‘quvchilar soni', students.length));
    data.tables.push(table('Groups', 'Guruhlar', ['Guruh', 'Kurs', 'Boshlanish', 'Holat', 'Faol o‘quvchilar', 'Davomat %'],
      groups.map((g) => [g.code, g.course, g.startDate, states[g.status] || g.status, countStudents([g.code]), evaluate([g.code]).attendance]), { 2: 'date', 5: 'percent' }));
  }
  if (attendanceData && (includesSection('attendance') || includesSection('kpi'))) {
    const kpi = evaluate([...codes]);
    data.metrics.push(mark('Davomat', kpi.attendance, 'percent'), mark('Dars bajarilishi', kpi.completion, 'percent'));
    if (includesSection('attendance')) data.tables.push(table('Attendance', 'Davomat', ['Sana', 'Guruh', 'Holat', 'Kelgan', 'Belgilangan'],
      attendanceData.lessons.sort((a, b) => a.date.localeCompare(b.date)).map((r) => [r.date, r.group, r.held ? 'O‘tilgan' : 'O‘tilmagan', r.present, r.marked]),
      { 0: 'date' }, [3, 4]));
    if (includesSection('kpi')) data.tables.push(table('KPI', 'Guruhlar KPI', ['Guruh', 'Davomat %', 'Rejalashtirilgan', 'O‘tilgan', 'Bajarilish %'],
      groups.map((g) => { const row = evaluate([g.code]); return [g.code, row.attendance, row.scheduled, row.held, row.completion]; }), { 1: 'percent', 4: 'percent' }));
    const days = new Map();
    for (const row of attendanceData.lessons) {
      const current = days.get(row.date) ?? [0, 0];
      days.set(row.date, [current[0] + row.present, current[1] + row.marked]);
    }
    data.tables.push(table('AttendanceTrend', 'Davomat dinamikasi', ['Sana', 'Davomat %'], [...days].sort().map(([date, [p, m]]) => [date, percent(p, m)]), { 0: 'date', 1: 'percent' }));
    data.notes.push('Dars bajarilishi joriy jadval bo‘yicha vaqti tugagan darslar orasidan hisoblanadi. Tarixiy jadval va baholash natijalari mavjud emas.');
  }
  if (allStudents && (type === 'overview' || type === 'kpi')) {
    const enrolled = new Map();
    for (const student of students) if (inRange(student.enrolledAt, range)) {
      const month = student.enrolledAt.slice(0, 7);
      enrolled.set(month, (enrolled.get(month) ?? 0) + 1);
    }
    if (enrolled.size) data.tables.push(table('Enrollments', 'Yangi o‘quvchilar dinamikasi', ['Oy', 'Ro‘yxatga olingan'], [...enrolled].sort(), {}, [1]));
    data.notes.push('Davr boshidagi va oxiridagi o‘quvchilar soni tarixi mavjud emas. Grafik qayd etilgan ro‘yxatga olishlarni ko‘rsatadi.');
  }
  if (includesSection('finance') && (!filtered || can(account, 'payments', 'view') || can(account, 'debts', 'view') && allStudents)) {
    paymentOverview(account, read, input, data, range, now, groups, allStudents ?? [], filtered);
  }
  if (type === 'salary') {
    const entries = read('salary');
    const months = new Set();
    for (let day = stamp(range.from); day <= stamp(range.to); day += dayMs) months.add(iso(day).slice(0, 7));
    const rows = [...months].flatMap((month) => payrollEmployees(account, month)
      .filter((person) => !filtered || employees.some((employee) => employee.id === `${person.employeeType}:${person.recordId}`))
      .map((person) => {
        const salary = calcSalary(person.base, entries.filter((entry) => entry.month === month && entryMatchesEmployee(entry, person)));
        return [month, fullName(person), salary.base, salary.bonus, salary.penalty, salary.due, salary.paid, salary.left];
      }));
    data.tables.push(table('Salary', 'Ish haqi', ['Oy', 'F.I.Sh.', 'Asosiy', 'Bonus', 'Jarima', 'Jami', 'To‘langan', 'Qoldiq'], rows,
      { 2: 'money', 3: 'money', 4: 'money', 5: 'money', 6: 'money', 7: 'money' }, [2, 3, 4, 5, 6, 7]));
    data.metrics.push(mark('Jami hisoblangan', total(rows, (row) => row[5]), 'money'));
    data.notes.push('Tanlangan oralig‘iga tegishli oylar to‘liq hisoblanadi. Bazaviy stavkalar joriy profil sozlamalaridan olinadi.');
  }
  return data;
}
