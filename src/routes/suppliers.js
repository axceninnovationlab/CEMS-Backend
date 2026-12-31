const router = require('express').Router();
const { pool } = require('../db');
const { staffOnly } = require('../auth');
const { fail, required } = require('../utils');
const { saveSupplier, listSuppliers } = require('../services/suppliers');
const { SELECT } = require('../services/instruments');
const { asyncHandler } = require('../utils');

// ?q= &state=active|expiring|expired|none
router.get('/', asyncHandler(async (req, res) => {
  const q = String(req.query.q || '').toLowerCase();
  const rows = (await listSuppliers(pool)).filter((x) =>
    (!req.query.state || x.accState === req.query.state) &&
    [x.name, x.type, x.accNo, x.person, x.scope].join(' ').toLowerCase().includes(q));
  res.json(rows);
}));

router.post('/', staffOnly, asyncHandler(async (req, res) => {
  required(req.body, 'name', 'type', 'person');
  res.status(201).json(await saveSupplier(pool, req.body));
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const supplier = (await listSuppliers(pool)).find((x) => x.id === Number(req.params.id));
  if (!supplier) throw fail('Supplier not found.', 404);
  supplier.instruments = (await pool.query(`${SELECT} WHERE v.supplier_id=$1 ORDER BY v.tag`, [supplier.id])).rows;
  supplier.performed = (await pool.query(`SELECT c.cal_date AS date, i.tag, i.name, c.result FROM calibrations c
    JOIN instruments i ON i.id=c.instrument_id WHERE c.lab_id=$1 ORDER BY c.cal_date DESC`, [supplier.id])).rows;
  res.json(supplier);
}));

router.put('/:id', staffOnly, asyncHandler(async (req, res) => {
  const old = (await listSuppliers(pool)).find((x) => x.id === Number(req.params.id));
  if (!old) throw fail('Supplier not found.', 404);
  const body = { ...old, ...req.body };
  required(body, 'name', 'type');
  res.json(await saveSupplier(pool, body, old.id));
}));

module.exports = router;
