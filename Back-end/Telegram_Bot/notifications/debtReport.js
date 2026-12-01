import { createAnalyticsPdf, displayValue, formats } from '../../analytics/export.js';
import { debtRecords } from '../../reports.js';
import { tashkentDate } from '../../../Front-end/src/admin/utils/format.js';

export function monthlyDebtReport(account, now) {
  const groups = new Map();
  let total = 0;
  let count = 0;
  for (const { student, debt } of debtRecords(account, now)) {
    if (student.status !== 'active' || debt <= 0) continue;
    const code = student.group || '';
    if (!groups.has(code)) groups.set(code, []);
    const name = [student.lastName, student.firstName].filter(Boolean).join(' ') || String(student.id);
    groups.get(code).push([name, debt]);
    total += debt;
    count += 1;
  }
  if (!count) return null;

  const day = tashkentDate(now);
  const month = day.slice(0, 7);
  const tables = [...groups].sort(([a], [b]) => a.localeCompare(b, 'uz', { numeric: true })).map(([code, rows]) => ({
    title: code ? `Guruh ${code}` : 'Guruhga biriktirilmagan',
    columns: [code ? `O‘quvchi (${code})` : 'O‘quvchi', 'Qoldiq qarz'],
    rows: [...rows.sort(([a], [b]) => a.localeCompare(b, 'uz')), ['Guruh jami', rows.reduce((sum, [, debt]) => sum + debt, 0)]],
    formats: { 1: 'money' },
  }));
  const buffer = createAnalyticsPdf({
    title: 'Oylik qarzdorlik hisoboti',
    subtitle: `Holat sanasi ${day}     ·     ${count} nafar qarzdor     ·     Jami ${displayValue(total, 'money')}`,
    tables,
    metrics: [],
    notes: [],
  });
  return { buffer, filename: `qarzdorlik-${month}.pdf`, mime: formats.pdf };
}
