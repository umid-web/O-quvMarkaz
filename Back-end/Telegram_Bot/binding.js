import { randomBytes } from 'node:crypto';
import { db } from '../database.js';
import { digest, isActiveSession } from '../security.js';
import { roleFor } from '../permissions.js';
import { writeAudit } from '../audit.js';
import { fail } from '../http.js';
import { telegramConfig } from './config.js';

const attemptWindow = 15 * 60_000;
const migration = 'telegram-binding-v1';
export const codePattern = /^EDU-[0-9A-F]{32}$/i;

function transaction(run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function migrateTelegramBinding() {
  transaction(() => {
    if (db.prepare('SELECT 1 FROM app_migrations WHERE name = ?').get(migration)) return;
    db.exec(`
      CREATE TABLE telegram_links (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        telegram_id TEXT NOT NULL UNIQUE
      );
      CREATE TABLE telegram_binding_codes (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
        code_hash TEXT NOT NULL UNIQUE,
        expires_at INTEGER NOT NULL
      );
      CREATE TABLE telegram_binding_attempts (
        telegram_id TEXT PRIMARY KEY, failures INTEGER NOT NULL, resets_at INTEGER NOT NULL
      );
      CREATE INDEX telegram_attempts_expiry ON telegram_binding_attempts(resets_at);
      CREATE TRIGGER telegram_revoke_account_credentials
      AFTER UPDATE OF password_hash, active ON accounts
      WHEN OLD.password_hash <> NEW.password_hash OR NEW.active = 0
      BEGIN
        DELETE FROM telegram_links WHERE account_id = NEW.id;
        DELETE FROM telegram_binding_codes WHERE account_id = NEW.id;
      END;
    `);
    db.prepare('INSERT INTO app_migrations (name, applied_at) VALUES (?, ?)').run(migration, new Date().toISOString());
  });
}

function eligible(account) {
  return account?.active && account.role_id !== 'student' && roleFor(account).permissions.length > 0;
}

function activeSession(accountId, sessionHash, now) {
  const session = db.prepare('SELECT created_at, expires_at FROM sessions WHERE token_hash = ? AND account_id = ?')
    .get(sessionHash, accountId);
  return isActiveSession(session, now);
}

function linkFor(accountId) {
  return db.prepare('SELECT telegram_id FROM telegram_links WHERE account_id = ?').get(accountId);
}

export function telegramStatus(account) {
  const config = telegramConfig();
  const enabled = config.enabled && !!eligible(account);
  return { enabled, linked: !!linkFor(account.id), botUrl: enabled ? config.url : null };
}

export function issueBindingCode(account, sessionToken) {
  const config = telegramConfig();
  if (!config.enabled) throw fail(503, 'telegram_disabled', 'Telegram bot sozlanmagan.');
  if (!eligible(account)) throw fail(403, 'forbidden', 'Telegram botdan foydalanish huquqi yo‘q.');
  return transaction(() => {
    const now = Date.now();
    const sessionHash = digest(sessionToken);
    if (!activeSession(account.id, sessionHash, now)) throw fail(401, 'unauthorized', 'Sessiya tugagan. Qayta tizimga kiring.');
    if (linkFor(account.id)) throw fail(409, 'telegram_linked', 'Avval mavjud Telegram bog‘lanishini uzing.');
    const code = `EDU-${randomBytes(16).toString('hex').toUpperCase()}`;
    const expires = now + config.ttlMs;
    db.prepare(`INSERT INTO telegram_binding_codes (account_id, session_hash, code_hash, expires_at) VALUES (?, ?, ?, ?)
      ON CONFLICT(account_id) DO UPDATE SET session_hash=excluded.session_hash, code_hash=excluded.code_hash, expires_at=excluded.expires_at`)
      .run(account.id, sessionHash, digest(code), expires);
    writeAudit(account, 'telegram', 'issue_code', 'Telegram bog‘lash kodi yaratildi');
    return { code, expiresAt: new Date(expires).toISOString() };
  });
}

export function redeemBindingCode(telegramId, code) {
  const config = telegramConfig();
  if (!config.enabled || !/^[1-9][0-9]{0,15}$/.test(telegramId)) return 'invalid';
  return transaction(() => {
    const now = Date.now();
    db.prepare('DELETE FROM telegram_binding_attempts WHERE resets_at <= ?').run(now);
    const attempt = db.prepare('SELECT failures FROM telegram_binding_attempts WHERE telegram_id = ?').get(telegramId);
    if ((attempt?.failures ?? 0) >= config.maxAttempts) return 'limited';
    const candidate = codePattern.test(code) ? db.prepare(`
      SELECT a.id, a.username, a.role_id, a.active, c.session_hash
      FROM telegram_binding_codes c JOIN accounts a ON a.id = c.account_id
      WHERE c.code_hash = ? AND c.expires_at > ?
    `).get(digest(code.toUpperCase()), now) : null;
    if (!eligible(candidate) || !activeSession(candidate.id, candidate.session_hash, now)) {
      db.prepare(`INSERT INTO telegram_binding_attempts VALUES (?, 1, ?)
        ON CONFLICT(telegram_id) DO UPDATE SET failures = failures + 1`).run(telegramId, now + attemptWindow);
      return 'invalid';
    }
    if (linkFor(candidate.id) || db.prepare('SELECT 1 FROM telegram_links WHERE telegram_id = ?').get(telegramId)) return 'conflict';
    db.prepare('DELETE FROM telegram_binding_codes WHERE account_id = ?').run(candidate.id);
    db.prepare('INSERT INTO telegram_links (account_id, telegram_id) VALUES (?, ?)').run(candidate.id, telegramId);
    db.prepare('DELETE FROM telegram_binding_attempts WHERE telegram_id = ?').run(telegramId);
    writeAudit(candidate, 'telegram', 'link', 'Telegram akkaunti bog‘landi');
    return 'linked';
  });
}

export function linkedAccount(telegramId) {
  const account = db.prepare(`SELECT a.id, a.username, a.role_id, a.active
    FROM telegram_links t JOIN accounts a ON a.id = t.account_id WHERE t.telegram_id = ?`).get(telegramId);
  return eligible(account) ? account : null;
}

export function linkedTelegramId(account) {
  return eligible(account) ? linkFor(account.id)?.telegram_id ?? null : null;
}

export function unlinkTelegram(account) {
  transaction(() => {
    const link = db.prepare('DELETE FROM telegram_links WHERE account_id = ?').run(account.id);
    const code = db.prepare('DELETE FROM telegram_binding_codes WHERE account_id = ?').run(account.id);
    if (link.changes || code.changes) writeAudit(account, 'telegram', 'unlink', 'Telegram bog‘lanishi bekor qilindi');
  });
}
