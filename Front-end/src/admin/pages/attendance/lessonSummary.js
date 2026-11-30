export function hasAttendanceMarks(record) {
  return Object.values(record ?? {}).some((value) => value === 'p' || value === 'a');
}

export function monthlyLessonSummary(group, month, records, now) {
  const summary = { planned: 0, held: 0, notHeld: 0, unconfirmed: 0, upcoming: 0 };
  const cursor = new Date(`${month}-01T00:00:00Z`);

  while (Number.isFinite(cursor.getTime())) {
    const date = cursor.toISOString().slice(0, 10);
    if (date.slice(0, 7) !== month) break;
    if (group.days.includes(cursor.getUTCDay()) && (!group.startDate || date >= group.startDate)) {
      const record = records[`${group.code}|${date}`];
      const end = Date.parse(`${date}T${group.end}:00+05:00`);
      summary.planned += 1;
      if (record?.lessonStatus === 'not_held') summary.notHeld += 1;
      else if (record?.lessonStatus === 'held' || hasAttendanceMarks(record)) summary.held += 1;
      else if (now >= end) summary.unconfirmed += 1;
      else summary.upcoming += 1;
    }
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return summary;
}
