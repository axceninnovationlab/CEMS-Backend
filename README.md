# CEMS Backend API

Express and PostgreSQL API for Calibration Equipment Management System (CEMS). It provides authentication, staff accounts, instruments, calibration and MSA history, repairs, suppliers, alerts, reminders, file uploads, imports, and dashboard data.

## Requirements

- Node.js 18 or newer
- PostgreSQL

## Local setup

1. Create a PostgreSQL database, for example `cems_db`.
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and a private `JWT_SECRET` with at least 32 characters. Configure SMTP or WhatsApp values only if you want live reminders or password reset emails.
3. Install and start the API:

   ```powershell
   npm install
   npm start
   ```

The API listens on port `3000` by default. On startup it creates or updates the required tables and views. Check the API and database with `GET http://localhost:3000/api/health`.

The frontend runs at `http://localhost:5173` and uses the Vite proxy to call this API at `/api` by default.

## Accounts

The first account registered becomes the admin. Admins can create staff accounts from the frontend. Passwords are stored as bcrypt hashes, and authenticated API requests use JWT bearer tokens.

## Password reset email

Set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, and `MAIL_FROM`, plus `FRONTEND_URL` for the deployed frontend. In Vercel, add these as backend project environment variables for Production and Preview, then redeploy. For Gmail, use a Google app password rather than the account password. Reset links expire after 30 minutes and can only be used once.

The backend schema includes `password_reset_tokens`. Local startup creates it automatically. For an already-running hosted database, apply the updated `src/schema.sql` in the Neon SQL Editor before using password reset.

## API areas

- `/api/auth` — register, sign in, and current user
- `/api/users` — admin staff account management
- `/api/instruments` — instrument records, calibration history, and MSA studies
- `/api/calibrations` — calibration history search
- `/api/repairs` — repair reporting and status updates
- `/api/suppliers` — suppliers and calibration labs
- `/api/alerts`, `/api/dashboard`, `/api/settings` — alerts, dashboard totals, and settings
- `/api/reminders` — reminder history and email/WhatsApp delivery
- `/api/files` — certificate and report file storage
- `/api/import` — CSV/XLSX imports and templates

Keep `.env` private. Uploaded files are stored locally under `uploads/`; that runtime data is excluded from Git.
