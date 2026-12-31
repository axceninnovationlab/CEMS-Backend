const router = require('express').Router();
const { pool } = require('../db');
const { SELECT } = require('../services/instruments');
const { adminOnly } = require('../auth');
const { asyncHandler } = require('../utils');

router.get('/', adminOnly, asyncHandler(async (req, res) => {
  const q = async (sql) => (await pool.query(sql)).rows;
  const [counts] = await q(`SELECT
    COUNT(*) FILTER (WHERE obsolete_on IS NULL) AS total,
    COUNT(*) FILTER (WHERE obsolete_on IS NULL AND cal_status='valid') AS valid,
    COUNT(*) FILTER (WHERE obsolete_on IS NULL AND cal_status='soon') AS soon,
    COUNT(*) FILTER (WHERE obsolete_on IS NULL AND cal_status='over') AS over,
    COUNT(*) FILTER (WHERE obsolete_on IS NULL AND msa_status IN ('soon','over')) AS "msaDue",
    COUNT(*) FILTER (WHERE obsolete_on IS NOT NULL) AS obsolete FROM v_instruments`);
  const [repairs] = await q(`SELECT COUNT(*) FILTER (WHERE r.status<>'Restored') AS "underRepair",
    COUNT(*) FILTER (WHERE r.status='Restored' AND v.last_cal < r.closed_on) AS "awaitingRecal"
    FROM repairs r JOIN v_instruments v ON v.id=r.instrument_id`);
  const months = await q(`SELECT to_char(m,'YYYY-MM') AS month, COUNT(v.id) AS count
    FROM generate_series(date_trunc('month',CURRENT_DATE), date_trunc('month',CURRENT_DATE)+interval '12 months', interval '1 month') m
    LEFT JOIN v_instruments v ON v.obsolete_on IS NULL AND date_trunc('month',v.due_date)=m
    GROUP BY m ORDER BY m`);
  const urgent = await q(`${SELECT} WHERE v.obsolete_on IS NULL ORDER BY v.days_left LIMIT 6`);
  res.json({ ...counts, ...repairs, compliance: counts.total ? Math.round((counts.valid / counts.total) * 100) : 0, months, urgent });
}));

module.exports = router;
