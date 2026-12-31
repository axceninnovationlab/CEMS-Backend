const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const { pool } = require('../db');
const { sign, currentUser, requireAuth } = require('../auth');
const { asyncHandler } = require('../utils');

function passwordResetMailer() {
  const host = process.env.SMTP_HOST;
  const port = Number(process.env.SMTP_PORT) || 587;
  const user = process.env.SMTP_USER;
  const pass = process.env.SMTP_PASS;
  const from = process.env.MAIL_FROM;
  if (!host || !user || !pass || !from) return null;
  return { from, transport: nodemailer.createTransport({ host, port, secure: port === 465, auth: { user, pass } }) };
}

function frontendOrigin() {
  const value = process.env.FRONTEND_URL || process.env.CORS_ORIGIN?.split(',')[0];
  if (!value) return null;
  try { return new URL(value).origin; } catch { return null; }
}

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

router.post('/forgot-password', asyncHandler(async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  if (!/^\S+@\S+\.\S+$/.test(email)) return res.status(400).json({ error: 'Enter a valid email address.' });
  const mailer = passwordResetMailer();
  const origin = frontendOrigin();
  if (!mailer || !origin) return res.status(503).json({ error: 'Password reset email is not configured. Contact an administrator.' });

  const user = (await pool.query('SELECT id, name FROM users WHERE email=$1', [email])).rows[0];
  if (user) {
    const recent = (await pool.query(
      `SELECT 1 FROM password_reset_tokens WHERE user_id=$1 AND used_at IS NULL
       AND created_at > NOW() - INTERVAL '1 minute' LIMIT 1`, [user.id])).rowCount > 0;
    if (!recent) {
      const token = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
      await pool.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL', [user.id]);
      await pool.query(
        `INSERT INTO password_reset_tokens (user_id,token_hash,expires_at)
         VALUES ($1,$2,NOW() + INTERVAL '30 minutes')`, [user.id, tokenHash]);
      const resetUrl = new URL('/reset-password', origin);
      resetUrl.searchParams.set('token', token);
      try {
        await mailer.transport.sendMail({
          from: mailer.from,
          to: email,
          subject: 'Reset your CEMS password',
          text: `Hello${user.name ? ` ${user.name}` : ''},\n\nUse this link to set a new CEMS password. It expires in 30 minutes and can only be used once.\n\n${resetUrl.toString()}\n\nIf you did not request this, you can ignore this email.`,
        });
      } catch (error) {
        await pool.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE token_hash=$1', [tokenHash]);
        console.error('Password reset email failed:', error.message);
        return res.status(503).json({ error: 'Unable to send the reset email right now. Try again later.' });
      }
    }
  }
  res.json({ message: 'If an account exists for that email, a password reset link has been sent.' });
}));

router.post('/reset-password', asyncHandler(async (req, res) => {
  const token = String(req.body.token || '');
  const password = req.body.password;
  if (!token || token.length > 256) return res.status(400).json({ error: 'This reset link is invalid or expired.' });
  if (typeof password !== 'string' || password.length < 8 || Buffer.byteLength(password) > 72) {
    return res.status(400).json({ error: 'Password must be between 8 and 72 characters.' });
  }
  const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
  const passwordHash = await bcrypt.hash(password, 12);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const tokenRow = (await client.query(
      `SELECT id,user_id FROM password_reset_tokens
       WHERE token_hash=$1 AND used_at IS NULL AND expires_at > NOW() FOR UPDATE`, [tokenHash])).rows[0];
    if (!tokenRow) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'This reset link is invalid or expired.' });
    }
    await client.query('UPDATE users SET password_hash=$1 WHERE id=$2', [passwordHash, tokenRow.user_id]);
    await client.query('UPDATE password_reset_tokens SET used_at=NOW() WHERE user_id=$1 AND used_at IS NULL', [tokenRow.user_id]);
    await client.query('COMMIT');
    res.json({ message: 'Password updated. Sign in with your new password.' });
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}));

router.get('/me', requireAuth, (req, res) => res.json(req.user));

module.exports = router;
