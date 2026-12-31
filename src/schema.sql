-- 1. users
CREATE TABLE IF NOT EXISTS users (
  id BIGSERIAL PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS name TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT NOT NULL DEFAULT 'staff' CHECK (role IN ('admin','staff'));
UPDATE users SET role='admin'
 WHERE id=(SELECT MIN(id) FROM users) AND NOT EXISTS (SELECT 1 FROM users WHERE role='admin');

-- One-time password reset tokens (only a hash of the emailed token is stored)
CREATE TABLE IF NOT EXISTS password_reset_tokens (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TIMESTAMPTZ NOT NULL,
  used_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS password_reset_user_idx ON password_reset_tokens (user_id, created_at DESC);

-- 2. files (certificates, MSA reports, quotations)
CREATE TABLE IF NOT EXISTS files (
  id BIGSERIAL PRIMARY KEY,
  original_name TEXT NOT NULL,
  stored_name TEXT NOT NULL UNIQUE,
  mime_type TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by BIGINT REFERENCES users(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 3. suppliers (equipment suppliers and calibration labs)
CREATE TABLE IF NOT EXISTS suppliers (
  id BIGSERIAL PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('Equipment supplier','Calibration lab')),
  contact_person TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  standard TEXT NOT NULL DEFAULT 'None',
  accreditation_no TEXT,
  accreditation_expiry DATE,
  scope TEXT NOT NULL DEFAULT '',
  file_id BIGINT REFERENCES files(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS suppliers_name_uq ON suppliers (LOWER(name));

-- 4. instruments
CREATE TABLE IF NOT EXISTS instruments (
  id BIGSERIAL PRIMARY KEY,
  tag TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  model TEXT NOT NULL DEFAULT '',
  serial_no TEXT NOT NULL DEFAULT '',
  location TEXT NOT NULL DEFAULT '',
  owner_name TEXT NOT NULL DEFAULT '',
  owner_email TEXT NOT NULL DEFAULT '',
  owner_phone TEXT NOT NULL DEFAULT '',
  interval_months INTEGER NOT NULL CHECK (interval_months > 0),
  msa_interval_months INTEGER CHECK (msa_interval_months > 0),
  supplier_id BIGINT REFERENCES suppliers(id),
  purchase_price NUMERIC(12,2) NOT NULL DEFAULT 0,
  calibration_cost NUMERIC(12,2) NOT NULL DEFAULT 0,
  obsolete_on DATE,
  obsolete_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 5. calibrations
CREATE TABLE IF NOT EXISTS calibrations (
  id BIGSERIAL PRIMARY KEY,
  instrument_id BIGINT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  cal_date DATE NOT NULL,
  lab_id BIGINT REFERENCES suppliers(id),
  lab_name TEXT NOT NULL DEFAULT '',
  certificate_no TEXT NOT NULL,
  result TEXT NOT NULL CHECK (result IN ('Pass','Adjusted','Fail')),
  file_id BIGINT REFERENCES files(id),
  entered_by BIGINT REFERENCES users(id),
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS calibrations_inst_idx ON calibrations (instrument_id, cal_date DESC);
CREATE INDEX IF NOT EXISTS calibrations_date_idx ON calibrations (cal_date DESC, id DESC);

-- 6. msa_studies
CREATE TABLE IF NOT EXISTS msa_studies (
  id BIGSERIAL PRIMARY KEY,
  instrument_id BIGINT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  study_date DATE NOT NULL,
  grr NUMERIC(5,1) CHECK (grr BETWEEN 0 AND 100),
  result TEXT NOT NULL,
  file_id BIGINT REFERENCES files(id),
  entered_by BIGINT REFERENCES users(id),
  entered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS msa_inst_idx ON msa_studies (instrument_id, study_date DESC);

-- 7. repairs
CREATE TABLE IF NOT EXISTS repairs (
  id BIGSERIAL PRIMARY KEY,
  instrument_id BIGINT NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  supplier_id BIGINT REFERENCES suppliers(id),
  reported_on DATE NOT NULL DEFAULT CURRENT_DATE,
  reason TEXT NOT NULL,
  appointment_on DATE,
  expected_on DATE,
  status TEXT NOT NULL DEFAULT 'Reported'
    CHECK (status IN ('Reported','Scheduled','In repair','Extended','Restored')),
  note TEXT NOT NULL DEFAULT '',
  closed_on DATE
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_repair ON repairs (instrument_id) WHERE status <> 'Restored';

-- 8. reminders (sent history)
CREATE TABLE IF NOT EXISTS reminders (
  id BIGSERIAL PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('Calibration','MSA','Accreditation')),
  ref TEXT NOT NULL,
  recipient_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  channels TEXT[] NOT NULL,
  cc TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  file_id BIGINT REFERENCES files(id),
  delivery JSONB NOT NULL DEFAULT '{}',
  sent_by BIGINT REFERENCES users(id),
  sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 9. settings (one row)
CREATE TABLE IF NOT EXISTS settings (
  id INTEGER PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  alert_days INTEGER NOT NULL DEFAULT 30 CHECK (alert_days IN (7,14,30,60)),
  cc_email TEXT NOT NULL DEFAULT ''
);
INSERT INTO settings (id) VALUES (1) ON CONFLICT DO NOTHING;

-- View: due dates and statuses are calculated here, never stored
DROP VIEW IF EXISTS v_instruments;
CREATE VIEW v_instruments AS
WITH x AS (
  SELECT i.*, s.name AS supplier_name, c.cal_date AS last_cal, c.certificate_no AS last_cert, c.lab_name AS last_lab,
    (c.cal_date + make_interval(months => i.interval_months))::date AS due_date,
    (m.study_date + make_interval(months => i.msa_interval_months))::date AS msa_due,
    EXISTS (SELECT 1 FROM repairs r WHERE r.instrument_id=i.id AND r.status<>'Restored') AS under_repair,
    (SELECT alert_days FROM settings) AS alert_days
  FROM instruments i
  LEFT JOIN suppliers s ON s.id=i.supplier_id
  LEFT JOIN LATERAL (SELECT * FROM calibrations WHERE instrument_id=i.id ORDER BY cal_date DESC, id DESC LIMIT 1) c ON TRUE
  LEFT JOIN LATERAL (SELECT * FROM msa_studies WHERE instrument_id=i.id ORDER BY study_date DESC, id DESC LIMIT 1) m ON TRUE
)
SELECT x.*,
  due_date - CURRENT_DATE AS days_left,
  msa_due - CURRENT_DATE AS msa_days_left,
  CASE WHEN due_date < CURRENT_DATE THEN 'over' WHEN due_date - CURRENT_DATE <= alert_days THEN 'soon' ELSE 'valid' END AS cal_status,
  CASE WHEN msa_due IS NULL THEN NULL WHEN msa_due < CURRENT_DATE THEN 'over'
       WHEN msa_due - CURRENT_DATE <= alert_days THEN 'soon' ELSE 'valid' END AS msa_status
FROM x;
