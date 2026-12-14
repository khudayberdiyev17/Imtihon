const express = require('express');
const router = express.Router();
const User = require('../models/User');
const BlockLog = require('../models/BlockLog');
const TestSession = require('../models/TestSession');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { authenticateAdmin, generateToken } = require('../middleware/auth');
const { getSessionMonth, buildMonthlyStats } = require('../utils/examCycle');

// Dashboard monthly statistics, stack history, and nominations (admin only)
router.get('/dashboard-stats', authenticateAdmin, async (req, res) => {
  try {
    const Subject = require('../models/Subject');
    const MonthlyStack = require('../models/MonthlyStack');
    const selectedMonth = typeof req.query.month === 'string' && req.query.month.trim()
      ? req.query.month.trim()
      : 'all';

    const [totalStudents, blockedCount, subjects, stacks, sessions] = await Promise.all([
      User.countDocuments({ role: 'student' }),
      User.countDocuments({ role: 'student', status: 'blocked' }),
      Subject.find({}).select('name examDeadline examMonth examCycle examOpenedAt examClosedManually createdAt').lean(),
      MonthlyStack.find({}).select('month title deadlineAt closedManually subjects createdAt').sort({ createdAt: -1 }).lean(),
      TestSession.find({ status: 'completed' })
        .select('userId subjectId stackId subjectName examMonth examCycle score correctAnswers totalQuestions passed completedAt endTime startTime')
        .populate('userId', 'firstName lastName username className')
        .populate('subjectId', 'name passingThreshold')
        .lean()
    ]);

    const stats = buildMonthlyStats(sessions, {
      selectedMonth,
      subjects,
      stacks,
      totalStudents,
      blockedCount
    });

    res.json(stats);
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({ error: 'Statistikani yuklab bo\'lmadi' });
  }
});

// Compact export data: no passwords, images, drafts or answer keys.
router.get('/export', authenticateAdmin, async (req, res) => {
  try {
    const Subject = require('../models/Subject');
    const classes = await User.distinct('className', {role:'student'});
    const subjects = await Subject.aggregate([{$project:{name:1, questionCount:{$size:{$ifNull:['$questions',[]]}}}},{$sort:{name:1}}]);
    if (req.query.metadata === '1') {
      const completedDocs = await TestSession.find({status:'completed'}).select('examMonth completedAt endTime startTime').lean();
      const months = [...new Set(completedDocs.map(d => getSessionMonth(d)).filter(Boolean))].sort((a, b) => b.localeCompare(a));
      return res.json({classes:classes.sort(), subjects, months});
    }
    const filter = {role:'student'};
    if (typeof req.query.className === 'string') filter.className = req.query.className;
    const students = await User.find(filter).select('firstName lastName username className').sort({lastName:1,firstName:1,_id:1}).lean();
    const ids = typeof req.query.subjectIds === 'string' ? req.query.subjectIds.split(',') : subjects.map(s=>String(s._id));
    const selected = subjects.filter(s=>ids.includes(String(s._id)));
    if (!selected.length) return res.status(400).json({error:'Kamida bitta fan tanlang'});
    let results = await TestSession.find({status:'completed',userId:{$in:students.map(s=>s._id)},subjectId:{$in:selected.map(s=>s._id)}})
      .select('userId subjectId examMonth examCycle totalQuestions correctAnswers score completedAt endTime startTime').sort({completedAt:-1,_id:-1}).lean();
    const monthFilter = typeof req.query.month === 'string' ? req.query.month.trim() : '';
    if (monthFilter && monthFilter !== '*' && monthFilter !== 'all') {
      results = results.filter(r => getSessionMonth(r) === monthFilter);
    }
    res.json({students,subjects:selected,results});
  } catch(e) { console.error('Export error:',e);res.status(500).json({error:'Export ma’lumotlarini yuklab bo‘lmadi'}); }
});

// Get all users (admin only)
router.get('/', authenticateAdmin, async (req, res) => {
  try {
    const users = await User.find({ role: 'student' })
      .select('-password')
      .sort({ createdAt: -1 });
    res.json(users);
  } catch (error) {
    console.error('Get users error:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

function genLogin() {
  const digits = Math.floor(10000000 + Math.random() * 90000000).toString();
  return `nis@${digits}`;
}

function genPassword() {
  const letters = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = letters + digits;
  const chars = [
    letters[crypto.randomInt(letters.length)],
    digits[crypto.randomInt(digits.length)]
  ];
  for (let i = chars.length; i < 8; i++) {
    chars.push(all[crypto.randomInt(all.length)]);
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

const creatingClasses = new Set();
router.post('/class-accounts', authenticateAdmin, async (req, res) => {
  const {className, count, subjects} = req.body;
  if (typeof className !== 'string' || !className.trim() || className.trim().length > 40 ||
      !Number.isInteger(count) || count < 1 || count > 50 || !Array.isArray(subjects) ||
      !subjects.length || subjects.some(s => typeof s !== 'string')) {
    return res.status(400).json({error: 'Sinf, 1–50 ta akkaunt va kamida bitta fan tanlang.'});
  }
  const adminId = String(req.userId);
  if (creatingClasses.has(adminId)) return res.status(409).json({error: 'Oldingi yaratish jarayoni tugashini kuting.'});
  creatingClasses.add(adminId);
  const cards = [];
  res.set('Cache-Control', 'no-store');
  try {
    const Subject = require('../models/Subject');
    const assigned = [...new Set(subjects)];
    if (await Subject.countDocuments({name: {$in: assigned}}) !== assigned.length) {
      return res.status(400).json({error: 'Tanlangan fan topilmadi.'});
    }
    // Sequential hashing avoids a large CPU/memory spike on the small server.
    for (let i = 0; i < count; i++) {
      let username;
      do {username = String(crypto.randomInt(10000000, 100000000));}
      while (await User.exists({username}));
      const password = genPassword();
      await User.create({username, password: await bcrypt.hash(password, 10), className: className.trim(),
        classLocked: true, subjects: assigned, role: 'student', status: 'active'});
      cards.push({username, password, className: className.trim()});
    }
    return res.status(201).json({cards});
  } catch (error) {
    console.error('Class accounts creation failed:', error.message);
    // Return credentials for already-created accounts even if a later insert fails.
    return res.status(cards.length ? 201 : 500).json({cards, error: 'Yaratish to‘liq tugamadi. Yaratilgan kartochkalarni saqlang.'});
  } finally {creatingClasses.delete(adminId);}
});

// Create a new student user (admin only)
router.post('/', authenticateAdmin, async (req, res) => {
  try {
    let { subjects, username, password } = req.body;

    // Auto-generate login if not provided
    if (!username) {
      let candidate;
      do {
        candidate = genLogin();
      } while (await User.findOne({ username: candidate }));
      username = candidate;
    } else {
      const existingUser = await User.findOne({ username });
      if (existingUser) {
        return res.status(400).json({ error: 'Username already exists' });
      }
    }

    const generatedPassword = password || genPassword();
    const hashedPassword = await bcrypt.hash(generatedPassword, 10);

    const user = new User({
      subjects: subjects || [],
      username,
      password: hashedPassword,
      role: 'student',
      status: 'active'
    });

    await user.save();

    res.status(201).json({
      message: 'User created successfully',
      user: {
        id: user._id,
        username: user.username,
        subjects: user.subjects,
        status: user.status
      },
      generatedPassword
    });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// Update a user (admin only)
router.put('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { subjects, status, password } = req.body;

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (subjects !== undefined) user.subjects = subjects;
    if (status) user.status = status;
    if (password) user.password = await bcrypt.hash(password, 10);

    await user.save();

    res.json({
      message: 'User updated successfully',
      user: {
        id: user._id,
        username: user.username,
        subjects: user.subjects,
        status: user.status
      }
    });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// Delete a test result (admin only) — MUST be before /:id to avoid route conflict
router.delete('/results/:sessionId', authenticateAdmin, async (req,res) => {
  try {
    if (!/^[a-f0-9]{24}$/i.test(req.params.sessionId)) return res.status(400).json({error:'Invalid session ID'});
    const session = await TestSession.findById(req.params.sessionId).select('userId subjectId stackId status examCycle').lean();
    if (!session) return res.status(404).json({error:'Result not found'});
    if (session.status !== 'completed') return res.status(409).json({error:'Only completed results can be deleted'});
    const filter = session.stackId
      ? { userId: session.userId, subjectId: session.subjectId, stackId: session.stackId, status: 'completed' }
      : {
          userId: session.userId,
          subjectId: session.subjectId,
          status: 'completed',
          $or: [
            { examCycle: session.examCycle || 1 },
            ...((session.examCycle || 1) === 1 ? [{ examCycle: { $exists: false } }, { examCycle: null }] : [])
          ]
        };
    const deleted = await TestSession.deleteMany(filter);
    res.json({message:'Result deleted; subject can be retaken',deleted:deleted.deletedCount});
  } catch(e) {console.error('Delete result error:',e);res.status(500).json({error:'Failed to delete result'});}
});

// Delete a user (admin only) — cascade deletes all related data
router.delete('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;

    if (!/^[a-f0-9]{24}$/i.test(id)) return res.status(400).json({error: 'Invalid user ID'});
    // Stop new authenticated requests while deleting. Keep the account until
    // cleanup succeeds so the administrator can retry a failed deletion.
    const user = await User.findOneAndUpdate({_id: id, role: 'student'}, {$set: {status: 'blocked'}});
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    const { activeSessions } = require('../routes/test');
    const session = activeSessions.get(id);
    if (session?.timeoutHandle) clearTimeout(session.timeoutHandle);
    activeSessions.delete(id);

    // Cascade: remove all test sessions and block logs, including exam history.
    const [sessions, logs] = await Promise.all([
      TestSession.deleteMany({ userId: id }),
      BlockLog.deleteMany({ userId: id }),
    ]);
    await User.deleteOne({_id: id, role: 'student'});

    // If user is mid-test, kick them out via WebSocket + clean activeSessions
    const wsServer = req.app.locals.wsServer;
    if (wsServer) {
      // Send disconnect message to client
      wsServer.broadcast(id, {
        type: 'blocked',
        reason: 'admin_blocked',
        message: 'Hisobingiz o\'chirildi. Sahifani yoping.'
      });
    }

    res.json({
      message: 'User deleted successfully',
      deleted: {
        sessions: sessions.deletedCount,
        logs: logs.deletedCount
      }
    });
  } catch (error) {
    console.error('Delete user error:', error);
    res.status(500).json({ error: 'Failed to delete user' });
  }
});

// Get blocked users (admin only)
router.get('/blocked', authenticateAdmin, async (req, res) => {
  try {
    const blockedUsers = await User.find({ status: 'blocked', role: 'student' })
      .select('-password')
      .sort({ blockedAt: -1 });

    const userIds = blockedUsers.map(u => u._id);

    // Get latest block log per user
    const blockLogs = await BlockLog.find({ userId: { $in: userIds } })
      .sort({ blockedAt: -1 });

    // Get completed subjects for each blocked user
    const completedSessions = await TestSession.find({
      userId: { $in: userIds },
      status: 'completed'
    }).populate('subjectId', 'name');

    const completedByUser = {};
    completedSessions.forEach(s => {
      const uid = s.userId.toString();
      if (!completedByUser[uid]) completedByUser[uid] = [];
      const name = s.subjectId?.name || 'Noma\'lum';
      if (!completedByUser[uid].includes(name)) completedByUser[uid].push(name);
    });

    const result = blockedUsers.map(user => {
      const uid = user._id.toString();
      const log = blockLogs.find(l => l.userId.toString() === uid);
      return {
        ...user.toObject(),
        blockReason: user.blockReason,
        blockedAt: user.blockedAt,
        blockDescription: log?.description || null,
        completedSubjects: completedByUser[uid] || []
      };
    });

    res.json(result);
  } catch (error) {
    console.error('Get blocked users error:', error);
    res.status(500).json({ error: 'Failed to fetch blocked users' });
  }
});

// Unblock a user (admin only)
router.put('/:id/unblock', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    user.status = 'active';
    user.blockReason = null;
    user.blockedAt = null;
    user.keyPressCount = 0; // Reset key press count
    await user.save();

    // Update block log (eng so'nggi yozuvni yangilash)
    const latestLog = await BlockLog.findOne({ userId: id, unblockedAt: null })
      .sort({ blockedAt: -1 });
    if (latestLog) {
      latestLog.unblockedAt = new Date();
      latestLog.unblockedBy = req.userId;
      await latestLog.save();
    }

    res.json({ message: 'User unblocked successfully' });
  } catch (error) {
    console.error('Unblock user error:', error);
    res.status(500).json({ error: 'Failed to unblock user' });
  }
});

// Manually block a user (admin only)
router.put('/:id/block', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { reason, description } = req.body;

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    user.status = 'blocked';
    user.blockReason = reason || 'admin_blocked';
    user.blockedAt = new Date();
    await user.save();

    // Create block log
    await BlockLog.create({
      userId: id,
      reason: reason || 'admin_blocked',
      description: description || 'Manually blocked by admin',
      unblockedBy: req.userId
    });

    await TestSession.updateMany({userId:id, status:'active'}, {$set:{status:'interrupted'}});
    const {activeSessions} = require('./test');
    const active = activeSessions.get(id);
    if (active?.timeoutHandle) clearTimeout(active.timeoutHandle);
    activeSessions.delete(id);

    // Real-time WS notification to student if connected
    const wsServer = req.app.locals.wsServer;
    if (wsServer) {
      wsServer.broadcast(id, {
        type: 'blocked',
        reason: reason || 'admin_blocked',
        message: 'Admin tomonidan bloklandingiz. Nazoratchi bilan bog\'laning.'
      });
    }

    res.json({ message: 'User blocked successfully' });
  } catch (error) {
    console.error('Block user error:', error);
    res.status(500).json({ error: 'Failed to block user' });
  }
});

// ── Barcha imtihon natijalari (admin) — filtrlar bilan ────────────────────
router.get('/results', authenticateAdmin, async (req, res) => {
  try {
    const { className, status, month } = req.query;

    let sessions = await TestSession.find({ status: 'completed' }).select('-draftAnswers -detailedResults -questionOrder -optionMappings -answers')
      .populate('userId',    'username firstName lastName className')
      .populate('subjectId', 'name passingThreshold')
      .sort({ completedAt: -1 });

    // Skip orphaned sessions (user was deleted)
    sessions = sessions.filter(s => s.userId != null);

    let rows = sessions.map(s => {
      const thr    = s.subjectId?.passingThreshold;
      const passed = s.passed !== undefined ? s.passed : thr?.thresholdType === 'count'
        ? (s.correctAnswers || 0) >= (thr?.thresholdValue ?? 60)
        : (s.score         || 0) >= (thr?.thresholdValue ?? 60);
      return {
        id:             s._id,
        student:        s.userId,
        subject:        s.subjectId?.name || s.subjectName || 'Arxiv',
        examMonth:      getSessionMonth(s),
        examCycle:      s.examCycle || 1,
        score:          s.score,
        correctAnswers: s.correctAnswers,
        wrongAnswers:   s.wrongAnswers,
        totalQuestions: s.totalQuestions,
        passed,
        completedAt:    s.completedAt || s.endTime || s.startTime
      };
    });

    if (className) {
      const q = className.toLowerCase();
      rows = rows.filter(r => (r.student?.className || '').toLowerCase().includes(q));
    }
    if (status === 'passed') rows = rows.filter(r =>  r.passed);
    if (status === 'failed') rows = rows.filter(r => !r.passed);
    if (month && month !== 'all') rows = rows.filter(r => r.examMonth === month);

    res.json(rows);
  } catch (err) {
    console.error('Get results error:', err);
    res.status(500).json({ error: 'Failed to fetch results' });
  }
});

// Get user test history (admin only)
router.get('/:id/history', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    
    const sessions = await TestSession.find({ userId: id }).select('-draftAnswers -detailedResults -questionOrder -optionMappings -answers')
      .populate('subjectId', 'name')
      .sort({ completedAt: -1 });

    res.json(sessions);
  } catch (error) {
    console.error('Get user history error:', error);
    res.status(500).json({ error: 'Failed to fetch user history' });
  }
});

// Get detailed test report (admin only)
router.get('/reports/:sessionId', authenticateAdmin, async (req, res) => {
  try {
    const { sessionId } = req.params;
    
    const session = await TestSession.findById(sessionId)
      .populate('userId', 'firstName lastName username className')
      .populate('subjectId');

    if (!session) {
      return res.status(404).json({ error: 'Test session not found' });
    }

    // Build detailed results
    const subject = session.subjectId;
    const detailedResults = session.detailedResults?.length ? session.detailedResults : session.answers.map(answer => {
      const question = subject?.questions[answer.questionIndex];
      if (!question) return {questionIndex: answer.questionIndex, unavailable: true};
      if (question.type === 'open') {
        const { gradeOpenAnswer } = require('../utils/openGrading');
        const txt = String(answer.textAnswer ?? '').trim();
        return {
          questionIndex: answer.questionIndex,
          questionType: 'open',
          questionText: question.text,
          selectedOption: null,
          selectedOptionText: txt || null,
          correctOption: null,
          correctOptionText: question.correctAnswer || '',
          isCorrect: gradeOpenAnswer(txt, question)
        };
      }
      const isCorrect = answer.selectedOption === question.correctIndex;
      return {
        questionIndex: answer.questionIndex,
        questionType: 'mcq',
        questionText: question.text,
        selectedOption: answer.selectedOption,
        selectedOptionText: question.options[answer.selectedOption],
        correctOption: question.correctIndex,
        correctOptionText: question.options[question.correctIndex],
        isCorrect
      };
    });

    res.json({
      session: {
        id: session._id,
        student: session.userId,
        subject: subject?.name || session.subjectName || 'Arxiv',
        score: session.score,
        passed: session.passed,
        totalQuestions: session.totalQuestions,
        correctAnswers: session.correctAnswers,
        wrongAnswers: session.wrongAnswers,
        startTime: session.startTime,
        endTime: session.endTime,
        timeUsed: session.timeUsed,
        status: session.status
      },
      detailedResults
    });
  } catch (error) {
    console.error('Get report error:', error);
    res.status(500).json({ error: 'Failed to fetch report' });
  }
});

module.exports = router;
