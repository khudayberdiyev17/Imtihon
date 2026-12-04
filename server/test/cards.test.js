const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');

test('class-accounts formats class label as "11-sinf. Kartochka №1"', () => {
  const code = fs.readFileSync(path.join(__dirname, '../../admin-panel/class-accounts.js'), 'utf8');
  const context = {
    document: { getElementById: () => null, createElement: () => ({}) },
    window: { addEventListener() {} },
    console
  };
  vm.runInNewContext(code, context);

  assert.equal(context.formatClassCardLabel('11'), '11-sinf');
  assert.equal(context.formatClassCardLabel('11-sinf'), '11-sinf');
  assert.equal(context.formatClassCardLabel('7-A'), '7-A-sinf');

  const doc = context.classCardsDocument([
    { className: '11', username: '12345678', password: 'ab12cd34' },
    { className: '11-sinf', username: '87654321', password: 'xy98zw76' }
  ]);
  const row = doc.content[0].table.body[0];
  assert.equal(row[0].stack[1].text, '11-sinf. Kartochka №1');
  assert.equal(row[1].stack[1].text, '11-sinf. Kartochka №2');
  assert.equal(row[0].stack[2].text, 'ID: 12345678');
});

test('users.js generates 8-char lowercase alphanumeric passwords and 8-digit class IDs', () => {
  const src = fs.readFileSync(path.join(__dirname, '../src/routes/users.js'), 'utf8');
  assert.match(src, /crypto\.randomInt\(10000000,\s*100000000\)/);

  const fnMatch = src.match(/function genPassword\(\) \{[\s\S]*?\n\}/);
  assert.ok(fnMatch, 'genPassword function must exist');
  const context = { crypto: require('crypto') };
  vm.runInNewContext(fnMatch[0], context);

  for (let i = 0; i < 30; i++) {
    const pwd = context.genPassword();
    assert.equal(pwd.length, 8);
    assert.match(pwd, /^[a-z0-9]{8}$/);
    assert.match(pwd, /[a-z]/);
    assert.match(pwd, /[0-9]/);
  }
});
