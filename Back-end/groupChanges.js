import { readStoredData, writeStoredData } from './dataStore.js';
import { fail } from './http.js';
import { can, collections, scopedState } from './permissions.js';
import { tashkentDate } from '../Front-end/src/admin/utils/format.js';

const studentsKey = 'edu-students-v1';
const attendanceKey = 'edu-attendance-v1';
const teachersKeys = ['edu-teachers-v1', 'edu-support-teachers-v1'];
const paymentsKey = 'edu-payments-v1';

export function prepareGroupChanges(renaming = false) {
  readStoredData(studentsKey);
  if (renaming) for (const key of [...teachersKeys, paymentsKey]) readStoredData(key);
}

export function applyGroupChanges(account, edits) {
  const fields = new Map(edits.map(({ before, after }) => [before.code, {
    code: after.code, fee: before.monthlyFee !== after.monthlyFee ? after.monthlyFee : undefined,
  }]).filter(([code, group]) => code !== group.code || group.fee != null));
  if (!fields.size) return {};
  const rename = new Map([...fields].filter(([code, group]) => code !== group.code).map(([code, group]) => [code, group.code]));
  const through = tashkentDate().slice(0, 7);
  const response = {};

  function updateRows(key, transform) {
    const state = readStoredData(key);
    const next = state.value.map(transform);
    if (!next.some((row, index) => row !== state.value[index])) return;
    save(key, state, next);
  }

  function save(key, state, value) {
    const version = state.version + 1;
    writeStoredData(key, value, version, account.id);
    if (can(account, collections.get(key), 'view') || (account.role_id === 'teacher' && key !== attendanceKey)) {
      response[key] = { value, version };
    }
  }

  function visibleChanges() {
    return Object.fromEntries(Object.entries(response).map(([key, { value, version }]) =>
      [key, { value: scopedState(account, key, value), version }]));
  }

  updateRows(studentsKey, (student) => {
    const group = fields.get(student.group);
    if (!group) return student;
    const oldFee = Number(student.monthlyFee) || 0;
    if (group.fee == null || oldFee === group.fee) {
      return group.code === student.group ? student : { ...student, group: group.code };
    }
    const history = Array.isArray(student.monthlyFeeHistory) ? [...student.monthlyFeeHistory] : [];
    if (!history.some((entry) => entry?.through === through)) history.push({ through, fee: oldFee });
    return { ...student, group: group.code, monthlyFee: group.fee, monthlyFeeHistory: history };
  });
  if (!rename.size) return visibleChanges();

  for (const key of teachersKeys) updateRows(key, (teacher) =>
    teacher.groups?.some((code) => rename.has(code))
      ? { ...teacher, groups: [...new Set(teacher.groups.map((code) => rename.get(code) ?? code))] } : teacher);
  updateRows(paymentsKey, (payment) => rename.has(payment.group) ? { ...payment, group: rename.get(payment.group) } : payment);
  const attendance = readStoredData(attendanceKey);
  if (attendance.value) {
    const entries = Object.entries(attendance.value);
    const next = new Map(entries.map(([key, value]) => {
      const separator = key.indexOf('|');
      const code = separator === -1 ? '' : key.slice(0, separator);
      return [rename.has(code) ? rename.get(code) + key.slice(separator) : key, value];
    }));
    if (next.size !== entries.length) throw fail(409, 'attendance_conflict', 'Yangi guruh kodi uchun davomat yozuvlari mavjud.');
    if (entries.some(([key]) => !next.has(key))) save(attendanceKey, attendance, Object.fromEntries(next));
  }
  return visibleChanges();
}
