import { PoolConnection, ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { execute, query } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { generateShortCode, getIstDateString, round2 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireDateString,
  requireEnum,
  requireString,
} from '../validators/common.ts';

export const CUSTOMER_CATEGORIES = [
  'Individual',
  'Student',
  'Stationery shop',
  'Tuition centre',
  'School',
  'Restaurant',
  'Office',
  'Business',
  'Wholesale',
] as const;

export const COMM_PREFS = ['WhatsApp', 'Phone', 'Email', 'In-Person'] as const;
export const FOLLOWUP_STATUSES = ['Pending', 'Completed', 'Cancelled'] as const;

export async function recalculateCustomerTotals(conn: PoolConnection, customerId: number): Promise<void> {
  const [saleAgg] = await conn.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_amount), 0) AS billed, MAX(DATE(sale_date)) AS last_dt
     FROM sales WHERE customer_id = ?`,
    [customerId]
  );
  const [orderAgg] = await conn.query<RowDataPacket[]>(
    `SELECT COUNT(*) AS cnt, COALESCE(SUM(total_quotation), 0) AS billed, MAX(order_date) AS last_dt
     FROM orders WHERE customer_id = ? AND status <> 'Cancelled'`,
    [customerId]
  );
  const [payAgg] = await conn.query<RowDataPacket[]>(
    `SELECT COALESCE(SUM(amount), 0) AS paid FROM payments WHERE customer_id = ?`,
    [customerId]
  );

  const totalOrders = Number(saleAgg[0]?.cnt || 0) + Number(orderAgg[0]?.cnt || 0);
  const totalPurchases = round2(Number(saleAgg[0]?.billed || 0) + Number(orderAgg[0]?.billed || 0));
  const amountPaid = round2(Number(payAgg[0]?.paid || 0));
  const pendingBalance = round2(Math.max(0, totalPurchases - amountPaid));

  const d1 = saleAgg[0]?.last_dt ? String(saleAgg[0].last_dt).slice(0, 10) : null;
  const d2 = orderAgg[0]?.last_dt ? String(orderAgg[0].last_dt).slice(0, 10) : null;
  const lastOrderDate = d1 && d2 ? (d1 > d2 ? d1 : d2) : d1 || d2 || null;

  await conn.execute(
    `UPDATE customers
     SET total_orders = ?, total_purchases = ?, amount_paid = ?, pending_balance = ?, last_order_date = ?
     WHERE id = ?`,
    [totalOrders, totalPurchases, amountPaid, pendingBalance, lastOrderDate, customerId]
  );
}

export async function listCustomers(filters: {
  search?: string;
  category?: string;
  segment?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.search) {
    where.push('(c.name LIKE ? OR c.phone LIKE ? OR c.customer_code LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.category && CUSTOMER_CATEGORIES.includes(filters.category as (typeof CUSTOMER_CATEGORIES)[number])) {
    where.push('c.category = ?');
    params.push(filters.category);
  }
  if (filters.segment === 'repeat') {
    where.push('c.total_orders >= 2');
  } else if (filters.segment === 'inactive') {
    where.push('(c.last_order_date IS NULL OR c.last_order_date < DATE_SUB(CURDATE(), INTERVAL 60 DAY))');
  } else if (filters.segment === 'pending') {
    where.push('c.pending_balance > 0');
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT c.*,
       (CASE WHEN c.total_orders >= 2 THEN 1 ELSE 0 END) AS is_repeat,
       (CASE WHEN c.last_order_date IS NULL OR c.last_order_date < DATE_SUB(CURDATE(), INTERVAL 60 DAY) THEN 1 ELSE 0 END) AS is_inactive
     FROM customers c
     ${whereSql}
     ORDER BY c.updated_at DESC, c.id DESC
     LIMIT 500`,
    params
  );
}

export async function getCustomerById(id: number) {
  const rows = await query<RowDataPacket[]>('SELECT * FROM customers WHERE id = ? LIMIT 1', [id]);
  if (!rows[0]) throw new HttpError(404, 'Customer not found.');

  const sales = await query<RowDataPacket[]>(
    'SELECT id, sale_number, sale_date, total_amount, payment_received, balance_amount, payment_status, payment_mode FROM sales WHERE customer_id = ? ORDER BY sale_date DESC',
    [id]
  );
  const orders = await query<RowDataPacket[]>(
    `SELECT o.id, o.order_number, o.order_date, o.status, o.total_quotation, o.amount_received, o.balance_amount, o.payment_status, d.name AS department_name
     FROM orders o
     LEFT JOIN departments d ON d.id = o.department_id
     WHERE o.customer_id = ?
     ORDER BY o.order_date DESC, o.id DESC`,
    [id]
  );
  const payments = await query<RowDataPacket[]>(
    'SELECT * FROM payments WHERE customer_id = ? ORDER BY payment_date DESC',
    [id]
  );
  const followups = await query<RowDataPacket[]>(
    'SELECT * FROM followups WHERE customer_id = ? ORDER BY reminder_date ASC',
    [id]
  );

  return { customer: rows[0], sales, orders, payments, followups };
}

export async function createCustomer(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Customer Name', 150);
  const phone = requireString(body.phone, 'Phone Number', 30);
  const email = optionalString(body.email, 160);
  const address = optionalString(body.address, 1000);
  const category = requireEnum(body.category, CUSTOMER_CATEGORIES, 'Customer Category', 'Individual');
  const commPref = requireEnum(body.communication_pref, COMM_PREFS, 'Communication Preference', 'WhatsApp');
  const regDate = requireDateString(body.registration_date, 'Registration Date', getIstDateString());
  const notes = optionalString(body.notes, 2000);
  const code = generateShortCode('CUS');

  const res = await execute(
    `INSERT INTO customers (customer_code, name, phone, email, address, category, communication_pref, registration_date, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [code, name, phone, email, address, category, commPref, regDate, notes]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_CUSTOMER',
    entityType: 'customers',
    entityId: res.insertId,
    summary: `Added customer ${name} (${phone})`,
    ipAddress: ip,
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM customers WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function updateCustomer(
  id: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  const existing = await query<RowDataPacket[]>('SELECT id FROM customers WHERE id = ? LIMIT 1', [id]);
  if (!existing[0]) throw new HttpError(404, 'Customer not found.');

  const name = body.name !== undefined ? requireString(body.name, 'Customer Name', 150) : undefined;
  const phone = body.phone !== undefined ? requireString(body.phone, 'Phone Number', 30) : undefined;
  const email = body.email !== undefined ? optionalString(body.email, 160) : undefined;
  const address = body.address !== undefined ? optionalString(body.address, 1000) : undefined;
  const category = body.category !== undefined ? requireEnum(body.category, CUSTOMER_CATEGORIES, 'Customer Category') : undefined;
  const commPref = body.communication_pref !== undefined ? requireEnum(body.communication_pref, COMM_PREFS, 'Communication Preference') : undefined;
  const notes = body.notes !== undefined ? optionalString(body.notes, 2000) : undefined;

  await execute(
    `UPDATE customers SET
      name = COALESCE(?, name),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      address = COALESCE(?, address),
      category = COALESCE(?, category),
      communication_pref = COALESCE(?, communication_pref),
      notes = COALESCE(?, notes)
     WHERE id = ?`,
    [name ?? null, phone ?? null, email ?? null, address ?? null, category ?? null, commPref ?? null, notes ?? null, id]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'UPDATE_CUSTOMER',
    entityType: 'customers',
    entityId: id,
    summary: `Updated customer #${id}`,
    ipAddress: ip,
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM customers WHERE id = ? LIMIT 1', [id]);
  return rows[0];
}

export async function listFollowups(status?: string) {
  const where = status && FOLLOWUP_STATUSES.includes(status as (typeof FOLLOWUP_STATUSES)[number])
    ? 'WHERE f.status = ?'
    : '';
  const params = where ? [status] : [];
  return query<RowDataPacket[]>(
    `SELECT f.*, c.name AS customer_name, c.phone AS customer_phone, o.order_number
     FROM followups f
     JOIN customers c ON c.id = f.customer_id
     LEFT JOIN orders o ON o.id = f.order_id
     ${where}
     ORDER BY f.status = 'Pending' DESC, f.reminder_date ASC`,
    params
  );
}

export async function createFollowup(body: Record<string, unknown>, actorId: number) {
  const customerId = Number(body.customer_id);
  if (!Number.isInteger(customerId) || customerId <= 0) throw new HttpError(400, 'Customer is required.');
  const orderId = body.order_id ? Number(body.order_id) : null;
  const reminderDate = requireDateString(body.reminder_date, 'Reminder Date', getIstDateString());
  const channel = requireEnum(body.channel, COMM_PREFS, 'Channel', 'WhatsApp');
  const subject = requireString(body.subject, 'Follow-up Subject', 200);
  const notes = optionalString(body.notes, 1000);

  const res = await execute(
    `INSERT INTO followups (customer_id, order_id, reminder_date, channel, subject, notes, status, created_by)
     VALUES (?, ?, ?, ?, ?, ?, 'Pending', ?)`,
    [customerId, orderId, reminderDate, channel, subject, notes, actorId]
  );
  const rows = await query<RowDataPacket[]>('SELECT * FROM followups WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function updateFollowup(id: number, body: Record<string, unknown>) {
  const status = requireEnum(body.status, FOLLOWUP_STATUSES, 'Status');
  const completedAt = status === 'Completed' ? new Date() : null;
  await execute('UPDATE followups SET status = ?, completed_at = ? WHERE id = ?', [status, completedAt, id]);
}
