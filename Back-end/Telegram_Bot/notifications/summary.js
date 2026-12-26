import { db } from '../../database.js';
import { can } from '../../permissions.js';
import { buildFinanceReport } from '../../reports.js';
import { tashkentDate } from '../../../Front-end/src/admin/utils/format.js';
import { canReadFinance, periodRange, previousRange, uzs, visibleRows } from '../finance.js';
import { alertMessage, eventCategory, subscribed } from './recipients.js';
import { enqueue } from './events.js';

const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Tashkent', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' });

export function scheduleNextDayLessons(now, config) {
  if (clock.format(now) < (config.scheduleTime || '22:00')) return false;
  const today = tashkentDate(now);
  const next = new Date(`${today}T00:00:00Z`);
  next.setUTCDate(next.getUTCDate() + 1);
  const date = next.toISOString().slice(0, 10);
  return enqueue('next_day_schedule', { id: `schedule:${today}`, payload: { date }, now: now.getTime() });
}

export function scheduleDaily(now, config) {
  const day = tashkentDate(now);
  if (!config.daily || clock.format(now) < config.time) return false;
  return enqueue('daily_summary', { id: `daily:${day}`, payload: { day }, now: now.getTime() });
}

export function changeLine(label, current, previous, format = String) {
  if (previous === undefined) return `${label} — oldingi davr ma’lumoti mavjud emas`;
  const delta = current - previous;
  const sign = delta > 0 ? '+' : '';
  const percent = previous === 0 ? 'oldingi qiymat nol'
    : `${sign}${(delta / Math.abs(previous) * 100).toFixed(1)}%`;
  return `${label} — oldingi ${format(previous)}, farq ${sign}${format(delta)} (${percent})`;
}

function eventsIn(range) {
  const start = Date.parse(`${range.from}T00:00:00+05:00`);
  const end = Date.parse(`${range.to}T00:00:00+05:00`) + 86_400_000;
  return db.prepare("SELECT * FROM telegram_notification_events WHERE created_at>=? AND created_at<? AND type<>'daily_summary'").all(start, end);
}

function oldDebt(day, students) {
  if (!db.prepare('SELECT 1 FROM telegram_notification_state WHERE key=?').get(`snapshot:${day}`)) return undefined;
  const rows = db.prepare('SELECT student_id, amount FROM telegram_debt_daily WHERE day=?').all(day);
  const allowed = new Set(students.map((student) => String(student.id)));
  return rows.reduce((total, row) => total + (allowed.has(row.student_id) ? row.amount : 0), 0);
}

export function summaryMessage(account, now, period = 'day') {
  if (!subscribed(account, 'daily')) return null;
  const range = periodRange(period, now);
  const prior = previousRange(range, period);
  const currentEvents = eventsIn(range);
  const visible = (event) => alertMessage(account, event, tashkentDate(event.created_at), undefined, { forSummary: true });
  const visibleEvents = currentEvents.filter(visible);
  const currentCount = (type) => visibleEvents.filter((event) => event.type === type).length;
  const students = can(account, 'students', 'view') ? visibleRows(account, 'students') : null;
  const groups = can(account, 'groups', 'view') ? visibleRows(account, 'groups') : null;
  const title = { day: 'KUNLIK', week: 'HAFTALIK', month: 'OYLIK', year: 'YILLIK' }[period] ?? 'DAVRIY';
  const lines = [`📊 EDUCONTROL PRO — ${title} HISOBOT`, `📅 ${range.from === range.to ? range.to : `${range.from} — ${range.to}`}`];
  const stats = [];
  const comparison = [];
  if (students) {
    const newStudents = currentCount('student_created');
    const priorCount = eventsIn(prior).filter((event) => event.type === 'student_created' && visible(event)).length;
    stats.push(`Faol o‘quvchilar — ${students.filter((row) => row.status === 'active').length}`, `Yangi o‘quvchilar — ${newStudents}`);
    comparison.push(changeLine('Yangi o‘quvchilar', newStudents, priorCount));
  }
  if (groups) stats.push(`Faol guruhlar — ${groups.filter((row) => row.status === 'active').length}`, `Yangi guruhlar — ${currentCount('group_created')}`);
  if (stats.length) lines.push('', '👥 Umumiy statistika', ...stats);
  if (visibleEvents.length) {
    const topics = { students: 'O‘quvchilar', groups: 'Guruhlar', payments: 'To‘lovlar', expenses: 'Xarajatlar',
      debts: 'Qarzdorlik', staff: 'Xodimlar', salary: 'Ish haqi', system: 'Tizim' };
    const counts = new Map();
    for (const event of visibleEvents) {
      const category = eventCategory(event.type);
      counts.set(category, (counts.get(category) ?? 0) + 1);
    }
    lines.push('', `🔔 Muhim hodisalar — ${visibleEvents.length} ta`,
      ...Object.entries(topics).filter(([key]) => counts.has(key)).map(([key, label]) => `${label} — ${counts.get(key)}`));
  }
  const dashboard = !canReadFinance(account) && can(account, 'dashboard', 'view');
  if (canReadFinance(account) || dashboard) {
    const finance = buildFinanceReport(account, range, { dashboard, now }).finance;
    const previous = can(account, 'payments', 'view') || can(account, 'expenses', 'view')
      ? buildFinanceReport(account, prior, { dashboard, now, includeDebt: false }).finance : {};
    const names = { income: 'Tushum', expenses: 'Jurnaldagi xarajatlar', payroll: 'To‘langan ish haqi va avans',
      outflow: 'Jami chiqim', net: 'Sof foyda', debt: 'Jami qarzdorlik' };
    const amounts = Object.entries(finance).map(([key, value]) => `${names[key]} — ${uzs(value)}`);
    if (Object.hasOwn(finance, 'income')) {
      const count = visibleRows(account, 'payments').filter(({ date }) => typeof date === 'string' && date.slice(0, 10) >= range.from && date.slice(0, 10) <= range.to).length;
      amounts.push(`To‘lovlar soni — ${count}`);
    }
    if (amounts.length) lines.push('', '💰 Moliyaviy natija', ...amounts);
    for (const key of ['income', 'expenses', 'payroll', 'outflow', 'net', 'debt']) {
      if (!Object.hasOwn(finance, key)) continue;
      const old = key === 'debt' ? oldDebt(prior.to, students ?? []) : previous[key];
      comparison.push(changeLine(names[key], finance[key], old, uzs));
    }
  }
  if (comparison.length) lines.push('', `📈 Taqqoslash · ${prior.from === prior.to ? prior.to : `${prior.from} — ${prior.to}`}`, ...comparison);
  return lines.length > 2 ? lines.join('\n') : null;
}
