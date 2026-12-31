const router = require('express').Router();
const multer = require('multer');
const ExcelJS = require('exceljs');
const { transaction } = require('../db');
const { staffOnly } = require('../auth');
const { fail, required } = require('../utils');
const s = require('../services/instruments');
const { saveSupplier } = require('../services/suppliers');
const { asyncHandler } = require('../utils');

const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 2 * 1024 * 1024 } });
const COLUMNS = {
  instruments: ['Tag', 'Name', 'Type', 'Model', 'Serial', 'Location', 'Owner', 'IntervalMonths', 'LastCalibrated', 'Supplier', 'PurchasePrice', 'CalibrationCost'],
  history: ['Tag', 'Date', 'Lab', 'CertificateNo', 'Result'],
  suppliers: ['Name', 'Type', 'Contact', 'Phone', 'Email', 'Standard', 'AccreditationNo', 'ValidUntil', 'Scope'],
};
const columnsFor = (kind) => { if (!Object.hasOwn(COLUMNS, kind)) throw fail('Unknown import type.', 404); return COLUMNS[kind]; };

function parseCsv(text) {
  const rows = []; let row = [], cell = '', quoted = false;
  const endRow = () => { row.push(cell); cell = ''; if (row.some((v) => v.trim())) rows.push(row); row = []; };
  for (let k = 0; k < text.length; k++) {
    const ch = text[k];
    if (quoted) { if (ch !== '"') cell += ch; else if (text[k + 1] === '"') { cell += '"'; k++; } else quoted = false; }
    else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[k + 1] === '\n') k++; endRow(); }
    else cell += ch;
  }
  endRow();
  return rows;
}

async function readRows(file) {
  if (!file.originalname.toLowerCase().endsWith('.xlsx')) return parseCsv(file.buffer.toString('utf8').replace(/^\uFEFF/, ''));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(file.buffer);
  const rows = [];
  book.worksheets[0].eachRow((r) => {
    const cells = [];
    for (let c = 1; c <= r.cellCount; c++) {
      const v = r.getCell(c).value;
      cells.push(v instanceof Date ? v.toISOString().slice(0, 10) : r.getCell(c).text);
    }
    rows.push(cells);
  });
  return rows;
}

async function importRow(db, kind, o, userId) {
  const supplierId = async (name) => (await db.query('SELECT id FROM suppliers WHERE LOWER(name)=LOWER($1)', [name])).rows[0]?.id;
  if (kind === 'instruments') {
    const supplier = o.Supplier ? await supplierId(o.Supplier) : null;
    if (o.Supplier && !supplier) throw fail(`Unknown supplier ${o.Supplier}`);
    await s.createInstrument(db, { id: o.Tag, name: o.Name, type: o.Type || 'Other', model: o.Model, serial: o.Serial, loc: o.Location,
      owner: o.Owner, interval: o.IntervalMonths, lastCalibrated: o.LastCalibrated, lab: 'Imported',
      cert: `IMP-${o.Tag.toUpperCase()}`, supplier, price: o.PurchasePrice, calCost: o.CalibrationCost }, userId);
  } else if (kind === 'history') {
    const inst = await s.findInstrument(db, o.Tag);
    await s.addCalibration(db, inst.dbId, { date: o.Date, lab: o.Lab, cert: o.CertificateNo || '—', result: o.Result }, userId);
  } else {
    required(o, 'Name');
    await saveSupplier(db, { name: o.Name, type: /lab/i.test(o.Type) ? 'Calibration lab' : 'Equipment supplier', person: o.Contact,
      phone: o.Phone, email: o.Email, std: o.Standard || 'None', accNo: o.AccreditationNo, accExpiry: o.ValidUntil, scope: o.Scope });
  }
}

router.get('/:kind/template', (req, res) => {
  res.attachment(`${req.params.kind}-template.csv`).type('text/csv').send(columnsFor(req.params.kind).join(',') + '\r\n');
});

// ?dryRun=true checks the file and saves nothing
router.post('/:kind', staffOnly, upload.single('file'), asyncHandler(async (req, res) => {
  const columns = columnsFor(req.params.kind);
  if (!req.file) throw fail('Send the CSV or XLSX in the "file" field.');
  const [head = [], ...rows] = await readRows(req.file);
  const index = columns.map((c) => head.findIndex((h) => String(h).trim().toLowerCase() === c.toLowerCase()));
  const missing = columns.filter((_, k) => index[k] < 0);
  if (missing.length) throw fail(`Missing column(s): ${missing.join(', ')}`);
  const dryRun = req.query.dryRun === 'true';
  const bad = []; let ok = 0;
  const rollback = new Error('dry run');
  await transaction(async (db) => {
    for (const [n, row] of rows.entries()) {
      const o = Object.fromEntries(columns.map((c, k) => [c, String(row[index[k]] ?? '').trim()]));
      await db.query('SAVEPOINT r');
      try { await importRow(db, req.params.kind, o, req.user.id); ok++; }
      catch (error) {
        await db.query('ROLLBACK TO SAVEPOINT r');
        bad.push({ row: n + 2, msg: error.code === '23505' ? 'Already exists' : error.status ? error.message : 'Invalid value' });
      }
    }
    if (dryRun) throw rollback;
  }).catch((error) => { if (error !== rollback) throw error; });
  res.json({ dryRun, ok, bad });
}));

module.exports = router;
