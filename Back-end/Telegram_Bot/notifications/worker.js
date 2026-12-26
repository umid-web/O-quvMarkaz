import { db } from '../../database.js';
import { debtRecords } from '../../reports.js';
import { tashkentDate } from '../../../Front-end/src/admin/utils/format.js';
import { linkedAccount } from '../binding.js';
import { notificationConfig } from '../config.js';
import { atomic, recordSystemEvent } from './events.js';
import { alertMessage, subscribed } from './recipients.js';
import { scanDebts } from './debts.js';
import { monthlyDebtReport } from './debtReport.js';
import { scheduleDaily, scheduleNextDayLessons, summaryMessage } from './summary.js';
import { nextDayScheduleMessage, tomorrowInTashkent } from '../schedule.js';

function claim(now, config) {
  return atomic(() => {
    db.prepare("UPDATE telegram_notification_deliveries SET status='failed', reason='unknown_outcome' WHERE status='processing' AND next_at<=?").run(now);
    if ((db.prepare("SELECT value FROM telegram_notification_state WHERE key='send_pause'").get()?.value ?? 0) > now) return null;
    const row = db.prepare(`SELECT e.*, d.account_id, d.telegram_id, d.attempts FROM telegram_notification_deliveries d
      JOIN telegram_notification_events e ON e.id=d.event_id WHERE d.status='pending' AND d.next_at<=?
      ORDER BY d.next_at, e.created_at, e.id, d.account_id LIMIT 1`).get(now);
    if (!row) return null;
    row.attempts += 1;
    db.prepare("UPDATE telegram_notification_deliveries SET status='processing', attempts=?, next_at=? WHERE event_id=? AND account_id=?")
      .run(row.attempts, now + 120_000, row.id, row.account_id);
    if (row.attempts > config.attempts) {
      finish(row, 'failed', now, 'attempt_limit');
      return null;
    }
    return row;
  });
}

function finish(row, status, at, reason = null) {
  db.prepare(`UPDATE telegram_notification_deliveries SET status=?, next_at=?, reason=?
    WHERE event_id=? AND account_id=? AND status='processing' AND attempts=?`)
    .run(status, at, reason, row.id, row.account_id, row.attempts);
}

function messageFor(row, now, config) {
  const account = linkedAccount(row.telegram_id);
  if (!account || account.id !== row.account_id) return null;
  const day = tashkentDate(now);
  if (row.type === 'daily_summary') {
    if (!config.daily || day !== JSON.parse(row.payload).day) return null;
    return summaryMessage(account, now);
  }
  if (row.type === 'next_day_schedule') {
    const next = tomorrowInTashkent(now);
    if (next.date !== JSON.parse(row.payload).date) return null;
    return nextDayScheduleMessage(account, next.day, next.date);
  }
  if (!config.alerts && row.type !== 'system') return null;
  if (row.type === 'monthly_debt_report') {
    if (day.slice(0, 7) !== JSON.parse(row.payload).month || !subscribed(account, 'debts')) return null;
    return monthlyDebtReport(account, now);
  }
  if (row.type === 'debt_warning' && !subscribed(account, 'debts')) return null;
  const amount = row.type === 'debt_warning' ? debtRecords(account, now).find(({ student }) => String(student.id) === row.record_id)?.debt : undefined;
  return alertMessage(account, row, tashkentDate(row.created_at), amount);
}

export async function deliverOne({ sendMessage, sendDocument }, now, config, logger = console) {
  const stamp = now.getTime();
  const row = claim(stamp, config);
  if (!row) return null;
  let message;
  try {
    message = messageFor(row, now, config);
  } catch {
    finish(row, 'failed', stamp, 'format_error');
    if (row.type === 'daily_summary') recordSystemEvent('summary', stamp);
    logger.error('Telegram xabarini tayyorlashda xato.');
    return 'failed';
  }
  if (!message) {
    finish(row, 'failed', stamp, 'not_eligible');
    return 'skipped';
  }
  const started = Date.now();
  try {
    if (Array.isArray(message)) {
      for (const part of message) await sendMessage(row.telegram_id, part);
    } else if (typeof message === 'string') await sendMessage(row.telegram_id, message);
    else await sendDocument(row.telegram_id, message);
  } catch (error) {
    const uncertain = error?.deliveryUncertain;
    const transient = !uncertain && (!error?.status || error.status === 429 || error.status >= 500);
    const finishedAt = stamp + Math.max(0, Date.now() - started);
    const retryAfter = Math.max(0, Number(error?.retryAfter) || 0) * 1000;
    const retryAt = finishedAt + Math.max(config.retryMs, retryAfter);
    const retry = transient && row.attempts < config.attempts;
    atomic(() => {
      if (error?.status === 429) db.prepare(`INSERT INTO telegram_notification_state VALUES ('send_pause', ?)
        ON CONFLICT(key) DO UPDATE SET value=MAX(value, excluded.value)`).run(retryAt);
      finish(row, retry ? 'pending' : 'failed', retry ? retryAt : finishedAt,
        uncertain ? 'unknown_outcome' : transient ? 'temporary_error' : 'telegram_rejected');
      if (!retry && row.type === 'daily_summary') recordSystemEvent('summary', finishedAt);
    });
    logger.error('Telegram bildirishnomasini yuborishda xato.');
    return retry ? 'pending' : 'failed';
  }
  finish(row, 'sent', stamp);
  return 'sent';
}

let running;
export function startNotificationWorker(transport, { config = notificationConfig(), now = () => new Date(), logger = console } = {}) {
  if (running) return running;
  let timer;
  let task;
  let stopped = false;
  let cleanupDay;
  async function tick() {
    const date = now();
    try {
      if (config.alerts || config.daily) scanDebts(date, config);
      scheduleDaily(date, config);
      scheduleNextDayLessons(date, config);
      const day = tashkentDate(date);
      if (cleanupDay !== day) {
        const cutoff = date.getTime() - config.retentionDays * 86_400_000;
        db.prepare('DELETE FROM telegram_notification_events WHERE created_at<?').run(cutoff);
        db.prepare("DELETE FROM telegram_notification_state WHERE key LIKE 'debt:%' AND value<?")
          .run(date.getTime() - Math.max(config.debtRepeatMs, config.retentionDays * 86_400_000));
        cleanupDay = day;
      }
    } catch {
      logger.error('Telegram rejalashtirilgan vazifasida xato.');
      if (config.daily) recordSystemEvent('summary', date.getTime());
    }
    try {
      // Skip ineligible recipients quickly while limiting successful or retried sends to one per tick.
      for (let i = 0; i < 50 && !stopped; i += 1) {
        if (await deliverOne(transport, now(), config, logger) !== 'skipped') break;
      }
    } catch {
      logger.error('Telegram yuborish navbatida xato.');
    }
  }
  function schedule(wait) {
    timer = setTimeout(() => {
      if (stopped) return;
      task = tick().finally(() => { if (!stopped) schedule(config.tickMs); });
    }, wait);
    timer.unref();
  }
  running = {
    async stop() {
      if (stopped) return task;
      stopped = true;
      clearTimeout(timer);
      await task;
      running = null;
    },
  };
  schedule(0);
  return running;
}
