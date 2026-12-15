const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const User = require('../models/User');
const BlockLog = require('../models/BlockLog');
const TestSession = require('../models/TestSession');
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { authenticateAdmin, generateToken } = require('../middleware/auth');
const { getSessionMonth, buildMonthlyStats, sessionStudent, sessionSubjectName } = require('../utils/examCycle');
const { validateTestAssignment } = require('../utils/grades');

const ID_RE = /^[a-f0-9]{24}$/i;

/**
 * Admin tanlagan sinf testi ID larini tekshiradi: hammasi mavjud va har bir
 * fandan ko'pi bilan bitta. {tests, names} yoki {error} qaytaradi.
 */
async function resolveTests(ids, {allowEmpty = false} = {}) {
  if (!Array.isArray(ids) || ids.some(id => typeof id !== 'string' || !ID_RE.test(id))) {
    return {error: 'Sinf testlari noto‘g‘ri tanlangan.'};
  }
  const unique = [...new Set(ids)];
  if (!unique.length) return allowEmpty ? {tests: [], names: []} : {error: 'Kamida bitta fan testini tanlang.'};
  const Subject = require('../models/Subject');
  const docs = await Subject.find({_id: {$in: unique}}).select('name disciplineId grades').lean();
  if (docs.length !== unique.length) return {error: 'Tanlangan sinf testi topilmadi.'};
  const conflict = validateTestAssignment(docs);
  if (conflict) return {error: conflict};
  return {tests: docs.map(d => d._id), names: [...new Set(docs.map(d => d.name))]};
}

// Akkaunt o'chirilishidan oldin natijalarga o'quvchi nusxasini yozib qo'yadi,
// shunda hisobot va reytinglarda ism-familiya saqlanadi.
async function snapshotStudentsIntoSessions(users) {
  for (const u of users) {
    await TestSession.updateMany(
      {userId: u._id, $or: [{'studentSnapshot.username': {$in: [null, '']}}, {studentSnapshot: {$exists: false}}]},
      {$set: {studentSnapshot: {firstName: u.firstName || '', lastName: u.lastName || '', username: u.username || '', className: u.className || ''}}}
    );
  }
}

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
        .select('userId subjectId stackId subjectName studentSnapshot examMonth examCycle score correctAnswers totalQuestions passed completedAt endTime startTime')
        .populate('userId', 'firstName lastName username className')
        .populate('subjectId', 'name grades passingThreshold')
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
// Oy + sinf tanlansa: o'sha oyning o'quvchilari va ular ishlagan/biriktirilgan
// sinf testlari avtomatik olinadi. O'chirilgan akkauntlar natijasi nusxadan olinadi.
const EXPORT_NO_CLASS = 'Sinf belgilanmagan';
const exportClassOf = name => (typeof name === 'string' && name.trim()) || EXPORT_NO_CLASS;

router.get('/export', authenticateAdmin, async (req, res) => {
  try {
    const Subject = require('../models/Subject');
    const { testDisplayName } = require('../utils/grades');
    const toSubject = s => ({_id: s._id, name: testDisplayName(s), questionCount: s.questionCount, minGrade: (s.grades || [])[0] || 0});
    const bySubjectName = (x, y) => x.name.localeCompare(y.name, 'uz') || x.minGrade - y.minGrade;
    const userMonth = u => getSessionMonth({startTime: u.createdAt});

    const sessions = await TestSession.find({status:'completed'})
      .select('userId subjectId examMonth examCycle totalQuestions correctAnswers score completedAt endTime startTime studentSnapshot')
      .sort({completedAt:-1,_id:-1}).lean();
    const users = await User.find({role:'student'}).select('firstName lastName username className tests archivedAt createdAt').lean();
    const userById = new Map(users.map(u => [String(u._id), u]));
    const sessionClass = s => exportClassOf(userById.get(String(s.userId))?.className ?? s.studentSnapshot?.className);

    if (req.query.metadata === '1') {
      // Har bir oy uchun shu oyda kartochka olgan yoki test ishlagan sinflar
      const classesByMonth = {};
      const add = (m, c) => { if (!m) return; (classesByMonth[m] ||= new Set()).add(c); };
      for (const s of sessions) add(getSessionMonth(s), sessionClass(s));
      for (const u of users) add(userMonth(u), exportClassOf(u.className));
      const months = Object.keys(classesByMonth).sort((a, b) => b.localeCompare(a));
      const sortCls = list => [...list].sort((a, b) => a.localeCompare(b, 'uz', {numeric: true}));
      const all = new Set(); months.forEach(m => classesByMonth[m].forEach(c => all.add(c)));
      return res.json({
        months,
        classes: sortCls(all),
        classesByMonth: Object.fromEntries(months.map(m => [m, sortCls(classesByMonth[m])]))
      });
    }

    const month = typeof req.query.month === 'string' && !['', '*', 'all'].includes(req.query.month.trim()) ? req.query.month.trim() : null;
    const cls = typeof req.query.className === 'string' && req.query.className !== '*' ? exportClassOf(req.query.className) : null;

    let results = sessions.filter(s => (!month || getSessionMonth(s) === month) && (!cls || sessionClass(s) === cls));

    // O'quvchilar: shu oyda kartochka olgan faol/arxiv akkauntlar + natijasi bor o'quvchilar
    const studentMap = new Map();
    for (const u of users) {
      if (cls && exportClassOf(u.className) !== cls) continue;
      if (month ? userMonth(u) !== month : u.archivedAt) continue;
      studentMap.set(String(u._id), u);
    }
    for (const s of results) {
      const id = String(s.userId);
      if (studentMap.has(id)) continue;
      const u = userById.get(id);
      if (u) studentMap.set(id, u);
      else if (s.studentSnapshot) studentMap.set(id, {_id: s.userId, ...s.studentSnapshot});
    }
    const students = [...studentMap.values()]
      .map(u => ({_id: u._id, firstName: u.firstName, lastName: u.lastName, username: u.username, className: u.className}))
      .sort((a, b) => exportClassOf(a.className).localeCompare(exportClassOf(b.className), 'uz', {numeric: true}) ||
        (a.lastName || '').localeCompare(b.lastName || '', 'uz') || (a.firstName || '').localeCompare(b.firstName || '', 'uz'));

    // Fanlar: o'quvchilarga biriktirilgan va natijalarda uchragan testlar
    const subjectIds = new Set(results.map(r => String(r.subjectId)));
    for (const st of students) for (const t of (userById.get(String(st._id))?.tests || [])) subjectIds.add(String(t));
    const subjectDocs = await Subject.aggregate([
      {$match: {_id: {$in: [...subjectIds].filter(id => mongoose.isValidObjectId(id)).map(id => new mongoose.Types.ObjectId(id))}}},
      {$project: {name: 1, grades: 1, questionCount: {$size: {$ifNull: ['$questions', []]}}}}
    ]);
    const subjects = subjectDocs.map(toSubject).sort(bySubjectName);
    const known = new Set(subjects.map(s => String(s._id)));
    results = results.filter(r => known.has(String(r.subjectId)))
      .map(({studentSnapshot, ...r}) => r);

    res.json({students, subjects, results});
  } catch(e) { console.error('Export error:',e);res.status(500).json({error:'Export ma’lumotlarini yuklab bo‘lmadi'}); }
});

// Get all users (admin only)
router.get('/', authenticateAdmin, async (req, res) => {
  try {
    const filter = { role: 'student', archivedAt: req.query.archived === '1' ? { $ne: null } : null };
    const users = await User.find(filter)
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
  const {className, count, tests} = req.body;
  if (typeof className !== 'string' || !className.trim() || className.trim().length > 40 ||
      !Number.isInteger(count) || count < 1 || count > 50 || !Array.isArray(tests) || !tests.length) {
    return res.status(400).json({error: 'Sinf, 1–50 ta akkaunt va kamida bitta fan testini tanlang.'});
  }
  const adminId = String(req.userId);
  if (creatingClasses.has(adminId)) return res.status(409).json({error: 'Oldingi yaratish jarayoni tugashini kuting.'});
  creatingClasses.add(adminId);
  const cards = [];
  res.set('Cache-Control', 'no-store');
  try {
    const resolved = await resolveTests(tests);
    if (resolved.error) return res.status(400).json({error: resolved.error});
    // Sequential hashing avoids a large CPU/memory spike on the small server.
    for (let i = 0; i < count; i++) {
      let username;
      do {username = String(crypto.randomInt(10000000, 100000000));}
      while (await User.exists({username}));
      const password = genPassword();
      await User.create({username, password: await bcrypt.hash(password, 10), className: className.trim(),
        classLocked: true, subjects: resolved.names, tests: resolved.tests, role: 'student', status: 'active'});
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
    let { tests, username, password } = req.body;
    const resolved = await resolveTests(tests || [], {allowEmpty: true});
    if (resolved.error) return res.status(400).json({ error: resolved.error });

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
      subjects: resolved.names,
      tests: resolved.tests,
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
        tests: user.tests,
        status: user.status
      },
      generatedPassword
    });
  } catch (error) {
    console.error('Create user error:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});

// Butun sinf akkauntlarining testlarini bir yo'la almashtirish (kartochkalar o'zgarmaydi)
router.put('/class-tests', authenticateAdmin, async (req, res) => {
  try {
    const {className, tests} = req.body;
    if (typeof className !== 'string' || !className.trim()) return res.status(400).json({error: 'Sinfni tanlang.'});
    const resolved = await resolveTests(tests);
    if (resolved.error) return res.status(400).json({error: resolved.error});
    const result = await User.updateMany(
      {role: 'student', archivedAt: null, className: className.trim()},
      {$set: {tests: resolved.tests, subjects: resolved.names, updatedAt: new Date()}}
    );
    res.json({message: 'Sinf testlari yangilandi', updated: result.modifiedCount, matched: result.matchedCount});
  } catch (error) {
    console.error('Class tests update error:', error);
    res.status(500).json({error: 'Sinf testlarini yangilab bo‘lmadi'});
  }
});

// Update a user (admin only)
router.put('/:id', authenticateAdmin, async (req, res) => {
  try {
    const { id } = req.params;
    const { tests, status, password } = req.body;

    const user = await User.findById(id);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (tests !== undefined) {
      const resolved = await resolveTests(tests, {allowEmpty: true});
      if (resolved.error) return res.status(400).json({ error: resolved.error });
      user.tests = resolved.tests;
      user.subjects = resolved.names;
    }
    if (status === 'active' || status === 'blocked') user.status = status;
    if (password) user.password = await bcrypt.hash(password, 10);

    await user.save();

    res.json({
      message: 'User updated successfully',
      user: {
        id: user._id,
        username: user.username,
        subjects: user.subjects,
        tests: user.tests,
        status: user.status
      }
    });
  } catch (error) {
    console.error('Update user error:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

// Oy yakuni: kartochka akkauntlarini arxivlash. Kirish yopiladi, natijalar qoladi.
router.post('/archive', authenticateAdmin, async (req, res) => {
  try {
    const filter = {role: 'student', archivedAt: null};
    if (typeof req.body.className === 'string' && req.body.className.trim()) filter.className = req.body.className.trim();
    const users = await User.find(filter).select('_id').lean();
    const ids = users.map(u => u._id);
    if (!ids.length) return res.json({message: 'Arxivlanadigan akkaunt yo‘q', archived: 0});
    const busy = await TestSession.countDocuments({userId: {$in: ids}, status: 'active'});
    if (busy) return res.status(409).json({error: `${busy} ta o‘quvchi hozir test ishlayapti. Testlar tugagach qayta urining.`});
    const result = await User.updateMany({_id: {$in: ids}, archivedAt: null}, {$set: {archivedAt: new Date()}});
    const wsServer = req.app.locals.wsServer;
    if (wsServer) {
      for (const id of ids) wsServer.broadcast(String(id), {type: 'blocked', reason: 'admin_blocked', message: 'Kartochka muddati tugadi.'});
    }
    res.json({message: 'Akkauntlar arxivlandi', archived: result.modifiedCount});
  } catch (error) {
    console.error('Archive users error:', error);
    res.status(500).json({error: 'Akkauntlarni arxivlab bo‘lmadi'});
  }
});

// Arxivdan qaytarish (xato arxivlangan akkaunt uchun)
router.put('/:id/restore', authenticateAdmin, async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({error: 'Invalid user ID'});
    const user = await User.findOneAndUpdate({_id: req.params.id, role: 'student', archivedAt: {$ne: null}}, {$set: {archivedAt: null}});
    if (!user) return res.status(404).json({error: 'Arxivlangan akkaunt topilmadi'});
    res.json({message: 'Akkaunt arxivdan qaytarildi'});
  } catch (error) {
    console.error('Restore user error:', error);
    res.status(500).json({error: 'Akkauntni qaytarib bo‘lmadi'});
  }
});

// Arxivlangan akkauntlarni butunlay o'chirish. Natijalar o'quvchi nusxasi bilan qoladi.
router.delete('/archived', authenticateAdmin, async (req, res) => {
  try {
    const users = await User.find({role: 'student', archivedAt: {$ne: null}})
      .select('firstName lastName username className').lean();
    if (!users.length) return res.json({message: 'Arxivda akkaunt yo‘q', deleted: 0});
    await snapshotStudentsIntoSessions(users);
    const ids = users.map(u => u._id);
    await BlockLog.deleteMany({userId: {$in: ids}});
    const result = await User.deleteMany({_id: {$in: ids}, role: 'student', archivedAt: {$ne: null}});
    res.json({message: 'Arxivlangan akkauntlar o‘chirildi', deleted: result.deletedCount});
  } catch (error) {
    console.error('Purge archived error:', error);
    res.status(500).json({error: 'Arxivni tozalab bo‘lmadi'});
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
      .populate('subjectId', 'name grades passingThreshold')
      .sort({ completedAt: -1 });

    // O'chirilgan akkauntlar natijasi o'quvchi nusxasi bilan ko'rsatiladi
    sessions = sessions.filter(s => sessionStudent(s) != null);

    let rows = sessions.map(s => {
      const thr    = s.subjectId?.passingThreshold;
      const passed = s.passed !== undefined ? s.passed : thr?.thresholdType === 'count'
        ? (s.correctAnswers || 0) >= (thr?.thresholdValue ?? 60)
        : (s.score         || 0) >= (thr?.thresholdValue ?? 60);
      return {
        id:             s._id,
        student:        sessionStudent(s),
        subject:        sessionSubjectName(s),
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
      .populate('subjectId', 'name grades')
      .sort({ completedAt: -1 });

    res.json(sessions.map(s => ({ ...s.toObject(), subjectName: sessionSubjectName(s) })));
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
        student: sessionStudent(session),
        subject: sessionSubjectName(session),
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
