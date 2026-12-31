// Supplier list with accreditation state and reliability statistics
async function listSuppliers(db) {
  const { rows } = await db.query(`
    SELECT s.id, s.name, s.type, s.contact_person AS person, s.phone, s.email, s.standard AS std,
      s.accreditation_no AS "accNo", s.accreditation_expiry AS "accExpiry", s.scope, s.file_id AS "fileId",
      s.accreditation_expiry - CURRENT_DATE AS "accDays",
      CASE WHEN s.accreditation_no IS NULL THEN 'none' WHEN s.accreditation_expiry < CURRENT_DATE THEN 'expired'
           WHEN s.accreditation_expiry - CURRENT_DATE <= 60 THEN 'expiring' ELSE 'active' END AS "accState",
      (SELECT COUNT(*) FROM instruments i WHERE i.supplier_id=s.id) AS "instrumentCount",
      (SELECT COUNT(*) FROM calibrations c WHERE c.lab_id=s.id) AS "performedCount",
      (SELECT COUNT(*) FROM calibrations c JOIN instruments i ON i.id=c.instrument_id WHERE i.supplier_id=s.id) AS records,
      (SELECT COUNT(*) FROM calibrations c JOIN instruments i ON i.id=c.instrument_id WHERE i.supplier_id=s.id AND c.result<>'Pass') AS issues,
      (SELECT COALESCE(SUM(purchase_price),0) FROM instruments i WHERE i.supplier_id=s.id) AS spend,
      (SELECT COALESCE(SUM(calibration_cost*12/interval_months),0) FROM instruments i WHERE i.supplier_id=s.id) AS "yearlyCost",
      (SELECT COUNT(*) FROM v_instruments v WHERE v.supplier_id=s.id AND v.obsolete_on IS NULL AND v.cal_status='over') AS overdue
    FROM suppliers s ORDER BY s.id`);
  return rows.map((x) => {
    const rate = x.records ? x.issues / x.records : 0;
    const rating = x.type === 'Calibration lab' || !x.instrumentCount ? '' : rate < 0.15 ? 'Good' : rate < 0.35 ? 'Watch' : 'Problem';
    return { ...x, issueRate: Math.round(rate * 100), rating };
  });
}

async function saveSupplier(db, b, id) {
  const accredited = b.std !== 'None' && b.accNo && b.accExpiry;
  const values = [String(b.name).trim(), b.type, b.person || '', b.phone || '', b.email || '',
    accredited ? b.std || 'None' : 'None', accredited ? b.accNo : null, accredited ? b.accExpiry : null, b.scope || '', b.fileId || null];
  const columns = 'name,type,contact_person,phone,email,standard,accreditation_no,accreditation_expiry,scope,file_id';
  const marks = values.map((_, i) => `$${i + 1}`).join(',');
  const sql = id ? `UPDATE suppliers SET (${columns})=(${marks}) WHERE id=$11 RETURNING *`
    : `INSERT INTO suppliers (${columns}) VALUES (${marks}) RETURNING *`;
  return (await db.query(sql, id ? [...values, id] : values)).rows[0];
}

module.exports = { listSuppliers, saveSupplier };
