require('dotenv').config();

const app = require('./app');
const { initializeDatabase, pool } = require('./db');
const { startReminderJob } = require('./services/jobs');

const port = Number(process.env.PORT) || 3000;

async function start() {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is missing. Copy .env.example to .env and configure it.');
  if ((process.env.JWT_SECRET || '').length < 32) throw new Error('JWT_SECRET must be at least 32 characters.');
  await initializeDatabase();
  startReminderJob();
  const server = app.listen(port, () => console.log(`API listening on http://localhost:${port}`));
  server.on('error', async (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Stop the existing CEMS API process before starting another one.`);
    } else {
      console.error(`API failed to listen: ${error.message}`);
    }
    await pool.end();
    process.exit(1);
  });
}

start().catch(async (error) => {
  console.error('Server startup failed:', error.message);
  await pool.end();
  process.exit(1);
});
