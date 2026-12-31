const router = require('express').Router();
const { pool } = require('../db');
const { staffOnly } = require('../auth');
const { asyncHandler } = require('../utils');

const read = async () => (await pool.query('SELECT alert_days AS "alertDays", cc_email AS "ccEmail" FROM settings')).rows[0];

router.get('/', asyncHandler(async (req, res) => res.json(await read())));

router.put('/', staffOnly, asyncHandler(async (req, res) => {
  await pool.query('UPDATE settings SET alert_days=COALESCE($1,alert_days), cc_email=COALESCE($2,cc_email)',
    [req.body.alertDays ?? null, req.body.ccEmail ?? null]);
  res.json(await read());
}));

module.exports = router;
