import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { execute, query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { generateShortCode, getIstDateString, round2 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireDateString,
  requireEnum,
  requirePositiveInt,
  requirePositiveNumber,
  requireString,
} from '../validators/common.ts';
import { PAYMENT_MODES } from './salesService.ts';

export async function listExpenseCategories() {
  return query<RowDataPacket[]>('SELECT * FROM expense_categories ORDER BY name ASC');
}

export async function createExpenseCategory(body: Record<string, unknown>) {
  const name = requireString(body.name, 'Category Name', 100);
  const costNature = requireEnum(body.cost_nature, ['Variable', 'Fixed'] as const, 'Cost Nature', 'Variable');
  const res = await execute(
    'INSERT INTO expense_categories (name, cost_nature, is_active) VALUES (?, ?, 1)',
    [name, costNature]
  );
  const rows = await query<RowDataPacket[]>('SELECT * FROM expense_categories WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function listExpenses(filters: {
  startDate?: string;
  endDate?: string;
  categoryId?: number;
  costNature?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.startDate) {
    where.push('e.expense_date >= ?');
    params.push(filters.startDate);
  }
  if (filters.endDate) {
    where.push('e.expense_date <= ?');
    params.push(filters.endDate);
  }
  if (filters.categoryId) {
    where.push('e.category_id = ?');
    params.push(filters.categoryId);
  }
  if (filters.costNature && ['Fixed', 'Variable'].includes(filters.costNature)) {
    where.push('e.cost_nature = ?');
    params.push(filters.costNature);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT e.*, ec.name AS category_name, s.name AS supplier_name
     FROM expenses e
     JOIN expense_categories ec ON ec.id = e.category_id
     LEFT JOIN suppliers s ON s.id = e.supplier_id
     ${whereSql}
     ORDER BY e.expense_date DESC, e.id DESC
     LIMIT 400`,
    params
  );
}

export async function createExpense(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const expenseDate = requireDateString(body.expense_date, 'Expense Date', getIstDateString());
  const categoryId = requirePositiveInt(body.category_id, 'Expense Category');
  const description = requireString(body.description, 'Description', 255);
  const amount = round2(requirePositiveNumber(body.amount, 'Amount'));
  const paymentMethod = requireEnum(body.payment_method, PAYMENT_MODES, 'Payment Method', 'Cash');
  const supplierId = body.supplier_id ? Number(body.supplier_id) : null;
  const receiptFileId = body.receipt_file_id ? Number(body.receipt_file_id) : null;
  const notes = optionalString(body.notes, 1000);
  const expenseCode = generateShortCode('EXP');

  const expId = await withTransaction(async (conn) => {
    const [catRows] = await conn.query<RowDataPacket[]>(
      'SELECT name, cost_nature FROM expense_categories WHERE id = ? LIMIT 1',
      [categoryId]
    );
    if (!catRows[0]) throw new HttpError(404, 'Expense category not found.');

    const costNature = body.cost_nature
      ? requireEnum(body.cost_nature, ['Variable', 'Fixed'] as const, 'Cost Nature')
      : (catRows[0].cost_nature as 'Variable' | 'Fixed');

    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO expenses (
        expense_code, expense_date, category_id, cost_nature, description,
        amount, payment_method, supplier_id, receipt_file_id, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [expenseCode, expenseDate, categoryId, costNature, description, amount, paymentMethod, supplierId, receiptFileId, notes, actorId]
    );

    await conn.execute(
      `INSERT INTO cashbook_entries (
        entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
      ) VALUES (?, ?, 'Cash Expense', 'Outflow', ?, ?, 'expense', ?, ?)`,
      [expenseDate, paymentMethod, amount, `Expense (${catRows[0].name}): ${description}`, res.insertId, actorId]
    );

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_EXPENSE',
      entityType: 'expenses',
      entityId: res.insertId,
      summary: `Recorded ${costNature} expense ₹${amount} (${catRows[0].name})`,
      ipAddress: ip,
    });

    return res.insertId;
  });

  const rows = await query<RowDataPacket[]>(
    `SELECT e.*, ec.name AS category_name FROM expenses e JOIN expense_categories ec ON ec.id = e.category_id WHERE e.id = ? LIMIT 1`,
    [expId]
  );
  return rows[0];
}

export async function deleteExpense(id: number, actorId: number, ip: string | null) {
  await withTransaction(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM expenses WHERE id = ? LIMIT 1', [id]);
    if (!rows[0]) throw new HttpError(404, 'Expense not found.');

    await conn.execute(`DELETE FROM cashbook_entries WHERE reference_type = 'expense' AND reference_id = ?`, [id]);
    await conn.execute('DELETE FROM expenses WHERE id = ?', [id]);

    await logAudit(conn, {
      userId: actorId,
      action: 'DELETE_EXPENSE',
      entityType: 'expenses',
      entityId: id,
      summary: `Deleted expense ${rows[0].expense_code} (₹${rows[0].amount})`,
      ipAddress: ip,
    });
  });
}
