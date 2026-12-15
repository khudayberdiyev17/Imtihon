const jwt = require('jsonwebtoken');
const User = require('../models/User');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET || JWT_SECRET.length < 32 || JWT_SECRET.includes('change-in-production')) throw new Error('Set a random JWT_SECRET of at least 32 characters');

// Middleware to authenticate student tokens
const authenticateStudent = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);

    if (decoded.role !== 'student') {
      return res.status(403).json({ error: 'Access denied. Student access required.' });
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }

    if (user.status === 'blocked') {
      return res.status(403).json({ 
        error: 'User is blocked',
        blockReason: user.blockReason,
        message: 'Siz bloklangansiz. Adminga murojaat qiling'
      });
    }

    if (user.archivedAt) {
      return res.status(403).json({
        error: 'Account archived',
        message: 'Bu kartochka muddati tugagan. Yangi kartochka oling.'
      });
    }

    if (user.role !== decoded.role || user.status === 'blocked') return res.status(403).json({error: 'Access denied'});
    req.user = user;
    req.userId = user._id;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    console.error('Auth error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
};

// Middleware to authenticate admin tokens
const authenticateAdmin = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.split(' ')[1];
    const decoded = jwt.verify(token, JWT_SECRET);

    if (decoded.role !== 'admin') {
      return res.status(403).json({ error: 'Access denied. Admin access required.' });
    }

    const user = await User.findById(decoded.userId);
    if (!user) {
      return res.status(404).json({ error: 'Admin not found' });
    }

    if (user.role !== decoded.role || user.status === 'blocked') return res.status(403).json({error: 'Access denied'});
    req.user = user;
    req.userId = user._id;
    next();
  } catch (error) {
    if (error.name === 'JsonWebTokenError' || error.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }
    console.error('Auth error:', error);
    res.status(500).json({ error: 'Authentication failed' });
  }
};

// Generate JWT token
const generateToken = (userId, role, expiresIn = '24h') => {
  return jwt.sign(
    { userId, role },
    JWT_SECRET,
    { expiresIn }
  );
};

module.exports = {
  authenticateStudent,
  authenticateAdmin,
  generateToken,
  JWT_SECRET
};
