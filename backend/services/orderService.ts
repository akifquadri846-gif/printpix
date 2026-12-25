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
  requireDateString,
  requireEnum,
  requireNonNegativeNumber,
  requirePositiveInt,
  requireString,
} from '../validators/common.ts';
import { recalculateCustomerTotals } from './customerService.ts';
import { PAYMENT_MODES } from './salesService.ts';

export const ORDER_STATUSES = [
  'Enquiry',
  'Quotation',
  'Confirmed',
  'Advance received',
  'In production',
  'Quality checking',
  'Ready',
  'Delivered',
  'Cancelled',
] as const;

export async function listOrders(filters: {
  search?: string;
  status?: string;
  departmentId?: number;
  startDate?: string;
  endDate?: string;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.search) {
    where.push('(o.order_number LIKE ? OR c.name LIKE ? OR c.phone LIKE ? OR o.specifications LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.status && ORDER_STATUSES.includes(filters.status as (typeof ORDER_STATUSES)[number])) {
    where.push('o.status = ?');
    params.push(filters.status);
  }
  if (filters.departmentId) {
    where.push('o.department_id = ?');
    params.push(filters.departmentId);
  }
  if (filters.startDate) {
    where.push('o.order_date >= ?');
    params.push(filters.startDate);
  }
  if (filters.endDate) {
    where.push('o.order_date <= ?');
    params.push(filters.endDate);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, d.name AS department_name,
       (SELECT COUNT(*) FROM order_items oi WHERE oi.order_id = o.id) AS item_count
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     JOIN departments d ON d.id = o.department_id
     ${whereSql}
     ORDER BY o.order_date DESC, o.id DESC
     LIMIT 300`,
    params
  );
}

export async function getOrderById(id: number) {
  const rows = await query<RowDataPacket[]>(
    `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address,
            c.category AS customer_category, d.name AS department_name
     FROM orders o
     JOIN customers c ON c.id = o.customer_id
     JOIN departments d ON d.id = o.department_id
     WHERE o.id = ? LIMIT 1`,
    [id]
  );
  if (!rows[0]) throw new HttpError(404, 'Order not found.');

  const items = await query<RowDataPacket[]>(
    'SELECT * FROM order_items WHERE order_id = ? ORDER BY id ASC',
    [id]
  );
  const payments = await query<RowDataPacket[]>(
    'SELECT * FROM payments WHERE order_id = ? ORDER BY payment_date ASC',
    [id]
  );
  const qualityLogs = await query<RowDataPacket[]>(
    'SELECT * FROM quality_logs WHERE order_id = ? ORDER BY log_date DESC',
    [id]
  );
  const files = await query<RowDataPacket[]>(
    `SELECT f.*, u.full_name AS uploaded_by_name
     FROM files f
     LEFT JOIN users u ON u.id = f.uploaded_by
     WHERE f.entity_type = 'order' AND f.entity_id = ?
     ORDER BY f.created_at DESC`,
    [id]
  );
  const quotations = await query<RowDataPacket[]>(
    'SELECT * FROM quotations WHERE order_id = ? ORDER BY id DESC',
    [id]
  );
  const materialUsage = await query<RowDataPacket[]>(
    `SELECT t.*, i.name AS item_name, i.unit, u.full_name AS created_by_name
     FROM inventory_transactions t
     JOIN inventory_items i ON i.id = t.inventory_item_id
     LEFT JOIN users u ON u.id = t.created_by
     WHERE t.reference_type = 'order' AND t.reference_id = ?
     ORDER BY t.created_at DESC, t.id DESC`,
    [id]
  );

  return { order: rows[0], items, payments, qualityLogs, files, quotations, materialUsage };
}

export async function createOrder(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const customerId = requirePositiveInt(body.customer_id, 'Customer');
  const departmentId = requirePositiveInt(body.department_id, 'Department');
  const orderDate = requireDateString(body.order_date, 'Order Date', getIstDateString());
  const deadline = body.deadline ? requireDateString(body.deadline, 'Deadline') : null;
  const dueDate = body.due_date ? requireDateString(body.due_date, 'Due Date') : deadline;

  const paperSize = optionalString(body.paper_size, 40);
  const gsm = optionalString(body.gsm, 40);
  const colorMode = optionalString(body.color_mode, 30);
  const sidesMode = optionalString(body.sides_mode, 30);
  const finishing = optionalString(body.finishing, 120);
  const specifications = optionalString(body.specifications, 2000);
  const notes = optionalString(body.notes, 2000);

  const designCharges = round2(requireNonNegativeNumber(body.design_charges, 'Design charges', 0));
  const printingCharges = round2(requireNonNegativeNumber(body.printing_charges, 'Printing charges', 0));
  const deliveryCharges = round2(requireNonNegativeNumber(body.delivery_charges, 'Delivery charges', 0));
  const discountAmount = round2(requireNonNegativeNumber(body.discount_amount, 'Discount', 0));
  const advancePaid = round2(requireNonNegativeNumber(body.advance_paid, 'Advance paid', 0));
  const paymentMode = requireEnum(body.payment_mode, PAYMENT_MODES, 'Payment Mode', 'Cash');
  const calculatorSnapshot = body.calculator_snapshot ? JSON.stringify(body.calculator_snapshot) : null;

  const rawItems = Array.isArray(body.items) ? body.items : [];

  const orderId = await withTransaction(async (conn) => {
    const [custRows] = await conn.query<RowDataPacket[]>('SELECT id FROM customers WHERE id = ? LIMIT 1', [customerId]);
    if (!custRows[0]) throw new HttpError(404, 'Customer not found.');

    const [settingsRows] = await conn.query<RowDataPacket[]>(
      'SELECT tax_enabled, default_tax_percent FROM business_settings WHERE id = 1 LIMIT 1'
    );
    const taxEnabled = Boolean(settingsRows[0]?.tax_enabled);
    const defaultTaxPct = Number(settingsRows[0]?.default_tax_percent || 0);

    let itemsSubtotal = 0;
    let itemsCostTotal = 0;

    interface NormOrderItem {
      productId: number | null;
      itemName: string;
      specifications: string | null;
      quantity: number;
      unitPrice: number;
      unitCost: number;
      lineTotal: number;
      lineCostTotal: number;
    }
    const normItems: NormOrderItem[] = [];

    for (const raw of rawItems as Record<string, unknown>[]) {
      const qty = round2(requireNonNegativeNumber(raw.quantity, 'Quantity', 1) || 1);
      const unitPrice = round2(requireNonNegativeNumber(raw.unit_price, 'Unit price', 0));
      let unitCost = round2(requireNonNegativeNumber(raw.unit_cost, 'Unit cost', 0));
      const productId = raw.product_id ? Number(raw.product_id) : null;
      let itemName = optionalString(raw.item_name, 180) || '';

      if (productId) {
        const [pRows] = await conn.query<RowDataPacket[]>(
          'SELECT name, total_production_cost FROM products WHERE id = ? LIMIT 1',
          [productId]
        );
        if (pRows[0]) {
          itemName = itemName || String(pRows[0].name);
          if (raw.unit_cost === undefined) unitCost = round2(pRows[0].total_production_cost);
        }
      }
      itemName = requireString(itemName || 'Custom Print Job', 'Item Name', 180);

      const lineTotal = round2(qty * unitPrice);
      const lineCostTotal = round2(qty * unitCost);
      itemsSubtotal = round2(itemsSubtotal + lineTotal);
      itemsCostTotal = round2(itemsCostTotal + lineCostTotal);

      normItems.push({
        productId,
        itemName,
        specifications: optionalString(raw.specifications, 255),
        quantity: qty,
        unitPrice,
        unitCost,
        lineTotal,
        lineCostTotal,
      });
    }

    const baseTotal = round2(Math.max(0, itemsSubtotal + designCharges + printingCharges + deliveryCharges - discountAmount));
    const taxAmount = body.tax_amount !== undefined
      ? round2(requireNonNegativeNumber(body.tax_amount, 'Tax', 0))
      : taxEnabled
        ? round2((baseTotal * defaultTaxPct) / 100)
        : 0;

    const totalQuotation = body.total_quotation !== undefined && Number(body.total_quotation) > 0 && rawItems.length === 0
      ? round2(Number(body.total_quotation))
      : round2(baseTotal + taxAmount);

    const estVarCost = body.estimated_variable_cost !== undefined
      ? round2(requireNonNegativeNumber(body.estimated_variable_cost, 'Estimated variable cost', 0))
      : itemsCostTotal;

    if (advancePaid > totalQuotation) {
      throw new HttpError(400, `Advance (₹${advancePaid}) cannot exceed total quotation (₹${totalQuotation}).`);
    }

    const balanceAmount = round2(totalQuotation - advancePaid);
    const paymentStatus = balanceAmount <= 0 && totalQuotation > 0
      ? 'Paid'
      : advancePaid > 0
        ? 'Partially paid'
        : 'Unpaid';

    let status = requireEnum(body.status, ORDER_STATUSES, 'Order Status', 'Enquiry');
    if (advancePaid > 0 && (status === 'Enquiry' || status === 'Quotation' || status === 'Confirmed')) {
      status = 'Advance received';
    }

    const orderNumber = await generateSequenceNumber(conn, 'order');

    const [orderRes] = await conn.execute<ResultSetHeader>(
      `INSERT INTO orders (
        order_number, customer_id, department_id, order_date, deadline, status,
        paper_size, gsm, color_mode, sides_mode, finishing, specifications,
        design_charges, printing_charges, delivery_charges, discount_amount, tax_amount,
        total_quotation, estimated_variable_cost, advance_paid, amount_received, balance_amount,
        payment_status, due_date, calculator_snapshot_json, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderNumber,
        customerId,
        departmentId,
        orderDate,
        deadline,
        status,
        paperSize,
        gsm,
        colorMode,
        sidesMode,
        finishing,
        specifications,
        designCharges,
        printingCharges,
        deliveryCharges,
        discountAmount,
        taxAmount,
        totalQuotation,
        estVarCost,
        advancePaid,
        advancePaid,
        balanceAmount,
        paymentStatus,
        dueDate,
        calculatorSnapshot,
        notes,
        actorId,
      ]
    );
    const createdOrderId = orderRes.insertId;

    for (const item of normItems) {
      await conn.execute(
        `INSERT INTO order_items (
          order_id, product_id, department_id, item_name, specifications,
          quantity, unit_price, unit_cost, line_total, line_cost_total
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          createdOrderId,
          item.productId,
          departmentId,
          item.itemName,
          item.specifications,
          item.quantity,
          item.unitPrice,
          item.unitCost,
          item.lineTotal,
          item.lineCostTotal,
        ]
      );
    }

    if (body.create_quotation || status === 'Quotation') {
      const qtnNumber = await generateSequenceNumber(conn, 'quotation');
      await conn.execute(
        `INSERT INTO quotations (quotation_number, order_id, customer_id, quotation_date, valid_until, subtotal, discount_amount, tax_amount, total_amount, status, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Sent', ?, ?)`,
        [qtnNumber, createdOrderId, customerId, orderDate, deadline, itemsSubtotal + designCharges + printingCharges + deliveryCharges, discountAmount, taxAmount, totalQuotation, notes, actorId]
      );
    }

    if (advancePaid > 0) {
      const receiptNumber = await generateSequenceNumber(conn, 'receipt');
      const nowIst = getIstDateTimeString();
      const [payRes] = await conn.execute<ResultSetHeader>(
        `INSERT INTO payments (
          receipt_number, customer_id, order_id, payment_date, amount, payment_mode, is_advance, notes, created_by
        ) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)`,
        [receiptNumber, customerId, createdOrderId, nowIst, advancePaid, paymentMode, `Advance for Order ${orderNumber}`, actorId]
      );
      await conn.execute(
        `INSERT INTO cashbook_entries (
          entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
        ) VALUES (?, ?, 'Cash Received', 'Inflow', ?, ?, 'payment', ?, ?)`,
        [getIstDateString(), paymentMode, advancePaid, `Order Advance ${orderNumber} (${receiptNumber})`, payRes.insertId, actorId]
      );
    }

    await recalculateCustomerTotals(conn, customerId);

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_ORDER',
      entityType: 'orders',
      entityId: createdOrderId,
      summary: `Created order ${orderNumber} (${status}) — ₹${totalQuotation}`,
      ipAddress: ip,
    });

    return createdOrderId;
  });

  return getOrderById(orderId);
}

export async function updateOrder(
  id: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  await withTransaction(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ? FOR UPDATE', [id]);
    const existing = rows[0];
    if (!existing) throw new HttpError(404, 'Order not found.');

    const nextStatus = body.status !== undefined
      ? requireEnum(body.status, ORDER_STATUSES, 'Order Status')
      : (existing.status as (typeof ORDER_STATUSES)[number]);

    const deadline = body.deadline !== undefined ? (body.deadline ? requireDateString(body.deadline, 'Deadline') : null) : existing.deadline;
    const dueDate = body.due_date !== undefined ? (body.due_date ? requireDateString(body.due_date, 'Due Date') : null) : existing.due_date;
    const paperSize = body.paper_size !== undefined ? optionalString(body.paper_size, 40) : existing.paper_size;
    const gsm = body.gsm !== undefined ? optionalString(body.gsm, 40) : existing.gsm;
    const colorMode = body.color_mode !== undefined ? optionalString(body.color_mode, 30) : existing.color_mode;
    const sidesMode = body.sides_mode !== undefined ? optionalString(body.sides_mode, 30) : existing.sides_mode;
    const specifications = body.specifications !== undefined ? optionalString(body.specifications, 2000) : existing.specifications;
    const notes = body.notes !== undefined ? optionalString(body.notes, 2000) : existing.notes;
    const finishing = body.finishing !== undefined ? optionalString(body.finishing, 120) : existing.finishing;

    const designCharges = body.design_charges !== undefined
      ? round2(requireNonNegativeNumber(body.design_charges, 'Design charges', 0))
      : round2(existing.design_charges);
    const printingCharges = body.printing_charges !== undefined
      ? round2(requireNonNegativeNumber(body.printing_charges, 'Printing charges', 0))
      : round2(existing.printing_charges);
    const deliveryCharges = body.delivery_charges !== undefined
      ? round2(requireNonNegativeNumber(body.delivery_charges, 'Delivery charges', 0))
      : round2(existing.delivery_charges);
    const discountAmount = body.discount_amount !== undefined
      ? round2(requireNonNegativeNumber(body.discount_amount, 'Discount', 0))
      : round2(existing.discount_amount);
    const estVarCost = body.estimated_variable_cost !== undefined
      ? round2(requireNonNegativeNumber(body.estimated_variable_cost, 'Estimated variable cost', 0))
      : round2(existing.estimated_variable_cost);

    const chargesChanged =
      body.design_charges !== undefined ||
      body.printing_charges !== undefined ||
      body.delivery_charges !== undefined ||
      body.discount_amount !== undefined;

    let totalQuotation = round2(existing.total_quotation);
    let taxAmount = round2(existing.tax_amount);
    let balanceAmount = round2(existing.balance_amount);
    let paymentStatus = String(existing.payment_status);

    if (chargesChanged) {
      const [itemAgg] = await conn.query<RowDataPacket[]>(
        'SELECT COALESCE(SUM(line_total), 0) AS items_subtotal FROM order_items WHERE order_id = ?',
        [id]
      );
      const itemsSubtotal = round2(itemAgg[0]?.items_subtotal || 0);
      const [settingsRows] = await conn.query<RowDataPacket[]>(
        'SELECT tax_enabled, default_tax_percent FROM business_settings WHERE id = 1 LIMIT 1'
      );
      const taxEnabled = Boolean(settingsRows[0]?.tax_enabled);
      const defaultTaxPct = Number(settingsRows[0]?.default_tax_percent || 0);
      const baseTotal = round2(Math.max(0, itemsSubtotal + designCharges + printingCharges + deliveryCharges - discountAmount));
      taxAmount = taxEnabled ? round2((baseTotal * defaultTaxPct) / 100) : 0;
      totalQuotation = round2(baseTotal + taxAmount);

      const amountReceived = round2(existing.amount_received);
      if (totalQuotation < amountReceived) {
        throw new HttpError(400, `Updated quotation (₹${totalQuotation}) cannot be less than already received payments (₹${amountReceived}).`);
      }
      balanceAmount = round2(totalQuotation - amountReceived);
      paymentStatus = balanceAmount <= 0 && totalQuotation > 0
        ? 'Paid'
        : amountReceived > 0
          ? 'Partially paid'
          : 'Unpaid';
    }

    await conn.execute(
      `UPDATE orders SET
        status = ?, deadline = ?, due_date = ?,
        paper_size = ?, gsm = ?, color_mode = ?, sides_mode = ?,
        specifications = ?, notes = ?, finishing = ?,
        design_charges = ?, printing_charges = ?, delivery_charges = ?,
        discount_amount = ?, tax_amount = ?, total_quotation = ?,
        estimated_variable_cost = ?, balance_amount = ?, payment_status = ?
       WHERE id = ?`,
      [
        nextStatus, deadline, dueDate,
        paperSize, gsm, colorMode, sidesMode,
        specifications, notes, finishing,
        designCharges, printingCharges, deliveryCharges,
        discountAmount, taxAmount, totalQuotation,
        estVarCost, balanceAmount, paymentStatus,
        id,
      ]
    );

    if (nextStatus !== existing.status || chargesChanged) {
      await recalculateCustomerTotals(conn, Number(existing.customer_id));
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'UPDATE_ORDER',
      entityType: 'orders',
      entityId: id,
      summary: `Updated Order ${existing.order_number} (Status: ${existing.status} -> ${nextStatus}, Total: ₹${totalQuotation})`,
      ipAddress: ip,
    });
  });

  return getOrderById(id);
}

export async function recordOrderMaterialUsage(
  orderId: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  const inventoryItemId = requirePositiveInt(body.inventory_item_id, 'Inventory Item');
  const txnType = requireEnum(body.txn_type, ['Usage', 'Wastage'] as const, 'Movement Type', 'Usage');
  const qty = round2(requireNonNegativeNumber(body.quantity, 'Quantity', 0));
  if (qty <= 0) {
    throw new HttpError(400, 'Material quantity must be greater than zero.');
  }
  const note = optionalString(body.reason, 200);

  await withTransaction(async (conn) => {
    const [oRows] = await conn.query<RowDataPacket[]>('SELECT * FROM orders WHERE id = ? FOR UPDATE', [orderId]);
    const order = oRows[0];
    if (!order) throw new HttpError(404, 'Order not found.');

    const [iRows] = await conn.query<RowDataPacket[]>('SELECT * FROM inventory_items WHERE id = ? FOR UPDATE', [inventoryItemId]);
    const item = iRows[0];
    if (!item) throw new HttpError(404, 'Inventory item not found.');

    const opening = round2(item.opening_stock);
    const purchased = round2(item.total_purchased);
    let used = round2(item.total_used);
    let wastage = round2(item.total_wastage);
    const currentClosing = round2(item.closing_stock);

    if (qty > currentClosing) {
      throw new HttpError(400, `Insufficient stock for ${item.name} (${currentClosing} ${item.unit} available).`);
    }

    if (txnType === 'Usage') {
      used = round2(used + qty);
    } else {
      wastage = round2(wastage + qty);
    }
    const newClosing = round2(opening + purchased - used - wastage);

    await conn.execute(
      'UPDATE inventory_items SET total_used = ?, total_wastage = ?, closing_stock = ? WHERE id = ?',
      [used, wastage, newClosing, inventoryItemId]
    );

    const reasonText = note ? `${order.order_number}: ${note}` : `Order ${order.order_number} ${txnType.toLowerCase()}`;
    await conn.execute(
      `INSERT INTO inventory_transactions (
        inventory_item_id, txn_type, quantity, balance_after, unit_cost, reference_type, reference_id, reason, created_by
      ) VALUES (?, ?, ?, ?, ?, 'order', ?, ?, ?)`,
      [inventoryItemId, txnType, qty, newClosing, item.unit_cost, orderId, reasonText, actorId]
    );

    const addedCost = round2(qty * Number(item.unit_cost || 0));
    if (addedCost > 0) {
      await conn.execute(
        'UPDATE orders SET estimated_variable_cost = estimated_variable_cost + ? WHERE id = ?',
        [addedCost, orderId]
      );
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'ORDER_MATERIAL_USAGE',
      entityType: 'orders',
      entityId: orderId,
      summary: `${txnType} ${qty} ${item.unit} of ${item.name} on ${order.order_number} (Cost: ₹${addedCost})`,
      ipAddress: ip,
    });
  });

  return getOrderById(orderId);
}
