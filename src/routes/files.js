const router = require('express').Router();
const crypto = require('crypto');
const path = require('path');
const multer = require('multer');
const { pool } = require('../db');
const { staffOnly } = require('../auth');
const { fail, asyncHandler } = require('../utils');
const { UPLOAD_DIR } = require('../services/files');

const EXT = { 'application/pdf': '.pdf', 'image/png': '.png', 'image/jpeg': '.jpg' };
const upload = multer({
  storage: multer.diskStorage({ destination: UPLOAD_DIR,
    filename: (req, file, cb) => cb(null, crypto.randomUUID() + EXT[file.mimetype]) }),
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => (EXT[file.mimetype] ? cb(null, true) : cb(fail('Only PDF, PNG or JPG files.'))),
});

router.post('/', staffOnly, upload.single('file'), asyncHandler(async (req, res) => {
  const f = req.file;
  if (!f) throw fail('Send the file in the "file" field.');
  const { rows } = await pool.query(
    `INSERT INTO files (original_name,stored_name,mime_type,size_bytes,uploaded_by) VALUES ($1,$2,$3,$4,$5)
     RETURNING id, original_name AS name, size_bytes AS size`, [f.originalname, f.filename, f.mimetype, f.size, req.user.id]);
  res.status(201).json(rows[0]);
}));

router.get('/:id', asyncHandler(async (req, res) => {
  const f = (await pool.query('SELECT * FROM files WHERE id=$1', [req.params.id])).rows[0];
  if (!f) throw fail('File not found.', 404);
  res.download(path.join(UPLOAD_DIR, f.stored_name), f.original_name);
}));

module.exports = router;
