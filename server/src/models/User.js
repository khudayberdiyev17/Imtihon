const mongoose = require('mongoose');

const userSchema = new mongoose.Schema({
  firstName: { type: String, default: '' },
  lastName: { type: String, default: '' },
  className: { type: String, default: '' },
  classLocked: { type: Boolean, default: false },
  subjects: { type: [String], default: [] }, // eski: fan nomlari (migratsiyadan oldingi)
  tests: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Subject' }], // biriktirilgan sinf testlari
  archivedAt: { type: Date, default: null }, // oy yakunida arxivlangan kartochka akkaunti
  username: { type: String, required: true, unique: true },
  password: { type: String, required: true },
  role: { type: String, enum: ['student', 'admin'], default: 'student' },
  status: { type: String, enum: ['active', 'blocked'], default: 'active' },
  blockReason: { type: String, default: null },
  blockedAt: { type: Date, default: null },
  lastLogin: { type: Date, default: null },
  keyPressCount: { type: Number, default: 0 }, // Track allowed key presses during test
  createdAt: { type: Date, default: Date.now },
  updatedAt: { type: Date, default: Date.now }
});

userSchema.index({ role: 1, archivedAt: 1, className: 1 });

userSchema.pre('save', function(next) {
  this.updatedAt = Date.now();
  next();
});

module.exports = mongoose.model('User', userSchema);
