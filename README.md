# PRINTPIX STUDIOS — Complete Business Management, POS, Accounting & Inventory Software

Default Business Profile: **AKIF'S CREATIVE HUB** (*Printing • Publishing • Creative Solutions*)  
Currency: **INR (₹)** · Timezone: **Asia/Kolkata**

---

## 1. Architecture Overview

- **Frontend**: Pure HTML5, CSS3, Vanilla ES-Module JavaScript, Fetch API, and local Chart.js (`/vendor/chart.umd.js`). Zero React/Tailwind/Bootstrap runtime frameworks.
- **Backend**: Modular Node.js + Express.js REST API (`backend/config`, `backend/database`, `backend/middleware`, `backend/validators`, `backend/services`, `backend/controllers`, `backend/routes`, `backend/reports`, `backend/utils`).
- **Database**: Aiven MySQL 8 (`mysql2/promise`) with InnoDB tables, foreign keys, indexes, `DECIMAL(12,2)` currency columns, transactional accounting, and SQL migrations (`migrations/`).
- **Persistent File Storage**: Server-side non-public `storage/` folders (`uploads/`, `invoices/`, `receipts/`, `customer-files/`, `product-images/`, `backups/`) served strictly via authenticated routes (`/api/files/:id`).

---

## 2. Aiven MySQL Setup Guide

1. Log in to your **Aiven Console** and create (or open) a **MySQL** service.
2. Create a database named `printpix_studios` (or use your default database name).
3. Copy the connection parameters from Aiven's **Connection Information** panel and download the **CA Certificate** (`ca.pem`) if enforcing strict SSL verification.
4. Configure environment variables (in your server `.env` file or hosting Secrets panel):

```env
PORT=3000
TZ=Asia/Kolkata
DB_HOST=your-mysql-service.aivencloud.com
DB_PORT=25060
DB_USER=avnadmin
DB_PASSWORD=your-aiven-password
DB_NAME=printpix_studios
DB_SSL_CA=/path/to/ca.pem
DB_SSL_REJECT_UNAUTHORIZED=true
STORAGE_DIR=./storage
MAX_UPLOAD_MB=15
```

5. On server startup, `migrations/001_initial_schema.sql` and `migrations/002_seed_defaults.sql` run automatically and idempotently against Aiven MySQL.
6. Open the app in your browser: the **First-Run Owner Setup** screen creates your Owner account securely with `bcrypt` hashing.

---

## 3. Running & Building

```bash
# Install dependencies
npm install

# Run development server on port 3000
npm run dev

# Type-check and build production bundle (dist/server.mjs)
npm run build

# Start production server
npm start
```

---

## 4. Production Deployment (VPS / Persistent Disk)

1. Provision a Linux VPS (Ubuntu/Debian) or container host with a **persistent disk volume** mounted at `/var/www/printpix/storage` (so uploaded customer files, generated PDFs, and backups survive restarts and deployments).
2. Set `STORAGE_DIR=/var/www/printpix/storage` and your Aiven MySQL environment variables in your process manager (e.g., `systemd` or `pm2`).
3. Run `npm run build` and start with `npm start` behind Nginx / Caddy TLS reverse proxy forwarding `X-Forwarded-Proto: https` and `X-Forwarded-Host`.

---

## 5. Backup & Restoration

- **In-App Consistent Backups**: Owner users can create consistent snapshots under **Backups & Restore**, bundling a repeatable-read export of all 26 MySQL tables (`database.json`) plus all files inside `storage/` into a downloadable `.zip` archive in `storage/backups/`. Daily scheduled backups also run automatically at the configured IST hour.
- **Aiven Native MySQL Backups**: Aiven automatically maintains continuous binary log backups (PITR) and daily snapshots inside the Aiven Console. Keep `storage/` backed up on your VPS volume independently or via the in-app `.zip` archives.
- **Restore**: Upload a `.zip` archive or click **Restore** on a saved archive in **Backups & Restore** to restore both MySQL tables and local storage files atomically.
