const express = require('express');
const router = express.Router();
const MonthlyStack = require('../models/MonthlyStack');
const Subject = require('../models/Subject');
const TestSession = require('../models/TestSession');
const { authenticateAdmin } = require('../middleware/auth');
const {
  parseDeadlineDate,
  normalizeExamMonth,
  getStackStatus
} = require('../utils/examCycle');

function enrichStack(stack, statsByStack = {}) {
  const plain = typeof stack.toObject === 'function' ? stack.toObject() : stack;
  const info = getStackStatus(plain);
  const id = String(plain._id);
  const counts = statsByStack[id] || { total: 0, bySubject: {} };

  const subjects = (plain.subjects || []).map(subj => {
    if (!subj || typeof subj !== 'object' || !subj._id) return subj;
    const sid = String(subj._id);
    return {
      _id: subj._id,
      name: subj.name,
      description: subj.description || '',
      totalTimeLimit: subj.totalTimeLimit,
      passingThreshold: subj.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
      questionCount: Array.isArray(subj.questions) ? subj.questions.length : (subj.questionCount || 0),
      isActive: subj.isActive !== false,
      completedCount: counts.bySubject[sid] || 0
    };
  });

  return {
    ...plain,
    subjects,
    status: info.status,
    isEnded: info.isEnded,
    isExpired: info.isExpired,
    deadlineAt: info.deadline,
    month: info.month,
    completedCount: counts.total
  };
}

// Get all monthly stacks (admin only)
router.get('/', authenticateAdmin, async (req, res) => {
  try {
    const [stacks, sessionCounts] = await Promise.all([
      MonthlyStack.find({})
        .sort({ createdAt: -1 })
        .populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive'),
      TestSession.aggregate([
        { $match: { status: 'completed', stackId: { $ne: null } } },
        { $group: { _id: { stackId: '$stackId', subjectId: '$subjectId' }, count: { $sum: 1 } } }
      ])
    ]);

    const statsByStack = {};
    for (const row of sessionCounts) {
      const stkId = String(row._id.stackId);
      const subjId = String(row._id.subjectId);
      if (!statsByStack[stkId]) statsByStack[stkId] = { total: 0, bySubject: {} };
      statsByStack[stkId].total += row.count;
      statsByStack[stkId].bySubject[subjId] = (statsByStack[stkId].bySubject[subjId] || 0) + row.count;
    }

    res.json(stacks.map(stk => enrichStack(stk, statsByStack)));
  } catch (error) {
    console.error('Get stacks error:', error);
    res.status(500).json({ error: 'Oylik stacklarni yuklab bo\'lmadi' });
  }
});

// Create a new monthly stack (admin only)
router.post('/', authenticateAdmin, async (req, res) => {
  try {
    const { month, title, deadlineAt, deadlineDate, deadlineTime, subjectIds } = req.body;

    const parsedDeadline = deadlineAt
      ? parseDeadlineDate(deadlineAt)
      : parseDeadlineDate(deadlineDate, deadlineTime);

    if (!parsedDeadline) {
      return res.status(400).json({ error: 'Tugash sanasi va soati kiritilishi shart' });
    }
    if (parsedDeadline.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Tugash sanasi va soati hozirgi vaqtdan keyin bo\'lishi kerak' });
    }

    const normalizedMonth = normalizeExamMonth(month, parsedDeadline);
    let validSubjectIds = [];
    if (Array.isArray(subjectIds) && subjectIds.length > 0) {
      const found = await Subject.find({ _id: { $in: subjectIds } }).select('_id').lean();
      validSubjectIds = found.map(s => s._id);
    }

    const stack = new MonthlyStack({
      month: normalizedMonth,
      title: typeof title === 'string' ? title.trim() : '',
      deadlineAt: parsedDeadline,
      closedManually: false,
      subjects: validSubjectIds,
      openedAt: new Date()
    });

    await stack.save();
    await stack.populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');
    res.status(201).json(enrichStack(stack));
  } catch (error) {
    console.error('Create stack error:', error);
    res.status(500).json({ error: 'Oylik stack yaratishda xato yuz berdi' });
  }
});

// Update / extend deadline or reopen a monthly stack (admin only)
router.put('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { month, title, deadlineAt, deadlineDate, deadlineTime, closedManually } = req.body;

    const stack = await MonthlyStack.findById(id);
    if (!stack) return res.status(404).json({ error: 'Oylik stack topilmadi' });

    if (deadlineAt !== undefined || deadlineDate !== undefined) {
      const parsedDeadline = deadlineAt !== undefined
        ? parseDeadlineDate(deadlineAt)
        : parseDeadlineDate(deadlineDate, deadlineTime);
      if (!parsedDeadline) {
        return res.status(400).json({ error: 'Tugash sanasi va soati noto\'g\'ri formatda' });
      }
      stack.deadlineAt = parsedDeadline;
      if (parsedDeadline.getTime() > Date.now() && closedManually === undefined) {
        stack.closedManually = false;
      }
    }

    if (month !== undefined) {
      stack.month = normalizeExamMonth(month, stack.deadlineAt);
    }
    if (title !== undefined && typeof title === 'string') {
      stack.title = title.trim();
    }
    if (closedManually !== undefined) {
      stack.closedManually = Boolean(closedManually);
    }

    await stack.save();
    await stack.populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');
    res.json(enrichStack(stack));
  } catch (error) {
    console.error('Update stack error:', error);
    res.status(500).json({ error: 'Oylik stackni yangilashda xato' });
  }
});

// Reopen / extend deadline for an ended stack (admin only)
router.post('/:id/reopen', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { month, deadlineAt, deadlineDate, deadlineTime } = req.body;

    const stack = await MonthlyStack.findById(id);
    if (!stack) return res.status(404).json({ error: 'Oylik stack topilmadi' });

    const parsedDeadline = deadlineAt
      ? parseDeadlineDate(deadlineAt)
      : parseDeadlineDate(deadlineDate, deadlineTime);
    if (!parsedDeadline) {
      return res.status(400).json({ error: 'Yangi tugash sanasi va soati kiritilishi shart' });
    }
    if (parsedDeadline.getTime() <= Date.now()) {
      return res.status(400).json({ error: 'Tugash vaqti hozirgi vaqtdan keyin bo\'lishi kerak' });
    }

    if (month) stack.month = normalizeExamMonth(month, parsedDeadline);
    stack.deadlineAt = parsedDeadline;
    stack.closedManually = false;
    await stack.save();
    await stack.populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');
    res.json(enrichStack(stack));
  } catch (error) {
    console.error('Reopen stack error:', error);
    res.status(500).json({ error: 'Oylik stackni qayta ochishda xato' });
  }
});

// Close a stack early so all subjects inside end immediately (admin only)
router.post('/:id/close', authenticateAdmin, async (req, res) => {
  try {
    const stack = await MonthlyStack.findById(req.params.id);
    if (!stack) return res.status(404).json({ error: 'Oylik stack topilmadi' });
    stack.closedManually = true;
    await stack.save();
    await stack.populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');
    res.json(enrichStack(stack));
  } catch (error) {
    console.error('Close stack error:', error);
    res.status(500).json({ error: 'Oylik stackni yopishda xato' });
  }
});

// Add existing or new subject(s) into a monthly stack (admin only)
router.post('/:id/subjects', authenticateAdmin, async (req, res) => {
  try {
    const stack = await MonthlyStack.findById(req.params.id);
    if (!stack) return res.status(404).json({ error: 'Oylik stack topilmadi' });

    const { subjectIds, name, description, totalTimeLimit, passingThreshold, questions } = req.body;
    const toAdd = [];

    if (Array.isArray(subjectIds) && subjectIds.length > 0) {
      const found = await Subject.find({ _id: { $in: subjectIds } }).select('_id').lean();
      found.forEach(s => toAdd.push(s._id));
    }

    if (name && totalTimeLimit) {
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
        questions: questions || []
      });
      await subject.save();
      toAdd.push(subject._id);
    }

    if (!toAdd.length) {
      return res.status(400).json({ error: 'Kamida bitta fan tanlang yoki kiriting' });
    }

    await MonthlyStack.updateOne(
      { _id: stack._id },
      { $addToSet: { subjects: { $each: toAdd } }, $set: { updatedAt: new Date() } }
    );

    const updated = await MonthlyStack.findById(stack._id)
      .populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');
    res.status(201).json(enrichStack(updated));
  } catch (error) {
    console.error('Add subject to stack error:', error);
    if (error.code === 11000) {
      return res.status(400).json({ error: 'Bu nomdagi fan allaqachon mavjud' });
    }
    res.status(500).json({ error: 'Stackka fan qo\'shishda xato' });
  }
});

// Remove a subject from a monthly stack (keeps Subject template and past results)
router.delete('/:id/subjects/:subjectId', authenticateAdmin, async (req, res) => {
  try {
    const { id, subjectId } = req.params;
    const updated = await MonthlyStack.findByIdAndUpdate(
      id,
      { $pull: { subjects: subjectId }, $set: { updatedAt: new Date() } },
      { new: true }
    ).populate('subjects', 'name description totalTimeLimit passingThreshold questions._id isActive');

    if (!updated) return res.status(404).json({ error: 'Oylik stack topilmadi' });
    res.json(enrichStack(updated));
  } catch (error) {
    console.error('Remove subject from stack error:', error);
    res.status(500).json({ error: 'Stackdan fanni olib tashlashda xato' });
  }
});

// Delete a monthly stack
router.delete('/:id', authenticateAdmin, async (req, res) => {
  try {
    const stack = await MonthlyStack.findByIdAndDelete(req.params.id);
    if (!stack) return res.status(404).json({ error: 'Oylik stack topilmadi' });
    res.json({ message: 'Oylik stack o\'chirildi' });
  } catch (error) {
    console.error('Delete stack error:', error);
    res.status(500).json({ error: 'Oylik stackni o\'chirishda xato' });
  }
});

module.exports = router;
