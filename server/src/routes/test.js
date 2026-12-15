const crypto = require('crypto');
const express = require('express');
const router = express.Router();
const Subject = require('../models/Subject');
const MonthlyStack = require('../models/MonthlyStack');
const TestSession = require('../models/TestSession');
const User = require('../models/User');
const BlockLog = require('../models/BlockLog');
const { authenticateStudent } = require('../middleware/auth');
const examCycleUtil = require('../utils/examCycle');
const openGradingUtil = require('../utils/openGrading');
const { testDisplayName, gradeLabel } = require('../utils/grades');

// Global map to track active test sessions (in-memory for real-time tracking)
// Key: userId, Value: { subjectId, startTime, lastHeartbeat, timeoutHandle, ... }
const activeSessions = new Map();
const starting = new Set();
const violationReasons = new Set(['keyboard_attempt', 'windows_key', 'forbidden_shortcut', 'focus_lost', 'window_minimized', 'window_closed', 'guard_stopped']);
const countableViolationReasons = new Set(['keyboard_attempt', 'windows_key', 'forbidden_shortcut', 'focus_lost', 'window_minimized', 'window_closed']);
router.post('/violation', authenticateStudent, async (req, res) => {
  const {sessionId, reason, eventId} = req.body;
  if (!/^[a-f0-9]{24}$/i.test(sessionId || '') || !violationReasons.has(reason)) {
    return res.status(400).json({error: 'Invalid violation'});
  }
  const userId = String(req.userId);
  const validEventId = /^[a-f0-9-]{36}$/i.test(eventId || '')
    ? eventId
    : (reason === 'keyboard_attempt' ? null : crypto.randomUUID());
  if (!validEventId) {
    return res.status(400).json({error: 'Invalid event ID'});
  }
  try {
    let session = await TestSession.findOne({_id: sessionId, userId, status: 'active'}).lean();
    if (!session) return res.status(409).json({error: 'No matching active session'});
    if (countableViolationReasons.has(reason)) {
      session = await TestSession.findOneAndUpdate(
        {_id: sessionId, userId, status: 'active', 'keyboardAttempts.2': {$exists: false}},
        {$addToSet: {keyboardAttempts: validEventId}},
        {new: true}
      ).lean() || session;
      const count = session.keyboardAttempts?.length || 0;
      req.app.locals.wsServer?.broadcastAdmins({type:'proctor_warning', userId, reason, count, at:new Date().toISOString()});
      if (count < 3) return res.json({success:true, blocked:false, count, maxAttempts: 3, reason});
    }
    const blockedAt = new Date();
    const changed = await User.findOneAndUpdate({_id: userId, status: {$ne: 'blocked'}}, {
      $set: {status: 'blocked', blockReason: 'excessive_keys', blockedAt}
    });
    const active = activeSessions.get(userId);
    if (active?.timeoutHandle) clearTimeout(active.timeoutHandle);
    activeSessions.delete(userId);
    await TestSession.updateMany({userId, status: 'active'}, {$set: {status: 'interrupted'}});
    if (changed) await BlockLog.create({userId, reason: 'excessive_keys', description: `Exam violation: ${reason}; session: ${sessionId}`, blockedAt});
    const message = {type: 'blocked', reason: 'excessive_keys', message: '3 marta klaviatura cheating qilganingiz uchun bloklandingiz. Adminga murojaat qiling.'};
    req.app.locals.wsServer?.broadcast(userId, message);
    req.app.locals.wsServer?.broadcastAdmins({type: 'user_blocked', userId, reason, at: blockedAt.toISOString()});
    return res.json({success: true, blocked:true, count: 3, maxAttempts: 3});
  } catch (error) {
    console.error('Violation report failed:', error);
    return res.status(500).json({error: 'Violation report failed'});
  }
});
router.use('/questions', authenticateStudent, (req,res,next) => {
  if (req.user.classLocked && (!req.user.firstName.trim() || !req.user.lastName.trim()))
    return res.status(400).json({error: 'Avval ism va familiyangizni kiriting.'});
  const id = String(req.userId);
  if (starting.has(id)) return res.status(409).json({error:'Session request in progress'});
  starting.add(id); res.once('finish',()=>starting.delete(id)); res.once('close',()=>starting.delete(id)); next();
});

/**
 * Savollarni va variantlarni tasodifiy tartibda aralashtirish.
 * Talabalar bir-biridan savollarni ko'chirib olmasligi uchun:
 *   - savollar — har bir talabaga boshqa tartibda
 *   - variantlar — A/B/C/D o'rnini ham tasodifiy almashtirish
 *
 * Qaytaradi:
 *   {
 *     shuffledQuestions: [{ originalIndex, text, options, timeLimit, imageBase64? }],
 *     questionOrder:     [originalIndex, originalIndex, ...]   // clientIndex → originalIndex
 *     optionMappings:    [{ [clientOpt]: originalOpt }, ...]    // per question
 *   }
 *
 * MUHIM: client `questionIndex` = shuffledQuestions array'idagi indeks.
 *        Haqiqiy DB indeks = questionOrder[clientQuestionIndex].
 */
function shuffleQuestionsAndOptions(questions) {
  // 1) Savollarni tasodifiy tartibda aralashtirish (Fisher-Yates)
  const indices = questions.map((_, i) => i);
  for (let i = indices.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [indices[i], indices[j]] = [indices[j], indices[i]];
  }

  const shuffledQuestions = [];
  const optionMappings   = [];

  indices.forEach((originalIndex) => {
    const q = questions[originalIndex];

    if (q.type === 'open') {
      optionMappings.push([]);
      shuffledQuestions.push({
        type: 'open',
        text: q.text,
        options: [],
        timeLimit: q.timeLimit,
        imageBase64: q.imageBase64
      });
      return;
    }

    // 2) Variantlarni ham aralashtirish, correctIndex ni kuzatamiz
    const opts = q.options || [];
    const optionIndices = opts.map((_, i) => i);
    for (let i = optionIndices.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [optionIndices[i], optionIndices[j]] = [optionIndices[j], optionIndices[i]];
    }

    // clientOpt -> originalOpt
    const mapping = new Array(optionIndices.length);
    optionIndices.forEach((origOpt, clientOpt) => {
      mapping[clientOpt] = origOpt;
    });
    optionMappings.push(mapping);

    shuffledQuestions.push({
      type:      'mcq',
      text:      q.text,
      options:   optionIndices.map(i => opts[i]),   // clientga ko'rsatiladigan variantlar
      timeLimit: q.timeLimit,
      imageBase64: q.imageBase64
    });
  });

  return {
    shuffledQuestions,
    questionOrder:  indices,        // [clientIdx] = originalIdx
    optionMappings                  // [clientQuestionIdx][clientOpt] = originalOpt
  };
}

// Start a new test session - get questions for a subject
router.get('/questions', async (req, res) => {
  try {
    const { subjectId, stackId } = req.query;
    const userId = req.userId.toString();

    if (!subjectId) {
      return res.status(400).json({ error: 'subjectId is required' });
    }

    // Check if user already has an active test session
    if (activeSessions.has(userId)) {
      const existingSession = activeSessions.get(userId);
      if (existingSession.subjectId !== subjectId) return res.status(409).json({error:'Another exam is active'});
      const stored = await TestSession.findById(existingSession.testSessionId).select('keyboardAttempts').lean();
      return res.json({keyboardAttemptCount:stored?.keyboardAttempts?.length || 0, sessionId:existingSession.testSessionId, subjectId, subjectName:existingSession.snapshot.name, questions:existingSession.questions, answers:existingSession.answers, startTime:existingSession.startTime, remainingTime:Math.max(0, existingSession.totalTimeLimit-(Date.now()-existingSession.startTime)), totalTimeLimit:existingSession.totalTimeLimit/60000, passingThreshold:existingSession.snapshot.passingThreshold});
    }

    // Check if there's an unfinished session in DB
    const unfinishedSession = await TestSession.findOne({
      userId: req.userId,
      status: 'active'
    });

    if (unfinishedSession) {
      return res.status(409).json({ 
        error: 'Unfinished test session exists',
        message: 'You have an unfinished test. Please complete it first.'
      });
    }

    // Get the subject
    const subject = await Subject.findById(subjectId);
    if (subject && !(req.user.tests || []).some(id => String(id) === String(subject._id))) return res.status(403).json({ error: 'Subject not assigned' });
    if (subject && (!subject.questions.length || subject.totalTimeLimit <= 0)) return res.status(400).json({ error: 'Invalid exam configuration' });
    if (!subject) {
      return res.status(404).json({ error: 'Subject not found' });
    }

    if (!subject.isActive) {
      return res.status(403).json({ error: 'This subject is currently inactive' });
    }

    // Resolve MonthlyStack governing this subject (if any stacks exist)
    const allStacksCount = typeof MonthlyStack?.countDocuments === 'function'
      ? await MonthlyStack.countDocuments({})
      : 0;

    let targetStack = null;
    if (allStacksCount > 0) {
      if (stackId && /^[a-f0-9]{24}$/i.test(String(stackId))) {
        targetStack = await MonthlyStack.findOne({ _id: stackId, subjects: subject._id }).lean();
      } else {
        targetStack = await MonthlyStack.findOne({ subjects: subject._id }).sort({ createdAt: -1 }).lean();
      }

      if (!targetStack) {
        return res.status(403).json({
          error: 'Subject not in active monthly stack',
          message: 'Bu fan hozirgi oylik imtihon stackiga kiritilmagan.'
        });
      }

      const stackInfo = examCycleUtil.getStackStatus
        ? examCycleUtil.getStackStatus(targetStack)
        : { isEnded: false, deadline: targetStack.deadlineAt, month: targetStack.month };

      if (stackInfo.isEnded) {
        return res.status(403).json({
          error: 'Exam deadline has passed',
          message: 'Ushbu oylik stack uchun imtihon muddati tugagan. Barcha fanlar yopilgan.'
        });
      }
    }

    const examMonth = targetStack?.month || (examCycleUtil.getYearMonth ? examCycleUtil.getYearMonth(new Date()) : null);
    const completionFilter = targetStack
      ? { userId: req.userId, subjectId, stackId: targetStack._id, status: 'completed' }
      : { userId: req.userId, subjectId, status: 'completed' };

    // Check if user already completed this subject in the current stack
    const completedSession = await TestSession.findOne(completionFilter);

    if (completedSession) {
      return res.status(403).json({ 
        error: 'Subject already completed',
        message: 'Siz ushbu oylik stackda bu fandan imtihon topshirgansiz.'
      });
    }

    // Reset key press count so this test starts fresh
    await User.findByIdAndUpdate(req.userId, { keyPressCount: 0 });

    // ── Savollarni va variantlarni tasodifiy aralashtirish ──
    // Har bir talabaga boshqa tartibda savollar + variantlar chiqadi.
    // Bu talabalar bir-biridan javob ko'chirib olmasligi uchun kerak.
    const { shuffledQuestions, questionOrder, optionMappings } =
      shuffleQuestionsAndOptions(subject.questions);

    const nowMs = Date.now();
    const subjectLimitMs = subject.totalTimeLimit * 60000;
    const stackDeadlineMs = targetStack?.deadlineAt ? new Date(targetStack.deadlineAt).getTime() : Infinity;
    const effectiveLimitMs = Math.max(1000, Math.min(subjectLimitMs, stackDeadlineMs - nowMs));

    // Create a new test session in DB
    const testSession = new TestSession({
      userId: req.userId,
      subjectId: subject._id,
      stackId: targetStack?._id || null,
      subjectName: testDisplayName(subject),
      disciplineId: subject.disciplineId || null,
      gradeLabel: (subject.grades || []).length ? gradeLabel(subject.grades) : '',
      studentSnapshot: {
        firstName: req.user.firstName || '',
        lastName: req.user.lastName || '',
        username: req.user.username || '',
        className: req.user.className || ''
      },
      examMonth,
      totalQuestions: subject.questions.length,
      status: 'active',
      snapshot: subject.toObject(), questionOrder, optionMappings,
      deadline: new Date(nowMs + effectiveLimitMs)
    });
    await testSession.save();

    // Store active session in memory
    // ⚠️  questionOrder va optionMappings SHU SESSIYA uchun maxsus —
    // submit qilishda client indeksini original DB indeksga qaytarish uchun ishlatiladi.
    const sessionData = {
      snapshot: subject.toObject(), answers: [],
      subjectId: subject._id.toString(),
      stackId: targetStack?._id ? targetStack._id.toString() : null,
      subjectName: subject.name,
      examMonth,
      testSessionId: testSession._id.toString(),
      startTime: nowMs,
      lastHeartbeat: nowMs,
      totalTimeLimit: effectiveLimitMs,
      questions: shuffledQuestions,
      // Randomlashtirish mappinglari (faqat server tomonida, clientga yuborilmaydi)
      questionOrder,     // [clientIdx] = originalIdx
      optionMappings     // [clientQuestionIdx][clientOpt] = originalOpt
    };

    activeSessions.set(userId, sessionData);

    // Set up auto-timeout
    const timeoutHandle = setTimeout(async () => {
      await handleTestTimeout(userId);
    }, sessionData.totalTimeLimit);

    activeSessions.get(userId).timeoutHandle = timeoutHandle;

    // Return questions WITHOUT correct answers va WITHOUT mappinglari
    res.json({
      sessionId: testSession._id,
      subjectId: subject._id,
      subjectName: subject.name,
      totalTimeLimit: Math.ceil(effectiveLimitMs / 60000),
      remainingTime: effectiveLimitMs,
      passingThreshold: subject.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
      questions: shuffledQuestions,
      startTime: sessionData.startTime
    });
  } catch (error) {
    console.error('Get questions error:', error);
    res.status(500).json({ error: 'Failed to fetch questions' });
  }
});

// Handle test timeout
async function handleTestTimeout(userId) {
  try {
    const session = activeSessions.get(userId);
    if (!session) return;
    if (session.submitting) { setTimeout(()=>handleTestTimeout(userId),1000); return; }

    // Auto-submit with current answers
    session.submitting = true;
    try { await submitTest(userId, 'timeout', session.answers || []); activeSessions.delete(userId); }
    finally { session.submitting = false; }
  } catch (error) {
    console.error('Timeout handler error:', error);
    if (activeSessions.has(userId)) setTimeout(()=>handleTestTimeout(userId),5000);
  }
}

// Submit test answers
router.post('/submit', authenticateStudent, async (req, res) => {
  try {
    const { answers } = req.body;
    const userId = req.userId.toString();

    const session = activeSessions.get(userId);
    if (!session) {
      const previous = req.body.sessionId && await TestSession.findOne({_id:req.body.sessionId, userId:req.userId, status:'completed'}).lean();
      if (previous) return res.json(previous);
      return res.status(400).json({ error: 'No active test session found' });
    }

    if (req.body.sessionId !== session.testSessionId) return res.status(409).json({error:'Session mismatch'});
    // Validate answers
    if (!answers || !Array.isArray(answers)) {
      return res.status(400).json({ error: 'Answers are required' });
    }

    if (session.submitting) return res.status(409).json({ error: 'Submission in progress' });
    session.submitting = true;
    let result;
    try { result = await submitTest(userId, 'manual', Date.now() > session.startTime + session.totalTimeLimit ? session.answers || [] : answers); }
    finally { session.submitting = false; }
    activeSessions.delete(userId);

    // Adminga real-vaqtda xabar
    const wsServer = req.app.locals.wsServer;
    if (wsServer) {
      const u = req.user;
      wsServer.broadcastAdmins({
        type: 'test_completed',
        student: {
          id: u._id,
          username: u.username,
          firstName: u.firstName,
          lastName: u.lastName,
          className: u.className
        },
        score:          result.score,
        correctAnswers: result.correctAnswers,
        wrongAnswers:   result.wrongAnswers,
        totalQuestions: result.totalQuestions,
        passed:         result.passed,
        subjectName:    session.snapshot?.name || session.subjectName || '',
        examMonth:      session.examMonth || null,
        completedAt:    new Date().toISOString()
      });
    }

    res.json(result);
  } catch (error) {
    console.error('Submit test error:', error);
    res.status(error.status || 500).json({ error: error.status ? error.message : 'Failed to submit test' });
  }
});

// Submit test helper function
async function submitTest(userId, reason, answers = []) {
  const session = activeSessions.get(userId);
  if (!session) throw new Error('No active session');

  const subject = session.snapshot || await Subject.findById(session.subjectId);
  if (!subject) throw new Error('Subject not found');

  // ── Random mappinglarni olish ──
  // Agar mapping mavjud bo'lmasa (eski sessiya), identity mapping ishlatamiz
  // (eski natijalar to'g'ri hisoblanishi uchun).
  const questionOrder  = session.questionOrder  || subject.questions.map((_, i) => i);
  const optionMappings = session.optionMappings || subject.questions.map(() => null);

  validateAnswers(answers, session.questions);

  // Calculate score
  let correctAnswers = 0;
  let wrongAnswers   = 0;
  const detailedResults = [];

  const answeredIndices = new Set();
  for (const answer of answers) {
    // ⚠️  MUHIM: answer.questionIndex — bu CLIENTga ko'rsatilgan indeks
    // (randomlashtirilgan). Haqiqiy DB indeksni olish uchun questionOrder orqali mapping qilamiz.
    const clientQuestionIndex = answer.questionIndex;
    const originalQuestionIndex = questionOrder[clientQuestionIndex];

    const question = subject.questions[originalQuestionIndex];
    if (!question) continue;

    if (question.type === 'open') {
      const rawText = String(answer.textAnswer ?? '').trim();
      if (!rawText) continue; // Bo'sh qoldirilgan bo'lsa javob berilmagan sifatida hisoblanadi
      answeredIndices.add(clientQuestionIndex);
      const isCorrect = openGradingUtil.gradeOpenAnswer
        ? openGradingUtil.gradeOpenAnswer(rawText, question)
        : rawText.toLowerCase() === String(question.correctAnswer || '').trim().toLowerCase();
      if (isCorrect) correctAnswers++;
      else wrongAnswers++;

      detailedResults.push({
        questionIndex:      clientQuestionIndex,
        questionType:       'open',
        questionText:       question.text,
        selectedOption:     null,
        selectedOptionText: rawText,
        textAnswer:         rawText,
        correctOption:      null,
        correctOptionText:  question.correctAnswer || '',
        isCorrect
      });
      continue;
    }

    answeredIndices.add(clientQuestionIndex);
    // Xuddi shunday, client tanlagan variant indeksi ham client ko'rinishidagi indeks.
    // Aslida qaysi variant to'g'ri ekanini tekshirish uchun original indeksga o'tkazamiz.
    const clientSelectedOption  = answer.selectedOption;
    const originalSelectedOption = optionMappings[clientQuestionIndex]
      ? optionMappings[clientQuestionIndex][clientSelectedOption]
      : clientSelectedOption;

    const isCorrect = originalSelectedOption === question.correctIndex;
    if (isCorrect) {
      correctAnswers++;
    } else {
      wrongAnswers++;
    }

    detailedResults.push({
      // Natijalarda client indeksini saqlaymiz (admin hisobotda shunday ko'rinadi)
      questionIndex:        clientQuestionIndex,
      questionType:         'mcq',
      questionText:         question.text,
      selectedOption:       clientSelectedOption,
      selectedOptionText:   question.options[originalSelectedOption],
      correctOption:        question.correctIndex,
      correctOptionText:    question.options[question.correctIndex],
      isCorrect
    });
  }

  // Handle unanswered questions as wrong
  for (let i = 0; i < subject.questions.length; i++) {
    // i — original indeks. Client bu savolni ko'rganmi?
    const clientIdx = questionOrder.indexOf(i);
    if (clientIdx === -1) continue; // bu savol umuman clientga ko'rsatilmagan (subset bo'lsa)
    if (answeredIndices.has(clientIdx)) continue;

    wrongAnswers++;
    const question = subject.questions[i];
    detailedResults.push({
      questionIndex:        clientIdx,
      questionType:         question.type || 'mcq',
      questionText:         question.text,
      selectedOption:       null,
      selectedOptionText:   null,
      correctOption:        question.type === 'open' ? null : question.correctIndex,
      correctOptionText:    question.type === 'open' ? (question.correctAnswer || '') : question.options[question.correctIndex],
      isCorrect:            false,
      reason:               'unanswered'
    });
  }

  const score = Math.round((correctAnswers / subject.questions.length) * 100);

  // Compute passed using subject's threshold (default 60%)
  const thr = subject.passingThreshold;
  const passed = thr?.thresholdType === 'count'
    ? correctAnswers >= (thr?.thresholdValue ?? 60)
    : score        >= (thr?.thresholdValue ?? 60);

  // Update test session in DB
  // DB'ga original indekslarda saqlaymiz (kelajakda qayta tekshirish uchun qulay)
  const testSession = await TestSession.findOne({
    userId,
    subjectId: session.subjectId,
    _id: session.testSessionId, status: 'active'
  });

  if (testSession) {
    const normalizedAnswers = answers.map(a => {
      const clientQIdx  = a.questionIndex;
      const origQIdx    = questionOrder[clientQIdx];
      const origQ       = subject.questions[origQIdx];
      if (origQ?.type === 'open') {
        return {
          questionIndex: origQIdx,
          selectedOption: null,
          textAnswer: String(a.textAnswer ?? '').trim()
        };
      }
      const optMap      = optionMappings[clientQIdx];
      const origSelOpt  = optMap ? optMap[a.selectedOption] : a.selectedOption;
      return {
        questionIndex:  origQIdx,    // original DB indeksi
        selectedOption: origSelOpt   // original variant indeksi
      };
    });

    testSession.answers        = normalizedAnswers;
    testSession.score          = score;
    testSession.correctAnswers = correctAnswers;
    testSession.wrongAnswers   = wrongAnswers;
    testSession.status         = 'completed';
    testSession.detailedResults = detailedResults;
    testSession.passed = passed;
    if (!testSession.subjectName && subject.name) testSession.subjectName = subject.name;
    if (!testSession.examMonth && session.examMonth) testSession.examMonth = session.examMonth;
    if (!testSession.examCycle && session.examCycle) testSession.examCycle = session.examCycle;
    await testSession.save();
  }

  // Clear timeout
  if (session.timeoutHandle) {
    clearTimeout(session.timeoutHandle);
  }

  return {
    message: reason === 'timeout' ? 'Test submitted due to timeout' : 'Test submitted successfully',
    score,
    passed,
    passingThreshold: subject.passingThreshold || { thresholdType: 'percent', thresholdValue: 60 },
    totalQuestions: subject.questions.length,
    correctAnswers,
    wrongAnswers,
    timeUsed: Math.floor((Date.now() - session.startTime) / 1000),
    detailedResults
  };
}

// Heartbeat endpoint for WebSocket alternative (HTTP-based keep-alive)
router.post('/heartbeat', authenticateStudent, async (req, res) => {
  try {
    const userId = req.userId.toString();
    const session = activeSessions.get(userId);

    if (!session) {
      return res.status(400).json({ 
        error: 'No active test session',
        shouldReturnToLogin: true
      });
    }

    // Update last heartbeat
    session.lastHeartbeat = Date.now();

    res.json({
      success: true,
      remainingTime: session.totalTimeLimit - (Date.now() - session.startTime)
    });
  } catch (error) {
    console.error('Heartbeat error:', error);
    res.status(500).json({ error: 'Heartbeat failed' });
  }
});

// Get active session status
router.get('/status', authenticateStudent, async (req, res) => {
  try {
    const userId = req.userId.toString();
    const session = activeSessions.get(userId);

    if (!session) {
      return res.json({ hasActiveSession: false });
    }

    res.json({
      hasActiveSession: true,
      subjectId: session.subjectId,
      remainingTime: session.totalTimeLimit - (Date.now() - session.startTime),
      startTime: session.startTime
    });
  } catch (error) {
    console.error('Status error:', error);
    res.status(500).json({ error: 'Failed to get status' });
  }
});

// Report test interruption (for client to notify server of disconnect/shutdown)
router.post('/report-interruption', authenticateStudent, async (req,res) => {
  // Keep the deadline and saved answers. A network failure is not proof of cheating.
  res.json({message:'Connection interruption noted; reconnect to resume'});
});

function validateAnswers(answers, questions) {
  const seen = new Set();
  if (!Array.isArray(answers) || answers.length > questions.length) throw Object.assign(new Error('Invalid answers'), {status: 400});
  for (const a of answers) {
    const q = a && Number.isInteger(a.questionIndex) ? questions[a.questionIndex] : null;
    if (!q || seen.has(a.questionIndex)) throw Object.assign(new Error('Invalid or duplicate answer'), {status: 400});
    if (q.type === 'open') {
      if (typeof a.textAnswer !== 'string' || a.textAnswer.length > 300) {
        throw Object.assign(new Error('Invalid open answer'), {status: 400});
      }
    } else {
      if (!Number.isInteger(a.selectedOption) || a.selectedOption < 0 || a.selectedOption >= q.options.length) {
        throw Object.assign(new Error('Invalid or duplicate answer'), {status: 400});
      }
    }
    seen.add(a.questionIndex);
  }
}
router.post('/answers', authenticateStudent, async (req, res) => {
  try {
    const session = activeSessions.get(req.userId.toString());
    if (!session || session.submitting || req.body.sessionId !== session.testSessionId || Date.now() >= session.startTime + session.totalTimeLimit) return res.status(409).json({error: 'Session closed'});
    validateAnswers(req.body.answers, session.questions);
    await TestSession.updateOne({_id: session.testSessionId, status: 'active'}, {$set: {draftAnswers: req.body.answers}});
    session.answers = req.body.answers;
    res.json({success: true});
  } catch (e) { res.status(e.status || 500).json({error: e.message}); }
});
router.restoreSessions = async () => {
  const sessions = await TestSession.find({status: 'active'}).select('+snapshot').lean();
  for (const doc of sessions) {
    if (!doc.snapshot || !doc.deadline) {
      await TestSession.updateOne({_id: doc._id}, {$set: {status: 'interrupted'}});
      continue;
    }
    const questions = doc.questionOrder.map((original, i) => {
      const q = doc.snapshot.questions[original];
      if (q.type === 'open') {
        return {type:'open', text:q.text, options:[], imageBase64:q.imageBase64, timeLimit:q.timeLimit};
      }
      return {type:'mcq', text:q.text, options:doc.optionMappings[i].map(j=>q.options[j]), imageBase64:q.imageBase64, timeLimit:q.timeLimit};
    });
    const data = {testSessionId:String(doc._id), subjectId:String(doc.subjectId), subjectName:doc.subjectName || doc.snapshot?.name, examMonth:doc.examMonth, examCycle:doc.examCycle, snapshot:doc.snapshot, questionOrder:doc.questionOrder, optionMappings:doc.optionMappings, questions, answers:doc.draftAnswers || [], startTime:+doc.startTime, totalTimeLimit:+doc.deadline - +doc.startTime, lastHeartbeat:Date.now()};
    activeSessions.set(String(doc.userId), data);
    data.timeoutHandle = setTimeout(()=>handleTestTimeout(String(doc.userId)), Math.max(0, +doc.deadline-Date.now()));
  }
};
// Attach helpers to router so WebSocketServer can destructure them
router.validateAnswers = validateAnswers;
router.shuffleQuestionsAndOptions = shuffleQuestionsAndOptions;
router.activeSessions      = activeSessions;
router.submitTest          = submitTest;
router.handleTestTimeout   = handleTestTimeout;

module.exports = router;
