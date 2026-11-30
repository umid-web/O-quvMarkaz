import { menuKeyboard } from './presentation.js';
import { can } from '../permissions.js';
import { canReadDebts } from '../reports.js';
import { canReadNet, periods } from './finance.js';

const periodButtons = [
  ['Kunlik', 'day'], ['Haftalik', 'week'], ['Oylik', 'month'], ['Yillik', 'year'],
];
const choices = [
  ['Bugungi tushum', 'income', 'day'],
  ...periodButtons.slice(1).map(([label, period]) => [`${label} hisobot`, 'summary', period]),
  ['Xarajatlar', 'expenseMenu'],
  ['Sof foyda', 'net', 'month'],
  ['Jami qarzdorlik', 'debt', 'month'],
  ['To‘lovlar tarixi', 'history', 'month'],
  ['Kurslar daromadi', 'course', 'month'],
  ['Guruhlar daromadi', 'group', 'month'],
  ['Davrlarni taqqoslash', 'compare', 'month'],
];
const expenseChoices = periodButtons.map(([label, period]) => [`${label} xarajat`, 'expenses', period]);

function allowed(account, action) {
  if (action === 'debt') return canReadDebts(account);
  if (['expenses', 'expenseMenu'].includes(action)) return can(account, 'expenses', 'view');
  if (action === 'net') return canReadNet(account);
  if (['summary', 'compare'].includes(action)) return can(account, 'expenses', 'view') || can(account, 'payments', 'view');
  return can(account, 'payments', 'view');
}

export function financeMenu(account, expenses = false) {
  const options = (expenses ? expenseChoices : choices).filter(([, action]) => allowed(account, action)).map(([label]) => label);
  return menuKeyboard(options, 'Hisobotni tanlang', '⬅️ Asosiy menyu');
}

export function financeSelection(text) {
  if (text === 'Sof natija') return { action: 'net', period: 'month' };
  const button = [...choices, ...expenseChoices].find(([label]) => label === text);
  if (button) return { action: button[1], period: button[2] };
  const command = /^\/finance(?:@\w+)?\s+(\S+)(?:\s+(\S+))?$/.exec(text);
  if (!command) return null;
  const [, action, period = 'month'] = command;
  const actions = [...choices, ...expenseChoices].filter(([ , key]) => key !== 'expenseMenu').map(([, key]) => key);
  return actions.includes(action) && periods.includes(period) ? { action, period } : null;
}

