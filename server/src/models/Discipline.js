const mongoose = require('mongoose');

// Fan (masalan, "Kiberxavfsizlik"). Fan ichidagi har bir sinf testi
// alohida Subject hujjati sifatida saqlanadi (Subject.disciplineId).
const disciplineSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true, trim: true },
  description: { type: String, default: '' },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

disciplineSchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('Discipline', disciplineSchema);
