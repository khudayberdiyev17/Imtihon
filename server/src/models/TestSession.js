const mongoose = require('mongoose');

const testSessionSchema = new mongoose.Schema({
  snapshot: {type: mongoose.Schema.Types.Mixed, select: false},
  questionOrder: [Number],
  optionMappings: [[Number]],
  deadline: Date,
  draftAnswers: [mongoose.Schema.Types.Mixed],
  keyboardAttempts: {type: [String], default: []},
  detailedResults: [mongoose.Schema.Types.Mixed],
  passed: Boolean,
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  subjectId: { type: mongoose.Schema.Types.ObjectId, ref: 'Subject', required: true },
  stackId: { type: mongoose.Schema.Types.ObjectId, ref: 'MonthlyStack', default: null },
  subjectName: { type: String, default: '' },
  disciplineId: { type: mongoose.Schema.Types.ObjectId, ref: 'Discipline', default: null },
  gradeLabel: { type: String, default: '' },
  // Akkaunt o'chirilsa ham natija hisobotda qolishi uchun o'quvchi nusxasi
  studentSnapshot: {
    firstName: { type: String, default: '' },
    lastName: { type: String, default: '' },
    username: { type: String, default: '' },
    className: { type: String, default: '' }
  },
  examMonth: { type: String, default: null },
  examCycle: { type: Number, default: 1 },
  status: { 
    type: String, 
    enum: ['active', 'completed', 'interrupted'], 
    default: 'active' 
  },
  answers: [{
    questionIndex: { type: Number, required: true },
    selectedOption: { type: Number, default: null }, // Index of selected option (0-3) for mcq
    textAnswer: { type: String, default: null }      // Student-produced answer for open questions
  }],
  score: { type: Number, default: 0 },
  totalQuestions: { type: Number, required: true },
  correctAnswers: { type: Number, default: 0 },
  wrongAnswers: { type: Number, default: 0 },
  startTime: { type: Date, required: true, default: Date.now },
  endTime: { type: Date, default: null },
  timeUsed: { type: Number, default: 0 }, // Time used in seconds
  completedAt: { type: Date, default: null }
});

testSessionSchema.index({userId: 1, status: 1});
testSessionSchema.index({userId: 1, subjectId: 1, stackId: 1, status: 1});
testSessionSchema.index({userId: 1, subjectId: 1, status: 1, examCycle: 1});
testSessionSchema.index({status: 1, examMonth: 1, completedAt: -1});
testSessionSchema.index({status: 1, completedAt: -1});

testSessionSchema.pre('save', function(next) {
  if (this.status === 'completed') {
    this.endTime = new Date();
    this.completedAt = new Date();
    this.timeUsed = Math.floor((this.endTime - this.startTime) / 1000);
    if (!this.examMonth) {
      const { getYearMonth } = require('../utils/examCycle');
      this.examMonth = getYearMonth(this.completedAt);
    }
  }
  next();
});

module.exports = mongoose.model('TestSession', testSessionSchema);
