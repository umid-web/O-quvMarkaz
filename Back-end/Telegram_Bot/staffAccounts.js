import { randomBytes } from 'node:crypto';
import { assertAccountRole } from '../accountFields.js';
import { writeAudit } from '../audit.js';
import { readStoredData, writeStoredData } from '../dataStore.js';
import { db } from '../database.js';
import { fail } from '../http.js';
import { can, roleFor } from '../permissions.js';
import { teacherCollection } from '../teacherAccounts.js';
import { linkedAccount } from './binding.js';
import { titledMessage } from './presentation.js';

export const staffButton = '👥 Xodimlarni boshqarish';
export const canViewStaff = (actor) => ['admin', 'owner'].includes(actor?.role_id) && can(actor, 'users-roles', 'view');
const usersKey = 'edu-users-v1';
const pageSize = 10;
const nameOf = (profile, account) => [profile?.lastName, profile?.firstName].filter(Boolean).join(' ') || account?.username || profile?.login || String(profile?.id);

function canRemove(actor, target) {
  if (!canViewStaff(actor) || target.id === actor.id || target.roles.includes('owner')
    || (actor.role_id === 'admin' && target.roles.includes('admin'))) return false;
  try {
    for (const role of target.roles) assertAccountRole(actor, role);
    return true;
  } catch (error) {
    if (error.status === 403) return false;
    throw error;
  }
}

function staffList(profiles) {
  const accounts = new Map(db.prepare('SELECT id, username, role_id, active FROM accounts').all().map((account) => [account.id, account]));
  const staff = new Map(profiles.filter((profile) => profile.roleId !== 'student').map((profile) => [profile.id, profile]));
  for (const account of accounts.values()) {
    if (account.active && account.role_id !== 'student' && !staff.has(account.id)) staff.set(account.id, null);
  }
  return [...staff].map(([id, profile]) => {
    const account = accounts.get(id);
    const roles = [...new Set([account?.role_id, profile?.roleId].filter(Boolean))];
    return { id, roles, name: nameOf(profile, account), login: account?.username || profile?.login,
      teacherId: profile?.teacherId, teacherType: profile?.teacherType,
      status: account ? (account.active ? 'Faol' : 'Bloklangan') : 'Kirish hisobi yo‘q' };
  }).filter(({ roles }) => !roles.includes('student') && !roles.includes('owner'))
    .sort((a, b) => a.name.localeCompare(b.name, 'uz') || String(a.id).localeCompare(String(b.id)));
}

function teachingSubjects(target) {
  if (!target.roles.includes('teacher')) return '';
  const teacher = target.teacherId == null ? undefined : readStoredData(teacherCollection(target.teacherType)).value
    .find(({ id }) => id === target.teacherId);
  const subjects = Array.isArray(teacher?.subjects) ? teacher.subjects.filter(Boolean).join(', ').slice(0, 1500) : '';
  return `\nFanlari: ${subjects || 'Biriktirilmagan'}`;
}

function removeStaff(actor, selection) {
  readStoredData(usersKey);
  db.exec('BEGIN IMMEDIATE');
  let committed = false;
  try {
    const state = readStoredData(usersKey);
    const target = staffList(state.value).find((item) => item.id === selection.id);
    if (!target || target.name !== selection.name || target.login !== selection.login
      || JSON.stringify(target.roles) !== JSON.stringify(selection.roles)) {
      throw fail(409, 'staff_changed', 'Xodim ma’lumotlari o‘zgardi. Ro‘yxatni qayta oching.');
    }
    if (!canRemove(actor, target)) throw fail(403, 'forbidden', 'Bu xodimni o‘chirish huquqi yo‘q.');
    writeStoredData(usersKey, state.value.filter(({ id }) => id !== target.id), state.version + 1, actor.id);
    db.prepare('UPDATE accounts SET active = 0 WHERE id = ?').run(target.id);
    db.prepare('DELETE FROM sessions WHERE account_id = ?').run(target.id);
    writeAudit(actor, 'users-roles', 'delete', 'Telegram orqali xodim hisobi o‘chirildi', target.id);
    db.exec('COMMIT');
    committed = true;
    return target.name;
  } finally {
    if (!committed) db.exec('ROLLBACK');
  }
}

export function installStaffAccounts(bot, call, mainMenu) {
  const menus = new Map();
  const listAction = { type: 'list', page: 1 };
  function show(ctx, actor, body, actions) {
    const now = Date.now();
    for (const [id, entry] of menus) if (entry.expires <= now) menus.delete(id);
    const key = randomBytes(12).toString('base64url');
    menus.set(ctx.chat.id, { key, accountId: actor.id, expires: now + 5 * 60_000, actions });
    const reply_markup = { inline_keyboard: actions.map(([text], index) => [{ text, callback_data: `staff:${key}:${index}` }]) };
    const message = { chat_id: ctx.chat.id, ...titledMessage(staffButton, body), reply_markup };
    return ctx.callbackQuery
      ? call('editMessageText', { ...message, message_id: ctx.callbackQuery.message.message_id })
      : call('sendMessage', message);
  }

  function showList(ctx, actor, page) {
    const staff = staffList(readStoredData(usersKey).value);
    const pages = Math.max(1, Math.ceil(staff.length / pageSize));
    const current = Math.min(page, pages);
    const offset = (current - 1) * pageSize;
    const actions = staff.slice(offset, offset + pageSize).map((target) =>
      [`${target.name.slice(0, 55)} · ${(target.login || String(target.id)).slice(0, 24)}`, { type: 'detail', id: target.id }]);
    if (current > 1) actions.push(['⬅️ Oldingi sahifa', { type: 'list', page: current - 1 }]);
    if (current < pages) actions.push(['Keyingi sahifa ➡️', { type: 'list', page: current + 1 }]);
    actions.push(['⬅️ Asosiy menyu', { type: 'menu' }]);
    return show(ctx, actor, staff.length ? `Jami ${staff.length} ta xodim · ${current}/${pages}-sahifa\nXodimni tanlang.` : 'Xodimlar topilmadi.', actions);
  }

  bot.action(/^staff:([\w-]{16}):(\d+)$/, async (ctx) => {
    const actor = linkedAccount(String(ctx.from.id));
    const menu = menus.get(ctx.chat.id);
    const action = menu?.key === ctx.match[1] && menu.expires > Date.now() && menu.accountId === actor?.id
      ? menu.actions[Number(ctx.match[2])]?.[1] : null;
    const allowed = action && canViewStaff(actor);
    await call('answerCallbackQuery', { callback_query_id: ctx.callbackQuery.id, ...(!allowed && { text: 'Xodimlar bo‘limini qayta oching.' }) });
    if (!allowed) return;
    const current = linkedAccount(String(ctx.from.id));
    if (current?.id !== actor.id || !canViewStaff(current)) return;
    if (action.type === 'menu') {
      menus.delete(ctx.chat.id);
      return mainMenu(ctx);
    }
    if (action.type === 'list') return showList(ctx, current, action.page);
    const back = ['⬅️ Xodimlar ro‘yxati', listAction];
    if (action.type === 'delete') {
      try {
        const name = removeStaff(current, action.target);
        return show(ctx, current, `${name} hisobi o‘chirildi.`, [back]);
      } catch (error) {
        if ([403, 409].includes(error.status)) return show(ctx, current, error.message, [back]);
        throw error;
      }
    }
    const target = staffList(readStoredData(usersKey).value).find(({ id }) => id === action.id);
    if (!target) return show(ctx, current, 'Xodim topilmadi.', [back]);
    if (action.type === 'confirm' && canRemove(current, target)) {
      return show(ctx, current, `${target.name} (${target.login || target.id}) hisobini o‘chirishni tasdiqlaysizmi? Xodim tizimga kira olmaydi.`,
        [['🗑 O‘chirishni tasdiqlash', { type: 'delete', target }], back]);
    }
    const roles = target.roles.map((role_id) => roleFor({ role_id }).name).join(', ') || '—';
    const actions = canRemove(current, target) ? [['🗑 Xodimni o‘chirish', { type: 'confirm', id: target.id }], back] : [back];
    return show(ctx, current, `${target.name}\nLogin: ${target.login || '—'}\nRol: ${roles}${teachingSubjects(target)}\nHolat: ${target.status}`, actions);
  });

  return (ctx, actor, text) => {
    if (text !== staffButton && !/^\/staff(?:@\w+)?$/i.test(text)) return null;
    if (!canViewStaff(actor)) return call('sendMessage', { chat_id: ctx.chat.id, text: 'Xodimlarni boshqarish huquqi yo‘q.' });
    return showList(ctx, actor, 1);
  };
}
