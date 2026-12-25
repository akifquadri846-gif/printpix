import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { execute, query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { generateShortCode, getIstDateString, round2, round4 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireDateString,
  requireEnum,
  requireNonNegativeNumber,
  requirePositiveInt,
  requirePositiveNumber,
  requireString,
} from '../validators/common.ts';
import { PAYMENT_MODES } from './salesService.ts';

export async function listSuppliers(search?: string) {
  const where = search ? 'WHERE name LIKE ? OR phone LIKE ? OR products_supplied LIKE ?' : '';
  const params = search ? [`%${search}%`, `%${search}%`, `%${search}%`] : [];
  return query<RowDataPacket[]>(
    `SELECT * FROM suppliers ${where} ORDER BY name ASC`,
    params
  );
}

export async function createSupplier(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Supplier Name', 150);
  const phone = optionalString(body.phone, 30);
  const email = optionalString(body.email, 160);
  const address = optionalString(body.address, 1000);
  const productsSupplied = optionalString(body.products_supplied, 255);
  const gstin = optionalString(body.gstin, 30);
  const notes = optionalString(body.notes, 1000);
  const code = generateShortCode('SUP');

  const res = await execute(
    `INSERT INTO suppliers (supplier_code, name, phone, email, address, products_supplied, gstin, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [code, name, phone, email, address, productsSupplied, gstin, notes]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_SUPPLIER',
    entityType: 'suppliers',
    entityId: res.insertId,
    summary: `Added supplier ${name}`,
    ipAddress: ip,
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM suppliers WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function updateSupplier(id: number, body: Record<string, unknown>) {
  const existing = await query<RowDataPacket[]>('SELECT id FROM suppliers WHERE id = ? LIMIT 1', [id]);
  if (!existing[0]) throw new HttpError(404, 'Supplier not found.');

  await execute(
    `UPDATE suppliers SET
      name = COALESCE(?, name),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      address = COALESCE(?, address),
      products_supplied = COALESCE(?, products_supplied),
      gstin = COALESCE(?, gstin),
      notes = COALESCE(?, notes)
     WHERE id = ?`,
    [
      body.name !== undefined ? requireString(body.name, 'Supplier Name', 150) : null,
      body.phone !== undefined ? optionalString(body.phone, 30) : null,
      body.email !== undefined ? optionalString(body.email, 160) : null,
      body.address !== undefined ? optionalString(body.address, 1000) : null,
      body.products_supplied !== undefined ? optionalString(body.products_supplied, 255) : null,
      body.gstin !== undefined ? optionalString(body.gstin, 30) : null,
      body.notes !== undefined ? optionalString(body.notes, 1000) : null,
      id,
    ]
  );
}

export async function listPurchases(filters: { supplierId?: number; startDate?: string; endDate?: string }) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.supplierId) {
    where.push('p.supplier_id = ?');
    params.push(filters.supplierId);
  }
  if (filters.startDate) {
    where.push('p.purchase_date >= ?');
    params.push(filters.startDate);
  }
  if (filters.endDate) {
    where.push('p.purchase_date <= ?');
    params.push(filters.endDate);
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const purchases = await query<RowDataPacket[]>(
    `SELECT p.*, s.name AS supplier_name, s.phone AS supplier_phone,
       (SELECT COUNT(*) FROM purchase_items pi WHERE pi.purchase_id = p.id) AS item_count
     FROM purchases p
     JOIN suppliers s ON s.id = p.supplier_id
     ${whereSql}
     ORDER BY p.purchase_date DESC, p.id DESC
     LIMIT 300`,
    params
  );

  if (purchases.length > 0) {
    const ids = purchases.map((p) => Number(p.id));
    const ph = ids.map(() => '?').join(',');
    const itemRows = await query<RowDataPacket[]>(
      `SELECT pi.*, i.name AS item_name, i.unit
       FROM purchase_items pi
       JOIN inventory_items i ON i.id = pi.inventory_item_id
       WHERE pi.purchase_id IN (${ph})`,
      ids
    );
    const map = new Map<number, RowDataPacket[]>();
    for (const r of itemRows) {
      const pid = Number(r.purchase_id);
      if (!map.has(pid)) map.set(pid, []);
      map.get(pid)!.push(r);
    }
    return purchases.map((p) => ({ ...p, items: map.get(Number(p.id)) || [] }));
  }

  return purchases;
}

export async function createPurchase(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const supplierId = requirePositiveInt(body.supplier_id, 'Supplier');
  const purchaseDate = requireDateString(body.purchase_date, 'Purchase Date', getIstDateString());
  const paymentMode = requireEnum(body.payment_mode, PAYMENT_MODES, 'Payment Mode', 'Cash');
  const amountPaid = round2(requireNonNegativeNumber(body.amount_paid, 'Amount Paid', 0));
  const invoiceFileId = body.invoice_file_id ? Number(body.invoice_file_id) : null;
  const notes = optionalString(body.notes, 1000);
  const rawItems = Array.isArray(body.items) ? body.items : [];
  if (rawItems.length === 0) {
    throw new HttpError(400, 'Add at least one inventory item to record a purchase.');
  }

  const purchaseNumber = generateShortCode('PUR');

  const purchaseId = await withTransaction(async (conn) => {
    const [supRows] = await conn.query<RowDataPacket[]>(
      'SELECT * FROM suppliers WHERE id = ? FOR UPDATE',
      [supplierId]
    );
    if (!supRows[0]) throw new HttpError(404, 'Supplier not found.');

    let totalAmount = 0;
    const normItems: { inventoryItemId: number; qty: number; unitPrice: number; lineTotal: number }[] = [];

    for (const raw of rawItems as Record<string, unknown>[]) {
      const invId = requirePositiveInt(raw.inventory_item_id, 'Inventory Item');
      const qty = round2(requirePositiveNumber(raw.quantity, 'Quantity'));
      const unitPrice = round4(requireNonNegativeNumber(raw.unit_price, 'Unit Price', 0));
      const lineTotal = round2(qty * unitPrice);
      totalAmount = round2(totalAmount + lineTotal);
      normItems.push({ inventoryItemId: invId, qty, unitPrice, lineTotal });
    }

    if (amountPaid > totalAmount) {
      throw new HttpError(400, `Amount paid (₹${amountPaid}) cannot exceed total purchase (₹${totalAmount}).`);
    }
    const balance = round2(totalAmount - amountPaid);

    const [purRes] = await conn.execute<ResultSetHeader>(
      `INSERT INTO purchases (
        purchase_number, supplier_id, purchase_date, total_amount, amount_paid, balance_amount,
        payment_mode, invoice_file_id, notes, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [purchaseNumber, supplierId, purchaseDate, totalAmount, amountPaid, balance, paymentMode, invoiceFileId, notes, actorId]
    );
    const createdPurchaseId = purRes.insertId;

    for (const item of normItems) {
      await conn.execute(
        `INSERT INTO purchase_items (purchase_id, inventory_item_id, quantity, unit_price, line_total)
         VALUES (?, ?, ?, ?, ?)`,
        [createdPurchaseId, item.inventoryItemId, item.qty, item.unitPrice, item.lineTotal]
      );

      const [invRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM inventory_items WHERE id = ? FOR UPDATE',
        [item.inventoryItemId]
      );
      const inv = invRows[0];
      if (!inv) throw new HttpError(404, `Inventory item #${item.inventoryItemId} not found.`);

      const newPurchased = round2(Number(inv.total_purchased) + item.qty);
      const newClosing = round2(
        Number(inv.opening_stock) + newPurchased - Number(inv.total_used) - Number(inv.total_wastage)
      );

      await conn.execute(
        `UPDATE inventory_items SET total_purchased = ?, closing_stock = ?, unit_cost = ? WHERE id = ?`,
        [newPurchased, newClosing, item.unitPrice > 0 ? item.unitPrice : inv.unit_cost, item.inventoryItemId]
      );

      await conn.execute(
        `INSERT INTO inventory_transactions (
          inventory_item_id, txn_type, quantity, balance_after, unit_cost, reference_type, reference_id, reason, created_by
        ) VALUES (?, 'Purchase', ?, ?, ?, 'purchase', ?, ?, ?)`,
        [item.inventoryItemId, item.qty, newClosing, item.unitPrice, createdPurchaseId, `Purchase ${purchaseNumber}`, actorId]
      );
    }

    await conn.execute(
      `UPDATE suppliers
       SET total_purchased = total_purchased + ?,
           total_paid = total_paid + ?,
           balance_payable = GREATEST(0, total_purchased - total_paid)
       WHERE id = ?`,
      [totalAmount, amountPaid, supplierId]
    );

    if (amountPaid > 0) {
      await conn.execute(
        `INSERT INTO cashbook_entries (
          entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
        ) VALUES (?, ?, 'Supplier Payment', 'Outflow', ?, ?, 'purchase', ?, ?)`,
        [purchaseDate, paymentMode, amountPaid, `Purchase ${purchaseNumber} (${supRows[0].name})`, createdPurchaseId, actorId]
      );
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_PURCHASE',
      entityType: 'purchases',
      entityId: createdPurchaseId,
      summary: `Recorded Purchase ${purchaseNumber} — ₹${totalAmount}, Paid ₹${amountPaid}`,
      ipAddress: ip,
    });

    return createdPurchaseId;
  });

  const rows = await listPurchases({});
  return rows.find((p) => Number(p.id) === purchaseId);
}

export async function paySupplierBalance(
  supplierId: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  const amount = round2(requirePositiveNumber(body.amount, 'Payment amount'));
  const paymentMode = requireEnum(body.payment_mode, PAYMENT_MODES, 'Payment Mode', 'Cash');
  const payDate = requireDateString(body.payment_date, 'Payment Date', getIstDateString());
  const notes = optionalString(body.notes, 255);

  await withTransaction(async (conn) => {
    const [supRows] = await conn.query<RowDataPacket[]>('SELECT * FROM suppliers WHERE id = ? FOR UPDATE', [supplierId]);
    const sup = supRows[0];
    if (!sup) throw new HttpError(404, 'Supplier not found.');

    const bal = round2(sup.balance_payable);
    if (amount > bal) {
      throw new HttpError(400, `Payment ₹${amount} exceeds payable balance ₹${bal}.`);
    }

    await conn.execute(
      'UPDATE suppliers SET total_paid = total_paid + ?, balance_payable = GREATEST(0, balance_payable - ?) WHERE id = ?',
      [amount, amount, supplierId]
    );

    await conn.execute(
      `INSERT INTO cashbook_entries (
        entry_date, channel, entry_type, direction, amount, description, reference_type, reference_id, created_by
      ) VALUES (?, ?, 'Supplier Payment', 'Outflow', ?, ?, 'supplier', ?, ?)`,
      [payDate, paymentMode, amount, notes || `Supplier Payment to ${sup.name}`, supplierId, actorId]
    );

    await logAudit(conn, {
      userId: actorId,
      action: 'SUPPLIER_PAYMENT',
      entityType: 'suppliers',
      entityId: supplierId,
      summary: `Paid ₹${amount} (${paymentMode}) to supplier ${sup.name}`,
      ipAddress: ip,
    });
  });
}
