import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import {
  generateSequenceNumber,
  getIstDateString,
  getIstDateTimeString,
  round2,
} from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireEnum,
  requirePositiveInt,
  requirePositiveNumber,
} from '../validators/common.ts';
import { recalculateCustomerTotals } from './customerService.ts';
import { PAYMENT_MODES } from './salesService.ts';

export async function listLedger(filters: {
  status?: string;
  customerId?: number;
  search?: string;
}) {
  const today = getIstDateString();
  const params: unknown[] = [];

  // Unified customer receivables across orders and sales
  let sql = `
    SELECT * FROM (
      SELECT
        'order' AS source_type,
        o.id AS source_id,
        o.order_number AS ref_number,
        o.order_date AS bill_date,
        o.due_date AS due_date,
        o.customer_id,
        c.name AS customer_name,
        c.phone AS customer_phone,
        o.total_quotation AS total_bill,
        o.advance_paid AS advance_amount,
        o.amount_received AS amount_received,
        o.balance_amount AS outstanding_amount,
        CASE
          WHEN o.balance_amount <= 0 THEN 'Paid'
          WHEN o.due_date IS NOT NULL AND o.due_date < ? AND o.balance_amount > 0 THEN 'Overdue'
          WHEN o.amount_received > 0 THEN 'Partially paid'
          ELSE 'Unpaid'
        END AS computed_status
      FROM orders o
      JOIN customers c ON c.id = o.customer_id
      WHERE o.status <> 'Cancelled'
      UNION ALL
      SELECT
        'sale' AS source_type,
        s.id AS source_id,
        s.sale_number AS ref_number,
        DATE(s.sale_date) AS bill_date,
        s.due_date AS due_date,
        s.customer_id,
        c.name AS customer_name,
        c.phone AS customer_phone,
        s.total_amount AS total_bill,
        0.00 AS advance_amount,
        s.payment_received AS amount_received,
        s.balance_amount AS outstanding_amount,
        CASE
          WHEN s.balance_amount <= 0 THEN 'Paid'
          WHEN s.due_date IS NOT NULL AND s.due_date < ? AND s.balance_amount > 0 THEN 'Overdue'
          WHEN s.payment_received > 0 THEN 'Partially paid'
          ELSE 'Unpaid'
        END AS computed_status
      FROM sales s
      JOIN customers c ON c.id = s.customer_id
    ) ledger
    WHERE 1=1
  `;
  params.push(today, today);

  if (filters.customerId) {
    sql += ' AND ledger.customer_id = ?';
    params.push(filters.customerId);
  }
  if (filters.status && ['Paid', 'Partially paid', 'Unpaid', 'Overdue'].includes(filters.status)) {
    sql += ' AND ledger.computed_status = ?';
    params.push(filters.status);
  }
  if (filters.search) {
    sql += ' AND (ledger.ref_number LIKE ? OR ledger.customer_name LIKE ? OR ledger.customer_phone LIKE ?)';
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }

  sql += ' ORDER BY ledger.bill_date DESC, ledger.source_id DESC LIMIT 400';
  const rows = await query<RowDataPacket[]>(sql, params);

  const payments = await query<RowDataPacket[]>(
    `SELECT p.*, c.name AS customer_name, o.order_number, s.sale_number
     FROM payments p
     JOIN customers c ON c.id = p.customer_id
     LEFT JOIN orders o ON o.id = p.order_id
     LEFT JOIN sales s ON s.id = p.sale_id
     ORDER BY p.payment_date DESC, p.id DESC
     LIMIT 250`
  );

  return { ledger: rows, recentPayments: payments };
}

export async function recordPayment(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const sourceType = requireEnum(body.source_type, ['order', 'sale'] as const, 'Source Type');
  const sourceId = requirePositiveInt(body.source_id, 'Order or Sale ID');
  const amount = round2(requirePositiveNumber(body.amount, 'Payment amount'));
  const paymentMode = requireEnum(body.payment_mode, PAYMENT_MODES, 'Payment Mode', 'Cash');
  const referenceNo = optionalString(body.reference_no, 100);
  const notes = optionalString(body.notes, 255);
  const nowIst = getIstDateTimeString();
  const todayIst = getIstDateString();

  const paymentId = await withTransaction(async (conn) => {
    let customerId = 0;
    let refNumber = '';
    let currentReceived = 0;
    let totalBill = 0;

    if (sourceType === 'order') {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT id, order_number, customer_id, total_quotation, amount_received, balance_amount, status FROM orders WHERE id = ? FOR UPDATE',
        [sourceId]
      );
      const ord = rows[0];
      if (!ord) throw new HttpError(404, 'Order not found.');
      if (ord.status === 'Cancelled') throw new HttpError(400, 'Cannot record payment for a cancelled order.');

      const balance = round2(ord.balance_amount);
      if (amount > balance) {
        throw new HttpError(400, `Payment ₹${amount} exceeds remaining order balance ₹${balance}.`);
      }

      customerId = Number(ord.customer_id);
      refNumber = String(ord.order_number);
      totalBill = round2(ord.total_quotation);
      currentReceived = round2(ord.amount_received);
      const newReceived = round2(currentReceived + amount);
      const newBalance = round2(Math.max(0, totalBill - newReceived));
      const newPayStatus = newBalance <= 0 ? 'Paid' : 'Partially paid';

      await conn.execute(
        'UPDATE orders SET amount_received = ?, balance_amount = ?, payment_status = ? WHERE id = ?',
        [newReceived, newBalance, newPayStatus, sourceId]
      );
    } else {
      const [rows] = await conn.query<RowDataPacket[]>(
        'SELECT id, sale_number, customer_id, total_amount, payment_received, balance_amount FROM sales WHERE id = ? FOR UPDATE',
        [sourceId]
      );
      const sale = rows[0];
      if (!sale) throw new HttpError(404, 'Sale not found.');

      const balance = round2(sale.balance_amount);
      if (amount > balance) {
        throw new HttpError(400, `Payment ₹${amount} exceeds remaining sale balance ₹${balance}.`);
      }

      customerId = Number(sale.customer_id);
      refNumber = String(sale.sale_number);
      totalBill = round2(sale.total_amount);
      currentReceived = round2(sale.payment_received);
      const newReceived = round2(currentReceived + amount);
      const newBalance = round2(Math.max(0, totalBill - newReceived));
      const newPayStatus = newBalance <= 0 ? 'Paid' : 'Partially paid';

      await conn.execute(
        'UPDATE sales SET payment_received = ?, balance_amount = ?, payment_status = ? WHERE id = ?',
        [newReceived, newBalance, newPayStatus, sourceId]
      );
    }

    const receiptNumber = await generateSequenceNumber(conn, 'receipt');
    const [payRes] = await conn.execute<ResultSetHeader>(
      `INSERT INTO payments (
        receipt_number, customer_id, sale_id, order_id, payment_date, amount, payment_mode, reference_no, is_advance, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
      [
        receiptNumber,
        customerId,
        sourceType === 'sale' ? sourceId : null,
        sourceType === 'order' ? sourceId : null,
        nowIst,
        amount,
        paymentMode,
        referenceNo,
        notes || `Payment against ${refNumber}`,
        actorId,
      ]
    );

    await conn.execute(
      `INSERT INTO cashbook_entries (
        entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
      ) VALUES (?, ?, 'Cash Received', 'Inflow', ?, ?, 'payment', ?, ?)`,
      [todayIst, paymentMode, amount, `Payment ${receiptNumber} for ${refNumber}`, payRes.insertId, actorId]
    );

    await recalculateCustomerTotals(conn, customerId);

    await logAudit(conn, {
      userId: actorId,
      action: 'RECORD_PAYMENT',
      entityType: 'payments',
      entityId: payRes.insertId,
      summary: `Recorded ₹${amount} (${paymentMode}) against ${refNumber} (${receiptNumber})`,
      ipAddress: ip,
    });

    return payRes.insertId;
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM payments WHERE id = ? LIMIT 1', [paymentId]);
  return rows[0];
}
