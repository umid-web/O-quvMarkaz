import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { paymentLedger } from '../../Front-end/src/admin/pages/students/paymentLedger.js';

test('Telegram finance, scoped Smart Search and grounded AI', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'educontrol-telegram-reports-'));
  process.env.SQLITE_FILE = join(directory, 'test.sqlite');
  const { db } = await import('../database.js');
  const { writeStoredData } = await import('../dataStore.js');
  const { handleReportRequest } = await import('../reports.js');
  const { financeData, financeListTable, formatFinance, periodRange } = await import('../Telegram_Bot/finance.js');
  const { parseSearch, search, searchAll, searchAllTables, searchPage } = await import('../Telegram_Bot/search.js');
  const { answerAI, aiUnavailable, localQuestion, runAssistantTool } = await import('../Telegram_Bot/assistant.js');
  t.after(async () => {
    db.close();
    await rm(directory, { recursive: true, force: true });
  });

  const owner = { id: 'admin1', role_id: 'owner', active: 1 };
  const teacher = { id: 'user1', role_id: 'teacher', active: 1 };
  const now = new Date('2026-11-27T20:00:00Z'); // 28 November in Tashkent
  const save = (key, value) => writeStoredData(`edu-${key}-v1`, value, 1, owner.id);
  const students = [
    { id: 's1', firstName: 'Ali', lastName: 'Aliyev', phone: '+998 (90) 123-45-67', group: 'IELTS-1', course: 'IELTS',
      status: 'active', enrolledAt: '2026-10-15', monthlyFee: 300000, firstCharge: 150000, debt: 22 },
    { id: 's2', firstName: 'Malika', lastName: 'Olimova', group: 'CEFR-1', course: 'CEFR',
      status: 'active', enrolledAt: '2026-11-15', monthlyFee: 300000, firstCharge: 100000, debt: 99 },
  ];
  const payments = [
    { id: 'p1', studentId: 's1', date: '2026-11-28', amount: 200000, group: 'IELTS-1', course: 'IELTS' },
    { id: 'p2', studentId: 's2', date: '2026-11-21', amount: 130000, group: 'CEFR-1', course: 'CEFR' },
    { id: 'p3', studentId: 's1', date: '2026-10-27', amount: 50000 },
  ];
  save('students', students);
  save('payments', payments);
  save('expenses', [{ id: 'e1', date: '2026-11-28', amount: 15000 }, { id: 'e2', date: '2026-11-04', amount: 25000 }]);
  save('salary', [
    { id: 'sal1', teacherId: 't1', kind: 'pay', month: '2026-10', date: '2026-11-28', amount: 60000 },
    { id: 'sal2', teacherId: 't2', employeeType: 'support', kind: 'advance', date: '2026-11-04', amount: 20000 },
    { id: 'sal3', teacherId: 't1', kind: 'bonus', date: '2026-11-28', amount: 10000 },
    { id: 'sal4', teacherId: 't1', kind: 'penalty', date: '2026-11-28', amount: 5000 },
    { id: 'sal5', teacherId: 't1', kind: 'pay', date: '2026-10-27', amount: 60000 },
  ]);
  save('groups', [{ code: 'IELTS-1', course: 'IELTS' }, { code: 'CEFR-1', course: 'CEFR' }]);
  save('courses', [{ id: 'c1', name: 'IELTS', subject: 'Ingliz tili' }]);
  save('teachers', [{ id: 't1', firstName: 'Dilshod', groups: ['IELTS-1'], salaryValue: 777777 }]);
  save('support-teachers', [{ id: 't2', firstName: 'Sardor', groups: ['IELTS-1'], payValue: 444444 }]);
  save('users', [
    { id: teacher.id, firstName: 'Dilshod', roleId: 'teacher', teacherId: 't1', teacherType: 'main', monthlySalary: 999999 },
    { id: owner.id, firstName: 'Dasturchi', roleId: 'owner', roleName: 'Super admin' },
  ]);
  const teacherPermissions = ['students.view', 'groups.view', 'teachers.view', 'debts.view', 'payments.view'];
  save('roles', [{ id: 'teacher', permissions: teacherPermissions }]);

  function apiReport(range) {
    let payload;
    handleReportRequest({ method: 'GET' }, {
      writeHead(status) { assert.equal(status, 200); },
      end(body) { payload = JSON.parse(body); },
    }, new URL(`http://localhost/api/reports/finance?${new URLSearchParams(range)}`), owner);
    return payload.finance;
  }

  await t.test('daily and monthly totals match API; differences, rankings and scoped history are computed', () => {
    for (const [period, expected] of [['day', { income: 200000, expenses: 15000, payroll: 60000, outflow: 75000, net: 125000 }],
      ['month', { income: 330000, expenses: 40000, payroll: 80000, outflow: 120000, net: 210000 }]]) {
      const report = financeData(owner, 'summary', period, now);
      const { income, expenses, payroll, outflow, net } = apiReport(report.range);
      assert.deepEqual(report.values, { income, expenses, payroll, outflow, net });
      assert.deepEqual(report.values, expected);
    }
    const profit = financeData(owner, 'net', 'month', now);
    assert.match(formatFinance('net', profit), /Sof foyda — 210\D?000 UZS/);
    const loss = financeData(owner, 'net', 'previousMonth', now);
    assert.match(formatFinance('net', loss), /Sof zarar — 10\D?000 UZS/);
    save('roles', [{ id: 'teacher', permissions: [...teacherPermissions, 'reports.view', 'expenses.view', 'salaries.view'] }]);
    try {
      const scoped = financeData(teacher, 'summary', 'month', now).values;
      assert.ok(Object.hasOwn(scoped, 'expenses'));
      for (const key of ['payroll', 'outflow', 'net']) assert.ok(!Object.hasOwn(scoped, key));
      assert.throws(() => financeData(teacher, 'net', 'month', now), { status: 403 });
    } finally {
      save('roles', [{ id: 'teacher', permissions: teacherPermissions }]);
    }
    assert.deepEqual(periodRange('week', now), { from: '2026-11-23', to: '2026-11-28' });
    assert.deepEqual(periodRange('last7', now), { from: '2026-11-22', to: '2026-11-28' });
    assert.equal(financeData(owner, 'compare', 'month', now).difference.income, 280000);
    assert.deepEqual(financeData(owner, 'course', 'year', now).list[0], ['IELTS', 250000]);
    assert.deepEqual(financeData(owner, 'group', 'year', now).list[0], ['IELTS-1', 250000]);
    assert.match(formatFinance('history', financeData(owner, 'history', 'month', now)), /Ali Aliyev/);
    assert.match(financeListTable('history', financeData(owner, 'history', 'month', now)).table, /Sana.*O‘quvchi.*Summa/);
    assert.throws(() => financeData(teacher, 'history', 'month', now), { status: 403 });
  });

  await t.test('ledger applies prorata, oldest-first installments and advances', () => {
    const first = paymentLedger(students[0], payments, now);
    const second = paymentLedger(students[1], payments, now);
    assert.equal(first.rows[0].charge, 150000);
    assert.equal(first.rows[0].debt, 0);
    assert.equal(first.rows[1].paid, 100000);
    assert.equal(first.debt, 200000);
    assert.equal(second.credit, 30000);
    assert.deepEqual(financeData(owner, 'debt', 'month', now), { debt: first.debt + second.debt, credit: first.credit + second.credit, asOf: '2026-11-28' });
  });

  await t.test('search matches natural Uzbek, phone, groups, staff and payments without leaking restricted rows', () => {
    assert.match(search(owner, parseSearch('Aliyev familiyali o‘quvchilarni top'), now), /Ali Aliyev/);
    assert.match(searchAll(owner, '998901234567', now), /Ali Aliyev/);
    assert.match(search(owner, parseSearch('IELTS guruhlarini ko‘rsat'), now), /IELTS-1/);
    assert.match(search(owner, parseSearch('Dilshod o‘qituvchining guruhlarini ko‘rsat'), now), /IELTS-1/);
    assert.match(search(owner, parseSearch('Qo‘shimcha ustozlarni ko‘rsat'), now), /Sardor/);
    assert.match(search(owner, { kind: 'payments', query: 'Aliyev' }, now), /2026-11-28.*Ali Aliyev/);
    assert.match(search(owner, { kind: 'students', group: 'IELTS-1' }, now), /Ali Aliyev/);
    assert.doesNotMatch(search(owner, { kind: 'students', group: 'IELTS-1' }, now), /Olimova/);
    assert.match(search(teacher, { kind: 'students', group: 'CEFR-1' }, now), /Natija topilmadi/);
    const day = search(owner, { kind: 'payments', range: { from: '2026-11-28', to: '2026-11-28' } }, now);
    assert.match(day, /2026-11-28.*Ali Aliyev/);
    assert.match(searchPage(owner, { kind: 'payments' }, 1, now).table, /Sana.*O‘quvchi.*Guruh \/ kurs.*Summa/);
    const staffTable = searchPage(owner, { kind: 'users' }, 1, now).table;
    assert.match(staffTable, /Ism-familiya.*Lavozim/);
    assert.match(staffTable, /Dilshod.*Ustoz/);
    assert.match(search(owner, { kind: 'users', query: 'ustoz' }, now), /Dilshod/);
    assert.match(searchAllTables(owner, 'Aliyev', now).find(({ title }) => title === 'O‘quvchilar').table, /Ali Aliyev/);
    assert.doesNotMatch(day, /2026-10-27|Malika/);
    assert.match(search(teacher, { kind: 'students', query: 'Olimova' }, now), /topilmadi/);
    assert.doesNotMatch(search(teacher, { kind: 'payments' }, now), /Malika|130[\s\u00a0]000/);
    assert.doesNotMatch(search(teacher, { kind: 'teachers' }, now), /777777/);
    assert.throws(() => search(teacher, { kind: 'users' }, now), { status: 403 });
    assert.match(search(owner, { kind: 'users' }, now), /Dilshod/);
    assert.doesNotMatch(search(owner, { kind: 'users' }, now), /Dasturchi|Super admin/);
    assert.doesNotMatch(searchAll(owner, 'Dasturchi', now), /Dasturchi/);
    const debts = searchPage(owner, { kind: 'debts' }, 1, now);
    assert.match(debts.table, /^┌.*┐\n/);
    assert.match(debts.table, /Ism-familiya.*Guruh.*Qarz \(UZS\)/);
    assert.match(debts.table, /Ali Aliyev.*IELTS-1/);
    assert.match(debts.total, /^200\D?000 UZS$/);
    const oneGroup = searchPage(owner, { kind: 'debts', group: 'IELTS-1' }, 1, now);
    assert.equal(oneGroup.total, debts.total);
    assert.match(oneGroup.table, /Ali Aliyev/);
    assert.doesNotMatch(oneGroup.table, /Olimova|CEFR-1/);
    assert.equal(searchPage(teacher, { kind: 'debts', group: 'CEFR-1' }, 1).text, 'Natija topilmadi.');
    assert.match(runAssistantTool(owner, localQuestion('Faol o‘quvchilar sonini ayt'), now).text, /2 ta/);
  });

  await t.test('AI is optional, validates model choices, rechecks access and preserves backend numbers', async () => {
    assert.equal(await answerAI('Salom', () => owner, { key: '' }), aiUnavailable);
    const output = (value) => Response.json({ output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
    const key = 'mock-key';
    const rejected = await answerAI('Noma’lum savol', () => owner, { key, fetchRequest: async () => output({ action: 'unsupported', period: 'month' }) });
    assert.match(rejected, /javob topilmadi/);
    const invalid = await answerAI('Noma’lum savol', () => owner, { key, fetchRequest: async () => output({ action: 'executeSql', period: 'tomorrow' }) });
    assert.match(invalid, /aloqa vaqtincha mavjud emas/);

    const question = 'Qabul qilingan pulni yig‘ib ber';
    const calls = [];
    const answer = await answerAI(question, () => owner, { key, fetchRequest: async (_url, { body }) => {
      const request = JSON.parse(body);
      calls.push(request);
      if (calls.length === 1) return output({ action: 'income', period: 'day' });
      return output({ focus: 'income', amount: 99999 });
    } });
    assert.equal(calls.length, 2);
    assert.deepEqual(JSON.parse(calls[1].input), { action: 'income', available: ['income'] });
    assert.equal(answer, runAssistantTool(owner, { action: 'income', period: 'day' }).text);
    assert.equal(calls[0].store, false);
    for (const action of ['income', 'expenses', 'net', 'summary', 'compare', 'debt', 'topCourse', 'group', 'activeStudents', 'largestGroup']) {
      assert.match(runAssistantTool(owner, { action, period: 'month' }, now).report.table, /^┌.*┐\n/, action);
    }
    const comparison = runAssistantTool(owner, { action: 'compare', period: 'month' }, now).report.table;
    assert.match(comparison, /Joriy.*Oldingi.*Farq/);
    const report = await answerAI(question, () => owner, { key,
      fetchRequest: async (_url, { body }) => output(JSON.parse(body).text.format.name === 'educontrol_tool'
        ? { action: 'income', period: 'day' } : { focus: 'income' }),
      formatResult: (result, note) => ({ table: result.report.table, note }),
    });
    assert.match(report.table, /Tushum/);
    assert.match(report.note, /qabul qilingan to‘lovlar/);

    save('roles', [{ id: 'teacher', permissions: [...teacherPermissions, 'reports.view'] }]);
    await assert.rejects(answerAI(question, () => teacher, { key, fetchRequest: async () => {
      save('roles', [{ id: 'teacher', permissions: teacherPermissions }]);
      return output({ action: 'income', period: 'day' });
    } }), { status: 403 });
  });
});
