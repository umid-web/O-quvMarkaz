import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { db } from '../../database.js';

export function atomic(work) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = work();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrateTelegramNotifications() {
  atomic(() => {
    const name = 'telegram-notifications-v1';
    if (db.prepare('SELECT 1 FROM app_migrations WHERE name = ?').get(name)) return;
    db.exec(`
      CREATE TABLE telegram_notification_events (
        id TEXT PRIMARY KEY, type TEXT NOT NULL, collection TEXT, record_id TEXT,
        actor_id TEXT, payload TEXT NOT NULL, created_at INTEGER NOT NULL
      );
      CREATE INDEX telegram_notification_event_time ON telegram_notification_events(created_at);
      CREATE TABLE telegram_notification_deliveries (
        event_id TEXT NOT NULL REFERENCES telegram_notification_events(id) ON DELETE CASCADE,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, telegram_id TEXT NOT NULL,
        status TEXT NOT NULL CHECK(status IN ('pending','processing','sent','failed')),
        attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL, reason TEXT,
        PRIMARY KEY(event_id, account_id)
      );
      CREATE INDEX telegram_delivery_due ON telegram_notification_deliveries(status, next_at);
      CREATE TRIGGER telegram_cancel_pending_delivery AFTER DELETE ON telegram_links
      BEGIN
        UPDATE telegram_notification_deliveries SET status='failed', reason='unlinked'
        WHERE account_id=OLD.account_id AND telegram_id=OLD.telegram_id AND status='pending';
      END;
      CREATE TABLE telegram_notification_settings (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE, category TEXT NOT NULL,
        enabled INTEGER NOT NULL CHECK(enabled IN (0,1)), PRIMARY KEY(account_id, category)
      );
      CREATE TABLE telegram_debt_daily (
        day TEXT NOT NULL, student_id TEXT NOT NULL, amount REAL NOT NULL,
        PRIMARY KEY(day, student_id)
      );
      CREATE TABLE telegram_notification_state (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
    `);
    db.prepare('INSERT INTO app_migrations VALUES (?, ?)').run(name, new Date().toISOString());
  });
}

export function enqueue(type, { collection = null, record = null, actor = null, payload = {}, id = randomUUID(), now = Date.now() } = {}) {
  const insert = () => {
    const change = db.prepare(`INSERT INTO telegram_notification_events VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO NOTHING`).run(id, type, collection, record, actor, JSON.stringify(payload), now);
    if (change.changes) db.prepare(`INSERT INTO telegram_notification_deliveries (event_id, account_id, telegram_id, status, next_at)
      SELECT ?, t.account_id, t.telegram_id, 'pending', ? FROM telegram_links t JOIN accounts a ON a.id=t.account_id WHERE a.active=1`).run(id, now);
    return !!change.changes;
  };
  return db.isTransaction ? insert() : atomic(insert);
}

const creation = { 'edu-students-v1': 'student_created', 'edu-groups-v1': 'group_created',
  'edu-payments-v1': 'payment_created', 'edu-expenses-v1': 'expense_created' };
const staff = { 'edu-users-v1': 'user', 'edu-teachers-v1': 'main', 'edu-support-teachers-v1': 'support' };
const profileFields = ['firstName', 'lastName', 'status', 'roleId', 'teacherId', 'teacherType', 'phone', 'email', 'subjects', 'login', 'note'];
const payFields = ['monthlySalary', 'salary', 'salaryType', 'salaryValue', 'payType', 'payValue'];
export const tracksCollection = (key) => Object.hasOwn(creation, key) || Object.hasOwn(staff, key) || key === 'edu-salary-v1';

export function captureChanges(collection, before, after, actor, now) {
  const keyOf = (item) => String(item.id ?? item.code);
  const previous = new Map(before.map((item) => [keyOf(item), item]));
  const current = new Map(after.map((item) => [keyOf(item), item]));
  const changed = (a, b, fields) => fields.some((field) => !isDeepStrictEqual(a?.[field], b?.[field]));
  for (const [record, row] of current) {
    const old = previous.get(record);
    const emit = (type, payload) => enqueue(type, { collection, record, actor, now, payload });
    if (!old && creation[collection]) emit(creation[collection]);
    if (collection === 'edu-students-v1' && old && row.group && old.group !== row.group) emit('student_group_assigned');
    if (staff[collection]) {
      if (old ? changed(old, row, profileFields) : row.roleId !== 'owner') emit(old ? 'staff_changed' : 'staff_created');
      if (staff[collection] !== 'user') {
        const from = new Set(Array.isArray(old?.groups) ? old.groups : []);
        const to = new Set(Array.isArray(row.groups) ? row.groups : []);
        for (const group of to) if (!from.has(group)) emit('teacher_group_added', { group });
        for (const group of from) if (!to.has(group)) emit('teacher_group_removed', { group });
      }
      if (changed(old, row, payFields)) emit('salary_changed', { employee: record, employeeType: staff[collection] });
    }
    if (collection === 'edu-salary-v1' && !isDeepStrictEqual(old, row)) {
      const announce = (item) => emit('salary_changed', { employee: item.teacherId, employeeType: item.employeeType || 'main' });
      announce(row);
      if (old && (old.teacherId !== row.teacherId || (old.employeeType || 'main') !== (row.employeeType || 'main'))) announce(old);
    }
  }
  if (collection === 'edu-salary-v1') {
    for (const [record, row] of previous) if (!current.has(record)) {
      enqueue('salary_changed', { collection, record, actor, now, payload: { employee: row.teacherId, employeeType: row.employeeType || 'main' } });
    }
  }
}

export const systemMessages = {
  migration: 'Ma’lumotlar bazasi migratsiyasida xato qayd etildi.',
  business: 'Muhim biznes amalini bajarishda server xatosi qayd etildi.',
  connection: 'Telegram bot ulanishida uzilish qayd etildi.',
  summary: 'Avtomatik hisobotni yuborishda xato qayd etildi.',
};

export function recordSystemEvent(kind, now = Date.now()) {
  if (!Object.hasOwn(systemMessages, kind)) return;
  try {
    enqueue('system', { id: `system:${kind}:${Math.floor(now / 900_000)}`, payload: { kind }, now });
  } catch {
    console.error('Telegram tizim hodisasini qayd etib bo‘lmadi.');
  }
}
