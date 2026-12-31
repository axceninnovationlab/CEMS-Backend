const router = require('express').Router();
const { pool } = require('../db');
const { asyncHandler } = require('../utils');
const { getAlerts } = require('../services/alerts');

router.get('/', asyncHandler(async (req, res) => {
  const data = await getAlerts(pool);
  if (req.query.activity) data.items = data.items.filter((a) => a.activity === req.query.activity);
  res.json(data);
}));

module.exports = router;
