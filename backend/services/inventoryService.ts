import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { generateShortCode, round2, round4 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireEnum,
  requireNonNegativeNumber,
  requireString,
} from '../validators/common.ts';

export const INVENTORY_CATEGORIES = [
  'A4 Paper',
  'A3 Paper',
  'A5 Paper',
  'Photo Paper',
  'Ivory Paper',
  'Card Paper',
  'GSM Material',
  'Ink',
  'Packaging',
  'Books',
  'Bookmarks',
  'Other Stock',
] as const;

export async function listInventory(filters: {
  search?: string;
  category?: string;
  lowStockOnly?: boolean;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.search) {
    where.push('(i.name LIKE ? OR i.item_code LIKE ? OR i.gsm LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.category && INVENTORY_CATEGORIES.includes(filters.category as (typeof INVENTORY_CATEGORIES)[number])) {
    where.push('i.category = ?');
    params.push(filters.category);
  }
  if (filters.lowStockOnly) {
    where.push('i.closing_stock <= i.reorder_level');
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  return query<RowDataPacket[]>(
    `SELECT i.*, s.name AS supplier_name,
       (CASE WHEN i.closing_stock <= i.reorder_level THEN 1 ELSE 0 END) AS is_low_stock,
       ROUND(i.closing_stock * i.unit_cost, 2) AS stock_value
     FROM inventory_items i
     LEFT JOIN suppliers s ON s.id = i.preferred_supplier_id
     ${whereSql}
     ORDER BY is_low_stock DESC, i.name ASC`,
    params
  );
}

export async function createInventoryItem(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Item Name', 150);
  const category = requireEnum(body.category, INVENTORY_CATEGORIES, 'Inventory Category', 'A4 Paper');
  const gsm = optionalString(body.gsm, 40);
  const unit = requireString(body.unit || 'Sheets', 'Unit', 40);
  const openingStock = round2(requireNonNegativeNumber(body.opening_stock, 'Opening Stock', 0));
  const reorderLevel = round2(requireNonNegativeNumber(body.reorder_level, 'Reorder Level', 50));
  const unitCost = round4(requireNonNegativeNumber(body.unit_cost, 'Unit Cost', 0));
  const supplierId = body.preferred_supplier_id ? Number(body.preferred_supplier_id) : null;
  const notes = optionalString(body.notes, 1000);
  const code = generateShortCode('STK');

  const itemId = await withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO inventory_items (
        item_code, name, category, gsm, unit, opening_stock,
        total_purchased, total_used, total_wastage, closing_stock,
        reorder_level, unit_cost, preferred_supplier_id, notes
      ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?, ?, ?)`,
      [code, name, category, gsm, unit, openingStock, openingStock, reorderLevel, unitCost, supplierId, notes]
    );

    if (openingStock > 0) {
      await conn.execute(
        `INSERT INTO inventory_transactions (
          inventory_item_id, txn_type, quantity, balance_after, unit_cost, reason, created_by
        ) VALUES (?, 'Opening', ?, ?, ?, 'Initial opening stock', ?)`,
        [res.insertId, openingStock, openingStock, unitCost, actorId]
      );
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_INVENTORY_ITEM',
      entityType: 'inventory_items',
      entityId: res.insertId,
      summary: `Created stock item ${name} (Opening: ${openingStock} ${unit})`,
      ipAddress: ip,
    });

    return res.insertId;
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM inventory_items WHERE id = ? LIMIT 1', [itemId]);
  return rows[0];
}

export async function recordStockMovement(
  itemId: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  const txnType = requireEnum(body.txn_type, ['Usage', 'Wastage', 'Adjustment'] as const, 'Transaction Type');
  const rawQty = Number(body.quantity);
  if (!Number.isFinite(rawQty) || rawQty === 0) {
    throw new HttpError(400, 'Quantity must be non-zero.');
  }
  const reason = requireString(body.reason || `${txnType} recorded`, 'Reason / Audit Note', 255);
  const referenceType = optionalString(body.reference_type, 40);
  const referenceId = body.reference_id ? Number(body.reference_id) : null;

  return withTransaction(async (conn) => {
    const [rows] = await conn.query<RowDataPacket[]>(
      'SELECT * FROM inventory_items WHERE id = ? FOR UPDATE',
      [itemId]
    );
    const item = rows[0];
    if (!item) throw new HttpError(404, 'Inventory item not found.');

    let opening = round2(item.opening_stock);
    let purchased = round2(item.total_purchased);
    let used = round2(item.total_used);
    let wastage = round2(item.total_wastage);
    let newClosing = round2(item.closing_stock);

    if (txnType === 'Usage') {
      const qty = Math.abs(rawQty);
      if (qty > newClosing) {
        throw new HttpError(400, `Insufficient stock (${newClosing} ${item.unit} available).`);
      }
      used = round2(used + qty);
      newClosing = round2(opening + purchased - used - wastage);
    } else if (txnType === 'Wastage') {
      const qty = Math.abs(rawQty);
      if (qty > newClosing) {
        throw new HttpError(400, `Wastage (${qty}) exceeds available stock (${newClosing}).`);
      }
      wastage = round2(wastage + qty);
      newClosing = round2(opening + purchased - used - wastage);
    } else {
      // Manual audit adjustment: adjust opening/purchased baseline or direct delta so formula stays consistent
      const delta = round2(rawQty);
      if (newClosing + delta < 0) {
        throw new HttpError(400, 'Adjustment cannot reduce closing stock below zero.');
      }
      if (delta >= 0) {
        purchased = round2(purchased + delta);
      } else {
        used = round2(used + Math.abs(delta));
      }
      newClosing = round2(opening + purchased - used - wastage);
    }

    await conn.execute(
      `UPDATE inventory_items
       SET total_purchased = ?, total_used = ?, total_wastage = ?, closing_stock = ?
       WHERE id = ?`,
      [purchased, used, wastage, newClosing, itemId]
    );

    await conn.execute(
      `INSERT INTO inventory_transactions (
        inventory_item_id, txn_type, quantity, balance_after, unit_cost, reference_type, reference_id, reason, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [itemId, txnType, rawQty, newClosing, item.unit_cost, referenceType, referenceId, reason, actorId]
    );

    await logAudit(conn, {
      userId: actorId,
      action: `INVENTORY_${txnType.toUpperCase()}`,
      entityType: 'inventory_items',
      entityId: itemId,
      summary: `${txnType} of ${rawQty} ${item.unit} on ${item.name} -> Closing: ${newClosing}`,
      ipAddress: ip,
    });

    const [updated] = await conn.query<RowDataPacket[]>('SELECT * FROM inventory_items WHERE id = ? LIMIT 1', [itemId]);
    return updated[0];
  });
}

export async function updateInventoryItemMeta(itemId: number, body: Record<string, unknown>) {
  const existing = await query<RowDataPacket[]>('SELECT id FROM inventory_items WHERE id = ? LIMIT 1', [itemId]);
  if (!existing[0]) throw new HttpError(404, 'Inventory item not found.');

  await query(
    `UPDATE inventory_items SET
      name = COALESCE(?, name),
      reorder_level = COALESCE(?, reorder_level),
      unit_cost = COALESCE(?, unit_cost),
      preferred_supplier_id = COALESCE(?, preferred_supplier_id),
      notes = COALESCE(?, notes)
     WHERE id = ?`,
    [
      body.name !== undefined ? requireString(body.name, 'Name', 150) : null,
      body.reorder_level !== undefined ? round2(requireNonNegativeNumber(body.reorder_level, 'Reorder Level')) : null,
      body.unit_cost !== undefined ? round4(requireNonNegativeNumber(body.unit_cost, 'Unit Cost')) : null,
      body.preferred_supplier_id !== undefined ? (body.preferred_supplier_id ? Number(body.preferred_supplier_id) : null) : null,
      body.notes !== undefined ? optionalString(body.notes, 1000) : null,
      itemId,
    ]
  );
}

export async function listInventoryTransactions(itemId?: number) {
  const where = itemId ? 'WHERE t.inventory_item_id = ?' : '';
  const params = itemId ? [itemId] : [];
  return query<RowDataPacket[]>(
    `SELECT t.*, i.name AS item_name, i.unit, u.full_name AS created_by_name
     FROM inventory_transactions t
     JOIN inventory_items i ON i.id = t.inventory_item_id
     LEFT JOIN users u ON u.id = t.created_by
     ${where}
     ORDER BY t.created_at DESC, t.id DESC
     LIMIT 300`,
    params
  );
}
