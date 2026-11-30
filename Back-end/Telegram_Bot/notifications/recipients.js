import { db } from '../../database.js';
import { can } from '../../permissions.js';
import { canSeeAllSalaries, ownsSalary } from '../../salaryPrivacy.js';
import { canReadDebts } from '../../reports.js';
import { shortField, uzs, visibleRows } from '../finance.js';
import { notificationConfig } from '../config.js';
import { systemMessages } from './events.js';

const categoryByEvent = {
  student_created: 'students', student_group_assigned: 'students', group_created: 'groups', payment_created: 'payments',
  expense_created: 'expenses', debt_warning: 'debts', staff_created: 'staff', staff_changed: 'staff',
  teacher_group_added: 'staff', teacher_group_removed: 'staff', salary_changed: 'salary', daily_summary: 'daily', system: 'system',
};
export const eventCategory = (type) => categoryByEvent[type];
const labels = { students: 'O‘quvchilar', groups: 'Guruhlar', payments: 'To‘lovlar', expenses: 'Xarajatlar',
  debts: 'Qarzdorlik', staff: 'Xodimlar', salary: 'Ish haqi', daily: 'Kunlik hisobot', system: 'Tizim ogohlantirishlari' };
const collections = { 'edu-students-v1': 'students', 'edu-groups-v1': 'groups', 'edu-payments-v1': 'payments',
  'edu-expenses-v1': 'expenses', 'edu-teachers-v1': 'teachers', 'edu-support-teachers-v1': 'support-teachers', 'edu-users-v1': 'users' };

export function canReceive(account, category) {
  if (category === 'system') return account.role_id === 'owner' || account.role_id === 'admin' && can(account, 'activity', 'view');
  if (category === 'daily') return can(account, 'reports', 'view') || can(account, 'dashboard', 'view');
  if (category === 'debts') return canReadDebts(account);
  if (category === 'staff') return ['users-roles', 'teachers', 'support-teachers'].some((key) => can(account, key, 'view'));
  if (category === 'salary') return can(account, 'salaries', 'view');
  return Object.hasOwn(labels, category) && can(account, category, 'view');
}

export function subscribed(account, category) {
  if (!canReceive(account, category)) return false;
  if (category === 'system') return true;
  return db.prepare('SELECT enabled FROM telegram_notification_settings WHERE account_id=? AND category=?').get(account.id, category)?.enabled !== 0;
}

export function alertSettings(account, command = '') {
  const [category, setting, extra] = command.toLowerCase().trim().split(/\s+/);
  if (command) {
    if (category === 'system' && canReceive(account, 'system')) return 'Majburiy tizim ogohlantirishlarini o‘chirib bo‘lmaydi.';
    if (extra || !['on', 'off'].includes(setting) || !canReceive(account, category)) return 'Ruxsat etilgan kategoriyani tanlang. Masalan, /alerts daily off.';
    db.prepare(`INSERT INTO telegram_notification_settings VALUES (?, ?, ?) ON CONFLICT(account_id, category)
      DO UPDATE SET enabled=excluded.enabled`).run(account.id, category, Number(setting === 'on'));
  }
  const config = notificationConfig();
  return ['Telegram bildirishnomalari',
    ...Object.entries(labels).filter(([key]) => canReceive(account, key)).map(([key, label]) => {
      const available = key === 'system' || (key === 'daily' ? config.daily : config.alerts);
      return `${label} (${key}) — ${!available ? 'serverda o‘chiq' : subscribed(account, key) ? 'yoqilgan' : 'o‘chiq'}`;
    }),
    'Sozlash uchun /alerts <kategoriya> <on|off> yuboring.',
  ].join('\n');
}

const keyOf = (item) => String(item.id ?? item.code);
const name = (row) => [row?.firstName, row?.lastName].filter(Boolean).join(' ');
function find(account, kind, id) {
  const module = kind === 'users' ? 'users-roles' : kind;
  return kind && can(account, module, 'view') ? visibleRows(account, kind).find((row) => keyOf(row) === String(id)) : null;
}
const fields = (...items) => items.filter(Boolean).map(shortField);
const status = { active: 'Faol', inactive: 'Nofaol', planned: 'Rejalashtirilgan', archived: 'Arxivda', completed: 'Yakunlangan' };
const expenseCategories = { rent: 'Ijara', salary: 'Ish haqi', utilities: 'Kommunal', marketing: 'Marketing', supplies: 'Jihozlar', other: 'Boshqa' };
const debtReasons = { threshold: 'belgilangan chegaradan oshgan', increase: 'oldingi davrga nisbatan oshgan', overdue: 'uzoq vaqt yopilmagan' };

export function alertMessage(account, event, date, debtAmount, { forSummary = false } = {}) {
  const category = eventCategory(event.type);
  if (!(forSummary ? canReceive(account, category) : subscribed(account, category))) return null;
  const details = JSON.parse(event.payload);
  if (category === 'system') return systemMessages[details.kind] || null;
  if (category === 'salary') {
    const permission = canSeeAllSalaries(account) || ownsSalary(account, details.employeeType, details.employee);
    return permission ? '💼 Ish haqi yoki bonus bo‘yicha o‘zgarish qayd etildi. Tafsilotlar EduControl Pro hisobingizda.' : null;
  }
  const row = find(account, collections[event.collection], event.record_id);
  if (!row) return null;
  switch (event.type) {
    case 'student_created': {
      const actor = find(account, 'users', event.actor_id);
      return ['👤 Yangi o‘quvchi', ...fields(name(row), row.course, row.group, row.enrolledAt || date,
        actor && name(actor) && `Xodim: ${name(actor)}`)].join('\n');
    }
    case 'student_group_assigned':
      return ['👤 O‘quvchi guruhga biriktirildi', ...fields(name(row), row.course, row.group)].join('\n');
    case 'group_created': {
      const teacher = can(account, 'teachers', 'view') && visibleRows(account, 'teachers').find((person) => person.groups?.includes(row.code));
      return ['👥 Yangi guruh', ...fields(row.name || row.code, row.course, name(teacher), row.startDate, status[row.status] || row.status)].join('\n');
    }
    case 'payment_created': {
      const student = find(account, 'students', row.studentId);
      const course = row.course || student?.course;
      const group = row.group || student?.group;
      return ['💳 Yangi to‘lov', ...fields(name(student), uzs(row.amount), row.date, row.method,
        course && `Kurs: ${course}`, `Guruh: ${group || 'Biriktirilmagan'}`)].join('\n');
    }
    case 'expense_created':
      if (row.category === 'salary' && (!can(account, 'salaries', 'view') || !canSeeAllSalaries(account))) return null;
      return ['💸 Yangi xarajat', ...fields(uzs(row.amount), row.title, expenseCategories[row.category] || row.category, row.date, row.note)].join('\n');
    case 'debt_warning':
      if (forSummary) return 'Qarzdorlik ogohlantirishi';
      return debtAmount > 0 && row.status === 'active' ? ['⚠️ Qarzdorlik haqida ogohlantirish', ...fields(name(row), row.group, uzs(debtAmount)),
        details.reasons.map((reason) => debtReasons[reason]).filter(Boolean).join(', ')].join('\n') : null;
    case 'staff_created':
    case 'staff_changed':
      return [event.type === 'staff_created' ? '👤 Yangi xodim yoki o‘qituvchi' : '👤 Xodim ma’lumotlari yangilandi', ...fields(name(row))].join('\n');
    case 'teacher_group_added':
    case 'teacher_group_removed':
      if (!find(account, 'groups', details.group)) return null;
      return [event.type === 'teacher_group_added' ? '👥 O‘qituvchiga guruh biriktirildi' : '👥 O‘qituvchi guruhdan chiqarildi',
        ...fields(name(row), details.group)].join('\n');
    default: return null;
  }
}
