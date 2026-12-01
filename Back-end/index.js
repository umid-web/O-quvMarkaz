import { randomUUID } from 'node:crypto';
import { PORT, HOST } from './config.js';
import { fail } from './http.js';
import { createWebApp } from './webApp.js';
import { createApplicationServer, safeErrorDetails } from './serverLifecycle.js';
const bootstrap = async (db) => {
  const owner = db.prepare("SELECT id FROM accounts WHERE role_id = 'owner' LIMIT 1").get();
  if (owner) return;
  const username = process.env.BOOTSTRAP_ADMIN_USERNAME;
  const password = process.env.BOOTSTRAP_ADMIN_PASSWORD;
  if (!username || !password || password.length < 10) {
    console.error('First run: set BOOTSTRAP_ADMIN_USERNAME and BOOTSTRAP_ADMIN_PASSWORD (at least 10 characters).');
    throw Object.assign(new Error('Initial administrator configuration is missing.'), { code: 'ERR_BOOTSTRAP_CONFIG' });
  }
  if (!/^[a-zA-Z0-9._-]{3,80}$/.test(username)) {
    console.error('BOOTSTRAP_ADMIN_USERNAME must be 3–80 letters, digits, dot, underscore, or hyphen.');
    throw Object.assign(new Error('Initial administrator username is invalid.'), { code: 'ERR_BOOTSTRAP_CONFIG' });
  }
  const { hashPassword } = await import('./security.js');
  const passwordHash = await hashPassword(password);
  if (finishing) return;
  db.prepare('INSERT INTO accounts (id, username, password_hash, role_id, active, created_at) VALUES (?, ?, ?, ?, 1, ?)')
    .run(randomUUID(), username, passwordHash, 'owner', new Date().toISOString());
  console.log('Created the initial administrator account.');
};

const webApp = process.env.WEB_DIR ? createWebApp(process.env.WEB_DIR) : null;
let db;
let routeHandler;
let finishing;
let telegramBot;
let notificationWorker;
let recordSystemEvent;
const application = createApplicationServer({
  handler: (req, res) => {
    if (webApp?.(req, res)) return undefined;
    if (!routeHandler) throw fail(503, 'server_starting', 'Server ishga tushmoqda.');
    return routeHandler(req, res, { sendDocument: telegramBot?.sendDocument });
  },
  closeResources: async () => {
    try { await notificationWorker?.stop(); }
    finally {
      try { await telegramBot?.stop(); }
      finally { db?.close(); }
    }
  },
  onFatalError: () => finish(1, 'server_error'),
  onRequestError(req) {
    if (['POST', 'PUT', 'DELETE'].includes(req.method) && /^\/api\/(?:state|records|admin\/accounts)(?:[/?]|$)/.test(req.url)) {
      recordSystemEvent?.('business');
    }
  },
});
function finish(exitCode, reason) {
  if (!finishing) {
    finishing = application.shutdown(reason).then(() => process.exit(exitCode), () => process.exit(1));
  }
  return finishing;
}
process.on('SIGINT', () => { void finish(0, 'SIGINT'); });
process.on('SIGTERM', () => { void finish(0, 'SIGTERM'); });

async function start() {
  const address = await application.listen({ port: PORT, host: HOST });
  ({ db } = await import('./database.js'));
  await bootstrap(db);
  if (finishing) return;
  const { migrateAdminAccountCreation, migrateEmployeeChatAccess, migrateInvitedAccountsToActive, migrateTeacherGroupAccess, migrateTeacherDirectories } = await import('./migrations.js');
  const { handler } = await import('./routes.js');
  if (finishing) return;
  const { migrateTelegramBinding } = await import('./Telegram_Bot/binding.js');
  const events = await import('./Telegram_Bot/notifications/events.js');
  if (finishing) return;
  migrateTelegramBinding();
  events.migrateTelegramNotifications();
  recordSystemEvent = events.recordSystemEvent;
  try {
    migrateEmployeeChatAccess();
    migrateAdminAccountCreation();
    migrateInvitedAccountsToActive();
    migrateTeacherGroupAccess();
    migrateTeacherDirectories();
  } catch (error) {
    recordSystemEvent('migration');
    throw error;
  }
  // A fresh application run must require a fresh sign-in, rather than reuse
  // cookies issued by an earlier server process.
  db.prepare('DELETE FROM sessions').run();
  routeHandler = handler;
  console.log(`EduControl API listening on http://${HOST}:${address.port}`);
  if (process.env.TELEGRAM_BOT_TOKEN?.trim()) {
    try {
      const { startTelegramBot } = await import('./Telegram_Bot/index.js');
      const { startNotificationWorker } = await import('./Telegram_Bot/notifications/worker.js');
      if (!finishing) {
        telegramBot = startTelegramBot({ onDisconnect: () => recordSystemEvent('connection') });
        if (telegramBot) notificationWorker = startNotificationWorker(telegramBot);
      }
    } catch {
      console.error('Telegram botni ishga tushirib bo‘lmadi.');
    }
  }
}

try {
  await start();
} catch (error) {
  if (error.code === 'EADDRINUSE') {
    console.error(`EduControl API: ${PORT}-port band. API avvaldan ishlayotgan bo‘lsa, mavjud serverdan foydalaning.`);
  } else {
    console.error(JSON.stringify({ time: new Date().toISOString(), event: 'startup_failed', ...safeErrorDetails(error) }));
  }
  await finish(1, 'startup_failure');
}
