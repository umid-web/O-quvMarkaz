import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

test('Telegram outbox, scope, retries and Tashkent scheduler', async (t) => {
  const folder = await mkdtemp(join(tmpdir(), 'educontrol-notifications-'));
  process.env.SQLITE_FILE = join(folder, 'test.sqlite');
  const { db } = await import('../database.js');
  const { writeStoredData } = await import('../dataStore.js');
  const { notificationConfig } = await import('../Telegram_Bot/config.js');
  const { migrateTelegramBinding, unlinkTelegram } = await import('../Telegram_Bot/binding.js');
  const { atomic, migrateTelegramNotifications, enqueue } = await import('../Telegram_Bot/notifications/events.js');
  const { alertMessage, alertSettings } = await import('../Telegram_Bot/notifications/recipients.js');
  const { scanDebts } = await import('../Telegram_Bot/notifications/debts.js');
  const { deliverOne, startNotificationWorker } = await import('../Telegram_Bot/notifications/worker.js');
  const { changeLine, scheduleDaily, summaryMessage } = await import('../Telegram_Bot/notifications/summary.js');
  const logger = { error() {} };
  const config = { ...notificationConfig({}), attempts: 2, retryMs: 2000, debtThreshold: 200000, overdueDays: 15 };
  const owner = { id: 'owner1', role_id: 'owner', active: 1 };
  const teacher = { id: 'teacher1', role_id: 'teacher', active: 1 };
  const today = new Date('2026-11-28T16:00:00Z');
  const roles = (permissions) => writeStoredData('edu-roles-v1', [{ id: 'teacher', permissions }], 1, owner.id);
  const events = () => db.prepare('SELECT * FROM telegram_notification_events ORDER BY created_at, rowid').all();
  const deliveries = () => db.prepare('SELECT * FROM telegram_notification_deliveries ORDER BY account_id, event_id').all();
  const save = (key, value) => atomic(() => writeStoredData(`edu-${key}-v1`, value, 1, owner.id, { capture: true }));
  const reset = () => db.exec('DELETE FROM telegram_notification_events; DELETE FROM telegram_notification_state; DELETE FROM telegram_notification_settings; DELETE FROM telegram_debt_daily;');
  let worker;
  t.after(async () => {
    await worker?.stop();
    db.close();
    await rm(folder, { recursive: true, force: true });
  });
  migrateTelegramBinding();
  migrateTelegramNotifications();
  migrateTelegramNotifications();
  const create = db.prepare('INSERT INTO accounts (id, username, password_hash, role_id, created_at) VALUES (?, ?, ?, ?, ?)');
  create.run(owner.id, 'owner1', 'unused', owner.role_id, today.toISOString());
  create.run(teacher.id, 'teacher1', 'unused', teacher.role_id, today.toISOString());
  const bind = (account, id) => db.prepare('INSERT INTO telegram_links VALUES (?, ?)').run(account.id, id);
  bind(owner, '100');
  roles(['students.view', 'salaries.view']);
  const student = { id: 'S1', firstName: 'Ali', lastName: 'Valiyev', status: 'active', group: 'G1', course: 'IELTS',
    enrolledAt: '2026-10-20', firstCharge: 150000, monthlyFee: 300000, phone: 'personal-data' };
  const payments = [{ id: 'P1', studentId: 'S1', amount: 100000, date: '2026-11-28', method: 'Naqd', course: 'IELTS', group: 'G1' }];

  await t.test('writes and events commit or roll back together; capture excludes unchanged records', () => {
    save('students', [student]);
    save('payments', payments);
    save('expenses', [{ id: 'E1', date: '2026-11-28', amount: 23000, category: 'other', note: 'Ijara' }]);
    save('groups', [{ code: 'G1', course: 'IELTS', startDate: '2026-11-28', status: 'active' }]);
    save('students', [student]);
    assert.deepEqual(events().map((event) => event.type), ['student_created', 'payment_created', 'expense_created', 'group_created']);
    assert.throws(() => atomic(() => {
      writeStoredData('edu-students-v1', [student, { id: 'S2' }], 2, owner.id, { capture: true });
      throw new Error('test rollback');
    }), /test rollback/);
    assert.equal(events().length, 4);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM collection_records WHERE collection_key='edu-students-v1'").get().count, 1);
    assert.match(alertMessage(owner, events()[0], '2026-11-28'), /Ali Valiyev/);
    assert.doesNotMatch(alertMessage(owner, events()[0], '2026-11-28'), /personal-data/);
    assert.match(alertMessage(owner, events()[1], '2026-11-28'), /Kurs: IELTS\nGuruh: G1/);
  });

  await t.test('ledger debt growth, threshold, overdue and alert cooldown', () => {
    reset();
    writeStoredData('edu-payments-v1', [...payments, { ...payments[0], id: 'P0', date: '2026-11-01', amount: 300000 }], 2, owner.id);
    scanDebts(new Date('2026-11-02T16:00:00Z'), config);
    writeStoredData('edu-payments-v1', payments, 3, owner.id);
    scanDebts(today, config);
    assert.deepEqual(events().map((event) => event.type), ['debt_warning']);
    assert.deepEqual(JSON.parse(events()[0].payload).reasons, ['threshold', 'increase', 'overdue']);
    scanDebts(new Date(today.getTime() + config.debtScanMs), config);
    assert.equal(events().length, 1);
    assert.equal(db.prepare("SELECT amount FROM telegram_debt_daily WHERE day='2026-11-28'").get().amount, 350000);
  });

  await t.test('Tashkent month rollover replaces queued student warnings with one scoped PDF', async () => {
    reset();
    bind(teacher, '101');
    roles(['students.view', 'debts.view']);
    const rollover = new Date('2026-11-30T19:00:00Z');
    const stamp = rollover.getTime();
    const otherStudent = { ...student, id: 'S2', group: 'G2', firstName: 'Malika', lastName: 'Karimova' };
    writeStoredData('edu-students-v1', [student, otherStudent], 2, owner.id);
    scanDebts(new Date(stamp - 1), { ...config, alerts: false });
    enqueue('debt_warning', { id: 'legacy-rollover', collection: 'edu-students-v1', record: 'S1',
      payload: { reasons: ['increase'] }, now: stamp });
    scanDebts(rollover, config);
    scanDebts(new Date(stamp + config.debtScanMs), config);
    assert.deepEqual(events().map(({ type }) => type), ['debt_warning', 'monthly_debt_report']);
    assert.ok(deliveries().filter(({ event_id }) => event_id === 'legacy-rollover').every(({ reason }) => reason === 'monthly_report'));
    const documents = [];
    const transport = {
      sendMessage: () => assert.fail('a rollover must not send a text warning'),
      sendDocument: (id, file) => documents.push([id, file]),
    };
    assert.equal(await deliverOne(transport, rollover, config, logger), 'sent');
    assert.equal(await deliverOne(transport, rollover, config, logger), 'skipped');
    assert.equal(await deliverOne(transport, rollover, config, logger), null);
    assert.equal(documents.length, 1);
    const [[recipient, file]] = documents;
    assert.equal(recipient, '100');
    assert.equal(file.filename, 'qarzdorlik-2026-12.pdf');
    assert.equal(file.mime, 'application/pdf');
    assert.equal(file.buffer.subarray(0, 5).toString(), '%PDF-');
    writeStoredData('edu-students-v1', [student], 3, owner.id);
    roles(['students.view', 'salaries.view']);
    unlinkTelegram(teacher);
  });

  await t.test('a concurrent claim sends once; temporary errors retry and stop at the configured limit', async () => {
    reset();
    const now = today.getTime();
    assert.equal(enqueue('system', { id: 'event1', payload: { kind: 'business' }, now }), true);
    assert.equal(enqueue('system', { id: 'event1', payload: { kind: 'business' }, now }), false);
    let finish;
    const pending = deliverOne({ sendMessage: () => new Promise((resolve) => { finish = resolve; }) }, today, config, logger);
    assert.equal(deliveries()[0].status, 'processing');
    assert.equal(await deliverOne({ sendMessage: () => assert.fail('duplicate') }, today, config, logger), null);
    finish();
    assert.equal(await pending, 'sent');
    assert.equal(deliveries()[0].status, 'sent');

    enqueue('system', { id: 'event2', payload: { kind: 'business' }, now });
    const limited = { sendMessage: async () => { throw Object.assign(new Error('hidden detail'), { status: 429, retryAfter: 10 }); } };
    assert.equal(await deliverOne(limited, today, config, logger), 'pending');
    assert.equal(await deliverOne(limited, new Date(now + 2000), config, logger), null);
    assert.equal(await deliverOne(limited, new Date(now + 10100), config, logger), 'failed');
    assert.equal(deliveries().find((row) => row.event_id === 'event2').attempts, 2);
  });

  await t.test('current permissions, subscriptions, salary privacy and unlink are enforced', async () => {
    reset();
    bind(teacher, '101');
    const salary = { type: 'salary_changed', payload: JSON.stringify({ employeeType: 'main', employee: 'another' }) };
    assert.equal(alertMessage(teacher, salary), null);
    assert.match(alertMessage(owner, salary), /Ish haqi/);
    assert.match(alertSettings(owner, 'payments off'), /payments.*o‘chiq/);
    alertSettings(owner, 'students off');
    assert.match(alertSettings(owner, 'system off'), /o‘chirib bo‘lmaydi/);
    const now = today.getTime();
    enqueue('student_created', { id: 'student', collection: 'edu-students-v1', record: 'S1', now });
    roles(['salaries.view']);
    const unexpected = { sendMessage: () => assert.fail('ineligible recipient') };
    assert.equal(await deliverOne(unexpected, today, config, logger), 'skipped');
    assert.equal(await deliverOne(unexpected, today, config, logger), 'skipped');
    enqueue('salary_changed', { id: 'salary', payload: JSON.parse(salary.payload), now });
    unlinkTelegram(owner);
    assert.equal(deliveries().find((row) => row.event_id === 'salary' && row.account_id === owner.id).reason, 'unlinked');
    assert.equal(await deliverOne(unexpected, today, config, logger), 'skipped');
    bind(owner, '100');
    unlinkTelegram(teacher);
  });

  await t.test('daily report starts at 21:00 Tashkent, repeats once and avoids division by zero', () => {
    reset();
    assert.equal(scheduleDaily(new Date(today.getTime() - 1000), config), false);
    assert.equal(scheduleDaily(today, config), true);
    assert.equal(scheduleDaily(new Date(today.getTime() + 1000), config), false);
    assert.match(changeLine('Tushum', 200, 0), /oldingi qiymat nol/);
    assert.doesNotMatch(changeLine('Tushum', 200, 0), /Infinity|NaN|%/);
    const text = summaryMessage(owner, today);
    assert.match(text, /2026-11-28/);
    assert.match(text, /Faol o‘quvchilar — 1/);
    assert.match(text, /To‘lovlar soni — 1/);
    assert.match(text, /Sof foyda.*77\D?000/);
    assert.match(text, /Jami qarzdorlik — oldingi davr ma’lumoti mavjud emas/);
    roles(['reports.view', 'students.view', 'debts.view']);
    const debtOnly = summaryMessage(teacher, today);
    assert.match(debtOnly, /Jami qarzdorlik/);
    assert.doesNotMatch(debtOnly, /Tushum|Xarajat|To‘lovlar soni/);
    roles(['students.view', 'salaries.view']);
  });

  await t.test('restart retains pending work and never blindly resends an abandoned processing row', async () => {
    reset();
    const now = today.getTime();
    enqueue('system', { id: 'abandoned', payload: { kind: 'business' }, now });
    db.prepare("UPDATE telegram_notification_deliveries SET status='processing', next_at=?").run(now - 1);
    enqueue('system', { id: 'queued', payload: { kind: 'migration' }, now });
    const messages = [];
    let sent;
    const delivered = new Promise((resolve) => { sent = resolve; });
    worker = startNotificationWorker({ sendMessage: async (id, text) => { messages.push([id, text]); sent(); } },
      { config: { ...config, alerts: false, daily: false }, now: () => today, logger });
    assert.equal(startNotificationWorker({}, { config }), worker);
    await Promise.race([delivered, delay(1000, undefined, { ref: false }).then(() => assert.fail('worker did not start'))]);
    await worker.stop();
    worker = null;
    assert.equal(deliveries().find((row) => row.event_id === 'abandoned').reason, 'unknown_outcome');
    assert.equal(deliveries().find((row) => row.event_id === 'queued').status, 'sent');
    assert.deepEqual(messages.map(([id]) => id), ['100']);
    assert.equal(scheduleDaily(today, config), true);
    assert.equal(scheduleDaily(today, config), false);
  });

  await t.test('Telegram sends to a private chat ID and treats ambiguous responses as terminal', async () => {
    reset();
    const { startTelegramBot } = await import('../Telegram_Bot/index.js');
    const requests = [];
    const bot = startTelegramBot({ config: { enabled: true, token: 'test:mock' }, logger, fetchRequest: async (url, options) => {
      const method = new URL(url).pathname.split('/').at(-1);
      if (method === 'getMe') return Response.json({ ok: true, result: { id: 900, username: 'educontrol_test_bot' } });
      if (method === 'getUpdates') {
        await delay(60_000, undefined, { signal: options.signal, ref: false });
        return Response.json({ ok: true, result: [] });
      }
      requests.push(options.body instanceof FormData ? options.body : JSON.parse(options.body));
      if (requests.length === 2) return Response.json({ ok: true });
      throw new DOMException('test timeout', 'TimeoutError');
    } });
    try {
      enqueue('system', { id: 'transport', payload: { kind: 'connection' }, now: today.getTime() });
      assert.equal(await deliverOne(bot, today, config, logger), 'failed');
      assert.equal(deliveries()[0].reason, 'unknown_outcome');
      assert.equal(await deliverOne(bot, new Date(today.getTime() + config.retryMs), config, logger), null);
      assert.equal(requests.length, 1);
      assert.equal(requests[0].chat_id, 100);
      assert.match(requests[0].text, /ulanishida uzilish/);
      enqueue('system', { id: 'malformed', payload: { kind: 'connection' }, now: today.getTime() });
      assert.equal(await deliverOne(bot, today, config, logger), 'failed');
      assert.equal(deliveries().find((row) => row.event_id === 'malformed').reason, 'unknown_outcome');
      enqueue('monthly_debt_report', { id: 'pdf-timeout', payload: { month: '2026-11' }, now: today.getTime() });
      assert.equal(await deliverOne(bot, today, config, logger), 'failed');
      assert.equal(deliveries().find((row) => row.event_id === 'pdf-timeout').reason, 'unknown_outcome');
      assert.equal(requests[2].get('chat_id'), '100');
      assert.equal(requests[2].get('document').name, 'qarzdorlik-2026-11.pdf');
    } finally {
      await bot.stop();
    }
  });
});
