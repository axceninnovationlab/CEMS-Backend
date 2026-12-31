const { fail, required, pastDate, today } = require('../utils');

// Field names match the frontend (id = tag, loc, owner, interval, hist...)
const SELECT = `SELECT v.id AS "dbId", v.tag AS id, v.name, v.type, v.model, v.serial_no AS serial, v.location AS loc,
  v.owner_name AS owner, v.owner_email AS "ownerEmail", v.owner_phone AS "ownerPhone", v.interval_months AS interval,
  v.supplier_id AS supplier, v.supplier_name AS "supplierName", v.purchase_price AS price, v.calibration_cost AS "calCost",
  v.obsolete_on AS obsolete, v.obsolete_reason AS "obsReason", v.last_cal AS "lastCal", v.last_cert AS "lastCert",
  v.last_lab AS "lastLab", v.due_date AS "dueDate", v.days_left AS "daysLeft", v.cal_status AS status,
  v.msa_interval_months AS "msaInterval", v.msa_due AS "msaDue", v.msa_days_left AS "msaDaysLeft",
  v.msa_status AS "msaStatus", v.under_repair AS "underRepair" FROM v_instruments v`;

async function findInstrument(db, tag) {
  const { rows } = await db.query(`${SELECT} WHERE v.tag=UPPER($1)`, [tag]);
  if (!rows[0]) throw fail('Instrument not found.', 404);
  return rows[0];
}

const grrResult = (g) => (g === null ? '—' : g < 10 ? 'Acceptable' : g <= 30 ? 'Conditional' : 'Not acceptable');

async function addCalibration(db, instrumentId, b, userId) {
  required(b, 'date', 'result', 'cert');
  pastDate(b.date, 'Calibration date');
  let labName = b.lab || '';
  if (b.labId) {
    const lab = (await db.query(`SELECT name FROM suppliers WHERE id=$1 AND type='Calibration lab'`, [b.labId])).rows[0];
    if (!lab) throw fail('Calibration lab not found.');
    labName = lab.name;
  }
  const { rows } = await db.query(
    `INSERT INTO calibrations (instrument_id, cal_date, lab_id, lab_name, certificate_no, result, file_id, entered_by)
     VALUES ($1,$2,COALESCE($3::bigint,(SELECT id FROM suppliers WHERE LOWER(name)=LOWER($4) AND type='Calibration lab')),$4,$5,$6,$7,$8)
     RETURNING id`,
    [instrumentId, b.date, b.labId || null, labName, String(b.cert).trim(), b.result, b.fileId || null, userId]);
  return rows[0];
}

async function addMsa(db, instrumentId, b, userId) {
  const grr = b.grr === undefined || b.grr === null || b.grr === '' ? null : Number(b.grr);
  if (Number.isNaN(grr)) throw fail('grr must be a number.');
  await db.query(`INSERT INTO msa_studies (instrument_id, study_date, grr, result, file_id, entered_by) VALUES ($1,$2,$3,$4,$5,$6)`,
    [instrumentId, pastDate(b.date || today(), 'Study date'), grr, grrResult(grr), b.fileId || null, userId]);
}

async function createRepair(db, instrumentId, b) {
  required(b, 'reason');
  const { rows } = await db.query(
    `INSERT INTO repairs (instrument_id, supplier_id, reason, appointment_on, expected_on, status)
     VALUES ($1,$2,$3,$4,$5,$6) RETURNING *`,
    [instrumentId, b.supplierId || null, b.reason, b.appt || null, b.expected || null, b.appt ? 'Scheduled' : 'Reported']);
  return rows[0];
}

// Onboard: instrument + first calibration + optional MSA (used by the form and the import)
async function createInstrument(db, b, userId) {
  required(b, 'id', 'name', 'type', 'interval', 'lastCalibrated');
  if (!b.labId && !b.lab) throw fail('Calibration lab is required.');
  if (b.msa?.interval) {
    required(b.msa, 'lastStudy', 'grr');
    const grr = Number(b.msa.grr);
    if (!Number.isFinite(grr) || grr < 0 || grr > 100) throw fail('Gauge R&R must be between 0 and 100.');
  }
  const { rows } = await db.query(
    `INSERT INTO instruments (tag,name,type,model,serial_no,location,owner_name,owner_email,owner_phone,
       interval_months,msa_interval_months,supplier_id,purchase_price,calibration_cost)
     VALUES (UPPER($1),$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) RETURNING id, tag`,
    [String(b.id).trim(), b.name, b.type, b.model || '', b.serial || '', b.loc || '', b.owner || '', b.ownerEmail || '',
      b.ownerPhone || '', b.interval, b.msa?.interval || null, b.supplier || null, b.price || 0, b.calCost || 0]);
  const inst = rows[0];
  await addCalibration(db, inst.id, { date: b.lastCalibrated, labId: b.labId, lab: b.lab || 'In-house Metrology Lab',
    cert: b.cert || `INIT-${inst.tag}`, result: 'Pass', fileId: b.fileId }, userId);
  if (b.msa?.interval) await addMsa(db, inst.id, { date: b.msa.lastStudy, grr: b.msa.grr }, userId);
  return inst;
}

module.exports = { SELECT, findInstrument, addCalibration, addMsa, createRepair, createInstrument };
