import { test } from 'node:test';
import assert from 'node:assert/strict';
import { monthlyLessonSummary } from '../../Front-end/src/admin/pages/attendance/lessonSummary.js';

test('monthly lesson totals use the group schedule, start date and Tashkent lesson end', () => {
  const group = { code: 'G1', days: [1, 5], startDate: '2026-11-06', end: '11:00' };
  const records = {
    'G1|2026-11-06': { S1: 'a' },
    'G1|2026-11-09': { lessonStatus: 'not_held' },
    'G1|2026-11-13': { lessonStatus: 'held' },
    'G1|2026-11-14': { S1: 'p' },
    'G2|2026-11-16': { S1: 'p' },
  };
  assert.deepEqual(monthlyLessonSummary(group, '2026-11', records, Date.parse('2026-11-16T06:00:00Z')), {
    planned: 8,
    held: 2,
    notHeld: 1,
    unconfirmed: 1,
    upcoming: 4,
  });
});
