const fail = (message, status = 400) => Object.assign(new Error(message), { status });
const asyncHandler = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

function required(body, ...fields) {
  const missing = fields.filter((f) => body[f] === undefined || body[f] === null || String(body[f]).trim() === '');
  if (missing.length) throw fail(`Missing: ${missing.join(', ')}`);
}

const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: process.env.APP_TIMEZONE || 'Asia/Kuala_Lumpur' }).format(new Date());
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().startsWith(s);
function pastDate(value, label = 'Date') {
  if (!isDate(value) || value > today()) throw fail(`${label} must be YYYY-MM-DD and not in the future.`);
  return value;
}

module.exports = { fail, required, today, isDate, pastDate, asyncHandler };
