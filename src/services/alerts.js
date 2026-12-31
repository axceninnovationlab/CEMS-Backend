const { SELECT } = require('./instruments');
const { listSuppliers } = require('./suppliers');

async function getAlerts(db) {
  const { rows } = await db.query(`${SELECT} WHERE v.obsolete_on IS NULL`);
  const items = [];
  for (const i of rows) {
    const base = { tag: i.id, name: i.name, owner: i.owner, loc: i.loc };
    if (i.status !== 'valid') items.push({ ...base, activity: 'Calibration', status: i.status, due: i.dueDate, days: i.daysLeft });
    if (i.msaStatus && i.msaStatus !== 'valid') items.push({ ...base, activity: 'MSA', status: i.msaStatus, due: i.msaDue, days: i.msaDaysLeft });
  }
  items.sort((a, b) => a.days - b.days);
  const suppliers = (await listSuppliers(db)).filter((s) => s.accState === 'expiring' || s.accState === 'expired');
  return { count: items.length, items, suppliers };
}

module.exports = { getAlerts };
