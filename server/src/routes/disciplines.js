const express = require('express');
const router = express.Router();
const Discipline = require('../models/Discipline');
const Subject = require('../models/Subject');
const { authenticateAdmin } = require('../middleware/auth');
const { gradeLabel } = require('../utils/grades');

const ID_RE = /^[a-f0-9]{24}$/i;

function cleanName(value) {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
}

// Fanlar va ularning sinf testlari (savollarsiz, yengil ro'yxat).
// Kartochka, foydalanuvchi va stack oynalaridagi "fan -> sinf testi" tanlovi uchun.
router.get('/', authenticateAdmin, async (req, res) => {
  try {
    const [disciplines, tests] = await Promise.all([
      Discipline.find({}).sort({ name: 1 }).lean(),
      Subject.aggregate([
        { $project: {
          name: 1, disciplineId: 1, grades: 1, totalTimeLimit: 1, isActive: 1,
          questionCount: { $size: { $ifNull: ['$questions', []] } }
        } }
      ])
    ]);
    const byDiscipline = new Map();
    for (const t of tests) {
      const key = String(t.disciplineId || '');
      if (!byDiscipline.has(key)) byDiscipline.set(key, []);
      byDiscipline.get(key).push({
        _id: t._id,
        grades: t.grades || [],
        gradeLabel: gradeLabel(t.grades),
        questionCount: t.questionCount,
        totalTimeLimit: t.totalTimeLimit,
        isActive: t.isActive !== false
      });
    }
    const minGrade = t => (t.grades.length ? t.grades[0] : 99);
    res.json(disciplines.map(d => ({
      _id: d._id,
      name: d.name,
      description: d.description || '',
      tests: (byDiscipline.get(String(d._id)) || []).sort((a, b) => minGrade(a) - minGrade(b))
    })));
  } catch (error) {
    console.error('Get disciplines error:', error);
    res.status(500).json({ error: 'Fanlarni yuklab bo‘lmadi' });
  }
});

router.post('/', authenticateAdmin, async (req, res) => {
  try {
    const name = cleanName(req.body.name);
    if (!name || name.length > 80) return res.status(400).json({ error: 'Fan nomini kiriting (80 belgigacha).' });
    const exists = await Discipline.findOne({ name }).collation({ locale: 'en', strength: 2 }).lean();
    if (exists) return res.status(400).json({ error: 'Bu nomdagi fan allaqachon mavjud.' });
    const discipline = await Discipline.create({
      name,
      description: typeof req.body.description === 'string' ? req.body.description.trim() : ''
    });
    res.status(201).json({ ...discipline.toObject(), tests: [] });
  } catch (error) {
    console.error('Create discipline error:', error);
    if (error.code === 11000) return res.status(400).json({ error: 'Bu nomdagi fan allaqachon mavjud.' });
    res.status(500).json({ error: 'Fanni yaratib bo‘lmadi' });
  }
});

router.put('/:id', authenticateAdmin, async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const discipline = await Discipline.findById(req.params.id);
    if (!discipline) return res.status(404).json({ error: 'Fan topilmadi' });
    if (req.body.name !== undefined) {
      const name = cleanName(req.body.name);
      if (!name || name.length > 80) return res.status(400).json({ error: 'Fan nomini kiriting (80 belgigacha).' });
      const clash = await Discipline.findOne({ name, _id: { $ne: discipline._id } })
        .collation({ locale: 'en', strength: 2 }).lean();
      if (clash) return res.status(400).json({ error: 'Bu nomdagi fan allaqachon mavjud.' });
      discipline.name = name;
    }
    if (typeof req.body.description === 'string') discipline.description = req.body.description.trim();
    await discipline.save();
    // Sinf testlaridagi fan nomi nusxasini yangilash
    await Subject.updateMany({ disciplineId: discipline._id }, { $set: { name: discipline.name } });
    res.json(discipline);
  } catch (error) {
    console.error('Update discipline error:', error);
    if (error.code === 11000) return res.status(400).json({ error: 'Bu nomdagi fan allaqachon mavjud.' });
    res.status(500).json({ error: 'Fanni yangilab bo‘lmadi' });
  }
});

router.delete('/:id', authenticateAdmin, async (req, res) => {
  try {
    if (!ID_RE.test(req.params.id)) return res.status(400).json({ error: 'Invalid ID' });
    const testCount = await Subject.countDocuments({ disciplineId: req.params.id });
    if (testCount) {
      return res.status(409).json({ error: 'Avval fan ichidagi sinf testlarini o‘chiring.' });
    }
    const deleted = await Discipline.findByIdAndDelete(req.params.id);
    if (!deleted) return res.status(404).json({ error: 'Fan topilmadi' });
    res.json({ message: 'Fan o‘chirildi' });
  } catch (error) {
    console.error('Delete discipline error:', error);
    res.status(500).json({ error: 'Fanni o‘chirib bo‘lmadi' });
  }
});

module.exports = router;
