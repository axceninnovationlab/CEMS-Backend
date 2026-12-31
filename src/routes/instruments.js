const router = require('express').Router();
const { pool, transaction } = require('../db');
const { staffOnly } = require('../auth');
const { fail, required, today, asyncHandler } = require('../utils');
const s = require('../services/instruments');

// ?q= &status=valid|soon|over|repair|obsolete &loc= &type=
router.get('/', asyncHandler(async (req, res) => {
  const { q, status, loc, type } = req.query;
  const where = [], args = [];
  const add = (sql, value) => { args.push(value); where.push(sql.replaceAll('?', `$${args.length}`)); };
  if (q) add(`concat_ws(' ',v.tag,v.name,v.model,v.owner_name,v.serial_no,v.type,v.supplier_name) ILIKE ?`, `%${q}%`);
  if (loc) add('v.location=?', loc);
  if (type) add('v.type=?', type);
  if (status === 'obsolete') where.push('v.obsolete_on IS NOT NULL');
  else if (status === 'repair') where.push('v.obsolete_on IS NULL AND v.under_repair');
  else if (status) { where.push('v.obsolete_on IS NULL'); add('v.cal_status=?', status); }
  const listSelect = s.SELECT.replace(' FROM v_instruments v',
    `, COALESCE(ch.hist, '[]'::json) AS hist, COALESCE(mh.msa_hist, '[]'::json) AS "msaHist" FROM v_instruments v`);
  const { rows } = await pool.query(
    `${listSelect} LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object('id', c.id, 'date', c.cal_date, 'lab', c.lab_name, 'labId', c.lab_id,
         'cert', c.certificate_no, 'result', c.result, 'fileId', c.file_id, 'entered', c.entered_at, 'enteredBy', u.name)
         ORDER BY c.cal_date, c.id) AS hist
       FROM calibrations c LEFT JOIN users u ON u.id=c.entered_by WHERE c.instrument_id=v.id
     ) ch ON TRUE
     LEFT JOIN LATERAL (
       SELECT json_agg(json_build_object('id', m.id, 'date', m.study_date, 'grr', m.grr, 'result', m.result,
         'fileId', m.file_id, 'entered', m.entered_at, 'enteredBy', u.name) ORDER BY m.study_date, m.id) AS msa_hist
       FROM msa_studies m LEFT JOIN users u ON u.id=m.entered_by WHERE m.instrument_id=v.id
     ) mh ON TRUE
     ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (v.obsolete_on IS NOT NULL), v.days_left`, args);
  res.json(rows);
}));

router.post('/', staffOnly, asyncHandler(async (req, res) => {
  const inst = await transaction((db) => s.createInstrument(db, req.body, req.user.id));
  res.status(201).json(await s.findInstrument(pool, inst.tag));
}));

// Full record for the side drawer and for a scanned QR sticker
router.get('/:tag', asyncHandler(async (req, res) => {
  const inst = await s.findInstrument(pool, req.params.tag);
  const q = async (sql) => (await pool.query(sql, [inst.dbId])).rows;
  inst.hist = await q(`SELECT c.id, c.cal_date AS date, c.lab_name AS lab, c.certificate_no AS cert, c.result, c.file_id AS "fileId",
    c.entered_at AS entered, u.name AS "enteredBy" FROM calibrations c LEFT JOIN users u ON u.id=c.entered_by
    WHERE c.instrument_id=$1 ORDER BY c.cal_date, c.id`);
  inst.msaHist = await q(`SELECT m.id, m.study_date AS date, m.grr, m.result, m.file_id AS "fileId", m.entered_at AS entered,
    u.name AS "enteredBy" FROM msa_studies m LEFT JOIN users u ON u.id=m.entered_by
    WHERE m.instrument_id=$1 ORDER BY m.study_date, m.id`);
  inst.repairs = await q(`SELECT r.id, r.reported_on AS reported, r.reason, r.status, r.appointment_on AS appt,
    s.name AS "supplierName" FROM repairs r LEFT JOIN suppliers s ON s.id=r.supplier_id WHERE r.instrument_id=$1 ORDER BY r.id`);
  res.json(inst);
}));

router.put('/:tag', staffOnly, asyncHandler(async (req, res) => {
  const old = await s.findInstrument(pool, req.params.tag);
  const b = { ...old, ...req.body };
  required(b, 'name', 'type', 'interval');
  await pool.query(`UPDATE instruments SET name=$1,type=$2,model=$3,serial_no=$4,location=$5,owner_name=$6,owner_email=$7,
    owner_phone=$8,interval_months=$9,supplier_id=$10,purchase_price=$11,calibration_cost=$12 WHERE id=$13`,
    [b.name, b.type, b.model, b.serial, b.loc, b.owner, b.ownerEmail, b.ownerPhone, b.interval, b.supplier, b.price, b.calCost, old.dbId]);
  res.json(await s.findInstrument(pool, old.id));
}));

router.patch('/:tag/obsolete', staffOnly, asyncHandler(async (req, res) => {
  required(req.body, 'reason');
  const inst = await s.findInstrument(pool, req.params.tag);
  await pool.query('UPDATE instruments SET obsolete_on=$1, obsolete_reason=$2 WHERE id=$3', [today(), req.body.reason, inst.dbId]);
  res.json(await s.findInstrument(pool, inst.id));
}));

router.patch('/:tag/reinstate', staffOnly, asyncHandler(async (req, res) => {
  const inst = await s.findInstrument(pool, req.params.tag);
  await pool.query('UPDATE instruments SET obsolete_on=NULL, obsolete_reason=NULL WHERE id=$1', [inst.dbId]);
  res.json(await s.findInstrument(pool, inst.id));
}));

// Record calibration; "repair" object sends it to the repair list in the same transaction
router.post('/:tag/calibrations', staffOnly, asyncHandler(async (req, res, next) => {
  try {
    const inst = await s.findInstrument(pool, req.params.tag);
    if (inst.obsolete) throw fail('Instrument is obsolete.', 409);
    if (req.body.repair && inst.underRepair) {
      throw fail('This instrument already has an open repair. Save without the repair, then update it in Repairs.', 409);
    }
    await transaction(async (db) => {
      await s.addCalibration(db, inst.dbId, req.body, req.user.id);
      if (req.body.repair) {
        await s.createRepair(db, inst.dbId, { ...req.body.repair, reason: req.body.repair.reason || 'Found during calibration' });
      }
    });
    res.status(201).json(await s.findInstrument(pool, inst.id));
  } catch (error) {
    next(error);
  }
}));

router.post('/:tag/msa', staffOnly, asyncHandler(async (req, res) => {
  required(req.body, 'date', 'grr', 'interval');
  const inst = await s.findInstrument(pool, req.params.tag);
  if (inst.obsolete) throw fail('Instrument is obsolete.', 409);
  await transaction(async (db) => {
    await db.query('UPDATE instruments SET msa_interval_months=$1 WHERE id=$2', [req.body.interval, inst.dbId]);
    await s.addMsa(db, inst.dbId, req.body, req.user.id);
  });
  res.status(201).json(await s.findInstrument(pool, inst.id));
}));

module.exports = router;
