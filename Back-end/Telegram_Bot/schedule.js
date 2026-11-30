import { readStoredData } from '../dataStore.js';
import { can, teacherGroupCodes } from '../permissions.js';
import { tashkentDate } from '../../Front-end/src/admin/utils/format.js';

export const scheduleButton = '📅 Dars jadvali';
const days = ['Yakshanba', 'Dushanba', 'Seshanba', 'Chorshanba', 'Payshanba', 'Juma', 'Shanba'];
export const scheduleDays = [...days.slice(1), days[0]];
const pageSize = 15;

export const canViewSchedule = (account) => can(account, 'schedule', 'view');

export function scheduleSelection(text) {
  if (text === scheduleButton || /^\/schedule(?:@\w+)?$/i.test(text)) return { page: 1 };
  const match = /^Jadval · (\p{L}+)(?: · (\d+)-sahifa)?$/u.exec(text);
  if (match?.[1] === 'Bugun') return { page: Number(match[2] ?? 1) };
  if (match && days.includes(match[1])) return { day: match[1], page: Number(match[2] ?? 1) };
  return null;
}

export function schedulePage(account, selection, now = Date.now()) {
  const today = tashkentDate(now);
  const currentDay = new Date(`${today}T00:00:00Z`).getUTCDay();
  const day = selection.day ?? days[currentDay];
  const dayIndex = days.indexOf(day);
  const assigned = account.role_id === 'teacher' ? teacherGroupCodes(account) : null;
  const groups = readStoredData('edu-groups-v1').value ?? [];
  const lessons = groups.filter((group) => group.status === 'active'
    && Array.isArray(group.days) && group.days.includes(dayIndex)
    && (!assigned || assigned.has(group.code))
    && (selection.day || !group.startDate || group.startDate <= today));
  lessons.sort((a, b) => String(a.start ?? '').localeCompare(String(b.start ?? '')) || String(a.code).localeCompare(String(b.code), 'uz'));

  const totalPages = Math.max(1, Math.ceil(lessons.length / pageSize));
  const page = Math.max(1, Math.min(selection.page, totalPages));
  const label = (number) => `Jadval · ${selection.day ?? 'Bugun'} · ${number}-sahifa`;
  const lines = lessons.slice((page - 1) * pageSize, page * pageSize).map((lesson) => {
    const time = lesson.start && lesson.end ? `${lesson.start}–${lesson.end}` : lesson.start || 'Vaqt belgilanmagan';
    const summary = [time, lesson.code, lesson.course, lesson.room && `Xona ${lesson.room}`].filter(Boolean).join(' · ');
    return [...summary].slice(0, 115).join('');
  });
  const heading = selection.day ? day : `${day} · ${today}`;
  const pageInfo = totalPages > 1 ? ` · ${page}/${totalPages}-sahifa` : '';
  return {
    text: `${heading}${pageInfo}\n\n${lines.join('\n') || 'Dars rejalashtirilmagan.'}`,
    navigation: [page > 1 && label(page - 1), page < totalPages && label(page + 1)].filter(Boolean),
  };
}
