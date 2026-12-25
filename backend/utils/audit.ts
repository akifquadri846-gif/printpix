import { PoolConnection } from 'mysql2/promise';
import { execute } from '../database/mysql.ts';

export interface AuditInput {
  userId?: number | null;
  action: string;
  entityType: string;
  entityId?: number | null;
  summary?: string;
  details?: unknown;
  ipAddress?: string | null;
}

export async function logAudit(
  conn: PoolConnection | null,
  input: AuditInput
): Promise<void> {
  const sql = `
    INSERT INTO audit_logs (user_id, action, entity_type, entity_id, summary, details_json, ip_address)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `;
  const params = [
    input.userId ?? null,
    input.action,
    input.entityType,
    input.entityId ?? null,
    input.summary ?? null,
    input.details !== undefined ? JSON.stringify(input.details) : null,
    input.ipAddress ?? null,
  ];
  if (conn) {
    await conn.execute(sql, params);
  } else {
    await execute(sql, params);
  }
}
