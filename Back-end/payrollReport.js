import { can } from './permissions.js';
import { readStoredData } from './dataStore.js';
import { canSeeAllSalaries, ownsSalary } from './salaryPrivacy.js';
import { fail } from './http.js';
import { buildPayroll } from '../Front-end/src/admin/pages/finance/payroll.js';

export function payrollEmployees(account, month) {
  if (!can(account, 'salaries', 'view')) throw fail(403, 'forbidden', 'Ish haqini ko‘rish huquqi yo‘q.');
  const read = (key) => readStoredData(`edu-${key}-v1`).value ?? [];
  const employees = buildPayroll({ month, payments: read('payments'), teachers: read('teachers'), supportTeachers: read('support-teachers'),
    users: read('users'), students: read('students'), groups: read('groups'), roles: read('roles') });
  return canSeeAllSalaries(account) ? employees : employees.filter((person) => ownsSalary(account, person.employeeType, person.recordId));
}
