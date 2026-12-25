import AdmZip from 'adm-zip';
import * as archiverPkg from 'archiver';
import fs from 'fs';
import { RowDataPacket } from 'mysql2/promise';
import path from 'path';
import { env } from '../config/env.ts';
import { resolveSafeRelativeStoragePath, STORAGE_CATEGORIES } from '../config/storage.ts';
import { getPool, query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { getIstDateString, getIstDateTimeString } from '../utils/helpers.ts';
import { HttpError } from '../validators/common.ts';
import { saveBufferToStorage } from './fileService.ts';

// Ordered parent-to-child for consistent backup and restore
const BACKUP_TABLES = [
  'users',
  'files',
  'business_settings',
  'departments',
  'customers',
  'suppliers',
  'products',
  'product_prices',
  'printer_profiles',
  'orders',
  'order_items',
  'quotations',
  'sales',
  'sale_items',
  'invoices',
  'payments',
  'expense_categories',
  'expenses',
  'inventory_items',
  'inventory_transactions',
  'purchases',
  'purchase_items',
  'quality_logs',
  'cashbook_entries',
  'followups',
  'audit_logs',
] as const;

export async function createFullBackup(actorId: number | null, ip: string | null) {
  const pool = getPool();
  const conn = await pool.getConnection();
  const tablesData: Record<string, unknown[]> = {};

  try {
    await conn.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    await conn.beginTransaction();

    for (const table of BACKUP_TABLES) {
      const [rows] = await conn.query<RowDataPacket[]>(`SELECT * FROM ${table}`);
      tablesData[table] = rows;
    }

    await conn.commit();
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }

  const timestamp = getIstDateTimeString().replace(/[: ]/g, '-');
  const filename = `printpix-backup-${timestamp}.zip`;

  const zipBuffer = await new Promise<Buffer>((resolve, reject) => {
    const archiverFn =
      (archiverPkg as unknown as { default?: (format: string, opts?: unknown) => archiverPkg.Archiver }).default ||
      (archiverPkg as unknown as (format: string, opts?: unknown) => archiverPkg.Archiver);
    const archive = archiverFn('zip', { zlib: { level: 9 } });
    const chunks: Buffer[] = [];
    archive.on('data', (chunk: Buffer) => chunks.push(chunk));
    archive.on('end', () => resolve(Buffer.concat(chunks)));
    archive.on('error', reject);

    const manifest = {
      app: 'PRINTPIX STUDIOS',
      version: '1.0.0',
      createdAtIst: getIstDateTimeString(),
      tables: BACKUP_TABLES,
      rowCounts: Object.fromEntries(
        BACKUP_TABLES.map((t) => [t, tablesData[t].length])
      ),
    };

    archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
    archive.append(JSON.stringify(tablesData, null, 2), { name: 'database.json' });

    // Bundle all non-backup storage files so DB + files are 100% consistent
    for (const category of STORAGE_CATEGORIES) {
      if (category === 'backups') continue;
      const dirPath = path.join(env.storageDir, category);
      if (fs.existsSync(dirPath)) {
        archive.directory(dirPath, `storage/${category}`);
      }
    }

    archive.finalize();
  });

  const saved = await saveBufferToStorage({
    buffer: zipBuffer,
    originalName: filename,
    mimeType: 'application/zip',
    category: 'backups',
    entityType: 'backup',
    description: `Full DB + Storage snapshot (${getIstDateString()})`,
    userId: actorId,
    ipAddress: ip,
  });

  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_BACKUP',
    entityType: 'files',
    entityId: saved.id,
    summary: `Created consistent backup archive ${filename}`,
    ipAddress: ip,
  });

  return saved;
}

export async function listBackups() {
  return query<RowDataPacket[]>(
    `SELECT f.*, u.full_name AS created_by_name
     FROM files f
     LEFT JOIN users u ON u.id = f.uploaded_by
     WHERE f.category = 'backups'
     ORDER BY f.created_at DESC
     LIMIT 100`
  );
}

export async function restoreFromBackupFile(
  fileIdOrBuffer: number | Buffer,
  actorId: number,
  ip: string | null
) {
  let zipBuffer: Buffer;
  if (typeof fileIdOrBuffer === 'number') {
    const rows = await query<RowDataPacket[]>(
      "SELECT * FROM files WHERE id = ? AND category = 'backups' LIMIT 1",
      [fileIdOrBuffer]
    );
    if (!rows[0]) throw new HttpError(404, 'Backup archive not found.');
    const absPath = resolveSafeRelativeStoragePath(String(rows[0].relative_path));
    if (!fs.existsSync(absPath)) throw new HttpError(404, 'Backup file missing from disk.');
    zipBuffer = await fs.promises.readFile(absPath);
  } else {
    zipBuffer = fileIdOrBuffer;
  }

  const zip = new AdmZip(zipBuffer);
  const dbEntry = zip.getEntry('database.json');
  const manifestEntry = zip.getEntry('manifest.json');
  if (!dbEntry || !manifestEntry) {
    throw new HttpError(400, 'Invalid backup archive: missing manifest.json or database.json.');
  }

  const manifest = JSON.parse(manifestEntry.getData().toString('utf8'));
  if (manifest?.app !== 'PRINTPIX STUDIOS') {
    throw new HttpError(400, 'Backup archive is not a valid PRINTPIX STUDIOS backup.');
  }
  const tablesData = JSON.parse(dbEntry.getData().toString('utf8')) as Record<string, Record<string, unknown>[]>;

  // Restore files to storage subdirectories safely
  for (const entry of zip.getEntries()) {
    if (entry.isDirectory) continue;
    if (!entry.entryName.startsWith('storage/')) continue;
    const rel = entry.entryName.slice('storage/'.length);
    const parts = rel.split('/');
    const cat = parts[0];
    if (!STORAGE_CATEGORIES.includes(cat as (typeof STORAGE_CATEGORIES)[number]) || cat === 'backups') continue;
    const targetPath = resolveSafeRelativeStoragePath(rel);
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, entry.getData());
  }

  // Restore database tables inside transaction
  await withTransaction(async (conn) => {
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    try {
      for (const table of [...BACKUP_TABLES].reverse()) {
        await conn.query(`DELETE FROM ${table}`);
      }

      for (const table of BACKUP_TABLES) {
        const rows = Array.isArray(tablesData[table]) ? tablesData[table] : [];
        if (rows.length === 0) continue;
        const cols = Object.keys(rows[0]).filter((c) => /^[a-zA-Z0-9_]+$/.test(c));
        if (cols.length === 0) continue;
        const colSql = cols.map((c) => `\`${c}\``).join(', ');
        const phSql = cols.map(() => '?').join(', ');

        for (const row of rows) {
          const vals = cols.map((c) => {
            const v = row[c];
            if (v !== null && typeof v === 'object' && !(v instanceof Date)) {
              return JSON.stringify(v);
            }
            if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) {
              const dt = new Date(v);
              if (!Number.isNaN(dt.getTime())) {
                const ist = new Intl.DateTimeFormat('en-CA', {
                  timeZone: 'Asia/Kolkata',
                  year: 'numeric',
                  month: '2-digit',
                  day: '2-digit',
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: false,
                }).formatToParts(dt);
                const part = (type: string) => ist.find((p) => p.type === type)?.value || '00';
                const hour = part('hour') === '24' ? '00' : part('hour');
                return `${part('year')}-${part('month')}-${part('day')} ${hour}:${part('minute')}:${part('second')}`;
              }
              return v.replace('T', ' ').slice(0, 19);
            }
            return v;
          });
          await conn.query(`INSERT INTO ${table} (${colSql}) VALUES (${phSql})`, vals);
        }
      }
    } finally {
      await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'RESTORE_BACKUP',
      entityType: 'system',
      summary: 'Restored database and file storage from backup archive',
      ipAddress: ip,
    });
  });
}

let schedulerStarted = false;

export function startDailyBackupScheduler(): void {
  if (schedulerStarted) return;
  schedulerStarted = true;

  setInterval(async () => {
    try {
      const settings = await query<RowDataPacket[]>(
        'SELECT auto_backup_enabled, auto_backup_hour FROM business_settings WHERE id = 1 LIMIT 1'
      );
      if (!settings[0] || !settings[0].auto_backup_enabled) return;

      const istHour = Number(
        new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', hour12: false }).format(new Date())
      );
      if (istHour < Number(settings[0].auto_backup_hour || 22)) return;

      const today = getIstDateString();
      const existingToday = await query<RowDataPacket[]>(
        "SELECT id FROM files WHERE category = 'backups' AND DATE(created_at) = ? LIMIT 1",
        [today]
      );
      if (existingToday.length === 0) {
        await createFullBackup(null, 'scheduler');
      }
    } catch {
      // Ignore scheduler tick errors when DB is not yet configured
    }
  }, 60 * 60 * 1000);
}
