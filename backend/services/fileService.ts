import fs from 'fs';
import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import path from 'path';
import { env } from '../config/env.ts';
import {
  resolveSafeRelativeStoragePath,
  resolveSafeStoragePath,
  STORAGE_CATEGORIES,
  StorageCategory,
} from '../config/storage.ts';
import { execute, query } from '../database/mysql.ts';
import { ALLOWED_EXTENSIONS } from '../middleware/upload.ts';
import { logAudit } from '../utils/audit.ts';
import { generateUid } from '../utils/helpers.ts';
import { HttpError } from '../validators/common.ts';

export interface SaveFileInput {
  buffer: Buffer;
  originalName: string;
  mimeType: string;
  category: StorageCategory;
  entityType?: string | null;
  entityId?: number | null;
  description?: string | null;
  userId?: number | null;
  ipAddress?: string | null;
  conn?: PoolConnection | null;
}

export interface StoredFileRecord {
  id: number;
  file_uid: string;
  category: StorageCategory;
  original_name: string;
  stored_name: string;
  relative_path: string;
  mime_type: string;
  extension: string;
  size_bytes: number;
  entity_type: string | null;
  entity_id: number | null;
  description: string | null;
}

export async function saveBufferToStorage(input: SaveFileInput): Promise<StoredFileRecord> {
  if (!STORAGE_CATEGORIES.includes(input.category)) {
    throw new HttpError(400, 'Invalid storage category.');
  }

  const ext = path.extname(input.originalName || '').toLowerCase() || '.bin';
  if (input.category !== 'backups' && !ALLOWED_EXTENSIONS.has(ext)) {
    throw new HttpError(400, `Unsupported file extension "${ext}".`);
  }

  // Enforce configured max upload limit from DB if available
  const settingsRows = input.conn
    ? (await input.conn.query<RowDataPacket[]>('SELECT max_upload_mb FROM business_settings WHERE id = 1 LIMIT 1'))[0]
    : await query<RowDataPacket[]>('SELECT max_upload_mb FROM business_settings WHERE id = 1 LIMIT 1');

  const maxMb = Number(settingsRows[0]?.max_upload_mb || env.maxUploadMb || 15);
  if (input.category !== 'backups' && input.buffer.length > maxMb * 1024 * 1024) {
    throw new HttpError(413, `File exceeds the configured maximum upload size of ${maxMb} MB.`);
  }

  const fileUid = generateUid();
  const storedName = `${fileUid}${ext}`;
  const relativePath = `${input.category}/${storedName}`;
  const absPath = resolveSafeStoragePath(input.category, storedName);

  await fs.promises.writeFile(absPath, input.buffer);

  const safeOrigName = path.basename(input.originalName).slice(0, 250) || storedName;

  const insertSql = `
    INSERT INTO files (
      file_uid, category, original_name, stored_name, relative_path,
      mime_type, extension, size_bytes, entity_type, entity_id, description, uploaded_by
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `;
  const params = [
    fileUid,
    input.category,
    safeOrigName,
    storedName,
    relativePath,
    input.mimeType || 'application/octet-stream',
    ext.replace(/^\./, ''),
    input.buffer.length,
    input.entityType ?? null,
    input.entityId ?? null,
    input.description ?? null,
    input.userId ?? null,
  ];

  let insertId: number;
  if (input.conn) {
    const [res] = await input.conn.execute<ResultSetHeader>(insertSql, params);
    insertId = res.insertId;
  } else {
    const res = await execute(insertSql, params);
    insertId = res.insertId;
  }

  await logAudit(input.conn ?? null, {
    userId: input.userId ?? null,
    action: 'FILE_UPLOAD',
    entityType: 'files',
    entityId: insertId,
    summary: `Stored ${safeOrigName} in ${input.category}`,
    ipAddress: input.ipAddress ?? null,
  });

  return {
    id: insertId,
    file_uid: fileUid,
    category: input.category,
    original_name: safeOrigName,
    stored_name: storedName,
    relative_path: relativePath,
    mime_type: input.mimeType,
    extension: ext.replace(/^\./, ''),
    size_bytes: input.buffer.length,
    entity_type: input.entityType ?? null,
    entity_id: input.entityId ?? null,
    description: input.description ?? null,
  };
}

export async function listFiles(filters: {
  category?: string;
  entityType?: string;
  entityId?: number;
  search?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.category && STORAGE_CATEGORIES.includes(filters.category as StorageCategory)) {
    where.push('f.category = ?');
    params.push(filters.category);
  }
  if (filters.entityType) {
    where.push('f.entity_type = ?');
    params.push(filters.entityType);
  }
  if (filters.entityId) {
    where.push('f.entity_id = ?');
    params.push(filters.entityId);
  }
  if (filters.search) {
    where.push('(f.original_name LIKE ? OR f.description LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT f.*, u.full_name AS uploaded_by_name
     FROM files f
     LEFT JOIN users u ON u.id = f.uploaded_by
     ${whereClause}
     ORDER BY f.created_at DESC
     LIMIT 300`,
    params
  );
}

export async function getFileWithPath(idOrUid: string) {
  const isNumeric = /^\d+$/.test(idOrUid);
  const rows = await query<RowDataPacket[]>(
    isNumeric
      ? 'SELECT * FROM files WHERE id = ? LIMIT 1'
      : 'SELECT * FROM files WHERE file_uid = ? LIMIT 1',
    [isNumeric ? Number(idOrUid) : idOrUid]
  );
  const file = rows[0];
  if (!file) {
    throw new HttpError(404, 'File not found.');
  }
  const absPath = resolveSafeRelativeStoragePath(String(file.relative_path));
  if (!fs.existsSync(absPath)) {
    throw new HttpError(404, 'File record exists, but the file is missing from local storage.');
  }
  return { file, absPath };
}

export async function deleteFileById(id: number, actorId: number, ipAddress: string | null) {
  const rows = await query<RowDataPacket[]>('SELECT * FROM files WHERE id = ? LIMIT 1', [id]);
  const file = rows[0];
  if (!file) throw new HttpError(404, 'File not found.');

  const absPath = resolveSafeRelativeStoragePath(String(file.relative_path));
  if (fs.existsSync(absPath)) {
    await fs.promises.unlink(absPath);
  }

  await execute('DELETE FROM files WHERE id = ?', [id]);
  await logAudit(null, {
    userId: actorId,
    action: 'FILE_DELETE',
    entityType: 'files',
    entityId: id,
    summary: `Deleted file ${file.original_name} (${file.category})`,
    ipAddress,
  });
}
