import fs from 'fs';
import mysql, { Pool, PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import path from 'path';
import { env, isDbConfigured } from '../config/env.ts';

let pool: Pool | null = null;
let lastDbError: string | null = null;
let migrationsApplied = false;
let migrationInFlight: Promise<void> | null = null;

function normalizePemCertificate(raw: string): string {
  const cleaned = raw.trim().replace(/^["']|["']$/g, '').replace(/\\n/g, '\n');
  if (!cleaned.includes('BEGIN CERTIFICATE')) {
    return cleaned;
  }
  const match = cleaned.match(/-----BEGIN CERTIFICATE-----([\s\S]*?)-----END CERTIFICATE-----/);
  if (!match) return cleaned;
  const body = match[1].replace(/\s+/g, '');
  const wrapped = body.match(/.{1,64}/g)?.join('\n') || body;
  return `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----\n`;
}

function resolveCaCertificate(): string | null {
  if (!env.db.sslCa) return null;
  const raw = env.db.sslCa.trim().replace(/^["']|["']$/g, '');
  if (!raw) return null;
  if (raw.includes('BEGIN CERTIFICATE')) {
    return normalizePemCertificate(raw);
  }
  const filePath = path.resolve(process.cwd(), raw);
  if (fs.existsSync(filePath)) {
    return normalizePemCertificate(fs.readFileSync(filePath, 'utf8'));
  }
  return null;
}

function buildSslConfig(): Record<string, unknown> | undefined {
  if (!env.db.host) return undefined;
  const isLocal = env.db.host === 'localhost' || env.db.host === '127.0.0.1';
  const caCert = resolveCaCertificate();
  if (isLocal && !caCert) return undefined;

  if (caCert) {
    return {
      ca: caCert,
      rejectUnauthorized: env.db.sslRejectUnauthorized,
    };
  }

  return {
    rejectUnauthorized: false,
  };
}

function isUnknownDatabaseError(err: unknown): boolean {
  const anyErr = err as { code?: string; errno?: number; message?: string };
  return (
    anyErr?.code === 'ER_BAD_DB_ERROR' ||
    anyErr?.errno === 1049 ||
    String(anyErr?.message || '').toLowerCase().includes('unknown database')
  );
}

async function ensureDatabaseExists(): Promise<void> {
  if (!isDbConfigured()) return;
  const safeDbName = env.db.database.replace(/`/g, '');
  if (!safeDbName) {
    throw new Error('DB_NAME must not be empty.');
  }
  const conn = await mysql.createConnection({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    ssl: buildSslConfig(),
  });
  try {
    await conn.query(
      `CREATE DATABASE IF NOT EXISTS \`${safeDbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`
    );
  } finally {
    await conn.end().catch(() => {});
  }
}

export function getPool(): Pool {
  if (!isDbConfigured()) {
    throw new Error('Aiven MySQL environment variables (DB_HOST, DB_USER, DB_PASSWORD, DB_NAME) are not configured.');
  }
  if (!pool) {
    pool = mysql.createPool({
      host: env.db.host,
      port: env.db.port,
      user: env.db.user,
      password: env.db.password,
      database: env.db.database,
      ssl: buildSslConfig(),
      waitForConnections: true,
      connectionLimit: 10,
      queueLimit: 0,
      decimalNumbers: true,
      dateStrings: true,
      timezone: '+05:30',
      multipleStatements: false,
      enableKeepAlive: true,
    });
  }
  return pool;
}

export async function resetPool(): Promise<void> {
  if (pool) {
    await pool.end().catch(() => {});
    pool = null;
  }
  migrationsApplied = false;
  migrationInFlight = null;
}

export async function testDatabaseConnection(): Promise<{
  configured: boolean;
  connected: boolean;
  migrationsReady: boolean;
  error: string | null;
  database: string;
  hostConfigured: boolean;
}> {
  if (!isDbConfigured()) {
    return {
      configured: false,
      connected: false,
      migrationsReady: false,
      error: 'Aiven MySQL environment variables are not set yet.',
      database: env.db.database,
      hostConfigured: false,
    };
  }
  try {
    let p = getPool();
    try {
      await p.query('SELECT 1 AS ok');
    } catch (firstErr) {
      if (isUnknownDatabaseError(firstErr)) {
        await ensureDatabaseExists();
        await resetPool();
        p = getPool();
        await p.query('SELECT 1 AS ok');
      } else {
        throw firstErr;
      }
    }
    lastDbError = null;
    if (!migrationsApplied) {
      await runMigrations();
    }
    return {
      configured: true,
      connected: true,
      migrationsReady: migrationsApplied,
      error: null,
      database: env.db.database,
      hostConfigured: true,
    };
  } catch (err) {
    lastDbError = err instanceof Error ? err.message : 'Unable to connect to MySQL';
    return {
      configured: true,
      connected: false,
      migrationsReady: false,
      error: lastDbError,
      database: env.db.database,
      hostConfigured: true,
    };
  }
}

function splitSqlStatements(sql: string): string[] {
  const statements: string[] = [];
  let current = '';
  let inSingleQuote = false;
  let inDoubleQuote = false;
  let inLineComment = false;

  for (let i = 0; i < sql.length; i++) {
    const ch = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
      }
      continue;
    }

    if (!inSingleQuote && !inDoubleQuote && ch === '-' && next === '-') {
      inLineComment = true;
      i++;
      continue;
    }

    if (ch === "'" && !inDoubleQuote) {
      if (inSingleQuote && next === "'") {
        current += "''";
        i++;
        continue;
      }
      if (sql[i - 1] !== '\\') {
        inSingleQuote = !inSingleQuote;
      }
    } else if (ch === '"' && !inSingleQuote && sql[i - 1] !== '\\') {
      inDoubleQuote = !inDoubleQuote;
    }

    if (ch === ';' && !inSingleQuote && !inDoubleQuote) {
      const trimmed = current.trim();
      if (trimmed) statements.push(trimmed);
      current = '';
    } else {
      current += ch;
    }
  }

  const tail = current.trim();
  if (tail) statements.push(tail);
  return statements;
}

export async function runMigrations(): Promise<void> {
  if (!isDbConfigured() || migrationsApplied) return;
  if (migrationInFlight) {
    return migrationInFlight;
  }

  migrationInFlight = (async () => {
    const migrationsDir = path.resolve(process.cwd(), 'migrations');
    if (!fs.existsSync(migrationsDir)) return;

    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();

    let p = getPool();
    let conn: PoolConnection;
    try {
      conn = await p.getConnection();
    } catch (firstErr) {
      if (isUnknownDatabaseError(firstErr)) {
        await ensureDatabaseExists();
        if (pool) {
          await pool.end().catch(() => {});
          pool = null;
        }
        p = getPool();
        conn = await p.getConnection();
      } else {
        throw firstErr;
      }
    }

    try {
      await conn.query(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          id INT UNSIGNED NOT NULL AUTO_INCREMENT,
          filename VARCHAR(255) NOT NULL,
          applied_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
          PRIMARY KEY (id),
          UNIQUE KEY uq_schema_migrations_filename (filename)
        ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
      `);

      const [appliedRows] = await conn.query<RowDataPacket[]>('SELECT filename FROM schema_migrations');
      const applied = new Set(appliedRows.map((r) => String(r.filename)));

      for (const file of files) {
        if (applied.has(file)) continue;
        const fullSql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
        const statements = splitSqlStatements(fullSql);
        for (const stmt of statements) {
          await conn.query(stmt);
        }
        await conn.query('INSERT INTO schema_migrations (filename) VALUES (?)', [file]);
      }

      migrationsApplied = true;
      lastDbError = null;
    } finally {
      conn.release();
    }
  })();

  try {
    await migrationInFlight;
  } finally {
    migrationInFlight = null;
  }
}

export async function query<T extends RowDataPacket[] = RowDataPacket[]>(
  sql: string,
  params: unknown[] = []
): Promise<T> {
  const p = getPool();
  const [rows] = await p.query<T>(sql, params as never[]);
  return rows;
}

export async function execute(sql: string, params: unknown[] = []): Promise<ResultSetHeader> {
  const p = getPool();
  const [result] = await p.execute<ResultSetHeader>(sql, params as never[]);
  return result;
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const p = getPool();
  const conn = await p.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback().catch(() => {});
    throw err;
  } finally {
    conn.release();
  }
}
