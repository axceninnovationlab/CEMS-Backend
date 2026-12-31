const path = require('path');
const nodemailer = require('nodemailer');
const { pool } = require('../db');
const { fail } = require('../utils');
const { findInstrument } = require('./instruments');
const { listSuppliers } = require('./suppliers');
const { UPLOAD_DIR } = require('./files');

// Recipient and message are built on the server from the database
async function buildMessage(kind, ref) {
  if (kind === 'Accreditation') {
    const s = (await listSuppliers(pool)).find((x) => x.id === Number(ref));
    if (!s || !s.accNo) throw fail('Supplier with accreditation not found.', 404);
    const when = s.accDays < 0 ? `expired on ${s.accExpiry}` : `expires on ${s.accExpiry}`;
    return { ref: String(s.id), name: s.person || s.name, email: s.email, phone: s.phone,
      subject: `Action needed: accreditation certificate (${s.accNo})`,
      line: `The ${s.std} accreditation (${s.accNo}) of ${s.name} ${when}. Please send us your renewed certificate.` };
  }
  if (!['Calibration', 'MSA'].includes(kind)) throw fail('kind must be Calibration, MSA or Accreditation.');
  const i = await findInstrument(pool, ref);
  const msa = kind === 'MSA';
  const due = msa ? i.msaDue : i.dueDate;
  if (!due) throw fail('No schedule for this instrument.');
  const late = (msa ? i.msaDaysLeft : i.daysLeft) < 0;
  const what = msa ? 'MSA study' : 'calibration';
  return { ref: i.id, name: i.owner, email: i.ownerEmail, phone: i.ownerPhone,
    subject: `${late ? 'OVERDUE' : 'Reminder'}: ${what} ${i.id} ${i.name}`,
    line: `The ${what} for ${i.name} (${i.id}) ${late ? 'is OVERDUE, it was due' : 'is due'} on ${due}. Location: ${i.loc}.` };
}

async function sendEmail(m, cc, file) {
  if (!process.env.SMTP_HOST) return 'not_configured';
  if (!m.email) return 'no_email';
  const transport = nodemailer.createTransport({ host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT) || 587,
    secure: Number(process.env.SMTP_PORT) === 465,
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined });
  await transport.sendMail({ from: process.env.MAIL_FROM, to: m.email, cc: cc || undefined, subject: m.subject, text: m.body,
    attachments: file ? [{ filename: file.original_name, path: path.join(UPLOAD_DIR, file.stored_name) }] : [] });
  return 'sent';
}

async function sendWhatsApp(m) {
  const { WHATSAPP_TOKEN: token, WHATSAPP_PHONE_ID: phoneId } = process.env;
  if (!token || !phoneId) return 'not_configured';
  const to = m.phone.replace(/\D/g, '');
  if (!to) return 'no_phone';
  const response = await fetch(`https://graph.facebook.com/${process.env.WHATSAPP_API_VERSION || 'v23.0'}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: 'template', template: {
      name: process.env.WHATSAPP_TEMPLATE, language: { code: process.env.WHATSAPP_LANG || 'en' },
      components: [{ type: 'body', parameters: [{ type: 'text', text: m.line }] }] } }),
  });
  if (!response.ok) throw new Error(`WhatsApp HTTP ${response.status}`);
  return 'sent';
}

async function sendReminder({ kind, ref, channels = ['Email'], cc, fileId }, userId = null) {
  if (!Array.isArray(channels) || !channels.length || channels.some((c) => !['Email', 'WhatsApp'].includes(c))) {
    throw fail('channels must contain Email and/or WhatsApp.');
  }
  const m = await buildMessage(kind, ref);
  m.body = `Hi ${m.name.split(' ')[0]},\n\n${m.line}\n\nAutomatic message from the Calibration Equipment Management System.`;
  const file = fileId ? (await pool.query('SELECT * FROM files WHERE id=$1', [fileId])).rows[0] : null;
  if (fileId && !file) throw fail('Attachment not found.');
  const copy = cc ?? (await pool.query('SELECT cc_email FROM settings')).rows[0].cc_email;
  const delivery = {};
  for (const channel of channels) {
    try {
      delivery[channel] = channel === 'Email' ? await sendEmail(m, copy, file) : await sendWhatsApp(m);
    } catch (error) {
      console.error(`${channel} failed:`, error.message);
      delivery[channel] = 'failed';
    }
  }
  const { rows } = await pool.query(
    `INSERT INTO reminders (kind,ref,recipient_name,email,phone,channels,cc,subject,body,file_id,delivery,sent_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
    [kind, m.ref, m.name, m.email, m.phone, channels, copy, m.subject, m.body, fileId || null, delivery, userId]);
  return rows[0];
}

module.exports = { sendReminder };
