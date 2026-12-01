import { db } from '../../database.js';
import { readStoredData } from '../../dataStore.js';
import { ledgerRecords } from '../../reports.js';
import { tashkentDate } from '../../../Front-end/src/admin/utils/format.js';
import { atomic, enqueue } from './events.js';

export function scanDebts(now, config) {
  const stamp = now.getTime();
  const last = () => db.prepare("SELECT value FROM telegram_notification_state WHERE key='debt_scan'").get()?.value;
  const day = tashkentDate(now);
  const due = (previous) => previous === undefined || tashkentDate(previous) !== day || stamp - previous >= config.debtScanMs;
  if (!due(last())) return;
  const students = readStoredData('edu-students-v1').value ?? [];
  const payments = readStoredData('edu-payments-v1').value ?? [];
  atomic(() => {
    const previousScan = last();
    if (!due(previousScan)) return;
    const baselineKey = db.prepare("SELECT MAX(key) AS key FROM telegram_notification_state WHERE key>= 'snapshot:' AND key < ?").get(`snapshot:${day}`).key;
    const baselineDay = baselineKey?.slice('snapshot:'.length) ?? null;
    const baseline = new Map(db.prepare('SELECT student_id, amount FROM telegram_debt_daily WHERE day=?').all(baselineDay)
      .map(({ student_id, amount }) => [student_id, amount]));
    const save = db.prepare(`INSERT INTO telegram_debt_daily VALUES (?, ?, ?) ON CONFLICT(day, student_id)
      DO UPDATE SET amount=excluded.amount`);
    const latest = db.prepare('SELECT value FROM telegram_notification_state WHERE key=?');
    const set = db.prepare('INSERT INTO telegram_notification_state VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value');
    const month = day.slice(0, 7);
    const lastMonthlyReport = latest.get('monthly_debt_report')?.value;
    const monthChanged = previousScan !== undefined && tashkentDate(previousScan).slice(0, 7) < month;
    const monthlyReport = config.alerts && (day.endsWith('-01') || monthChanged)
      && (lastMonthlyReport === undefined || tashkentDate(lastMonthlyReport).slice(0, 7) < month);
    const clearReason = db.prepare('DELETE FROM telegram_notification_state WHERE key=?');
    let hasDebtors = false;
    for (const { student, debt, oldestUnpaidMonth } of ledgerRecords(students, payments, now)) {
      const record = String(student.id);
      save.run(day, record, debt);
      if (!config.alerts || debt <= 0 || student.status !== 'active') continue;
      hasDebtors = true;
      const prior = baseline.get(record);
      const start = oldestUnpaidMonth && [`${oldestUnpaidMonth}-01`, String(student.enrolledAt ?? '').slice(0, 10)].sort().at(-1);
      const age = start ? (Date.parse(day) - Date.parse(start)) / 86_400_000 : 0;
      const reasons = { threshold: debt > config.debtThreshold,
        increase: prior !== undefined && debt - prior >= config.debtIncrease, overdue: age >= config.overdueDays };
      const active = Object.keys(reasons).filter((reason) => {
        const key = `debt:${record}:${reason}`;
        if (!reasons[reason]) {
          clearReason.run(key);
          return false;
        }
        const previous = latest.get(key)?.value;
        if (!monthlyReport && previous !== undefined && stamp - previous < config.debtRepeatMs) return false;
        set.run(key, stamp);
        return true;
      });
      if (!monthlyReport && active.length) {
        enqueue('debt_warning', { collection: 'edu-students-v1', record, payload: { reasons: active }, now: stamp });
      }
    }
    if (monthlyReport) {
      set.run('monthly_debt_report', stamp);
      if (hasDebtors) {
        // Replace rollover warnings still waiting in the outbox when upgrading on the first day.
        db.prepare(`UPDATE telegram_notification_deliveries SET status='failed', reason='monthly_report'
          WHERE status='pending' AND event_id IN (
            SELECT id FROM telegram_notification_events WHERE type='debt_warning' AND created_at BETWEEN ? AND ?
          )`).run(Date.parse(`${day}T00:00:00+05:00`), stamp);
        enqueue('monthly_debt_report', { id: `monthly-debt:${month}`, payload: { month }, now: stamp });
      }
    }
    const cutoff = tashkentDate(stamp - config.retentionDays * 86_400_000);
    db.prepare('DELETE FROM telegram_debt_daily WHERE day < ?').run(cutoff);
    db.prepare("DELETE FROM telegram_notification_state WHERE key LIKE 'snapshot:%' AND key<?").run(`snapshot:${cutoff}`);
    set.run(`snapshot:${day}`, stamp);
    set.run('debt_scan', stamp);
  });
}
