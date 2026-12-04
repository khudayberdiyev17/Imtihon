const mongoose = require('mongoose');

const questionSchema = new mongoose.Schema({
  type: { type: String, enum: ['mcq', 'open'], default: 'mcq' },
  text: { type: String, required: true },
  options: [{ type: String }],
  correctIndex: { type: Number, min: 0, max: 3, default: 0 },
  correctAnswer: { type: String, default: '' },
  acceptedAnswers: { type: [String], default: [] },
  answerTolerance: { type: Number, default: 0 },
  timeLimit: { type: Number, required: true, default: 60 },
  imageBase64: { type: String, default: null }
});

const subjectSchema = new mongoose.Schema({
  name: { type: String, required: true, unique: true },
  description: { type: String, default: '' },
  totalTimeLimit: { type: Number, required: true }, // Total time in minutes for the whole test
  passingThreshold: {
    thresholdType:  { type: String, enum: ['percent', 'count'], default: 'percent' },
    thresholdValue: { type: Number, default: 60 }
  },
  questions: [questionSchema],
  isActive: { type: Boolean, default: true },
  examMonth: { type: String, default: null },
  examCycle: { type: Number, default: 1, min: 1 },
  examOpenedAt: { type: Date, default: Date.now },
  examDeadline: { type: Date, default: null },
  examClosedManually: { type: Boolean, default: false },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

subjectSchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('Subject', subjectSchema);
