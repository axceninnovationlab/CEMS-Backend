const path = require('path');
const fs = require('fs');

const isVercelRuntime = process.env.VERCEL === '1';
const defaultUploadDir = isVercelRuntime
  ? path.join('/tmp', 'cems-uploads')
  : path.join(__dirname, '..', '..', 'uploads');
const UPLOAD_DIR = process.env.UPLOAD_DIR || defaultUploadDir;
fs.mkdirSync(UPLOAD_DIR, { recursive: true });

module.exports = { UPLOAD_DIR };