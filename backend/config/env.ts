import crypto from 'crypto';
import dotenv from 'dotenv';
import path from 'path';

dotenv.config();

process.env.TZ = process.env.TZ || 'Asia/Kolkata';

const fallbackJwtSecret = crypto.randomBytes(32).toString('hex');

const sslCa = (process.env.DB_SSL_CA || '').trim();
const sslRejectUnauthorized =
  process.env.DB_SSL_REJECT_UNAUTHORIZED === 'false'
    ? false
    : Boolean(sslCa);

export const env = {
  port: Number(process.env.PORT || 3000),
  nodeEnv: process.env.NODE_ENV || 'development',
  appUrl: process.env.APP_URL || 'http://localhost:3000',
  tz: process.env.TZ || 'Asia/Kolkata',
  jwtSecret: process.env.JWT_SECRET && process.env.JWT_SECRET.trim().length >= 16
    ? process.env.JWT_SECRET.trim()
    : fallbackJwtSecret,
  db: {
    host: (process.env.DB_HOST || '').trim(),
    port: Number(process.env.DB_PORT || 3306),
    user: (process.env.DB_USER || '').trim(),
    password: process.env.DB_PASSWORD || '',
    database: (process.env.DB_NAME || 'printpix_studios').trim(),
    sslCa,
    sslRejectUnauthorized,
  },
  storageDir: path.resolve(process.cwd(), process.env.STORAGE_DIR || './storage'),
  maxUploadMb: Number(process.env.MAX_UPLOAD_MB || 15),
};

export function isDbConfigured(): boolean {
  return Boolean(env.db.host && env.db.user && env.db.database);
}
