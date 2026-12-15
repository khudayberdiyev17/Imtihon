const { test } = require('node:test');
const assert = require('node:assert/strict');
const g = require('../src/utils/grades');

test('normalizeGrades sorts, dedupes and rejects out-of-range values', () => {
  assert.deepEqual(g.normalizeGrades([11, '10', 10]), [10, 11]);
  assert.deepEqual(g.normalizeGrades(undefined), []);
  assert.equal(g.normalizeGrades([0]), null);
  assert.equal(g.normalizeGrades([12]), null);
  assert.equal(g.normalizeGrades([7.5]), null);
  assert.equal(g.normalizeGrades('7'), null);
});

test('gradeLabel compresses ranges', () => {
  assert.equal(g.gradeLabel([]), 'Umumiy');
  assert.equal(g.gradeLabel([7]), '7-sinf');
  assert.equal(g.gradeLabel([11, 10]), '10-11-sinf');
  assert.equal(g.gradeLabel([1, 2, 3, 5]), '1-3, 5-sinf');
  assert.equal(g.testDisplayName({ name: 'Kiberxavfsizlik', grades: [7] }), 'Kiberxavfsizlik · 7-sinf');
  assert.equal(g.testDisplayName({ name: 'Matematika', grades: [] }), 'Matematika');
});

test('gradeFromClassName reads the leading grade number', () => {
  assert.equal(g.gradeFromClassName('7-A'), 7);
  assert.equal(g.gradeFromClassName('10 B'), 10);
  assert.equal(g.gradeFromClassName('11'), 11);
  assert.equal(g.gradeFromClassName('1-sinf'), 1);
  assert.equal(g.gradeFromClassName('12-A'), null);
  assert.equal(g.gradeFromClassName('A-7'), null);
  assert.equal(g.gradeFromClassName(''), null);
});

test('overlappingGrades ignores the edited test itself', () => {
  const siblings = [{ _id: 'a', grades: [10, 11] }, { _id: 'b', grades: [7] }];
  assert.deepEqual(g.overlappingGrades([11], siblings), [11]);
  assert.deepEqual(g.overlappingGrades([10, 11], siblings, 'a'), []);
  assert.deepEqual(g.overlappingGrades([8], siblings), []);
});

test('pickTestForGrade prefers exact grade, then generic test', () => {
  const tests = [{ _id: 'gen', grades: [] }, { _id: 'g7', grades: [7] }, { _id: 'g1011', grades: [10, 11] }];
  assert.equal(g.pickTestForGrade(tests, 7)._id, 'g7');
  assert.equal(g.pickTestForGrade(tests, 11)._id, 'g1011');
  assert.equal(g.pickTestForGrade(tests, 5)._id, 'gen');
  assert.equal(g.pickTestForGrade([{ _id: 'g7', grades: [7] }], 5), null);
});

test('validateTestAssignment allows one test per discipline', () => {
  assert.equal(g.validateTestAssignment([
    { name: 'Matematika', disciplineId: 'm' },
    { name: 'Fizika', disciplineId: 'f' }
  ]), null);
  assert.match(g.validateTestAssignment([
    { name: 'Matematika', disciplineId: 'm' },
    { name: 'Matematika', disciplineId: 'm' }
  ]), /Matematika/);
});
