import { hasAttendanceMarks } from '../../Front-end/src/admin/pages/attendance/lessonSummary.js';

export const percent = (value, total) => total > 0 ? Math.round(value * 1000 / total) / 10 : null;
export const inRange = (date, range) => typeof date === 'string' && date.slice(0, 10) >= range.from && date.slice(0, 10) <= range.to;

export function lessonData(groups, attendance, range, now) {
  const lookup = new Map(groups.map((group) => [group.code, group]));
  const lessons = [];
  const byGroup = new Map();
  for (const [key, record] of Object.entries(attendance ?? {})) {
    const separator = key.lastIndexOf('|');
    const group = key.slice(0, separator);
    const date = key.slice(separator + 1);
    if (!lookup.has(group) || !inRange(date, range) || !record) continue;
    const cancelled = record.lessonStatus === 'not_held';
    const held = !cancelled && (record.lessonStatus === 'held' || hasAttendanceMarks(record));
    if (!cancelled && !held) continue;
    const marks = held ? Object.values(record) : [];
    const lesson = { group, date, held, present: marks.filter((mark) => mark === 'p').length,
      marked: marks.filter((mark) => mark === 'p' || mark === 'a').length };
    lessons.push(lesson);
    if (!byGroup.has(group)) byGroup.set(group, []);
    byGroup.get(group).push(lesson);
  }
  const planned = new Map();
  const timestamp = now.getTime();
  for (const group of groups) {
    if (group.status !== 'active' || !group.startDate || !Array.isArray(group.days) || !group.days.length || !group.end) continue;
    const dates = new Set();
    const first = Date.parse(`${[range.from, group.startDate].sort().at(-1)}T00:00:00Z`);
    const last = Date.parse(`${range.to}T00:00:00Z`);
    for (let stamp = first; stamp <= last && stamp <= timestamp; stamp += 86_400_000) {
      const cursor = new Date(stamp);
      const date = cursor.toISOString().slice(0, 10);
      if (group.days.includes(cursor.getUTCDay()) && Date.parse(`${date}T${group.end}:00+05:00`) <= timestamp) dates.add(date);
    }
    planned.set(group.code, dates);
  }
  return { lessons, byGroup, planned };
}

export function indicators(codes, { byGroup, planned }) {
  const records = codes.flatMap((code) => byGroup.get(code) ?? []);
  const scheduled = codes.length && codes.every((code) => planned.has(code))
    ? codes.reduce((sum, code) => sum + planned.get(code).size, 0) : null;
  const held = records.filter((row) => row.held);
  const marked = records.reduce((sum, row) => sum + row.marked, 0);
  const present = records.reduce((sum, row) => sum + row.present, 0);
  const confirmed = records.filter((row) => planned.get(row.group)?.has(row.date));
  return {
    held: records.length ? held.length : null,
    notHeld: records.length ? records.length - held.length : null,
    attendance: percent(present, marked),
    scheduled,
    completion: confirmed.length ? percent(confirmed.filter((row) => row.held).length, scheduled) : null,
  };
}
