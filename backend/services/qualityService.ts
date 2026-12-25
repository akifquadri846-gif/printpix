import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { getIstDateString, round2 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireDateString,
  requireNonNegativeNumber,
  requirePositiveInt,
  requireString,
} from '../validators/common.ts';

export async function listQualityLogs(month?: string) {
  const where = month && /^\d{4}-\d{2}$/.test(month) ? "WHERE DATE_FORMAT(q.log_date, '%Y-%m') = ?" : '';
  const params = where ? [month] : [];

  const logs = await query<RowDataPacket[]>(
    `SELECT q.*, o.order_number, c.name AS customer_name, i.name AS inventory_item_name
     FROM quality_logs q
     JOIN orders o ON o.id = q.order_id
     JOIN customers c ON c.id = o.customer_id
     LEFT JOIN inventory_items i ON i.id = q.inventory_item_id
     ${where}
     ORDER BY q.log_date DESC, q.id DESC
     LIMIT 300`,
    params
  );

  const monthlyStats = await query<RowDataPacket[]>(
    `SELECT DATE_FORMAT(log_date, '%Y-%m') AS month_key,
       COUNT(*) AS incidents,
       COALESCE(SUM(affected_quantity), 0) AS total_affected,
       COALESCE(SUM(reprint_quantity), 0) AS total_reprints,
       COALESCE(SUM(additional_cost), 0) AS total_additional_cost,
       COALESCE(SUM(wastage_stock_qty), 0) AS total_stock_wasted
     FROM quality_logs
     GROUP BY DATE_FORMAT(log_date, '%Y-%m')
     ORDER BY month_key DESC
     LIMIT 12`
  );

  return { logs, monthlyStats };
}

export async function createQualityLog(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const orderId = requirePositiveInt(body.order_id, 'Order');
  const logDate = requireDateString(body.log_date, 'Log Date', getIstDateString());
  const defect = requireString(body.defect, 'Defect', 180);
  const reason = requireString(body.reason, 'Reason', 255);
  const affectedQty = Math.round(requireNonNegativeNumber(body.affected_quantity, 'Affected Quantity', 0));
  const reprintQty = Math.round(requireNonNegativeNumber(body.reprint_quantity, 'Reprint Quantity', 0));
  const additionalCost = round2(requireNonNegativeNumber(body.additional_cost, 'Additional Cost', 0));
  const inventoryItemId = body.inventory_item_id ? Number(body.inventory_item_id) : null;
  const wastageStockQty = round2(requireNonNegativeNumber(body.wastage_stock_qty, 'Wasted Stock Quantity', 0));
  const correctiveAction = optionalString(body.corrective_action, 1000);

  const logId = await withTransaction(async (conn) => {
    const [ordRows] = await conn.query<RowDataPacket[]>('SELECT order_number FROM orders WHERE id = ? LIMIT 1', [orderId]);
    if (!ordRows[0]) throw new HttpError(404, 'Order not found.');

    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO quality_logs (
        order_id, log_date, defect, reason, affected_quantity, reprint_quantity,
        additional_cost, inventory_item_id, wastage_stock_qty, corrective_action, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        orderId,
        logDate,
        defect,
        reason,
        affectedQty,
        reprintQty,
        additionalCost,
        inventoryItemId,
        wastageStockQty,
        correctiveAction,
        actorId,
      ]
    );

    // Deduct wasted materials from inventory if linked
    if (inventoryItemId && wastageStockQty > 0) {
      const [invRows] = await conn.query<RowDataPacket[]>(
        'SELECT * FROM inventory_items WHERE id = ? FOR UPDATE',
        [inventoryItemId]
      );
      const inv = invRows[0];
      if (!inv) throw new HttpError(404, 'Linked inventory item not found.');
      const available = round2(inv.closing_stock);
      if (wastageStockQty > available) {
        throw new HttpError(400, `Wastage (${wastageStockQty}) exceeds available stock (${available}).`);
      }
      const newWastage = round2(Number(inv.total_wastage) + wastageStockQty);
      const newClosing = round2(
        Number(inv.opening_stock) + Number(inv.total_purchased) - Number(inv.total_used) - newWastage
      );

      await conn.execute(
        'UPDATE inventory_items SET total_wastage = ?, closing_stock = ? WHERE id = ?',
        [newWastage, newClosing, inventoryItemId]
      );

      await conn.execute(
        `INSERT INTO inventory_transactions (
          inventory_item_id, txn_type, quantity, balance_after, unit_cost, reference_type, reference_id, reason, created_by
        ) VALUES (?, 'Wastage', ?, ?, ?, 'quality_log', ?, ?, ?)`,
        [
          inventoryItemId,
          wastageStockQty,
          newClosing,
          inv.unit_cost,
          res.insertId,
          `Reprint wastage (${ordRows[0].order_number}): ${defect}`,
          actorId,
        ]
      );
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_QUALITY_LOG',
      entityType: 'quality_logs',
      entityId: res.insertId,
      summary: `Logged reprint/defect on ${ordRows[0].order_number}: ${defect} (Reprint: ${reprintQty})`,
      ipAddress: ip,
    });

    return res.insertId;
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM quality_logs WHERE id = ? LIMIT 1', [logId]);
  return rows[0];
}
