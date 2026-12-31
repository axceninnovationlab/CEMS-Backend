const { pool } = require('../db');
const { getAlerts } = require('./alerts');
const { sendReminder } = require('./notify');

// Overdue: repeat weekly. Due soon / expiring: once per alert window.
// A reminder counts only if at least one channel reported "sent".
async function runReminders() {
  const { items, suppliers } = await getAlerts(pool);
  const alertDays = (await pool.query('SELECT alert_days FROM settings')).rows[0].alert_days;
  const due = [
    ...items.map((a) => ({ kind: a.activity, ref: a.tag, gap: a.days < 0 ? 7 : alertDays })),
    ...suppliers.map((s) => ({ kind: 'Accreditation', ref: String(s.id), gap: s.accDays < 0 ? 7 : 60 })),
  ];
  for (const { kind, ref, gap } of due) {
    const recent = await pool.query(
      `SELECT 1 FROM reminders, jsonb_each_text(delivery) d
       WHERE kind=$1 AND ref=$2 AND d.value='sent' AND sent_at > NOW() - make_interval(days => $3) LIMIT 1`, [kind, ref, gap]);
    if (!recent.rowCount) {
      await sendReminder({ kind, ref, channels: ['Email', 'WhatsApp'] })
        .catch((error) => console.error(`Reminder ${kind} ${ref}:`, error.message));
    }
  }
}

function startReminderJob() {
  if (process.env.AUTO_REMINDERS !== 'true') return;
  const run = () => runReminders().catch((error) => console.error('Reminder job:', error.message));
  run();
  setInterval(run, 24 * 60 * 60 * 1000);
}

module.exports = { startReminderJob, runReminders };
