function setting(value, fallback, min, max) {
  const number = Number(value);
  return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
}

export function telegramConfig(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const enabled = !!token && (env.TELEGRAM_BOT_ENABLED || 'true').trim().toLowerCase() === 'true';
  const username = env.TELEGRAM_BOT_USERNAME?.trim().replace(/^@/, '');
  return {
    token,
    enabled,
    url: enabled && /^[a-zA-Z0-9_]{5,32}$/.test(username || '') ? `https://t.me/${username}` : null,
    ttlMs: setting(env.TELEGRAM_BINDING_CODE_TTL, 300, 30, 900) * 1000,
    maxAttempts: setting(env.TELEGRAM_BINDING_MAX_ATTEMPTS, 5, 1, 20),
  };
}

export function notificationConfig(env = process.env) {
  const time = env.TELEGRAM_SUMMARY_TIME?.trim();
  const scheduleTime = env.TELEGRAM_SCHEDULE_TIME?.trim();
  return {
    alerts: env.TELEGRAM_ALERTS_ENABLED?.trim().toLowerCase() !== 'false',
    daily: env.TELEGRAM_DAILY_SUMMARY_ENABLED?.trim().toLowerCase() !== 'false',
    time: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time || '') ? time : '22:00',
    scheduleTime: /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(scheduleTime || '') ? scheduleTime : '23:00',
    tickMs: setting(env.TELEGRAM_NOTIFICATION_TICK_SECONDS, 5, 2, 60) * 1000,
    attempts: setting(env.TELEGRAM_NOTIFICATION_MAX_ATTEMPTS, 5, 1, 20),
    retryMs: setting(env.TELEGRAM_NOTIFICATION_RETRY_SECONDS, 30, 2, 86400) * 1000,
    debtScanMs: setting(env.TELEGRAM_DEBT_SCAN_MINUTES, 5, 1, 1440) * 60_000,
    debtThreshold: setting(env.TELEGRAM_DEBT_THRESHOLD_UZS, 500000, 1, 1_000_000_000),
    debtIncrease: setting(env.TELEGRAM_DEBT_INCREASE_UZS, 100000, 1, 1_000_000_000),
    overdueDays: setting(env.TELEGRAM_DEBT_OVERDUE_DAYS, 30, 1, 365),
    debtRepeatMs: setting(env.TELEGRAM_DEBT_REPEAT_HOURS, 168, 1, 8760) * 3600_000,
    retentionDays: setting(env.TELEGRAM_NOTIFICATION_RETENTION_DAYS, 90, 7, 365),
  };
}
