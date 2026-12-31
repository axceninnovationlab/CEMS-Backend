const fs = require('fs');
const path = require('path');
const { Pool, types } = require('pg');

types.setTypeParser(1082, (v) => v);          // DATE stays 'YYYY-MM-DD' (no timezone shift)
types.setTypeParser(1700, (v) => Number(v));  // NUMERIC -> number
types.setTypeParser(20, (v) => Number(v));    // BIGINT -> number

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DB_SSL === 'true' ? { rejectUnauthorized: false } : false,
  options: `-c TimeZone=${process.env.APP_TIMEZONE || 'Asia/Kuala_Lumpur'}`,
});

async function initializeDatabase() {
  await pool.query(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));
}

async function transaction(work) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await work(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  } finally {
    client.release();
  }
}

module.exports = { pool, initializeDatabase, transaction };
