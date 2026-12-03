const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  getYearMonth,
  parseDeadlineDate,
  normalizeExamMonth,
  getSubjectExamStatus,
  buildMonthlyStats
} = require('../src/utils/examCycle');

test('parseDeadlineDate parses YYYY-MM-DD as end of day in +05:00 timezone', () => {
  const d = parseDeadlineDate('2026-12-20');
  assert.ok(d instanceof Date);
  // 2026-12-20T23:59:59.999+05:00 === 2026-12-20T18:59:59.999Z
  assert.equal(d.toISOString(), '2026-12-20T18:59:59.999Z');
  assert.equal(parseDeadlineDate(''), null);
  assert.equal(parseDeadlineDate('not-a-date'), undefined);
});

test('getYearMonth respects +05:00 boundary', () => {
  // 2026-11-30T20:00:00Z is 2026-12-01T01:00:00+05:00 -> 2026-12
  assert.equal(getYearMonth(new Date('2026-11-30T20:00:00Z')), '2026-12');
  assert.equal(normalizeExamMonth(null, new Date('2027-01-15T10:00:00Z')), '2027-01');
});

test('getSubjectExamStatus detects open, expired, and manually closed exams', () => {
  const now = new Date('2026-12-15T12:00:00Z');
  const open = getSubjectExamStatus({ examDeadline: new Date('2026-12-20T18:59:59Z'), examMonth: '2026-12', examCycle: 2 }, now);
  assert.equal(open.status, 'open');
  assert.equal(open.isEnded, false);
  assert.equal(open.examCycle, 2);

  const expired = getSubjectExamStatus({ examDeadline: new Date('2026-12-10T18:59:59Z') }, now);
  assert.equal(expired.status, 'ended');
  assert.equal(expired.isExpired, true);
  assert.equal(expired.isEnded, true);

  const closed = getSubjectExamStatus({ examDeadline: new Date('2026-12-25T18:59:59Z'), examClosedManually: true }, now);
  assert.equal(closed.status, 'ended');
  assert.equal(closed.isExpired, false);
});

test('buildMonthlyStats computes monthly stacks, best month, best/worst class, and top student', () => {
  const sessions = [
    // November stack (avg: (80+60+40)/3 = 60%)
    {
      userId: { _id: 'u1', firstName: 'Ali', lastName: 'Valiyev', username: 'ali', className: '9-A' },
      subjectId: { _id: 's1', name: 'Matematika' },
      examMonth: '2026-11', score: 80, correctAnswers: 8, totalQuestions: 10, passed: true
    },
    {
      userId: { _id: 'u2', firstName: 'Vali', lastName: 'Karimov', username: 'vali', className: '9-B' },
      subjectId: { _id: 's1', name: 'Matematika' },
      examMonth: '2026-11', score: 40, correctAnswers: 4, totalQuestions: 10, passed: false
    },
    // December stack (avg: (95+90+50)/3 = 78%)
    {
      userId: { _id: 'u1', firstName: 'Ali', lastName: 'Valiyev', username: 'ali', className: '9-A' },
      subjectId: { _id: 's1', name: 'Matematika' },
      examMonth: '2026-12', score: 95, correctAnswers: 19, totalQuestions: 20, passed: true
    },
    {
      userId: { _id: 'u3', firstName: 'Dilnoza', lastName: 'Akbarova', username: 'dilnoza', className: '9-A' },
      subjectId: { _id: 's2', name: 'Ingliz tili' },
      examMonth: '2026-12', score: 90, correctAnswers: 18, totalQuestions: 20, passed: true
    },
    {
      userId: { _id: 'u2', firstName: 'Vali', lastName: 'Karimov', username: 'vali', className: '9-B' },
      subjectId: { _id: 's1', name: 'Matematika' },
      examMonth: '2026-12', score: 50, correctAnswers: 10, totalQuestions: 20, passed: false
    }
  ];

  const subjects = [
    { _id: 's1', name: 'Matematika', examDeadline: new Date('2026-12-30T18:59:59Z'), examMonth: '2026-12', examCycle: 2 },
    { _id: 's2', name: 'Ingliz tili', examDeadline: new Date('2020-01-01T00:00:00Z'), examMonth: '2026-11', examCycle: 1 }
  ];

  const stats = buildMonthlyStats(sessions, {
    selectedMonth: '2026-12',
    subjects,
    totalStudents: 3,
    blockedCount: 0
  });

  assert.equal(stats.selectedMonth, '2026-12');
  assert.deepEqual(stats.availableMonths, ['2026-12', '2026-11']);
  assert.equal(stats.overview.totalSessions, 3);
  assert.equal(stats.overview.openSubjectsCount, 1);
  assert.equal(stats.overview.endedSubjectsCount, 1);

  assert.equal(stats.nominations.bestMonth.month, '2026-12');
  assert.equal(stats.nominations.bestClass.className, '9-A');
  assert.equal(stats.nominations.bestClass.avgScore, 93);
  assert.equal(stats.nominations.worstClass.className, '9-B');
  assert.equal(stats.nominations.worstClass.avgScore, 50);
  assert.equal(stats.nominations.topStudent.name, 'Ali Valiyev');
  assert.equal(stats.nominations.topStudent.avgScore, 95);
  assert.equal(stats.monthsStack.length, 2);
});
