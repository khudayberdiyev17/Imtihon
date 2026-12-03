const express = require('express');
const router = express.Router();
const Subject = require('../models/Subject');
const TestSession = require('../models/TestSession');
const { authenticateStudent, authenticateAdmin } = require('../middleware/auth');
const { subjectFetchLimiter } = require('../middleware/rateLimiter');
const {
  parseDeadlineDate,
  normalizeExamMonth,
  getSubjectExamStatus
} = require('../utils/examCycle');

function enrichAdminSubject(subj, statsMap = {}) {
  const plain = typeof subj.toObject === 'function' ? subj.toObject() : subj;
  const info = getSubjectExamStatus(plain);
  const id = String(plain._id);
  const counts = statsMap[id] || { current: 0, total: 0 };
  return {
    ...plain,
    examStatus: info.status,
    isExpired: info.isExpired,
    examDeadline: info.deadline,
    examMonth: info.examMonth,
    examCycle: info.examCycle,
    completedCurrentCycle: counts.current,
    completedTotal: counts.total
  };
}

// Get all available subjects (for students)
router.get('/', authenticateStudent, subjectFetchLimiter, async (req, res) => {
  try {
    const user = req.user;
    
    const subjects = await Subject.find({
      isActive: true,
      name: { $in: user.subjects || [] }
    }).select('name description totalTimeLimit passingThreshold questions._id examDeadline examMonth examCycle examOpenedAt examClosedManually createdAt').lean();

    // Check which subjects the user has already completed in the current cycle
    const completedSessions = await TestSession.find({
      userId: user._id,
      status: 'completed'
    }).select('subjectId score correctAnswers totalQuestions completedAt examCycle examMonth').sort({ completedAt: -1 });

    const active = require('./test').activeSessions.get(String(user._id));
    const now = new Date();
    const result = subjects.map(subject => {
      const subjectId = subject._id.toString();
      const examInfo = getSubjectExamStatus(subject, now);
      const currentCycle = examInfo.examCycle;
      const completedData = completedSessions.find(
        s => s.subjectId.toString() === subjectId && (s.examCycle || 1) === currentCycle
      ) || null;

      return {
        id: subjectId,
        name: subject.name,
        description: subject.description,
        totalTimeLimit: subject.totalTimeLimit,
        remainingTime: active?.subjectId === subjectId ? Math.max(0, active.totalTimeLimit - (Date.now() - active.startTime)) : null,
        passingThreshold: subject.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
        questionCount: subject.questions ? subject.questions.length : 0,
        isCompleted: Boolean(completedData),
        completedData,
        examStatus: examInfo.status,
        isExpired: examInfo.isExpired,
        examDeadline: examInfo.deadline,
        examMonth: examInfo.examMonth,
        examCycle: currentCycle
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
    const [subjects, sessionCounts] = await Promise.all([
      Subject.find({}).sort({ createdAt: -1 }),
      TestSession.aggregate([
        { $match: { status: 'completed' } },
        { $group: { _id: { subjectId: '$subjectId', examCycle: { $ifNull: ['$examCycle', 1] } }, count: { $sum: 1 } } }
      ])
    ]);

    const statsMap = {};
    const cycleBySubject = new Map(subjects.map(s => [String(s._id), s.examCycle || 1]));
    for (const row of sessionCounts) {
      const sid = String(row._id.subjectId);
      if (!statsMap[sid]) statsMap[sid] = { current: 0, total: 0 };
      statsMap[sid].total += row.count;
      if (row._id.examCycle === (cycleBySubject.get(sid) || 1)) {
        statsMap[sid].current += row.count;
      }
    }

    res.json(subjects.map(s => enrichAdminSubject(s, statsMap)));
  } catch (error) {
    console.error('Get subjects admin error:', error);
    res.status(500).json({ error: 'Failed to fetch subjects' });
  }
});

// Create a new subject (admin only)
router.post('/', authenticateAdmin, async (req, res) => {
  try {
    const { name, description, totalTimeLimit, passingThreshold, questions, examDeadline, examMonth } = req.body;

    if (!name || !totalTimeLimit) {
      return res.status(400).json({ error: 'Name and totalTimeLimit are required' });
    }

    const parsedDeadline = parseDeadlineDate(examDeadline);
    if (parsedDeadline === undefined) {
      return res.status(400).json({ error: 'Deadline sanasi noto\'g\'ri formatda' });
    }

    // Validate questions if provided
    if (questions && questions.length > 0) {
      for (const q of questions) {
        if (!q.text || !q.options || q.options.length !== 4 || q.correctIndex === undefined) {
          return res.status(400).json({ error: 'Invalid question format' });
        }
      }
    }

    const subject = new Subject({
      name,
      description: description || '',
      totalTimeLimit,
      passingThreshold: {
        thresholdType:  passingThreshold?.thresholdType  || 'percent',
        thresholdValue: passingThreshold?.thresholdValue != null ? passingThreshold.thresholdValue : 60
      },
      questions: questions || [],
      examDeadline: parsedDeadline,
      examMonth: normalizeExamMonth(examMonth, parsedDeadline),
      examCycle: 1,
      examOpenedAt: new Date(),
      examClosedManually: false
    });

    await subject.save();
    res.status(201).json(enrichAdminSubject(subject));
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
    const { name, description, totalTimeLimit, passingThreshold, questions, isActive, examDeadline, examMonth, examClosedManually } = req.body;

    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    if (name) subject.name = name;
    if (description !== undefined) subject.description = description;
    if (totalTimeLimit) subject.totalTimeLimit = totalTimeLimit;
    if (passingThreshold) subject.passingThreshold = passingThreshold;
    if (questions) subject.questions = questions;
    if (isActive !== undefined) subject.isActive = isActive;

    if (examDeadline !== undefined) {
      const parsedDeadline = parseDeadlineDate(examDeadline);
      if (parsedDeadline === undefined) {
        return res.status(400).json({ error: 'Deadline sanasi noto\'g\'ri formatda' });
      }
      subject.examDeadline = parsedDeadline;
      if (!parsedDeadline || parsedDeadline.getTime() > Date.now()) {
        subject.examClosedManually = false;
      }
    }
    if (examMonth !== undefined) {
      subject.examMonth = normalizeExamMonth(examMonth, subject.examDeadline);
    }
    if (examClosedManually !== undefined) {
      subject.examClosedManually = Boolean(examClosedManually);
    }

    await subject.save();
    res.json(enrichAdminSubject(subject));
  } catch (error) {
    console.error('Update subject error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Subject name already exists' });
    }
    res.status(500).json({ error: 'Failed to update subject' });
  }
});

// Reopen a subject for a new exam cycle / monthly stack (admin only)
router.post('/:id/reopen', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { examDeadline, examMonth } = req.body;

    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    const parsedDeadline = parseDeadlineDate(examDeadline);
    if (!parsedDeadline) {
      return res.status(400).json({ error: 'Yangi deadline kuni kiritilishi shart' });
    }
    if (parsedDeadline.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Deadline vaqti hozirgi vaqtdan keyin bo\'lishi kerak' });
    }

    subject.examCycle = (subject.examCycle || 1) + 1;
    subject.examDeadline = parsedDeadline;
    subject.examMonth = normalizeExamMonth(examMonth, parsedDeadline);
    subject.examOpenedAt = new Date();
    subject.examClosedManually = false;
    subject.isActive = true;

    await subject.save();
    res.json(enrichAdminSubject(subject));
  } catch (error) {
    console.error('Reopen subject error:', error);
    res.status(500).json({ error: 'Failed to reopen subject exam' });
  }
});

// Close a subject's current exam cycle early (admin only)
router.post('/:id/close', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const subject = await Subject.findById(id);
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    subject.examClosedManually = true;
    await subject.save();
    res.json(enrichAdminSubject(subject));
  } catch (error) {
    console.error('Close subject error:', error);
    res.status(500).json({ error: 'Failed to close subject exam' });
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
