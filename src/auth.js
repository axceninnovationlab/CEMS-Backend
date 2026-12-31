const jwt = require('jsonwebtoken');
const { pool } = require('./db');
const { asyncHandler } = require('./utils');

const sign = (user) => jwt.sign({ id: user.id }, process.env.JWT_SECRET, { expiresIn: '8h' });

// Returns the user behind the Bearer token, or null. Role is read fresh from the DB.
async function currentUser(req) {
  const token = (req.headers.authorization || '').replace(/^Bearer /, '');
  if (!token) return null;
  let payload;
  try { payload = jwt.verify(token, process.env.JWT_SECRET); } catch { return null; }
  const { rows } = await pool.query('SELECT id, email, name, role FROM users WHERE id=$1', [payload.id]);
  return rows[0] || null;
}

const requireAuth = asyncHandler(async (req, res, next) => {
  req.user = await currentUser(req);
  if (!req.user) return res.status(401).json({ error: 'Please log in.' });
  next();
});

const adminOnly = (req, res, next) =>
  req.user.role === 'admin' ? next() : res.status(403).json({ error: 'Admin only.' });

const staffOnly = (req, res, next) =>
  ['admin', 'staff'].includes(req.user.role) ? next() : res.status(403).json({ error: 'Staff access required.' });

module.exports = { sign, currentUser, requireAuth, adminOnly, staffOnly };
