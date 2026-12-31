const express = require('express');
const cors = require('cors');
const { pool } = require('./db');
const { requireAuth } = require('./auth');

const app = express();
app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || false }));
app.use(express.json({ limit: '100kb' }));
app.use((req, res, next) => { req.body = req.body || {}; next(); });

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch {
    res.status(503).json({ status: 'error', database: 'unavailable' });
  }
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api', requireAuth); // everything below needs a token
for (const name of ['users', 'dashboard', 'instruments', 'calibrations', 'repairs', 'suppliers',
  'alerts', 'settings', 'reminders', 'files', 'import']) {
  app.use(`/api/${name}`, require(`./routes/${name}`));
}

app.use((req, res) => res.status(404).json({ error: 'Route not found.' }));

app.use((err, req, res, next) => {
  const pg = { 23505: [409, 'This record already exists.'], 23503: [400, 'A linked record does not exist.'],
    23514: [400, 'A value is not allowed.'], 23502: [400, 'A required value is missing.'],
    '22P02': [400, 'Invalid value.'], 22007: [400, 'Invalid date.'], 22008: [400, 'Invalid date.'], 22003: [400, 'Number out of range.'] };
  if (pg[err.code]) return res.status(pg[err.code][0]).json({ error: pg[err.code][1] });
  if (err.name === 'MulterError') return res.status(400).json({ error: err.message });
  if (err.status && err.status < 500) return res.status(err.status).json({ error: err.message });
  console.error('Unhandled error:', err);
  return res.status(500).json({ error: 'Internal server error.' });
});

module.exports = app;
