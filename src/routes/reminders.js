const router = require('express').Router();
const path = require('path');
const nodemailer = require('nodemailer');
const { pool } = require('../db');
const { staffOnly } = require('../auth');
const { required, fail } = require('../utils');
const { sendReminder } = require('../services/notify');
const { UPLOAD_DIR } = require('../services/files');
const { asyncHandler } = require('../utils');

router.get('/', asyncHandler(async (req, res) => {
  res.json((await pool.query(`SELECT r.*, f.original_name AS attachment FROM reminders r
    LEFT JOIN files f ON f.id=r.file_id ORDER BY r.sent_at DESC LIMIT 200`)).rows);
}));

router.post('/', staffOnly, asyncHandler(async (req, res) => {
  required(req.body, 'kind', 'ref');
  res.status(201).json(await sendReminder(req.body, req.user.id));
}));

router.get('/:id/eml', asyncHandler(async (req, res) => {
  const r = (await pool.query(`SELECT r.*, f.original_name, f.stored_name FROM reminders r
    LEFT JOIN files f ON f.id=r.file_id WHERE r.id=$1`, [req.params.id])).rows[0];
  if (!r) throw fail('Reminder not found.', 404);
  const info = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail({
    from: process.env.MAIL_FROM || 'no-reply@example.com', to: r.email || undefined, cc: r.cc || undefined,
    subject: r.subject, text: r.body, date: r.sent_at,
    attachments: r.stored_name ? [{ filename: r.original_name, path: path.join(UPLOAD_DIR, r.stored_name) }] : [] });
  res.attachment(`reminder-${r.id}.eml`).type('message/rfc822').send(info.message);
}));

module.exports = router;
