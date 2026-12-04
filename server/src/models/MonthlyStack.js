const mongoose = require('mongoose');

const monthlyStackSchema = new mongoose.Schema({
  month: { type: String, required: true }, // 'YYYY-MM'
  title: { type: String, default: '' },
  deadlineAt: { type: Date, required: true },
  closedManually: { type: Boolean, default: false },
  subjects: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subject' }],
  openedAt: { type: Date, default: Date.now },
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

monthlyStackSchema.index({ createdAt: -1 });
monthlyStackSchema.index({ month: 1, createdAt: -1 });

monthlyStackSchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('MonthlyStack', monthlyStackSchema);
