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
  requireNonNegativeNumber,
  requirePositiveInt,
  requirePositiveNumber,
  requireString,
} from '../validators/common.ts';
import { recalculateCustomerTotals } from './customerService.ts';

export const PAYMENT_MODES = ['Cash', 'UPI', 'Bank', 'Other'] as const;

export async function listSales(filters: {
  search?: string;
  startDate?: string;
  endDate?: string;
  status?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.search) {
    where.push('(s.sale_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.startDate) {
    where.push('DATE(s.sale_date) >= ?');
    params.push(filters.startDate);
  }
  if (filters.endDate) {
    where.push('DATE(s.sale_date) <= ?');
    params.push(filters.endDate);
  }
  if (filters.status) {
    where.push('s.payment_status = ?');
    params.push(filters.status);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone,
       (SELECT COUNT(*) FROM sale_items si WHERE si.sale_id = s.id) AS item_count
     FROM sales s
     JOIN customers c ON c.id = s.customer_id
     ${whereSql}
     ORDER BY s.sale_date DESC, s.id DESC
     LIMIT 300`,
    params
  );
}

export async function getSaleById(id: number) {
  const rows = await query<RowDataPacket[]>(
    `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, c.category AS customer_category
     FROM sales s
     JOIN customers c ON c.id = s.customer_id
     WHERE s.id = ? LIMIT 1`,
    [id]
  );
  if (!rows[0]) throw new HttpError(404, 'Sale not found.');

  const items = await query<RowDataPacket[]>(
    `SELECT si.*, d.name AS department_name
     FROM sale_items si
     JOIN departments d ON d.id = si.department_id
     WHERE si.sale_id = ?`,
    [id]
  );
  const payments = await query<RowDataPacket[]>(
    'SELECT * FROM payments WHERE sale_id = ? ORDER BY payment_date ASC',
    [id]
  );
  const invoices = await query<RowDataPacket[]>(
    'SELECT * FROM invoices WHERE sale_id = ? ORDER BY id DESC',
    [id]
  );

  return { sale: rows[0], items, payments, invoices };
}

export async function createSale(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const customerId = requirePositiveInt(body.customer_id, 'Customer');
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw new HttpError(400, 'Add at least one product or service to complete the sale.');
  }

  const discountAmount = round2(requireNonNegativeNumber(body.discount_amount, 'Discount', 0));
  const paymentMode = requireEnum(body.payment_mode, PAYMENT_MODES, 'Payment Mode', 'Cash');
  const paymentReceivedInput = round2(requireNonNegativeNumber(body.payment_received, 'Payment received', 0));
  const dueDate = optionalString(body.due_date, 10);
  const notes = optionalString(body.notes, 1000);
  const saleDateTime = getIstDateTimeString();
  const saleDateOnly = getIstDateString();

  const saleId = await withTransaction(async (conn) => {
    const [custRows] = await conn.query<RowDataPacket[]>('SELECT id FROM customers WHERE id = ? LIMIT 1', [customerId]);
    if (!custRows[0]) throw new HttpError(404, 'Selected customer does not exist.');

    const [settingsRows] = await conn.query<RowDataPacket[]>(
      'SELECT tax_enabled, default_tax_percent FROM business_settings WHERE id = 1 LIMIT 1'
    );
    const taxEnabled = Boolean(settingsRows[0]?.tax_enabled);
    const defaultTaxPct = Number(settingsRows[0]?.default_tax_percent || 0);

    let subtotal = 0;
    let totalVarCost = 0;

    interface NormalizedSaleItem {
      productId: number | null;
      departmentId: number;
      productName: string;
      priceTier: string;
      quantity: number;
      unitPrice: number;
      unitCost: number;
      itemDiscount: number;
      lineTotal: number;
      lineCostTotal: number;
    }
    const normalizedItems: NormalizedSaleItem[] = [];

    for (const raw of rawItems as Record<string, unknown>[]) {
      const qty = round2(requirePositiveNumber(raw.quantity, 'Quantity'));
      const productId = raw.product_id ? Number(raw.product_id) : null;
      let deptId = raw.department_id ? Number(raw.department_id) : 0;
      let productName = optionalString(raw.product_name, 180) || '';
      let unitCost = requireNonNegativeNumber(raw.unit_cost, 'Unit cost', 0);

      if (productId) {
        const [pRows] = await conn.query<RowDataPacket[]>(
          'SELECT id, department_id, name, total_production_cost FROM products WHERE id = ? LIMIT 1',
          [productId]
        );
        if (pRows[0]) {
          deptId = deptId || Number(pRows[0].department_id);
          productName = productName || String(pRows[0].name);
          if (raw.unit_cost === undefined) {
            unitCost = Number(pRows[0].total_production_cost || 0);
          }
        }
      }

      if (!deptId) {
        throw new HttpError(400, 'Each sale item must belong to a department.');
      }
      productName = requireString(productName, 'Product/Service Name', 180);

      const unitPrice = round2(requireNonNegativeNumber(raw.unit_price, 'Unit price', 0));
      const itemDiscount = round2(requireNonNegativeNumber(raw.discount_amount, 'Item discount', 0));
      const lineTotal = round2(Math.max(0, qty * unitPrice - itemDiscount));
      const lineCostTotal = round2(qty * unitCost);

      subtotal = round2(subtotal + lineTotal);
      totalVarCost = round2(totalVarCost + lineCostTotal);

      normalizedItems.push({
        productId,
        departmentId: deptId,
        productName,
        priceTier: String(raw.price_tier || 'Retail'),
        quantity: qty,
        unitPrice,
        unitCost: round2(unitCost),
        itemDiscount,
        lineTotal,
        lineCostTotal,
      });
    }

    const netBeforeTax = round2(Math.max(0, subtotal - discountAmount));
    const taxAmount = body.tax_amount !== undefined
      ? round2(requireNonNegativeNumber(body.tax_amount, 'Tax amount', 0))
      : taxEnabled
        ? round2((netBeforeTax * defaultTaxPct) / 100)
        : 0;

    const totalAmount = round2(netBeforeTax + taxAmount);

    if (paymentReceivedInput > totalAmount) {
      throw new HttpError(400, `Payment received (₹${paymentReceivedInput}) cannot exceed bill total (₹${totalAmount}).`);
    }

    const balanceAmount = round2(totalAmount - paymentReceivedInput);
    const paymentStatus =
      balanceAmount <= 0 ? 'Paid' : paymentReceivedInput > 0 ? 'Partially paid' : 'Unpaid';

    const saleNumber = await generateSequenceNumber(conn, 'sale');

    const [saleRes] = await conn.execute<ResultSetHeader>(
      `INSERT INTO sales (
        sale_number, customer_id, sale_date, subtotal, discount_amount, tax_amount,
        total_amount, total_variable_cost, payment_received, balance_amount,
        payment_mode, payment_status, due_date, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        saleNumber,
        customerId,
        saleDateTime,
        subtotal,
        discountAmount,
        taxAmount,
        totalAmount,
        totalVarCost,
        paymentReceivedInput,
        balanceAmount,
        paymentMode,
        paymentStatus,
        dueDate,
        notes,
        actorId,
      ]
    );
    const createdSaleId = saleRes.insertId;

    for (const item of normalizedItems) {
      await conn.execute(
        `INSERT INTO sale_items (
          sale_id, product_id, department_id, product_name, price_tier,
          quantity, unit_price, unit_cost, discount_amount, line_total, line_cost_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          createdSaleId,
          item.productId,
          item.departmentId,
          item.productName,
          item.priceTier,
          item.quantity,
          item.unitPrice,
          item.unitCost,
          item.itemDiscount,
          item.lineTotal,
          item.lineCostTotal,
        ]
      );
    }

    // Record actual money received ONLY for paymentReceivedInput > 0 (never count unpaid balance)
    if (paymentReceivedInput > 0) {
      const receiptNumber = await generateSequenceNumber(conn, 'receipt');
      const [payRes] = await conn.execute<ResultSetHeader>(
        `INSERT INTO payments (
          receipt_number, customer_id, sale_id, payment_date, amount, payment_mode, is_advance, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        [receiptNumber, customerId, createdSaleId, saleDateTime, paymentReceivedInput, paymentMode, `POS Sale ${saleNumber}`, actorId]
      );

      await conn.execute(
        `INSERT INTO cashbook_entries (
          entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
        ) VALUES (?, ?, 'Cash Received', 'Inflow', ?, ?, 'payment', ?, ?)`,
        [saleDateOnly, paymentMode, paymentReceivedInput, `POS Sale ${saleNumber} (${receiptNumber})`, payRes.insertId, actorId]
      );
    }

    // Create Invoice record
    const invoiceNumber = await generateSequenceNumber(conn, 'invoice');
    await conn.execute(
      `INSERT INTO invoices (
        invoice_number, invoice_type, sale_id, customer_id, invoice_date, total_amount, amount_paid, balance_amount, created_by
      ) VALUES (?, 'Thermal80mm', ?, ?, ?, ?, ?, ?, ?)`,
      [invoiceNumber, createdSaleId, customerId, saleDateTime, totalAmount, paymentReceivedInput, balanceAmount, actorId]
    );

    await recalculateCustomerTotals(conn, customerId);

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_SALE',
      entityType: 'sales',
      entityId: createdSaleId,
      summary: `Created POS Sale ${saleNumber} — Total ₹${totalAmount}, Received ₹${paymentReceivedInput} (${paymentMode})`,
      ipAddress: ip,
    });

    return createdSaleId;
  });

  return getSaleById(saleId);
}

export async function updateSale(id: number, body: Record<string, unknown>, actorId: number, ip: string | null) {
  const existing = await query<RowDataPacket[]>('SELECT id FROM sales WHERE id = ? LIMIT 1', [id]);
  if (!existing[0]) throw new HttpError(404, 'Sale not found.');

  const notes = body.notes !== undefined ? optionalString(body.notes, 1000) : undefined;
  const dueDate = body.due_date !== undefined ? optionalString(body.due_date, 10) : undefined;

  await query(
    'UPDATE sales SET notes = COALESCE(?, notes), due_date = COALESCE(?, due_date) WHERE id = ?',
    [notes ?? null, dueDate ?? null, id]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'UPDATE_SALE',
    entityType: 'sales',
    entityId: id,
    summary: `Updated notes/due date on sale #${id}`,
    ipAddress: ip,
  });

  return getSaleById(id);
}
