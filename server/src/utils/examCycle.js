const DEFAULT_TZ_OFFSET = process.env.EXAM_TZ_OFFSET || '+05:00';

function parseTzOffsetMs(offsetStr = DEFAULT_TZ_OFFSET) {
  const m = String(offsetStr).match(/^([+-])(\d{2}):(\d{2})$/);
  if (!m) return 5 * 3600 * 1000;
  const sign = m[1] === '-' ? -1 : 1;
  return sign * (Number(m[2]) * 60 + Number(m[3])) * 60 * 1000;
}

const TZ_OFFSET_MS = parseTzOffsetMs(DEFAULT_TZ_OFFSET);

/**
 * Format a Date as 'YYYY-MM' in the configured school timezone.
 */
function getYearMonth(input = new Date()) {
  const d = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(d.getTime())) return null;
  const shifted = new Date(d.getTime() + TZ_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  return `${year}-${month}`;
}

/**
 * Parse a deadline date/time input.
 * Supports:
 *  - dateInput ('YYYY-MM-DD') + optional timeInput ('HH:MM', defaults to '23:59:59.999')
 *  - 'YYYY-MM-DDTHH:MM' (interpreted in school timezone)
 *  - full ISO timestamp
 */
function parseDeadlineDate(input, timeInput = null) {
  if (input === null || input === undefined || input === '') return null;
  const str = String(input).trim();

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    const timeStr = typeof timeInput === 'string' && /^\d{2}:\d{2}(:\d{2})?$/.test(timeInput.trim())
      ? (timeInput.trim().length === 5 ? `${timeInput.trim()}:00` : timeInput.trim())
      : '23:59:59.999';
    const parsed = new Date(`${str}T${timeStr}${DEFAULT_TZ_OFFSET}`);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/.test(str)) {
    const withSec = str.length === 16 ? `${str}:00` : str;
    const parsed = new Date(`${withSec}${DEFAULT_TZ_OFFSET}`);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  const parsed = new Date(str);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function normalizeExamMonth(monthInput, deadlineDate = null, fallbackDate = new Date()) {
  if (typeof monthInput === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthInput.trim())) {
    return monthInput.trim();
  }
  if (deadlineDate) {
    const m = getYearMonth(deadlineDate);
    if (m) return m;
  }
  return getYearMonth(fallbackDate);
}

/**
 * Compute current open/ended status of a monthly exam stack.
 */
function getStackStatus(stack, now = new Date()) {
  const deadline = stack?.deadlineAt ? new Date(stack.deadlineAt) : null;
  const validDeadline = deadline && !Number.isNaN(deadline.getTime()) ? deadline : null;
  const isExpired = Boolean(validDeadline && now.getTime() > validDeadline.getTime());
  const isEnded = Boolean(stack?.closedManually) || isExpired;
  return {
    status: isEnded ? 'ended' : 'open',
    isEnded,
    isExpired,
    deadline: validDeadline,
    month: stack?.month || getYearMonth(stack?.openedAt || stack?.createdAt || now)
  };
}

/**
 * Legacy helper kept for backward-compatibility with subject-level fallback.
 */
function getSubjectExamStatus(subject, now = new Date()) {
  const deadline = subject?.examDeadline ? new Date(subject.examDeadline) : null;
  const validDeadline = deadline && !Number.isNaN(deadline.getTime()) ? deadline : null;
  const isExpired = Boolean(validDeadline && now.getTime() > validDeadline.getTime());
  const isEnded = Boolean(subject?.examClosedManually) || isExpired;
  return {
    status: isEnded ? 'ended' : 'open',
    isEnded,
    isExpired,
    deadline: validDeadline,
    examMonth: subject?.examMonth || getYearMonth(subject?.examOpenedAt || subject?.createdAt || now),
    examCycle: subject?.examCycle || 1
  };
}

function getSessionMonth(session) {
  if (session?.examMonth && /^\d{4}-\d{2}$/.test(session.examMonth)) {
    return session.examMonth;
  }
  return getYearMonth(session?.completedAt || session?.endTime || session?.startTime || new Date());
}

function resolveSessionPassed(session) {
  if (typeof session.passed === 'boolean') return session.passed;
  const thr = session.subjectId?.passingThreshold;
  if (thr?.thresholdType === 'count') {
    return (session.correctAnswers || 0) >= (thr?.thresholdValue ?? 60);
  }
  return (session.score || 0) >= (thr?.thresholdValue ?? 60);
}

function sortByScoreDesc(a, b) {
  if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
  if (b.passRate !== a.passRate) return b.passRate - a.passRate;
  return b.sessionsCount - a.sessionsCount;
}

/**
 * Natija egasi: populate qilingan userId yoki akkaunt o'chirilgan bo'lsa
 * sessiyadagi o'quvchi nusxasi (studentSnapshot). Topilmasa null.
 */
function sessionStudent(s) {
  if (s?.userId && typeof s.userId === 'object' && (s.userId.username !== undefined || s.userId.className !== undefined)) return s.userId;
  const snap = s?.studentSnapshot;
  if (snap && snap.username) {
    return { _id: `archived:${snap.username}`, firstName: snap.firstName, lastName: snap.lastName, username: snap.username, className: snap.className, archived: true };
  }
  return s?.userId || null;
}

/**
 * Natija uchun fan nomi: sinf testi bo'lsa "Fan · 7-sinf".
 */
function sessionSubjectName(s) {
  const subj = s?.subjectId;
  if (subj && typeof subj === 'object' && subj.name) {
    const grades = subj.grades || [];
    if (!grades.length) return subj.name;
    const { gradeLabel } = require('./grades');
    return `${subj.name} · ${gradeLabel(grades)}`;
  }
  return s?.subjectName || 'Arxiv';
}

/**
 * Aggregate completed sessions into monthly stacks, class/student rankings, and nominations.
 */
function buildMonthlyStats(sessions, { selectedMonth = 'all', subjects = [], stacks = [], totalStudents = 0, blockedCount = 0 } = {}) {
  const monthBuckets = new Map();

  for (const s of sessions) {
    if (!sessionStudent(s)) continue;
    const month = getSessionMonth(s);
    if (!month) continue;
    if (!monthBuckets.has(month)) monthBuckets.set(month, []);
    monthBuckets.get(month).push(s);
  }

  const summarizeBucket = (month, items) => {
    const classMap = new Map();
    const studentMap = new Map();
    const subjectMap = new Map();
    let passedCount = 0;
    let totalScore = 0;

    for (const s of items) {
      const score = Number(s.score) || 0;
      const passed = resolveSessionPassed(s);
      if (passed) passedCount++;
      totalScore += score;

      const user = sessionStudent(s);
      const uid = String(user._id || user.id || user);
      const cls = (user.className || '').trim() || 'Sinfsiz';
      const studentName = [user.firstName, user.lastName].filter(Boolean).join(' ') || user.username || 'Noma\'lum';
      const subjectName = sessionSubjectName(s);

      if (!classMap.has(cls)) {
        classMap.set(cls, { className: cls, sessionsCount: 0, passedCount: 0, totalScore: 0, studentIds: new Set() });
      }
      const cEntry = classMap.get(cls);
      cEntry.sessionsCount++;
      if (passed) cEntry.passedCount++;
      cEntry.totalScore += score;
      cEntry.studentIds.add(uid);

      if (!studentMap.has(uid)) {
        studentMap.set(uid, {
          userId: uid,
          name: studentName,
          username: user.username || '',
          className: cls,
          sessionsCount: 0,
          passedCount: 0,
          totalScore: 0,
          totalCorrect: 0,
          totalQuestions: 0
        });
      }
      const stEntry = studentMap.get(uid);
      stEntry.sessionsCount++;
      if (passed) stEntry.passedCount++;
      stEntry.totalScore += score;
      stEntry.totalCorrect += Number(s.correctAnswers) || 0;
      stEntry.totalQuestions += Number(s.totalQuestions) || 0;

      if (!subjectMap.has(subjectName)) {
        subjectMap.set(subjectName, { name: subjectName, sessionsCount: 0, passedCount: 0, totalScore: 0 });
      }
      const sbEntry = subjectMap.get(subjectName);
      sbEntry.sessionsCount++;
      if (passed) sbEntry.passedCount++;
      sbEntry.totalScore += score;
    }

    const totalSessions = items.length;
    const avgScore = totalSessions ? Math.round(totalScore / totalSessions) : 0;
    const passRate = totalSessions ? Math.round((passedCount / totalSessions) * 100) : 0;

    const classRankings = [...classMap.values()].map(c => ({
      className: c.className,
      studentCount: c.studentIds.size,
      sessionsCount: c.sessionsCount,
      passedCount: c.passedCount,
      avgScore: Math.round(c.totalScore / c.sessionsCount),
      passRate: Math.round((c.passedCount / c.sessionsCount) * 100)
    })).sort(sortByScoreDesc);

    const studentRankings = [...studentMap.values()].map(st => ({
      userId: st.userId,
      name: st.name,
      username: st.username,
      className: st.className,
      sessionsCount: st.sessionsCount,
      passedCount: st.passedCount,
      avgScore: Math.round(st.totalScore / st.sessionsCount),
      passRate: Math.round((st.passedCount / st.sessionsCount) * 100),
      totalCorrect: st.totalCorrect,
      totalQuestions: st.totalQuestions
    })).sort((a, b) => {
      if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
      if (b.passedCount !== a.passedCount) return b.passedCount - a.passedCount;
      if (b.sessionsCount !== a.sessionsCount) return b.sessionsCount - a.sessionsCount;
      return b.totalCorrect - a.totalCorrect;
    });

    const subjectRankings = [...subjectMap.values()].map(sb => ({
      name: sb.name,
      sessionsCount: sb.sessionsCount,
      passedCount: sb.passedCount,
      avgScore: Math.round(sb.totalScore / sb.sessionsCount),
      passRate: Math.round((sb.passedCount / sb.sessionsCount) * 100)
    })).sort(sortByScoreDesc);

    const bestClass = classRankings[0] || null;
    const worstClass = classRankings.length >= 2 ? classRankings[classRankings.length - 1] : null;
    const mostActiveClass = [...classRankings].sort((a, b) => {
      if (b.sessionsCount !== a.sessionsCount) return b.sessionsCount - a.sessionsCount;
      return b.avgScore - a.avgScore;
    })[0] || null;
    const topStudent = studentRankings[0] || null;
    const bestSubject = subjectRankings[0] || null;
    const hardestSubject = subjectRankings.length >= 2 ? subjectRankings[subjectRankings.length - 1] : null;

    return {
      month,
      totalSessions,
      uniqueStudents: studentMap.size,
      passedCount,
      failedCount: totalSessions - passedCount,
      avgScore,
      passRate,
      bestClass,
      worstClass,
      mostActiveClass,
      topStudent,
      bestSubject,
      hardestSubject,
      classRankings,
      topStudents: studentRankings.slice(0, 10),
      subjectRankings
    };
  };

  const monthsStack = [...monthBuckets.entries()]
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([month, items]) => {
      const s = summarizeBucket(month, items);
      return {
        month: s.month,
        totalSessions: s.totalSessions,
        uniqueStudents: s.uniqueStudents,
        passedCount: s.passedCount,
        failedCount: s.failedCount,
        avgScore: s.avgScore,
        passRate: s.passRate,
        bestClass: s.bestClass,
        worstClass: s.worstClass,
        topStudent: s.topStudent
      };
    });

  const bestMonth = monthsStack.length
    ? [...monthsStack].sort((a, b) => {
        if (b.avgScore !== a.avgScore) return b.avgScore - a.avgScore;
        if (b.passRate !== a.passRate) return b.passRate - a.passRate;
        return b.totalSessions - a.totalSessions;
      })[0]
    : null;

  const mostActiveMonth = monthsStack.length
    ? [...monthsStack].sort((a, b) => b.totalSessions - a.totalSessions || b.avgScore - a.avgScore)[0]
    : null;

  const isFilteredMonth = selectedMonth && selectedMonth !== 'all' && monthBuckets.has(selectedMonth);
  const activeSessions = isFilteredMonth ? monthBuckets.get(selectedMonth) : sessions.filter(s => sessionStudent(s));
  const scopeSummary = summarizeBucket(isFilteredMonth ? selectedMonth : 'all', activeSessions);

  // Stack status overview (preferred) with fallback to subject status
  const now = new Date();
  let openStacksCount = 0;
  let endedStacksCount = 0;
  const stackStatuses = stacks.map(stk => {
    const st = getStackStatus(stk, now);
    if (st.isEnded) endedStacksCount++;
    else openStacksCount++;
    return {
      id: stk._id,
      month: st.month,
      title: stk.title || '',
      status: st.status,
      deadlineAt: st.deadline,
      subjectCount: (stk.subjects || []).length
    };
  });

  let openSubjectsCount = 0;
  let endedSubjectsCount = 0;
  if (stacks.length > 0) {
    const openSubjIds = new Set();
    const endedSubjIds = new Set();
    for (const stk of stacks) {
      const st = getStackStatus(stk, now);
      for (const sid of (stk.subjects || [])) {
        const key = String(sid._id || sid);
        if (st.isEnded) endedSubjIds.add(key);
        else openSubjIds.add(key);
      }
    }
    openSubjectsCount = openSubjIds.size;
    endedSubjectsCount = [...endedSubjIds].filter(id => !openSubjIds.has(id)).length;
  } else {
    for (const subj of subjects) {
      const st = getSubjectExamStatus(subj, now);
      if (st.isEnded) endedSubjectsCount++;
      else openSubjectsCount++;
    }
  }

  return {
    selectedMonth: isFilteredMonth ? selectedMonth : 'all',
    availableMonths: monthsStack.map(m => m.month),
    overview: {
      totalStudents,
      blockedCount,
      totalSubjects: subjects.length,
      totalStacks: stacks.length,
      openStacksCount,
      endedStacksCount,
      openSubjectsCount,
      endedSubjectsCount,
      totalSessions: scopeSummary.totalSessions,
      uniqueStudents: scopeSummary.uniqueStudents,
      passedCount: scopeSummary.passedCount,
      failedCount: scopeSummary.failedCount,
      avgScore: scopeSummary.avgScore,
      passRate: scopeSummary.passRate
    },
    nominations: {
      bestMonth,
      mostActiveMonth,
      bestClass: scopeSummary.bestClass,
      worstClass: scopeSummary.worstClass,
      mostActiveClass: scopeSummary.mostActiveClass,
      topStudent: scopeSummary.topStudent,
      bestSubject: scopeSummary.bestSubject,
      hardestSubject: scopeSummary.hardestSubject
    },
    monthsStack,
    classRankings: scopeSummary.classRankings,
    topStudents: scopeSummary.topStudents,
    subjectRankings: scopeSummary.subjectRankings,
    stackStatuses
  };
}

module.exports = {
  getYearMonth,
  parseDeadlineDate,
  normalizeExamMonth,
  getStackStatus,
  getSubjectExamStatus,
  getSessionMonth,
  buildMonthlyStats,
  sessionStudent,
  sessionSubjectName
};
