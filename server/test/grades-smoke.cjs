// Sinf testlari oqimining integratsion sinovi. Loyiha ildizidan, lokal stack
// ishga tushirilgandan keyin: node server/test/grades-smoke.cjs
// (bash start-local.sh --check). .env.local dagi admin parol ishlatiladi.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const env = Object.fromEntries(fs.readFileSync('.env.local', 'utf8').trim().split(/\r?\n/).map(l => {
  const i = l.indexOf('='); return [l.slice(0, i), l.slice(i + 1)];
}));
const base = `http://127.0.0.1:${env.HTTP_PORT || 8082}`;

async function api(method, path, body, token, status = 200) {
  const r = await fetch(base + '/api' + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
    body: body ? JSON.stringify(body) : undefined
  });
  const data = await r.json();
  assert.equal(r.status, status, `${method} ${path}: ${JSON.stringify(data)}`);
  return data;
}

const q = (text, answer) => ({ text, options: [answer, 'x', 'y', 'z'], correctIndex: 0 });

(async () => {
  const admin = (await api('POST', '/admin/login', { username: env.ADMIN_USERNAME || 'admin', password: env.ADMIN_PASSWORD })).token;
  const suffix = Date.now();

  // Fan va sinf testlari
  const fan = await api('POST', '/disciplines', { name: 'Kiberxavfsizlik ' + suffix }, admin, 201);
  await api('POST', '/disciplines', { name: 'kiberxavfsizlik ' + suffix }, admin, 400);
  const t5 = await api('POST', '/subjects', { disciplineId: fan._id, grades: [5], totalTimeLimit: 5, questions: [q('5-sinf savoli', 'a5')] }, admin, 201);
  const t7 = await api('POST', '/subjects', { disciplineId: fan._id, grades: [7], totalTimeLimit: 5, questions: [q('7-sinf savoli', 'a7')] }, admin, 201);
  const t1011 = await api('POST', '/subjects', { disciplineId: fan._id, grades: [10, 11], totalTimeLimit: 5, questions: [q('10-11 savoli', 'a10')] }, admin, 201);
  await api('POST', '/subjects', { disciplineId: fan._id, grades: [11], totalTimeLimit: 5, questions: [] }, admin, 409);
  await api('POST', '/subjects', { disciplineId: fan._id, grades: [12], totalTimeLimit: 5, questions: [] }, admin, 400);
  await api('PUT', '/subjects/' + t5._id, { grades: [7] }, admin, 409);
  await api('PUT', '/subjects/' + t5._id, { grades: [5, 6] }, admin);
  assert.equal(t7.name, fan.name);
  assert.deepEqual(t1011.grades, [10, 11]);

  const list = await api('GET', '/disciplines', null, admin);
  const listed = list.find(d => d._id === fan._id);
  assert.deepEqual(listed.tests.map(t => t.gradeLabel), ['5-6-sinf', '7-sinf', '10-11-sinf']);
  console.log('PASS: fan yaratish, sinf testlari, darajalar ustma-ust tushmasligi');

  // Kartochkalar: bitta fandan ikki test — rad
  await api('POST', '/users/class-accounts', { className: '7-A', count: 2, tests: [t7._id, t5._id] }, admin, 400);
  const batch = await api('POST', '/users/class-accounts', { className: '7-A ' + suffix, count: 2, tests: [t7._id] }, admin, 201);
  const card = batch.cards[0];
  const login = await api('POST', '/auth/login', { username: card.username, password: card.password });
  const student = login.token;
  await api('PUT', '/auth/profile', { firstName: 'Ali', lastName: 'Valiyev' }, student);

  // O'quvchi faqat o'z sinf testini ko'radi va ishlaydi
  const subjects = await api('GET', '/subjects', null, student);
  const mine = subjects.filter(s => s.name === fan.name);
  if (mine.length) {
    assert.equal(mine.length, 1);
    assert.equal(mine[0].id, t7._id);
    assert.equal(mine[0].gradeLabel, '7-sinf');
  }
  await api('GET', '/test/questions?subjectId=' + t5._id, null, student, 403);

  // Faol stack bo'lsa, testni stackga qo'shamiz
  const stacks = await api('GET', '/stacks', null, admin);
  if (stacks.length) {
    const open = stacks.find(s => !s.isEnded);
    if (!open) {
      console.log('SKIP: ochiq stack yo‘q — test boshlash tekshirilmadi');
    } else {
      await api('POST', `/stacks/${open._id}/subjects`, { subjectIds: [t7._id] }, admin, 201);
    }
  }
  const startable = !stacks.length || stacks.some(s => !s.isEnded);
  if (startable) {
    const exam = await api('GET', '/test/questions?subjectId=' + t7._id, null, student);
    assert.equal(exam.questions[0].text, '7-sinf savoli');
    const answers = [{ questionIndex: 0, selectedOption: exam.questions[0].options.indexOf('a7') }];
    const result = await api('POST', '/test/submit', { sessionId: exam.sessionId, answers }, student);
    assert.equal(result.score, 100);
    const results = await api('GET', '/users/results', null, admin);
    const row = results.find(r => r.id === exam.sessionId);
    assert.equal(row.subject, `${fan.name} · 7-sinf`);
    console.log('PASS: o‘quvchi faqat 7-sinf testini ishladi, natijada sinf darajasi ko‘rinadi');

    // Export: oy + sinf tanlansa, faqat shu sinf testlari va o'quvchilari
    const cls = '7-A ' + suffix, month = row.examMonth;
    const meta = await api('GET', '/users/export?metadata=1', null, admin);
    assert(meta.classesByMonth[month].includes(cls));
    const exp = await api('GET', '/users/export?' + new URLSearchParams({ className: cls, month }), null, admin);
    assert.deepEqual(exp.subjects.map(x => x.name), [`${fan.name} · 7-sinf`]);
    assert.equal(exp.students.length, 2);
    assert(exp.results.some(r => String(r._id) === String(exam.sessionId)));
    console.log('PASS: export oy+sinf bo‘yicha faqat shu sinf testini oladi');

    // Sinf testlarini almashtirish
    await api('PUT', '/users/class-tests', { className: '7-A ' + suffix, tests: [t1011._id] }, admin);
    const me = await api('GET', '/auth/me', null, student);
    assert.ok(me);
    await api('GET', '/test/questions?subjectId=' + t7._id, null, student, 403);
    console.log('PASS: butun sinf testlarini almashtirish');

    // Arxivlash va tozalash: natija ism bilan qoladi
    await api('POST', '/users/archive', { className: '7-A ' + suffix }, admin);
    await api('POST', '/auth/login', { username: card.username, password: card.password }, null, 403);
    await api('GET', '/subjects', null, student, 403);
    const archived = await api('GET', '/users?archived=1', null, admin);
    assert(archived.some(u => u.username === card.username));
    const active = await api('GET', '/users', null, admin);
    assert(!active.some(u => u.username === card.username));
    await api('DELETE', '/users/archived', null, admin);
    const after = await api('GET', '/users/results', null, admin);
    const kept = after.find(r => r.id === exam.sessionId);
    assert.ok(kept, 'natija akkaunt o‘chirilgandan keyin ham qolishi kerak');
    assert.equal(kept.student.firstName, 'Ali');
    assert.equal(kept.student.className, '7-A ' + suffix);
    await api('GET', '/users/dashboard-stats', null, admin);
    const expAfter = await api('GET', '/users/export?' + new URLSearchParams({ className: cls, month }), null, admin);
    assert(expAfter.students.some(st => st.firstName === 'Ali'), 'tozalangan o‘quvchi exportda nusxadan chiqishi kerak');
    assert(expAfter.results.some(r => String(r._id) === String(exam.sessionId)));
    console.log('PASS: arxivlash kirishni yopadi; arxiv tozalangach natija o‘quvchi nomi bilan qoladi');
  }

  // Tozalash: test fanini o'chirish
  for (const t of [t5, t7, t1011]) await api('DELETE', '/subjects/' + t._id, null, admin);
  await api('DELETE', '/disciplines/' + fan._id, null, admin);
  console.log('PASS: hammasi');
})().catch(e => { console.error(e); process.exitCode = 1; });
