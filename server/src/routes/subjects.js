const express = require('express');
const router = express.Router();
const Subject = require('../models/Subject');
const MonthlyStack = require('../models/MonthlyStack');
const TestSession = require('../models/TestSession');
const { authenticateStudent, authenticateAdmin } = require('../middleware/auth');
const { subjectFetchLimiter } = require('../middleware/rateLimiter');
const { getStackStatus } = require('../utils/examCycle');
const { validateAndNormalizeQuestions } = require('../utils/openGrading');
const Discipline = require('../models/Discipline');
const User = require('../models/User');
const { normalizeGrades, gradeLabel, overlappingGrades } = require('../utils/grades');

const ID_RE = /^[a-f0-9]{24}$/i;

/**
 * Fan ichida sinf darajalari ustma-ust tushmasligini tekshiradi.
 * Xato matnini yoki null qaytaradi.
 */
async function checkGradeConflict(disciplineId, grades, excludeId = null) {
  const siblings = await Subject.find({ disciplineId }).select('grades').lean();
  if (!grades.length) {
    const generic = siblings.some(s => !(s.grades || []).length && String(s._id) !== String(excludeId));
    return generic ? 'Bu fanda "Umumiy" test allaqachon bor. Sinf darajalarini belgilang.' : null;
  }
  const clash = overlappingGrades(grades, siblings, excludeId);
  return clash.length ? `Bu fanda ${clash.join(', ')}-sinf uchun test allaqachon bor.` : null;
}

// Get all available subjects (for students) — governed by MonthlyStack if stacks exist
router.get('/', authenticateStudent, subjectFetchLimiter, async (req, res) => {
  try {
    const user = req.user;
    const assignedSubjects = await Subject.find({
      isActive: true,
      _id: { $in: user.tests || [] }
    }).select('name grades description totalTimeLimit passingThreshold questions._id').lean();

    const active = require('./test').activeSessions.get(String(user._id));
    const stacks = await MonthlyStack.find({}).sort({ createdAt: -1 }).lean();

    if (stacks.length > 0) {
      const assignedMap = new Map(assignedSubjects.map(s => [String(s._id), s]));
      const now = new Date();
      let targetStack = null;
      let fallbackEndedStack = null;

      for (const stk of stacks) {
        const hasMatch = (stk.subjects || []).some(sid => assignedMap.has(String(sid)));
        if (!hasMatch) continue;
        const st = getStackStatus(stk, now);
        if (!st.isEnded) {
          targetStack = stk;
          break;
        }
        if (!fallbackEndedStack) fallbackEndedStack = stk;
      }

      targetStack = targetStack || fallbackEndedStack;
      if (!targetStack) return res.json([]);

      const stackInfo = getStackStatus(targetStack, now);
      const completedSessions = await TestSession.find({
        userId: user._id,
        stackId: targetStack._id,
        status: 'completed'
      }).select('subjectId score correctAnswers totalQuestions completedAt examMonth').sort({ completedAt: -1 }).lean();

      const completedMap = new Map(completedSessions.map(s => [String(s.subjectId), s]));
      const stackSubjects = (targetStack.subjects || [])
        .map(sid => assignedMap.get(String(sid)))
        .filter(Boolean);

      const result = stackSubjects.map(subject => {
        const subjectId = String(subject._id);
        const completedData = completedMap.get(subjectId) || null;
        return {
          id: subjectId,
          stackId: String(targetStack._id),
          stackTitle: targetStack.title || '',
          name: subject.name,
          gradeLabel: gradeLabel(subject.grades),
          description: subject.description,
          totalTimeLimit: subject.totalTimeLimit,
          remainingTime: active?.subjectId === subjectId ? Math.max(0, active.totalTimeLimit - (Date.now() - active.startTime)) : null,
          passingThreshold: subject.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
          questionCount: subject.questions ? subject.questions.length : 0,
          isCompleted: Boolean(completedData),
          completedData,
          examStatus: stackInfo.status,
          isExpired: stackInfo.isExpired,
          examDeadline: stackInfo.deadline,
          examMonth: stackInfo.month
        };
      });

      return res.json(result);
    }

    // Legacy fallback when no MonthlyStack has been created yet
    const completedSessions = await TestSession.find({
      userId: user._id,
      status: 'completed'
    }).select('subjectId score correctAnswers totalQuestions completedAt').sort({ completedAt: -1 }).lean();

    const completedMap = new Map();
    for (const s of completedSessions) {
      const k = String(s.subjectId);
      if (!completedMap.has(k)) completedMap.set(k, s);
    }

    const result = assignedSubjects.map(subject => {
      const subjectId = String(subject._id);
      const completedData = completedMap.get(subjectId) || null;
      return {
        id: subjectId,
        stackId: null,
        name: subject.name,
        gradeLabel: gradeLabel(subject.grades),
        description: subject.description,
        totalTimeLimit: subject.totalTimeLimit,
        remainingTime: active?.subjectId === subjectId ? Math.max(0, active.totalTimeLimit - (Date.now() - active.startTime)) : null,
        passingThreshold: subject.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
        questionCount: subject.questions ? subject.questions.length : 0,
        isCompleted: Boolean(completedData),
        completedData,
        examStatus: 'open',
        isExpired: false,
        examDeadline: null,
        examMonth: null
      };
    });

    res.json(result);
  } catch (error) {
    console.error('Get subjects error:', error);
    res.status(500).json({ error: 'Failed to fetch subjects' });
  }
});

// Get subjects for admin panel
router.get('/admin', authenticateAdmin, async (req, res) => {
  try {
    const [subjects, stacks, sessionCounts] = await Promise.all([
      Subject.find({}).sort({ createdAt: -1 }).lean(),
      MonthlyStack.find({}).select('month title subjects deadlineAt closedManually').sort({ createdAt: -1 }).lean(),
      TestSession.aggregate([
        { $match: { status: 'completed' } },
        { $group: { _id: '$subjectId', count: { $sum: 1 } } }
      ])
    ]);

    const countMap = new Map(sessionCounts.map(r => [String(r._id), r.count]));
    const stacksBySubject = new Map();
    for (const stk of stacks) {
      const info = getStackStatus(stk);
      for (const sid of (stk.subjects || [])) {
        const key = String(sid);
        if (!stacksBySubject.has(key)) stacksBySubject.set(key, []);
        stacksBySubject.get(key).push({
          _id: stk._id,
          month: stk.month,
          title: stk.title || '',
          status: info.status,
          deadlineAt: info.deadline
        });
      }
    }

    res.json(subjects.map(s => ({
      ...s,
      grades: s.grades || [],
      gradeLabel: gradeLabel(s.grades),
      completedTotal: countMap.get(String(s._id)) || 0,
      stacks: stacksBySubject.get(String(s._id)) || []
    })));
  } catch (error) {
    console.error('Get subjects admin error:', error);
    res.status(500).json({ error: 'Failed to fetch subjects' });
  }
});

// Create a new subject (admin only), optionally attaching directly to a MonthlyStack
router.post('/', authenticateAdmin, async (req, res) => {
  try {
    const { disciplineId, description, totalTimeLimit, passingThreshold, questions, stackId } = req.body;

    if (!ID_RE.test(String(disciplineId || '')) || !totalTimeLimit) {
      return res.status(400).json({ error: 'Fan va umumiy vaqt kiritilishi shart.' });
    }
    const discipline = await Discipline.findById(disciplineId).lean();
    if (!discipline) return res.status(404).json({ error: 'Fan topilmadi' });
    const grades = normalizeGrades(req.body.grades);
    if (!grades) return res.status(400).json({ error: 'Sinf darajalari 1–11 oralig‘ida bo‘lishi kerak.' });
    const conflict = await checkGradeConflict(discipline._id, grades);
    if (conflict) return res.status(409).json({ error: conflict });

    const parsed = validateAndNormalizeQuestions(questions || []);
    if (!parsed.valid) {
      return res.status(400).json({ error: parsed.error || 'Invalid question format' });
    }

    const subject = new Subject({
      name: discipline.name,
      disciplineId: discipline._id,
      grades,
      description: description || '',
      totalTimeLimit,
      passingThreshold: {
        thresholdType:  passingThreshold?.thresholdType  || 'percent',
        thresholdValue: passingThreshold?.thresholdValue != null ? passingThreshold.thresholdValue : 60
      },
      questions: parsed.questions
    });

    await subject.save();

    if (stackId && /^[a-f0-9]{24}$/i.test(String(stackId))) {
      await MonthlyStack.updateOne(
        { _id: stackId },
        { $addToSet: { subjects: subject._id }, $set: { updatedAt: new Date() } }
      );
    }

    res.status(201).json(subject);
  } catch (error) {
    console.error('Create subject error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Subject name already exists' });
    }
    res.status(500).json({ error: 'Failed to create subject' });
  }
});

// Update a subject (admin only)
router.put('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { description, totalTimeLimit, passingThreshold, questions, isActive } = req.body;

    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    if (req.body.grades !== undefined) {
      const grades = normalizeGrades(req.body.grades);
      if (!grades) return res.status(400).json({ error: 'Sinf darajalari 1–11 oralig‘ida bo‘lishi kerak.' });
      const conflict = await checkGradeConflict(subject.disciplineId, grades, subject._id);
      if (conflict) return res.status(409).json({ error: conflict });
      subject.grades = grades;
    }
    if (description !== undefined) subject.description = description;
    if (totalTimeLimit) subject.totalTimeLimit = totalTimeLimit;
    if (passingThreshold) subject.passingThreshold = passingThreshold;
    if (questions) {
      const parsed = validateAndNormalizeQuestions(questions);
      if (!parsed.valid) {
        return res.status(400).json({ error: parsed.error || 'Invalid question format' });
      }
      subject.questions = parsed.questions;
    }
    if (isActive !== undefined) subject.isActive = isActive;

    await subject.save();
    res.json(subject);
  } catch (error) {
    console.error('Update subject error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Subject name already exists' });
    }
    res.status(500).json({ error: 'Failed to update subject' });
  }
});

// Delete a subject (admin only)
router.delete('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const subject = await Subject.findByIdAndDelete(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }
    await MonthlyStack.updateMany({ subjects: subject._id }, { $pull: { subjects: subject._id } });
    await User.updateMany({ tests: subject._id }, { $pull: { tests: subject._id } });
    res.json({ message: 'Subject deleted successfully' });
  } catch (error) {
    console.error('Delete subject error:', error);
    res.status(500).json({ error: 'Failed to delete subject' });
  }
});

// Add a question to a subject (admin only)
router.post('/:id/questions', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { text, options, correctIndex, timeLimit } = req.body;

    if (!text || !options || options.length !== 4 || correctIndex === undefined) {
      return res.status(400).json({ error: 'Invalid question data' });
    }

    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    const question = {
      text,
      options,
      correctIndex,
      timeLimit: timeLimit || 60
    };

    subject.questions.push(question);
    await subject.save();

    res.status(201).json(subject);
  } catch (error) {
    console.error('Add question error:', error);
    res.status(500).json({ error: 'Failed to add question' });
  }
});

module.exports = router;
