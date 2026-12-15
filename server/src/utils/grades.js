// Sinf darajalari (1–11) bilan ishlash uchun yordamchi funksiyalar.
// Bitta fan (Discipline) ichida har bir sinf testi (Subject) bir yoki bir
// nechta sinf darajasini qamraydi, masalan [7] yoki [10, 11].
// Bo'sh ro'yxat — "Umumiy" test (eski, sinfga bo'linmagan testlar).

const MIN_GRADE = 1;
const MAX_GRADE = 11;

/**
 * Kiruvchi qiymatni tartiblangan, takrorlanmas sinf darajalari ro'yxatiga
 * aylantiradi. Noto'g'ri qiymat bo'lsa null qaytaradi.
 */
function normalizeGrades(input) {
  if (input === undefined || input === null) return [];
  if (!Array.isArray(input)) return null;
  const out = new Set();
  for (const raw of input) {
    const n = typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : raw;
    if (!Number.isInteger(n) || n < MIN_GRADE || n > MAX_GRADE) return null;
    out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

/**
 * [7] -> "7-sinf", [10, 11] -> "10-11-sinf", [5, 7] -> "5, 7-sinf", [] -> "Umumiy".
 */
function gradeLabel(grades) {
  const list = Array.isArray(grades) ? [...grades].sort((a, b) => a - b) : [];
  if (!list.length) return 'Umumiy';
  const parts = [];
  let start = list[0];
  let prev = list[0];
  for (let i = 1; i <= list.length; i++) {
    const cur = list[i];
    if (cur === prev + 1) { prev = cur; continue; }
    parts.push(start === prev ? String(start) : `${start}-${prev}`);
    start = cur;
    prev = cur;
  }
  return `${parts.join(', ')}-sinf`;
}

/**
 * Fan va sinf testi uchun to'liq nom: "Kiberxavfsizlik · 7-sinf".
 */
function testDisplayName(subject) {
  if (!subject) return '';
  const name = subject.name || '';
  const grades = subject.grades || [];
  return grades.length ? `${name} · ${gradeLabel(grades)}` : name;
}

/**
 * Sinf nomidan sinf darajasini ajratadi: "7-A" -> 7, "10 B" -> 10, "11" -> 11.
 * Topilmasa null.
 */
function gradeFromClassName(className) {
  const m = String(className || '').trim().match(/^(\d{1,2})(?!\d)/);
  if (!m) return null;
  const n = Number(m[1]);
  return n >= MIN_GRADE && n <= MAX_GRADE ? n : null;
}

/**
 * Bitta fan ichidagi testlar sinf darajalari bo'yicha ustma-ust tushmasligi
 * kerak. Ustma-ust tushgan darajalarni qaytaradi (bo'sh bo'lsa — muammo yo'q).
 * "Umumiy" (bo'sh) testlar bu tekshiruvga kirmaydi.
 */
function overlappingGrades(grades, siblings, excludeId = null) {
  const taken = new Set();
  for (const s of siblings || []) {
    if (excludeId && String(s._id) === String(excludeId)) continue;
    for (const g of s.grades || []) taken.add(g);
  }
  return (grades || []).filter(g => taken.has(g));
}

/**
 * Sinf darajasi uchun fan ichidan mos testni tanlaydi: avval aniq daraja,
 * bo'lmasa "Umumiy" test. Topilmasa null.
 */
function pickTestForGrade(tests, grade) {
  const list = tests || [];
  if (grade) {
    const exact = list.find(t => (t.grades || []).includes(grade));
    if (exact) return exact;
  }
  return list.find(t => !(t.grades || []).length) || null;
}

/**
 * O'quvchiga biriktiriladigan testlar ro'yxatini tekshiradi: har bir fandan
 * ko'pi bilan bitta test. Xato bo'lsa matn, aks holda null.
 */
function validateTestAssignment(tests) {
  const seen = new Map();
  for (const t of tests || []) {
    const key = String(t.disciplineId || t.name);
    if (seen.has(key)) {
      return `"${t.name}" fanidan faqat bitta sinf testi tanlash mumkin.`;
    }
    seen.set(key, t);
  }
  return null;
}

module.exports = {
  MIN_GRADE,
  MAX_GRADE,
  normalizeGrades,
  gradeLabel,
  testDisplayName,
  gradeFromClassName,
  overlappingGrades,
  pickTestForGrade,
  validateTestAssignment
};
