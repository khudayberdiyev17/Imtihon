const { test } = require('node:test');
const assert = require('node:assert/strict');
const {
  getYearMonth,
  parseDeadlineDate,
  normalizeExamMonth,
  getStackStatus,
  getSubjectExamStatus,
  buildMonthlyStats
} = require('../src/utils/examCycle');

test('parseDeadlineDate parses YYYY-MM-DD and optional HH:MM in +05:00 timezone', () => {
  const d = parseDeadlineDate('2026-12-20');
  assert.ok(d instanceof Date);
  assert.equal(d.toISOString(), '2026-12-20T18:59:59.999Z');

  const dt = parseDeadlineDate('2026-12-20', '18:30');
  assert.ok(dt instanceof Date);
  // 2026-12-20T18:30:00+05:00 === 2026-12-20T13:30:00.000Z
  assert.equal(dt.toISOString(), '2026-12-20T13:30:00.000Z');

  assert.equal(parseDeadlineDate(''), null);
  assert.equal(parseDeadlineDate('not-a-date'), undefined);
});

test('getYearMonth respects +05:00 boundary', () => {
  assert.equal(getYearMonth(new Date('2026-11-30T20:00:00Z')), '2026-12');
  assert.equal(normalizeExamMonth(null, new Date('2027-01-15T10:00:00Z')), '2027-01');
});

test('getStackStatus governs open, expired, and manually closed stacks', () => {
  const now = new Date('2026-12-20T14:00:00Z'); // 19:00 in +05:00
  const open = getStackStatus({ month: '2026-12', deadlineAt: new Date('2026-12-20T15:00:00Z') }, now);
  assert.equal(open.status, 'open');
  assert.equal(open.isEnded, false);

  const expired = getStackStatus({ month: '2026-12', deadlineAt: new Date('2026-12-20T13:30:00Z') }, now);
  assert.equal(expired.status, 'ended');
  assert.equal(expired.isExpired, true);
  assert.equal(expired.isEnded, true);

  const closed = getStackStatus({ month: '2026-12', deadlineAt: new Date('2026-12-25T13:30:00Z'), closedManually: true }, now);
  assert.equal(closed.status, 'ended');
  assert.equal(closed.isExpired, false);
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
});

test('buildMonthlyStats computes monthly stacks, stack counts, best/worst class, and top student', () => {
  const sessions = [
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
    { _id: 's1', name: 'Matematika' },
    { _id: 's2', name: 'Ingliz tili' }
  ];

  const stacks = [
    { _id: 'st2', month: '2026-12', deadlineAt: new Date('2099-12-30T18:59:59Z'), subjects: ['s1', 's2'] },
    { _id: 'st1', month: '2026-11', deadlineAt: new Date('2020-01-01T00:00:00Z'), subjects: ['s1'] }
  ];

  const stats = buildMonthlyStats(sessions, {
    selectedMonth: '2026-12',
    subjects,
    stacks,
    totalStudents: 3,
    blockedCount: 0
  });

  assert.equal(stats.selectedMonth, '2026-12');
  assert.deepEqual(stats.availableMonths, ['2026-12', '2026-11']);
  assert.equal(stats.overview.totalSessions, 3);
  assert.equal(stats.overview.totalStacks, 2);
  assert.equal(stats.overview.openStacksCount, 1);
  assert.equal(stats.overview.endedStacksCount, 1);
  assert.equal(stats.overview.openSubjectsCount, 2);

  assert.equal(stats.nominations.bestMonth.month, '2026-12');
  assert.equal(stats.nominations.bestClass.className, '9-A');
  assert.equal(stats.nominations.bestClass.avgScore, 93);
  assert.equal(stats.nominations.worstClass.className, '9-B');
  assert.equal(stats.nominations.worstClass.avgScore, 50);
  assert.equal(stats.nominations.topStudent.name, 'Ali Valiyev');
  assert.equal(stats.nominations.topStudent.avgScore, 95);
  assert.equal(stats.monthsStack.length, 2);
});
