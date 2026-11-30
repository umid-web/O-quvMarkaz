import { writeAudit } from '../audit.js';
import { can } from '../permissions.js';
import { buildAnalytics } from '../analytics/service.js';
import { fail } from '../http.js';
import { shortField, uzs } from './finance.js';
import { appendMessageBlock, boxedTable, titledMessage } from './presentation.js';

const commands = { staffreport: 'employees', teacherreport: 'teachers', kpireport: 'kpi', financereport: 'finance' };
const exportHelp = 'Misol /export pdf teachers month\nHisobot turlari: overview, employees, teachers, groups, attendance, finance, kpi, salary. Davr sifatida day, week, month, year yoki ikkita YYYY-MM-DD sana kiriting.';
function dateInput(args) {
  if (args.length > 2) throw fail(400, 'invalid_range', 'Davr yoki ikkita sana kiriting.');
  return args.length === 2 ? { from: args[0], to: args[1] } : args.length ? { period: args[0] } : {};
}

export async function handleAnalyticsCommand(text, current, reply, sendDocument) {
  const match = /^\/(export|staffreport|teacherreport|kpireport|financereport)(?:@\w+)?(?:\s+(.*))?$/i.exec(text);
  if (!match) return false;
  const account = current();
  if (!account || !can(account, 'reports', 'view')) throw fail(403, 'forbidden', 'Hisobotni ko‘rish huquqi yo‘q.');
  const args = match[2]?.trim().split(/\s+/).filter(Boolean) ?? [];
  if (match[1].toLowerCase() === 'export') {
    if (!args.length) { await reply(exportHelp); return true; }
    if (!sendDocument) throw fail(503, 'telegram_disabled', 'Fayl yuborish hozir mavjud emas.');
    const [format, type = 'overview', ...period] = args;
    const { prepareExport } = await import('../analytics/export.js');
    const file = await prepareExport(current, type, format, dateInput(period));
    try { await sendDocument(file); }
    catch { throw fail(502, 'telegram_failed', 'Faylni Telegram orqali yuborib bo‘lmadi. Keyinroq qayta urining.'); }
    writeAudit(account, 'reports', 'export_telegram', 'Hisobot Telegramga yuborildi', type);
    return true;
  }
  const type = commands[match[1].toLowerCase()];
  const report = buildAnalytics(account, type, dateInput(args));
  const metrics = report.metrics.map(([label, value, format]) => `${label} — ${value == null ? 'Ma’lumot mavjud emas'
    : format === 'money' ? uzs(value) : format === 'percent' ? `${value}%` : value}`);
  const section = report.tables.find((table) => ['Employees', 'Teachers', 'KPI'].includes(table.id));
  writeAudit(account, 'reports', 'analytics_view', report.title);
  const message = titledMessage(report.title, [`${report.from} — ${report.to}`, ...metrics].join('\n'));
  if (section?.rows.length) {
    const columns = section.columns.slice(0, 3).map((label) => [label, Math.min(21, Math.max(14, label.length))]);
    const rows = section.rows.slice(0, 6).map((row) => row.slice(0, 3).map((value) => shortField(value) || '—'));
    appendMessageBlock(message, boxedTable(columns, rows), 'pre');
  }
  if (report.canExport) appendMessageBlock(message, `Batafsil fayl /export pdf ${type} ${report.from} ${report.to}`);
  await reply(message.text, { entities: message.entities });
  return true;
}
