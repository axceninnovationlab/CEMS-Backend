const router = require('express').Router();
const { pool } = require('../db');
const { asyncHandler } = require('../utils');

// History screen: ?q= &result=Pass|Adjusted|Fail
router.get('/', asyncHandler(async (req, res) => {
  const { q = '', result = '' } = req.query;
  const { rows } = await pool.query(
    `SELECT c.id, c.cal_date AS date, i.tag, i.name, i.type, c.certificate_no AS cert, c.lab_name AS lab,
       c.lab_id AS "labId", c.result, c.file_id AS "fileId", c.entered_at AS "enteredAt", u.name AS "enteredBy"
     FROM calibrations c JOIN instruments i ON i.id=c.instrument_id LEFT JOIN users u ON u.id=c.entered_by
     WHERE ($1='' OR concat_ws(' ',i.tag,i.name,i.type,c.certificate_no,c.lab_name,c.cal_date,to_char(c.cal_date,'DD Mon YYYY')) ILIKE '%'||$1||'%')
       AND ($2='' OR c.result=$2)
     ORDER BY c.cal_date DESC, c.id DESC`, [q, result]);
  res.json(rows);
}));

module.exports = router;
