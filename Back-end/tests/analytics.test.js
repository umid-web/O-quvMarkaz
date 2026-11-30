import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import ExcelJS from 'exceljs';

test('analytics, exports and Telegram reports use the same scoped data', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'educontrol-analytics-'));
  process.env.SQLITE_FILE = join(directory, 'test.sqlite');
  process.env.TELEGRAM_BOT_TOKEN = 'test:mock';
  process.env.TELEGRAM_BOT_ENABLED = 'true';
  const { db } = await import('../database.js');
  const { writeStoredData } = await import('../dataStore.js');
  const { digest } = await import('../security.js');
  const { handler } = await import('../routes.js');
  const { createApplicationServer } = await import('../serverLifecycle.js');
  const { linkedAccount, migrateTelegramBinding, unlinkTelegram } = await import('../Telegram_Bot/binding.js');
  const { handleAnalyticsCommand } = await import('../Telegram_Bot/analytics.js');
  const { startTelegramBot } = await import('../Telegram_Bot/index.js');
  const { analyticsRange, buildAnalytics } = await import('../analytics/service.js');
  const { createAnalyticsPdf, createAnalyticsExcel, prepareExport } = await import('../analytics/export.js');
  const date = new Date('2025-11-28T17:00:00Z');
  const range = { from: '2025-11-24', to: '2025-11-28' };
  const owner = { id: 'a1', role_id: 'owner', active: 1 };
  const teacher = { id: 'a2', role_id: 'teacher', active: 1 };
  const save = (key, value) => writeStoredData(`edu-${key}-v1`, value, 1, owner.id);
  let sendError = false;
  const sent = [];
  const app = createApplicationServer({
    handler: (req, res) => handler(req, res, { sendDocument: async (id, file) => {
      if (sendError) throw new Error('private transport detail');
      sent.push({ id, ...file });
    } }),
    logger: {}, closeResources: () => db.close(),
  });
  t.after(async () => { await app.shutdown(); await rm(directory, { recursive: true, force: true }); });
  migrateTelegramBinding();
  const insert = db.prepare('INSERT INTO accounts (id, username, password_hash, role_id, created_at) VALUES (?, ?, ?, ?, ?)');
  const sessions = new Map();
  for (const account of [owner, teacher]) {
    const token = randomBytes(32).toString('base64url');
    sessions.set(account.id, token);
    insert.run(account.id, account.id, 'test-hash', account.role_id, date.toISOString());
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(digest(token), account.id, Date.now() + 60_000, new Date().toISOString());
  }
  const bind = db.prepare('INSERT INTO telegram_links VALUES (?, ?)');
  bind.run(owner.id, '100');
  bind.run(teacher.id, '101');
  const teacherPermissions = ['reports.view', 'reports.export', 'teachers.view', 'groups.view', 'attendance.view', 'students.view'];
  save('roles', [{ id: 'teacher', permissions: teacherPermissions }]);
  save('teachers', [{ id: 't1', firstName: 'O‘tkir', lastName: 'G‘aniyev', status: 'active', hiredAt: '2025-11-24', salaryValue: 300000, groups: ['G1'] },
    { id: 't2', firstName: 'Ikkinchi', status: 'left', groups: ['G2'] }]);
  save('support-teachers', [{ id: 's1', firstName: 'Yordamchi', status: 'vacation', groups: ['G1'] }]);
  save('users', [{ id: teacher.id, roleId: 'teacher', teacherType: 'main', teacherId: 't1', firstName: 'O‘tkir', status: 'active' },
    { id: 'u3', firstName: 'Xodima', status: 'active', roleId: 'reception', createdAt: '2025-11-26' }]);
  save('groups', [{ code: 'G1', course: 'IELTS', startDate: '2025-11-01', status: 'active', end: '14:00', days: [1, 3, 5] },
    { code: 'G2', course: 'CEFR', startDate: '2025-11-01', status: 'archived', days: [] }]);
  save('students', [{ id: 'a', group: 'G1', course: 'IELTS', status: 'active', enrolledAt: '2025-11-25', firstCharge: 500000, debt: 99 },
    { id: 'b', group: 'G1', status: 'active' }, { id: 'c', group: 'G2', status: 'active' }]);
  save('attendance', { 'G1|2025-11-24': { a: 'p', b: 'a', lessonStatus: 'held' }, 'G1|2025-11-26': { a: 'p', b: 'p' },
    'G1|2025-11-28': { lessonStatus: 'not_held' }, 'G1|2025-11-19': { a: 'p' }, 'G2|2025-11-24': { c: 'p' } });
  save('payments', [{ id: 'p1', studentId: 'a', amount: 200000, date: '2025-11-25', group: 'G1', course: 'IELTS' },
    { id: 'p2', studentId: 'c', amount: 100000, date: '2025-11-27', group: 'G2', course: 'CEFR' }]);
  save('expenses', [{ id: 'e1', amount: 20000, date: '2025-11-25' }]);
  save('salary', [{ id: 's1', employeeType: 'main', teacherId: 't1', amount: 35000, kind: 'bonus', month: '2025-11' },
    { id: 's2', employeeType: 'main', teacherId: 't1', amount: 5000, kind: 'penalty', month: '2025-11' }]);
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  const request = (path, account, body) => fetch(`http://127.0.0.1:${port}/api${path}`, {
    method: body ? 'POST' : 'GET', headers: {
      ...(account ? { Cookie: `educontrol_session=${sessions.get(account.id)}` } : {}),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    }, body: body && JSON.stringify(body),
  });
  const find = (report, id) => report.tables.find((table) => table.id === id);

  await t.test('staff, teacher groups, attendance and KPIs respect filters and missing data', () => {
    const report = buildAnalytics(owner, 'overview', range, date);
    const metrics = Object.fromEntries(report.metrics);
    assert.equal(metrics['Jami xodimlar'], 4);
    assert.equal(metrics['Faol xodimlar'], 2);
    assert.equal(metrics['Faoliyatini to‘xtatgan xodimlar'], 1);
    assert.equal(metrics['Faol o‘qituvchilar'], 1);
    assert.deepEqual(find(report, 'Teachers').rows[0].slice(2, 8), [1, 2, 2, 1, 75, 66.7]);
    assert.deepEqual(find(report, 'KPI').rows[1], ['G2', 100, null, 1, null]);
    assert.equal(find(report, 'Salary'), undefined);
    const narrowed = buildAnalytics(teacher, 'kpi', range, date);
    assert.deepEqual(find(narrowed, 'KPI').rows.map((row) => row[0]), ['G1']);
    assert.equal(find(buildAnalytics(owner, 'kpi', { from: '2025-11-23', to: '2025-11-23' }, date), 'KPI').rows[0][1], null);
    assert.throws(() => analyticsRange({ ...range, to: '2025-11-31' }, date), { status: 400 });
    assert.throws(() => analyticsRange({ ...range, from: '2024-11-24' }, date), { status: 400 });
  });

  await t.test('finance and salaries use existing ledger and payroll formulas', () => {
    const report = buildAnalytics(owner, 'finance', range, date);
    const metrics = Object.fromEntries(report.metrics);
    assert.deepEqual(metrics, { Tushum: 300000, 'Jurnaldagi xarajatlar': 20000, 'To‘langan ish haqi va avans': 0,
      'Jami chiqim': 20000, 'Sof foyda': 280000, 'Jami qarzdorlik': 300000 });
    const scoped = Object.fromEntries(buildAnalytics(owner, 'finance', { ...range, group: 'G1' }, date).metrics);
    assert.equal(scoped.Tushum, 200000);
    assert.equal(scoped['Jami chiqim'], undefined);
    assert.deepEqual(find(buildAnalytics(owner, 'salary', range, date), 'Salary').rows[0].slice(2), [300000, 35000, 5000, 330000, 0, 330000]);
    assert.throws(() => buildAnalytics(teacher, 'salary', range, date), { status: 403 });
  });

  await t.test('PDF embeds Unicode mapping, and Excel reopens with typed data, panes, filters and totals', async () => {
    const report = buildAnalytics(owner, 'overview', range, date);
    const pdf = createAnalyticsPdf(report);
    assert.match(pdf.toString('latin1', 0, 12), /^%PDF-/);
    assert.ok(pdf.includes(Buffer.from('/ToUnicode')));
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await createAnalyticsExcel(report));
    assert.ok(['Dashboard', 'Employees', 'Teachers', 'Groups', 'Attendance', 'Finance', 'KPI'].every((id) => workbook.getWorksheet(id)));
    assert.equal(workbook.getWorksheet('Teachers').getCell('A5').value, 'O‘tkir G‘aniyev');
    assert.equal(workbook.getWorksheet('Teachers').views[0].ySplit, 4);
    assert.ok(workbook.getWorksheet('Teachers').autoFilter);
    assert.equal(workbook.getWorksheet('Attendance').getCell('A5').numFmt, 'yyyy-mm-dd');
    assert.ok(workbook.getWorksheet('Attendance').getCell('A5').value instanceof Date);
    assert.equal(workbook.getWorksheet('Payments').getCell('D5').value, 200000);
    assert.match(workbook.getWorksheet('Payments').getCell('D5').numFmt, /UZS/);
    assert.deepEqual(workbook.getWorksheet('Payments').getCell('D7').value, { formula: 'SUM(D5:D6)', result: 300000 });
    assert.equal(workbook.getWorksheet('Salary'), undefined);
  });

  await t.test('HTTP authentication, export controls, audit and Telegram link checks', async () => {
    assert.equal((await request('/analytics/overview')).status, 401);
    assert.equal((await request('/analytics/groups?from=2025-99-20&to=2025-11-28', owner)).status, 400);
    assert.equal((await request('/reports/pdf', teacher, { ...range, type: 'salary' })).status, 403);
    assert.equal((await request('/reports/excel', teacher, { ...range, type: 'salary' })).status, 403);
    const pdf = await request('/reports/pdf', owner, { ...range, type: 'overview' });
    assert.equal(pdf.headers.get('content-type'), 'application/pdf');
    assert.ok((await pdf.arrayBuffer()).byteLength > 1000);
    const xlsx = await request('/reports/excel', owner, { ...range, type: 'groups' });
    assert.match(xlsx.headers.get('content-disposition'), /educontrol-groups-2025-11-24-2025-11-28.xlsx/);
    await xlsx.arrayBuffer();
    assert.equal((await request('/reports/excel', owner, { ...range, type: 'groups', destination: 'telegram' })).status, 200);
    assert.equal(sent[0].id, '100');
    sendError = true;
    const failure = await request('/reports/pdf', owner, { ...range, type: 'groups', destination: 'telegram' });
    assert.equal(failure.status, 502);
    assert.doesNotMatch(await failure.text(), /private transport detail/);
    sendError = false;
    unlinkTelegram(owner);
    assert.equal((await request('/reports/pdf', owner, { ...range, type: 'groups', destination: 'telegram' })).status, 409);
    assert.ok(db.prepare("SELECT 1 FROM audit_events WHERE action='export_download'").get());
    bind.run(owner.id, '100');
  });

  await t.test('Telegram commands produce private multipart files and recheck permission before sending', async () => {
    const uploads = [];
    const bot = startTelegramBot({ fetchRequest: async (url, options) => {
      const method = new URL(url).pathname.split('/').at(-1);
      if (method === 'getMe') return Response.json({ ok: true, result: { id: 900, username: 'test_bot' } });
      if (method === 'getUpdates') return new Promise((_resolve, reject) => options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true }));
      uploads.push(options.body);
      return Response.json({ ok: true, result: {} });
    } });
    try {
      const forOwner = () => linkedAccount('100');
      const send = (file) => bot.sendDocument('100', file);
      for (const format of ['pdf', 'excel']) await handleAnalyticsCommand(`/export ${format} groups 2025-11-24 2025-11-28`, forOwner, () => {}, send);
      assert.equal(uploads.length, 2);
      assert.equal(uploads[0].get('chat_id'), '100');
      assert.match(uploads[0].get('document').name, /\.pdf$/);
      assert.match(uploads[1].get('document').name, /\.xlsx$/);
      await assert.rejects(handleAnalyticsCommand('/export pdf salary', () => linkedAccount('101'), () => {}, send), { status: 403 });
      await assert.rejects(prepareExport(() => null, 'groups', 'excel', range), { status: 403 });
      await assert.rejects(prepareExport((() => { let calls = 0; return () => ++calls === 1 ? owner : null; })(), 'groups', 'excel', range), { status: 403 });
      assert.equal(uploads.length, 2);
    } finally { await bot.stop(); }
  });
});
