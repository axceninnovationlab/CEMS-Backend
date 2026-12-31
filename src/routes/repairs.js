const router = require('express').Router();
const { pool } = require('../db');
const { staffOnly } = require('../auth');
const { fail, required, today } = require('../utils');
const { createRepair } = require('../services/instruments');
const { asyncHandler } = require('../utils');

router.get('/', asyncHandler(async (req, res) => {
  const { rows } = await pool.query(
    `SELECT r.id, v.tag, v.name, r.reason, r.note, r.supplier_id AS "supplierId", s.name AS "supplierName",
       r.reported_on AS reported, r.appointment_on AS appt, r.expected_on AS expected, r.status, r.closed_on AS closed,
       COALESCE(r.status='Restored' AND v.last_cal < r.closed_on, FALSE) AS "recalNeeded"
     FROM repairs r JOIN v_instruments v ON v.id=r.instrument_id LEFT JOIN suppliers s ON s.id=r.supplier_id
     WHERE ($1='' OR r.status=$1) ORDER BY (r.status='Restored'), r.reported_on`, [req.query.status || '']);
  res.json(rows);
}));

router.post('/', staffOnly, asyncHandler(async (req, res) => {
  required(req.body, 'tag', 'reason');
  // This command only needs instrument state and open-repair status. Avoid loading
  // calibration and MSA histories through v_instruments for every repair request.
  const inst = (await pool.query(`SELECT i.id AS "dbId", i.obsolete_on AS obsolete,
      EXISTS (SELECT 1 FROM repairs r WHERE r.instrument_id=i.id AND r.status<>'Restored') AS "underRepair"
    FROM instruments i WHERE UPPER(i.tag)=UPPER($1)`, [req.body.tag])).rows[0];
  if (!inst) throw fail('Instrument not found.', 404);
  if (inst.obsolete) throw fail('Instrument is obsolete.', 409);
  if (inst.underRepair) throw fail('This instrument already has an open repair.', 409);
  try {
    res.status(201).json(await createRepair(pool, inst.dbId, req.body));
  } catch (error) {
    // The partial unique index remains the final guard for two requests that race
    // between the state check and insert. Return the same conflict response cleanly.
    if (error.code === '23505' && error.constraint === 'one_open_repair') {
      throw fail('This instrument already has an open repair.', 409);
    }
    throw error;
  }
}));

router.patch('/:id', staffOnly, asyncHandler(async (req, res) => {
  const old = (await pool.query('SELECT * FROM repairs WHERE id=$1', [req.params.id])).rows[0];
  if (!old) throw fail('Repair not found.', 404);
  const b = req.body;
  const pick = (key, column) => (b[key] === undefined ? old[column] : b[key] || null);
  const status = b.status || old.status;
  const { rows } = await pool.query(
    'UPDATE repairs SET status=$1, appointment_on=$2, expected_on=$3, note=$4, closed_on=$5 WHERE id=$6 RETURNING *',
    [status, pick('appt', 'appointment_on'), pick('expected', 'expected_on'), b.note ?? old.note,
      status === 'Restored' ? old.closed_on || today() : null, old.id]);
  res.json(rows[0]);
}));

module.exports = router;
