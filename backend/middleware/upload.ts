import multer from 'multer';
import path from 'path';
import { env } from '../config/env.ts';
import { HttpError } from '../validators/common.ts';

export const ALLOWED_EXTENSIONS = new Set([
  '.pdf',
  '.jpg',
  '.jpeg',
  '.png',
  '.webp',
  '.csv',
  '.txt',
  '.doc',
  '.docx',
  '.xls',
  '.xlsx',
]);

export const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'text/csv',
  'text/plain',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', // fallback when browser sends generic mime for valid extension
]);

export const uploadMiddleware = multer({
  storage: multer.memoryStorage(),
  limits: {
    fileSize: Math.max(1, env.maxUploadMb) * 1024 * 1024,
  },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const mime = (file.mimetype || '').toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext)) {
      return cb(new HttpError(400, `Unsupported file extension "${ext}". Allowed: PDF, JPG, JPEG, PNG, WEBP, CSV, TXT, DOC, DOCX, XLS, XLSX.`));
    }
    if (mime && !ALLOWED_MIME_TYPES.has(mime)) {
      return cb(new HttpError(400, `Unsupported file MIME type "${mime}".`));
    }
    cb(null, true);
  },
});
