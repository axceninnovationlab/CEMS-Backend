const router = require('express').Router();
const { pool } = require('../db');
const { adminOnly } = require('../auth');
const { asyncHandler } = require('../utils');

router.get('/', adminOnly, asyncHandler(async (req, res) => {
  res.json((await pool.query('SELECT id, email, name, role, created_at FROM users ORDER BY id')).rows);
}));

router.patch('/:id/role', adminOnly, asyncHandler(async (req, res) => {
  if (Number(req.params.id) === req.user.id) return res.status(400).json({ error: 'You cannot change your own role.' });
  const { rows } = await pool.query('UPDATE users SET role=$1 WHERE id=$2 RETURNING id, email, role', [req.body.role, req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'User not found.' });
  res.json(rows[0]);
}));

module.exports = router;
