const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const {
  gradeOpenAnswer,
  validateAndNormalizeQuestions
} = require('../src/utils/openGrading');

test('gradeOpenAnswer evaluates numeric, fraction, decimal comma, and Unicode math equivalents', () => {
  assert.equal(gradeOpenAnswer('0.5', { correctAnswer: '1/2' }), true);
  assert.equal(gradeOpenAnswer('0,5', { correctAnswer: '1/2' }), true);
  assert.equal(gradeOpenAnswer('2/4', { correctAnswer: '0.5' }), true);
  assert.equal(gradeOpenAnswer('√(16)', { correctAnswer: '4' }), true);
  assert.equal(gradeOpenAnswer('√16', { correctAnswer: '4' }), true);
  assert.equal(gradeOpenAnswer('|-7|', { correctAnswer: '7' }), true);
  assert.equal(gradeOpenAnswer('2π', { correctAnswer: '2*pi' }), true);
  assert.equal(gradeOpenAnswer('2^3', { correctAnswer: '8' }), true);
  assert.equal(gradeOpenAnswer('0.6', { correctAnswer: '1/2' }), false);
  assert.equal(gradeOpenAnswer('', { correctAnswer: '5' }), false);
});

test('gradeOpenAnswer supports tolerance and algebraic/string equivalence', () => {
  assert.equal(gradeOpenAnswer('9.75', { correctAnswer: '9.8', answerTolerance: 0.1 }), true);
  assert.equal(gradeOpenAnswer('9.95', { correctAnswer: '9.8', answerTolerance: 0.1 }), false);

  assert.equal(gradeOpenAnswer('2(x+2)', { correctAnswer: '2x+4' }), true);
  assert.equal(gradeOpenAnswer('(x-1)(x+1)', { correctAnswer: 'x² - 1' }), true);
  assert.equal(gradeOpenAnswer('x+3', { correctAnswer: '2x+4' }), false);

  assert.equal(gradeOpenAnswer('12 sm', { correctAnswer: '12; 12 sm' }), true);
  assert.equal(gradeOpenAnswer('x ≥ 5', { correctAnswer: 'x >= 5' }), true);
});

test('validateAndNormalizeQuestions handles mixed mcq and open questions', () => {
  const res = validateAndNormalizeQuestions([
    { type: 'mcq', text: 'Q1', options: ['A', 'B', 'C', 'D'], correctIndex: 1 },
    { type: 'open', text: '2 + 2 = ?', correctAnswer: '4', answerTolerance: 0.01 }
  ]);
  assert.equal(res.valid, true);
  assert.equal(res.questions.length, 2);
  assert.equal(res.questions[1].type, 'open');
  assert.deepEqual(res.questions[1].options, []);

  const bad = validateAndNormalizeQuestions([{ type: 'open', text: 'No answer', correctAnswer: '' }]);
  assert.equal(bad.valid, false);
});

test('test.js grades mixed mcq and open questions without leaking correctAnswer', async () => {
  const router = { use() {}, get() {}, post() {} };
  const records = [];
  const model = { findOne: async () => ({ save: async function () { records.push(this); } }) };
  const openGrading = require('../src/utils/openGrading');
  const context = {
    module: { exports: {} },
    require(name) {
      if (name === 'express') return { Router: () => router };
      if (name.includes('middleware')) return { authenticateStudent() {} };
      if (name.includes('TestSession')) return model;
      if (name.includes('openGrading')) return openGrading;
      if (name === 'crypto') return require('crypto');
      return {};
    },
    console, setTimeout, clearTimeout, Date, Map, Set
  };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../src/routes/test.js'), 'utf8'), context);
  const r = context.module.exports;

  const qs = [
    { type: 'open', text: '1/2 + 1/2 = ?', correctAnswer: '1' },
    { type: 'mcq', text: 'Capital?', options: ['A', 'B', 'C', 'D'], correctIndex: 2 }
  ];
  const shuffled = r.shuffleQuestionsAndOptions(qs);
  const openClientIdx = shuffled.shuffledQuestions.findIndex(q => q.type === 'open');
  assert.equal(shuffled.shuffledQuestions[openClientIdx].correctAnswer, undefined);

  r.activeSessions.set('u1', {
    subjectId: 's1',
    testSessionId: 't1',
    startTime: Date.now(),
    questions: shuffled.shuffledQuestions,
    snapshot: { questions: qs, passingThreshold: { thresholdType: 'percent', thresholdValue: 50 } },
    questionOrder: shuffled.questionOrder,
    optionMappings: shuffled.optionMappings
  });

  const result = await r.submitTest('u1', 'manual', [{ questionIndex: openClientIdx, textAnswer: '2/2' }]);
  assert.equal(result.correctAnswers, 1);
  assert.equal(result.score, 50);
  assert.equal(result.passed, true);
  assert.equal(records[0].answers[0].textAnswer, '2/2');
});
