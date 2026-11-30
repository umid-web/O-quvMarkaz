import { can, scopedState } from './permissions.js';
import { readStoredData } from './dataStore.js';
import { fail, json } from './http.js';
import { canSeeAllSalaries } from './salaryPrivacy.js';
import { tashkentDate } from '../Front-end/src/admin/utils/format.js';
import { paymentLedger } from '../Front-end/src/admin/pages/students/paymentLedger.js';

const rows = (account, key) => scopedState(account, key, readStoredData(key).value ?? []);
const sum = (list, field = 'amount') => list.reduce((total, item) => total + (Number(item[field]) || 0), 0);
export const canReadDebts = (account) => can(account, 'students', 'view') && can(account, 'debts', 'view');
export const canReadPayrollOutflow = (account) => canSeeAllSalaries(account) && can(account, 'salaries', 'view');

export function debtRecords(account, now = new Date()) {
  if (!canReadDebts(account)) throw fail(403, 'forbidden', 'Qarzdorlikni ko‘rish huquqi yo‘q.');
  return ledgerRecords(rows(account, 'edu-students-v1'), rows(account, 'edu-payments-v1'), now)
    .map(({ student, debt, credit }) => ({ student, debt, credit }));
}

export function ledgerRecords(students, paymentRows, now) {
  const payments = new Map();
  for (const payment of paymentRows) {
    if (!payments.has(payment.studentId)) payments.set(payment.studentId, []);
    payments.get(payment.studentId).push(payment);
  }
  return students.map((student) => {
    const { debt, credit, rows: months } = paymentLedger(student, payments.get(student.id) ?? [], now);
    return { student, debt, credit, oldestUnpaidMonth: months.find((month) => month.debt > 0)?.month };
  });
}
function date(value) {
  const parsed = new Date(`${value}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || !Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw fail(400, 'invalid_date', 'Sana YYYY-MM-DD formatida bo‘lishi kerak.');
  }
  return value;
}

export function handleReportRequest(req, res, url, account) {
  if (!['/api/dashboard', '/api/reports/finance'].includes(url.pathname)) return false;
  if (req.method !== 'GET') throw fail(405, 'method_not_allowed', 'Faqat GET so‘roviga ruxsat beriladi.');
  const dashboard = url.pathname === '/api/dashboard';
  const report = buildFinanceReport(account, { from: url.searchParams.get('from'), to: url.searchParams.get('to') }, { dashboard });
  json(res, 200, report);
  return true;
}

export function buildFinanceReport(account, range = {}, { dashboard = false, now = new Date(), includeDebt = true, selectPayments = (items) => items, selectDebts = (items) => items, includeExpenses = true } = {}) {
  if (!can(account, dashboard ? 'dashboard' : 'reports', 'view')) throw fail(403, 'forbidden', 'Hisobotni ko‘rish huquqi yo‘q.');
  const to = date(range.to || tashkentDate(now));
  const from = date(range.from || `${to.slice(0, 7)}-01`);
  if (from > to) throw fail(400, 'invalid_range', 'Boshlanish sanasi tugash sanasidan keyin bo‘lishi mumkin emas.');
  const result = { from, to };
  if (dashboard) {
    result.counts = {};
    for (const [module, key] of [['students', 'edu-students-v1'], ['teachers', 'edu-teachers-v1'], ['courses', 'edu-courses-v1'], ['groups', 'edu-groups-v1']]) {
      if (can(account, module, 'view')) {
        const list = rows(account, key);
        result.counts[module] = { total: list.length, active: list.filter((item) => item.status === 'active').length };
      }
    }
  }
  const paymentAccess = can(account, 'payments', 'view');
  const expenseAccess = includeExpenses && can(account, 'expenses', 'view');
  const payrollAccess = expenseAccess && canReadPayrollOutflow(account);
  const debtAccess = includeDebt && canReadDebts(account);
  if (!dashboard && !paymentAccess && !expenseAccess && !debtAccess) throw fail(403, 'forbidden', 'Moliyaviy ma’lumotlarni ko‘rish huquqi yo‘q.');
  const inRange = (item) => typeof item.date === 'string' && item.date.slice(0, 10) >= from && item.date.slice(0, 10) <= to;
  const payments = paymentAccess ? selectPayments(rows(account, 'edu-payments-v1').filter(inRange)) : [];
  const expenses = expenseAccess ? rows(account, 'edu-expenses-v1').filter(inRange) : [];
  const payroll = payrollAccess ? rows(account, 'edu-salary-v1')
    .filter((entry) => ['pay', 'advance'].includes(entry.kind) && inRange(entry)) : [];
  result.finance = {};
  if (paymentAccess) result.finance.income = sum(payments);
  if (expenseAccess) result.finance.expenses = sum(expenses);
  if (payrollAccess) {
    result.finance.payroll = sum(payroll);
    result.finance.outflow = result.finance.expenses + result.finance.payroll;
    if (paymentAccess) result.finance.net = result.finance.income - result.finance.outflow;
  }
  if (debtAccess) result.finance.debt = sum(selectDebts(debtRecords(account, now)), 'debt');
  const months = new Map();
  for (const [list, field] of [[payments, 'income'], [expenses, 'expenses'], [payroll, 'payroll']]) {
    for (const item of list) {
      const month = item.date.slice(0, 7);
      if (!months.has(month)) months.set(month, { month, ...(paymentAccess ? { income: 0 } : {}), ...(expenseAccess ? { expenses: 0 } : {}), ...(payrollAccess ? { payroll: 0 } : {}) });
      months.get(month)[field] += Number(item.amount) || 0;
    }
  }
  result.months = [...months.values()].sort((a, b) => a.month.localeCompare(b.month));
  return result;
}
