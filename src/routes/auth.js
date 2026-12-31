const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { pool } = require('../db');
const { sign, currentUser, requireAuth } = require('../auth');
const { asyncHandler } = require('../utils');

// First account becomes admin. After that, only an admin can create accounts.
router.post('/register', asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const { password, name = '' } = req.body;
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'A valid email is required.' });
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return res.status(400).json({ error: 'Password must be between 8 and 72 characters.' });
  }
  const first = (await pool.query('SELECT COUNT(*) AS n FROM users')).rows[0].n === 0;
  if (!first && (await currentUser(req))?.role !== 'admin') {
    return res.status(403).json({ error: 'Ask an admin to create your account.' });
  }
  const role = first ? 'admin' : req.body.role === 'admin' ? 'admin' : 'staff';
  const { rows } = await pool.query(
    'INSERT INTO users (email, password_hash, name, role) VALUES ($1,$2,$3,$4) RETURNING id, email, name, role',
    [email, await bcrypt.hash(password, 12), name, role]);
  res.status(201).json({ message: 'Account created.', user: rows[0] });
}));

router.post('/login', asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const user = (await pool.query('SELECT * FROM users WHERE email=$1', [email])).rows[0];
  if (!user || !(await bcrypt.compare(String(req.body.password || ''), user.password_hash))) {
    return res.status(401).json({ error: 'Invalid email or password.' });
  }
  res.json({ token: sign(user), user: { id: user.id, email: user.email, name: user.name, role: user.role } });
}));

router.get('/me', requireAuth, (req, res) => res.json(req.user));

module.exports = router;
