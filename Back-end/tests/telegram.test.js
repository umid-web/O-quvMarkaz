import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

test('EduControl AI binding, authenticated HTTP routes and private Telegram polling', { timeout: 15_000 }, async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'educontrol-telegram-'));
  process.env.SQLITE_FILE = join(directory, 'test.sqlite');
  delete process.env.TELEGRAM_BOT_TOKEN;
  process.env.TELEGRAM_BOT_ENABLED = 'true';
  process.env.TELEGRAM_BOT_USERNAME = ' @educontrol_test_bot ';
  process.env.TELEGRAM_BINDING_MAX_ATTEMPTS = '2';
  const { db } = await import('../database.js');
  const { writeStoredData } = await import('../dataStore.js');
  const { migrateTelegramNotifications } = await import('../Telegram_Bot/notifications/events.js');
  const { digest } = await import('../security.js');
  const { migrateTelegramBinding, issueBindingCode, linkedAccount, redeemBindingCode } = await import('../Telegram_Bot/binding.js');
  const { startTelegramBot } = await import('../Telegram_Bot/index.js');
  const { createApplicationServer } = await import('../serverLifecycle.js');
  const { handler } = await import('../routes.js');
  const app = createApplicationServer({ handler, logger: {}, closeResources: () => db.close() });
  let bot;
  t.after(async () => {
    await bot?.stop();
    await app.shutdown();
    await rm(directory, { recursive: true, force: true });
  });
  migrateTelegramBinding();
  migrateTelegramBinding();
  migrateTelegramNotifications();
  const { port } = await app.listen({ host: '127.0.0.1', port: 0 });
  const { company, teacher, other } = {
    company: addAccount('company', 'owner'),
    teacher: addAccount('teacher', 'teacher'),
    other: addAccount('other', 'owner'),
  };
  setPermissions(['students.view']);

  function addAccount(id, role) {
    const now = new Date().toISOString();
    const token = randomBytes(32).toString('base64url');
    db.prepare('INSERT INTO accounts (id, username, password_hash, role_id, created_at) VALUES (?, ?, ?, ?, ?)').run(id, id, 'test-hash', role, now);
    db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?)').run(digest(token), id, Date.now() + 60_000, now);
    return { token, account: db.prepare('SELECT * FROM accounts WHERE id = ?').get(id) };
  }

  function setPermissions(permissions) {
    db.prepare(`INSERT INTO app_state VALUES ('edu-roles-v1', ?, 1, ?, 'test')
      ON CONFLICT(key) DO UPDATE SET value=excluded.value`)
      .run(JSON.stringify([{ id: 'teacher', permissions }]), new Date().toISOString());
  }

  async function request(path, account, method = 'GET', extraHeaders = {}) {
    const headers = { ...extraHeaders };
    if (account) headers.Cookie = `educontrol_session=${account.token}`;
    if (method !== 'GET') headers['Content-Type'] = 'application/json';
    const response = await fetch(`http://127.0.0.1:${port}/api/telegram${path}`, { method, headers, body: method === 'GET' ? undefined : '{}' });
    const data = await response.json();
    return { status: response.status, data };
  }

  await t.test('tokenless service, session and CSRF protection', async () => {
    assert.equal(startTelegramBot(), null);
    assert.deepEqual((await request('', company)).data, { enabled: false, linked: false, botUrl: null });
    assert.equal((await request('/code', company, 'POST')).status, 503);
    assert.equal((await request('', null)).status, 401);
    assert.equal((await request('/code', company, 'POST', { Origin: 'https://untrusted.example' })).status, 403);
    assert.equal((await request('', company, 'DELETE', { 'X-Educontrol-Account': 'other' })).status, 401);
  });

  process.env.TELEGRAM_BOT_TOKEN = '123:mock-token';

  await t.test('hashed, single-use codes, expiry, scope and attempt limit', async () => {
    const issued = await request('/code', company, 'POST');
    assert.equal(issued.status, 201);
    const { code } = issued.data;
    assert.equal(db.prepare('SELECT code_hash FROM telegram_binding_codes').get().code_hash, digest(code));
    assert.equal(redeemBindingCode('101', 'EDU-00000000000000000000000000000000'), 'invalid');
    assert.equal(redeemBindingCode('101', code), 'linked');
    assert.equal(redeemBindingCode('102', code), 'invalid');
    assert.equal((await request('/code', company, 'POST')).status, 409);
    assert.equal((await request('', company)).data.linked, true);
    assert.equal((await request('', company)).data.botUrl, 'https://t.me/educontrol_test_bot');
    const otherCode = issueBindingCode(other.account, other.token).code;
    assert.equal(redeemBindingCode('101', otherCode), 'conflict');
    assert.equal(linkedAccount('101').id, 'company');
    db.prepare('UPDATE telegram_binding_codes SET expires_at = 0 WHERE account_id = ?').run('other');
    assert.equal(redeemBindingCode('102', otherCode), 'invalid');
    const fresh = issueBindingCode(other.account, other.token).code;
    assert.equal(redeemBindingCode('102', fresh), 'limited');
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(digest(other.token));
    assert.equal(redeemBindingCode('103', fresh), 'invalid');
    assert.equal((await request('', company, 'DELETE')).data.linked, false);
    assert.equal(linkedAccount('101'), null);
    assert.equal(db.prepare("SELECT count(*) AS total FROM audit_events WHERE action = 'unlink' AND module = 'telegram'").get().total, 1);
  });

  await t.test('polling starts once, handles commands, revalidates permissions and stops', async () => {
    const messages = [];
    const documents = [];
    const calls = [];
    let pendingPoll;
    let nextPoll;
    let updateId = 0;
    function mockFetch(url, { body, signal }) {
      const method = new URL(url).pathname.split('/').at(-1);
      calls.push(method);
      const result = (value) => Response.json({ ok: true, result: value });
      if (method === 'getMe') return result({ id: 900, username: 'educontrol_test_bot', is_bot: true });
      if (method === 'getFile') {
        assert.equal(JSON.parse(body).file_id, 'photo-large');
        return result({ file_path: 'photos/file_1.jpg' });
      }
      if (method === 'file_1.jpg') return new Response(Uint8Array.of(0xff, 0xd8, 0xff, 0xd9));
      if (method === 'setMyProfilePhoto') {
        assert.deepEqual(JSON.parse(body.get('photo')), { type: 'static', photo: 'attach://avatar' });
        assert.equal(body.get('avatar').type, 'image/jpeg');
        return result(true);
      }
      if (method === 'sendDocument') {
        documents.push(body.get('document'));
        return result(true);
      }
      const params = JSON.parse(body);
      if (method === 'sendMessage' || method === 'editMessageText') {
        messages.push(params);
        return result({ message_id: 900 });
      }
      if (method !== 'getUpdates') return result(true);
      return new Promise((resolve, reject) => {
        const aborted = () => reject(signal.reason);
        signal.addEventListener('abort', aborted, { once: true });
        pendingPoll = (update) => {
          signal.removeEventListener('abort', aborted);
          resolve(result([update]));
        };
        nextPoll?.();
        nextPoll = null;
      });
    }
    async function update(text, type = 'private', photo = false) {
      const id = ++updateId;
      messages.length = 0;
      const complete = new Promise((resolve) => { nextPoll = resolve; });
      pendingPoll({ update_id: id, message: {
        message_id: id, date: Math.floor(Date.now() / 1000), chat: { id: type === 'private' ? 104 : -42, type },
        from: { id: 104, first_name: 'Teacher', is_bot: false },
        ...(photo ? { caption: text, photo: [{ file_id: 'photo-small' }, { file_id: 'photo-large' }] } : {
          text, ...(text.startsWith('/') ? { entities: [{ type: 'bot_command', offset: 0, length: text.length }] } : {}),
        }),
      } });
      await complete;
      return [...messages];
    }
    async function clickButton(data) {
      messages.length = 0;
      const complete = new Promise((resolve) => { nextPoll = resolve; });
      pendingPoll({ update_id: ++updateId, callback_query: {
        id: 'pdf-click', from: { id: 104, is_bot: false }, data,
        message: { message_id: 900, chat: { id: 104, type: 'private' } },
      } });
      await complete;
      return [...messages];
    }
    const polling = new Promise((resolve) => { nextPoll = resolve; });
    bot = startTelegramBot({ fetchRequest: mockFetch });
    assert.equal(startTelegramBot({ fetchRequest: mockFetch }), bot);
    await polling;
    assert.deepEqual(calls, ['getMe', 'getUpdates']);
    assert.match((await update('/start'))[0].text, /bir martalik kod/);
    assert.match((await update('/help'))[0].text, /\/menu/);
    const { code } = issueBindingCode(teacher.account, teacher.token);
    assert.deepEqual(await update(code, 'supergroup'), []);
    assert.deepEqual(await update('/start', 'group'), []);
    assert.equal(linkedAccount('104'), null);
    assert.match((await update(code))[0].text, /muvaffaqiyatli/);
    assert.ok(calls.includes('deleteMessage'));
    let [reply] = await update('/menu');
    assert.deepEqual(reply.reply_markup.keyboard, [['🔎 Smart Search', '🤖 AI Assistant'], ['❓ Yordam']]);
    assert.equal(reply.entities[0].type, 'bold');
    assert.match(reply.reply_markup.input_field_placeholder, /Bo‘limni tanlang/);
    for (const button of ['❓ Yordam', '/help']) {
      [reply] = await update(button);
      assert.deepEqual(reply.reply_markup.keyboard.flat(),
        ['👤 Akkaunt holati', '🔔 Bildirishnoma yordami', '⌨️ Bot buyruqlari', '⬅️ Asosiy menyu']);
    }
    assert.match((await update('👤 Akkaunt holati'))[0].text, /akkauntingizga bog‘langan/);
    assert.match((await update('⌨️ Bot buyruqlari'))[0].text, /\/menu/);
    [reply] = await update('🔎 Smart Search');
    assert.match(reply.text, /\/search Aliyev/);
    assert.deepEqual(reply.reply_markup.keyboard, [['O‘quvchilar'], ['⬅️ Asosiy menyu']]);
    [reply] = await update('O‘quvchilar');
    assert.match(reply.text, /Guruh topilmadi/);
    setPermissions(['students.view', 'payments.view']);
    [reply] = await update('To‘lovlar');
    assert.deepEqual(reply.reply_markup.keyboard.flat(), ['Kunlik', 'Haftalik', 'Oylik', 'Sana kiritish', 'Sana oralig‘i', '🔎 Smart Search']);
    for (const period of ['Kunlik', 'Haftalik', 'Oylik']) {
      assert.match((await update(period))[0].text, /📅 \d{4}-\d{2}-\d{2}/);
    }
    assert.match((await update('28.11.2026'))[0].text, /📅 2026-11-28/);
    assert.match((await update('2026-11-01 — 2026-11-28'))[0].text, /📅 2026-11-01 — 2026-11-28/);
    assert.match((await update('2026-02-30'))[0].text, /Sanani tekshiring/);
    setPermissions(['students.view', 'debts.view', 'reports.view']);
    const financeMenuReplies = await update('💰 Moliya');
    assert.equal(financeMenuReplies.length, 1);
    assert.equal(financeMenuReplies[0].text, '💰 Moliya');
    assert.ok(financeMenuReplies[0].reply_markup.keyboard.flat().includes('Jami qarzdorlik'));
    [reply] = await update('Qarzdorlik');
    assert.deepEqual(reply.reply_markup.keyboard.flat(), ['Barcha guruhlar', '🔎 Smart Search']);
    assert.match((await update('Barcha guruhlar'))[0].text, /Barcha guruhlar\n\nNatija topilmadi\.\n\n💰 Jami qarz — 0 UZS$/);
    assert.match((await update('Qarzdorlik: IELTS-1'))[0].text, /IELTS-1\n\nNatija topilmadi/);
    let attachment;
    [reply, attachment] = await update('Jami qarzdorlik');
    assert.match(reply.text, /Qarzdorlik holati/);
    const { offset, length } = reply.entities.find(({ type }) => type === 'pre');
    const table = reply.text.slice(offset, offset + length);
    assert.match(table, /^┌.*┐\n/);
    assert.match(table, /Ko‘rsatkich.*Summa \(UZS\)/);
    assert.match(table, /Jami qarzdorlik\s*│\s*0 │/);
    assert.match(table, /O‘quvchilar avansi\s*│\s*0 │/);
    assert.deepEqual(reply.reply_markup.keyboard.flat(), ['Qarzdorlar ro‘yxati', '💰 Moliya']);
    assert.equal(attachment.reply_parameters.message_id, 900);
    assert.equal(attachment.reply_markup.inline_keyboard[0][0].text, '📄 PDF yuklab olish');
    assert.match((await update('Qarzdorlar ro‘yxati'))[0].text, /Kerakli guruhni tanlang/);
    assert.match((await update('/finance debt'))[0].text, /O‘quvchilar avansi/);
    assert.ok((await update('🤖 AI Assistant'))[0].reply_markup.keyboard.flat().includes('⚠️ O‘quvchilar jami qarzi'));
    assert.match((await update('⚠️ O‘quvchilar jami qarzi'))[0].text, /Jami qarzdorlik/);
    setPermissions(['students.view']);
    [reply] = await update('O‘qituvchilar');
    assert.match(reply.text, /qidirish huquqi yo‘q/);
    [reply] = await update('⬅️ Asosiy menyu');
    assert.ok(reply.reply_markup.keyboard.flat().includes('🔎 Smart Search'));
    [reply] = await update('Faol o‘quvchilar sonini ayt');
    assert.match(reply.text, /Faol o‘quvchilar\s*│\s*0 │/);
    [reply] = await update('/ask Faol o‘quvchilar sonini ayt');
    assert.match(reply.text, /Faol o‘quvchilar\s*│\s*0 │/);
    [reply] = await update('🤖 AI Assistant');
    assert.deepEqual(reply.reply_markup.keyboard.flat(), ['👥 Faol o‘quvchilar soni', '⬅️ Asosiy menyu']);
    [reply] = await update('👥 Faol o‘quvchilar soni');
    assert.match(reply.text, /Faol o‘quvchilar\s*│\s*0 │/);
    assert.ok(reply.entities.some(({ type }) => type === 'pre'));
    const pdfButton = reply.reply_markup.inline_keyboard[0][0];
    assert.equal(pdfButton.text, '📄 PDF yuklab olish');
    await clickButton(pdfButton.callback_data);
    assert.equal(documents[0].type, 'application/pdf');
    assert.equal(await documents[0].slice(0, 5).text(), '%PDF-');
    setPermissions([]);
    await clickButton(pdfButton.callback_data);
    assert.equal(documents.length, 1);
    setPermissions(['students.view']);
    assert.match((await update('💰 Oylik sof foyda'))[0].text, /huquqi yo‘q/);
    assert.match((await update('🖼 Bot profil rasmi'))[0].text, /faqat Admin yoki Super admin/);
    assert.deepEqual(await update('', 'private', true), []);
    assert.ok(!calls.includes('getFile'));
    db.prepare("UPDATE accounts SET role_id = 'owner' WHERE id = 'teacher'").run();
    try {
      assert.ok((await update('/menu'))[0].reply_markup.keyboard.flat().includes('⚙️ Sozlamalar'));
      const settings = (await update('⚙️ Sozlamalar'))[0];
      assert.deepEqual(settings.reply_markup.keyboard.flat(),
        ['🔔 Bildirishnomalar', '🔗 Akkaunt bog‘lanishi', '🖼 Bot profil rasmi', '⬅️ Asosiy menyu']);
      assert.match((await update('🔗 Akkaunt bog‘lanishi'))[0].text, /akkauntingizga bog‘langan/);
      const prompt = (await update('🖼 Bot profil rasmi'))[0];
      assert.match(prompt.text, /yangi rasmni foto sifatida yuboring/);
      assert.doesNotMatch(prompt.text, /\/botphoto/);
      assert.deepEqual(await update('', 'group', true), []);
      assert.match((await update('', 'private', true))[0].text, /profil rasmi yangilandi/);
      assert.deepEqual(await update('', 'private', true), []);
      await update('🖼 Bot profil rasmi');
      await update('⬅️ Asosiy menyu');
      assert.deepEqual(await update('', 'private', true), []);
      assert.equal(calls.filter((method) => method === 'setMyProfilePhoto').length, 1);
    } finally {
      db.prepare("UPDATE accounts SET role_id = 'teacher' WHERE id = 'teacher'").run();
    }
    [reply] = await update('/finance income day');
    assert.match(reply.text, /huquqi yo‘q/);
    for (const [key, records] of [
      ['edu-users-v1', [{ id: 'teacher', teacherId: 'T1', teacherType: 'support' }]],
      ['edu-support-teachers-v1', [{ id: 'T1', groups: ['G1', 'G3'], subjects: ['Matematika', 'Fizika'] }]],
      ['edu-groups-v1', [
        { code: 'G1', status: 'active', days: [1], start: '09:00', end: '10:30', course: 'English', room: '101' },
        { code: 'G2', status: 'active', days: [1], start: '08:00', end: '09:00' },
        { code: 'G3', status: 'archived', days: [1], start: '11:00', end: '12:30' },
      ]],
    ]) {
      db.prepare('INSERT INTO app_state VALUES (?, ?, 1, ?, ?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')
        .run(key, JSON.stringify(records), new Date().toISOString(), 'test');
    }
    setPermissions(['students.view', 'schedule.view']);
    [reply] = await update('/menu');
    assert.ok(reply.reply_markup.keyboard.flat().includes('📅 Dars jadvali'));
    [reply] = await update('/schedule');
    assert.ok(reply.reply_markup.keyboard.flat().includes('Jadval · Dushanba'));
    [reply] = await update('Jadval · Dushanba');
    assert.match(reply.text, /09:00–10:30 · G1 · English · Xona 101/);
    assert.doesNotMatch(reply.text, /G2|G3/);
    [reply] = await update('Jadval · Seshanba');
    assert.match(reply.text, /Dars rejalashtirilmagan/);
    setPermissions(['students.view']);
    [reply] = await update('Jadval · Dushanba · 2-sahifa');
    assert.match(reply.text, /ko‘rish huquqi yo‘q/);

    db.prepare("UPDATE accounts SET role_id = 'owner' WHERE id = 'teacher'").run();
    try {
      [reply] = await update('Jadval · Dushanba');
      assert.match(reply.text, /08:00–09:00 · G2\n09:00–10:30 · G1/);
      assert.doesNotMatch(reply.text, /G3/);
    } finally {
      db.prepare("UPDATE accounts SET role_id = 'teacher' WHERE id = 'teacher'").run();
    }

    writeStoredData('edu-students-v1', [
      { id: 'S-101', firstName: 'Aziz', lastName: 'Aliyev', group: 'G1', course: 'English', debt: 300000 },
      { id: 'S-102', firstName: 'Akmal', lastName: 'Aliyev', group: 'G2', debt: 200000 },
    ], 1, 'test');
    setPermissions(['students.view', 'payments.create']);
    [reply] = await update('/menu');
    assert.ok(reply.reply_markup.keyboard.flat().includes('💳 To‘lov qabul qilish'));
    [reply] = await update('/pay 250000 Naqd S-102');
    assert.match(reply.text, /O‘quvchi topilmadi/);
    [reply] = await update('💳 To‘lov qabul qilish');
    assert.match(reply.text, /Guruhni tanlang/);
    assert.ok(reply.reply_markup.inline_keyboard.every((row) => row.length === 1));
    const paymentGroups = reply.reply_markup.inline_keyboard.flat();
    assert.ok(paymentGroups.some(({ text }) => text === 'G1'));
    assert.ok(!paymentGroups.some(({ text }) => text === 'G2'));
    [reply] = await clickButton(paymentGroups.find(({ text }) => text === 'G1').callback_data);
    assert.match(reply.text, /Talabani tanlang/);
    const studentButton = reply.reply_markup.inline_keyboard.flat().find(({ text }) => text === 'Aliyev Aziz (S-101)');
    [reply] = await clickButton(studentButton.callback_data);
    assert.match(reply.text, /Aliyev Aziz \(S-101\)/);
    assert.match(reply.text, /To‘lanishi kerak: 300\s000 so‘m/);
    [reply] = await update('0');
    assert.match(reply.text, /musbat butun son/);
    [reply] = await update('250000');
    const methodButtons = reply.reply_markup.inline_keyboard.flat();
    assert.ok(methodButtons.some(({ text }) => text === 'Click'));
    [reply] = await clickButton(methodButtons.find(({ text }) => text === 'Naqd').callback_data);
    assert.match(reply.text, /Aliyev Aziz/);
    const confirmPayment = reply.reply_markup.inline_keyboard.flat().find(({ text }) => text === '✅ To‘lovni tasdiqlash');
    assert.equal(db.prepare("SELECT value FROM app_state WHERE key = 'edu-payments-v1'").get(), undefined);
    const [paymentReply] = await clickButton(confirmPayment.callback_data);
    assert.match(paymentReply.text, /To‘lov saqlandi/);
    assert.match(paymentReply.text, /Guruh: G1/);
    assert.deepEqual(await clickButton(confirmPayment.callback_data), []);
    const payments = JSON.parse(db.prepare("SELECT value FROM app_state WHERE key = 'edu-payments-v1'").get().value);
    assert.equal(payments.length, 1);
    assert.deepEqual([payments[0].studentId, payments[0].amount, payments[0].method, payments[0].debtApplied], ['S-101', 250000, 'Naqd', 250000]);
    const students = JSON.parse(db.prepare("SELECT value FROM app_state WHERE key = 'edu-students-v1'").get().value);
    assert.deepEqual(students.map(({ debt }) => debt), [50000, 200000]);
    [reply] = await update('/pay 50000 Click S-101');
    const revokedConfirmation = reply.reply_markup.inline_keyboard.flat().find(({ text }) => text === '✅ To‘lovni tasdiqlash');
    setPermissions(['students.view']);
    [reply] = await clickButton(revokedConfirmation.callback_data);
    assert.match(reply.text, /To‘lov kiritish huquqi yo‘q/);

    setPermissions(['students.view', 'settings.view']);
    [reply] = await update('/menu');
    assert.ok(reply.reply_markup.keyboard.flat().includes('⚙️ Sozlamalar'));
    setPermissions(['students.view']);
    [reply] = await update('⚙️ Sozlamalar');
    assert.match(reply.text, /^EduControl AI menyusi\n\n👤 teacher\nLogin: teacher\nRol: teacher$/);
    assert.deepEqual(reply.reply_markup.keyboard.flat(), ['🔎 Smart Search', '🤖 AI Assistant', '❓ Yordam']);
    [reply] = await update('/staff');
    assert.match(reply.text, /Xodimlarni boshqarish huquqi yo‘q/);
    const employee = addAccount('employee-test', 'teacher');
    writeStoredData('edu-users-v1', [
      { id: 'company', firstName: 'Company', roleId: 'owner', login: 'company' },
      { id: 'teacher', firstName: 'Aziz', lastName: 'Aliyev', teacherId: 'T1', teacherType: 'support' },
      { id: 'employee-test', firstName: 'Xodim', lastName: 'Test', roleId: 'teacher', login: 'employee-test', teacherId: 'T1', teacherType: 'support' },
    ], 2, 'test');
    db.prepare("UPDATE app_state SET value = ? WHERE key = 'edu-roles-v1'").run(JSON.stringify([
      { id: 'admin', name: 'Admin', permissions: ['users-roles.view'] },
      { id: 'teacher', name: 'Ustoz', permissions: ['users-roles.view'] },
    ]));
    assert.equal(redeemBindingCode('789', issueBindingCode(employee.account, employee.token).code), 'linked');
    db.prepare("UPDATE accounts SET role_id = 'admin' WHERE id = 'teacher'").run();
    try {
      [reply] = await update('/menu');
      assert.match(reply.text, /👤 Aliyev Aziz\nLogin: teacher\nRol: Admin/);
      assert.ok(reply.reply_markup.keyboard.flat().includes('👥 Xodimlarni boshqarish'));
      [reply] = await update('/staff');
      const staffButtons = reply.reply_markup.inline_keyboard.flat();
      assert.match(reply.text, /Jami 2 ta xodim/);
      assert.ok(!staffButtons.some(({ text }) => / · (company|other)$/.test(text)));
      [reply] = await clickButton(staffButtons.find(({ text }) => text.endsWith(' · employee-test')).callback_data);
      assert.match(reply.text, /Rol: Ustoz\nFanlari: Matematika, Fizika\nHolat: Faol/);
      [reply] = await clickButton(reply.reply_markup.inline_keyboard.flat().find(({ text }) => text === '🗑 Xodimni o‘chirish').callback_data);
      assert.ok(linkedAccount('789'));
      const confirmation = reply.reply_markup.inline_keyboard.flat().find(({ text }) => text === '🗑 O‘chirishni tasdiqlash');
      [reply] = await clickButton(confirmation.callback_data);
      assert.match(reply.text, /Test Xodim hisobi o‘chirildi/);
      assert.deepEqual(await clickButton(confirmation.callback_data), []);
      assert.equal(linkedAccount('789'), null);
      assert.equal(db.prepare("SELECT COUNT(*) AS count FROM sessions WHERE account_id = 'employee-test'").get().count, 0);
      assert.ok(!JSON.parse(db.prepare("SELECT value FROM app_state WHERE key = 'edu-users-v1'").get().value).some(({ id }) => id === 'employee-test'));
      const credentials = { username: 'employee-test', password: 'New-employee-password-123' };
      const addBack = await fetch(`http://127.0.0.1:${port}/api/admin/accounts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Cookie: `educontrol_session=${company.token}` },
        body: JSON.stringify({ ...credentials, firstName: 'Xodim', lastName: 'Test', roleId: 'teacher', teacherId: 'T1', teacherType: 'support' }),
      });
      const created = await addBack.json();
      assert.equal(addBack.status, 201, JSON.stringify(created));
      assert.notEqual(created.user.id, employee.account.id);
      assert.equal(created.user.teacherId, 'T1');
      assert.equal(created.user.teacherType, 'support');
      const login = await fetch(`http://127.0.0.1:${port}/api/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(credentials),
      });
      assert.equal(login.status, 200);
      assert.equal((await login.json()).user.id, created.user.id);
    } finally {
      db.prepare("UPDATE accounts SET role_id = 'teacher' WHERE id = 'teacher'").run();
    }
    setPermissions([]);
    assert.match((await update('/menu'))[0].text, /rasmiy EduControl Pro/);
    setPermissions(['students.view']);
    db.prepare("UPDATE accounts SET active = 0 WHERE id = 'teacher'").run();
    assert.match((await update('/start'))[0].text, /rasmiy EduControl Pro/);
    db.prepare("UPDATE accounts SET active = 1 WHERE id = 'teacher'").run();
    assert.equal(linkedAccount('104'), null);
    await bot.stop();
  });

  await t.test('a Telegram polling conflict leaves the HTTP application available', async () => {
    const calls = [];
    const logs = [];
    bot = startTelegramBot({
      logger: { error: (message) => logs.push(message) },
      fetchRequest: async (url) => {
        const method = new URL(url).pathname.split('/').at(-1);
        calls.push(method);
        return method === 'getMe'
          ? Response.json({ ok: true, result: { id: 900, username: 'educontrol_test_bot' } })
          : new Response('Conflict', { status: 409 });
      },
    });
    await bot.done;
    assert.deepEqual(calls, ['getMe', 'getUpdates']);
    assert.match(logs[0], /409/);
    assert.ok(logs.every((message) => !message.includes(process.env.TELEGRAM_BOT_TOKEN)));
    assert.equal((await request('', company)).status, 200);
  });
});
