// Sinf testlariga o'tish migratsiyasi. Server har ishga tushganda chaqiriladi;
// takroriy ishga tushirish xavfsiz (idempotent).
//  1. Subject.name dagi eski unique indeks olib tashlanadi: endi bitta fanda
//     bir nechta sinf testi bo'ladi.
//  2. Fanga bog'lanmagan har bir Subject uchun shu nomdagi Discipline
//     yaratiladi. Test "Umumiy" (grades: []) bo'lib qoladi, savollari saqlanadi.
//  3. Eski o'quvchilarning User.subjects (fan nomlari) ro'yxati User.tests
//     (sinf testi ID lari) ga ko'chiriladi.
const Discipline = require('../models/Discipline');
const Subject = require('../models/Subject');
const User = require('../models/User');

async function dropLegacyNameIndex() {
  try {
    const indexes = await Subject.collection.indexes();
    const legacy = indexes.find(i => i.unique && i.key && Object.keys(i.key).length === 1 && i.key.name === 1);
    if (legacy) await Subject.collection.dropIndex(legacy.name);
  } catch (error) {
    // Kolleksiya hali yo'q bo'lsa (yangi baza) — indeks ham yo'q.
    if (error.codeName !== 'NamespaceNotFound' && error.code !== 26) throw error;
  }
}

async function linkSubjectsToDisciplines() {
  const orphans = await Subject.find({ $or: [{ disciplineId: null }, { disciplineId: { $exists: false } }] })
    .select('name description').lean();
  let linked = 0;
  for (const subject of orphans) {
    const name = String(subject.name || '').trim();
    if (!name) continue;
    const discipline = await Discipline.findOneAndUpdate(
      { name },
      { $setOnInsert: { name, description: subject.description || '' } },
      { upsert: true, new: true }
    );
    await Subject.updateOne({ _id: subject._id }, { $set: { disciplineId: discipline._id, name } });
    await Subject.updateOne({ _id: subject._id, grades: { $exists: false } }, { $set: { grades: [] } });
    linked++;
  }
  return linked;
}

async function migrateUserAssignments() {
  const legacyUsers = await User.find({ role: 'student', tests: { $exists: false } })
    .select('subjects').lean();
  if (!legacyUsers.length) return 0;
  const subjects = await Subject.find({}).select('name grades').lean();
  // Eski nom faqat "Umumiy" testga mos keladi — migratsiya vaqtida sinf
  // testlari hali yo'q edi.
  const byName = new Map();
  for (const s of subjects) {
    if (!(s.grades || []).length && !byName.has(s.name)) byName.set(s.name, s._id);
  }
  for (const user of legacyUsers) {
    const tests = [...new Set((user.subjects || []).map(n => byName.get(n)).filter(Boolean).map(String))];
    await User.updateOne({ _id: user._id }, { $set: { tests } });
  }
  return legacyUsers.length;
}

async function migrateGrades() {
  await dropLegacyNameIndex();
  const linked = await linkSubjectsToDisciplines();
  const users = await migrateUserAssignments();
  if (linked || users) {
    console.log(`Grade migration: ${linked} test fanga bog'landi, ${users} o'quvchi ko'chirildi`);
  }
  return { linked, users };
}

module.exports = { migrateGrades };
