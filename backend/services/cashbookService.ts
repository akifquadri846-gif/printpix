import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { getIstDateString, round2 } from '../utils/helpers.ts';
import {
  HttpError,
  requireDateString,
  requireEnum,
  requirePositiveNumber,
  requireString,
} from '../validators/common.ts';
import { PAYMENT_MODES } from './salesService.ts';

export const MANUAL_CASHBOOK_TYPES = [
  'Opening',
  'Cash Received',
  'Cash Expense',
  'Supplier Payment',
  'Refund',
  'Owner Withdrawal',
  'Adjustment',
] as const;

export async function getCashbook(filters: {
  startDate?: string;
  endDate?: string;
  channel?: string;
}) {
  const startDate = filters.startDate || getIstDateString();
  const endDate = filters.endDate || startDate;

  // Opening balance prior to startDate for each channel
  const openingRows = await query<RowDataPacket[]>(
    `SELECT channel,
       COALESCE(SUM(CASE WHEN direction = 'Inflow' THEN amount ELSE -amount END), 0) AS opening_balance
     FROM cashbook_entries
     WHERE entry_date < ?
     GROUP BY channel`,
    [startDate]
  );

  const channels = ['Cash', 'UPI', 'Bank', 'Other'] as const;
  const summaryByChannel: Record<string, { opening: number; inflows: number; outflows: number; closing: number }> = {};
  for (const ch of channels) {
    summaryByChannel[ch] = { opening: 0, inflows: 0, outflows: 0, closing: 0 };
  }
  for (const r of openingRows) {
    const ch = String(r.channel);
    if (summaryByChannel[ch]) {
      summaryByChannel[ch].opening = round2(r.opening_balance);
    }
  }

  const periodAggRows = await query<RowDataPacket[]>(
    `SELECT channel,
       COALESCE(SUM(CASE WHEN direction = 'Inflow' THEN amount ELSE 0 END), 0) AS inflows,
       COALESCE(SUM(CASE WHEN direction = 'Outflow' THEN amount ELSE 0 END), 0) AS outflows
     FROM cashbook_entries
     WHERE entry_date >= ? AND entry_date <= ?
     GROUP BY channel`,
    [startDate, endDate]
  );
  for (const r of periodAggRows) {
    const ch = String(r.channel);
    if (summaryByChannel[ch]) {
      summaryByChannel[ch].inflows = round2(r.inflows);
      summaryByChannel[ch].outflows = round2(r.outflows);
    }
  }

  let totalOpening = 0;
  let totalInflows = 0;
  let totalOutflows = 0;
  for (const ch of channels) {
    const s = summaryByChannel[ch];
    s.closing = round2(s.opening + s.inflows - s.outflows);
    totalOpening = round2(totalOpening + s.opening);
    totalInflows = round2(totalInflows + s.inflows);
    totalOutflows = round2(totalOutflows + s.outflows);
  }

  const where: string[] = ['c.entry_date >= ? AND c.entry_date <= ?'];
  const params: unknown[] = [startDate, endDate];
  if (filters.channel && PAYMENT_MODES.includes(filters.channel as (typeof PAYMENT_MODES)[number])) {
    where.push('c.channel = ?');
    params.push(filters.channel);
  }

  const entries = await query<RowDataPacket[]>(
    `SELECT c.*, u.full_name AS created_by_name
     FROM cashbook_entries c
     LEFT JOIN users u ON u.id = c.created_by
     WHERE ${where.join(' AND ')}
     ORDER BY c.entry_date DESC, c.id DESC
     LIMIT 400`,
    params
  );

  // Breakdown of outflows by entry_type for the Cashbook Register cards
  const breakdownRows = await query<RowDataPacket[]>(
    `SELECT entry_type, direction, COALESCE(SUM(amount), 0) AS total
     FROM cashbook_entries
     WHERE entry_date >= ? AND entry_date <= ?
       ${filters.channel && PAYMENT_MODES.includes(filters.channel as (typeof PAYMENT_MODES)[number]) ? 'AND channel = ?' : ''}
     GROUP BY entry_type, direction`,
    filters.channel && PAYMENT_MODES.includes(filters.channel as (typeof PAYMENT_MODES)[number])
      ? [startDate, endDate, filters.channel]
      : [startDate, endDate]
  );

  return {
    startDate,
    endDate,
    totals: {
      opening: totalOpening,
      inflows: totalInflows,
      outflows: totalOutflows,
      closing: round2(totalOpening + totalInflows - totalOutflows),
    },
    channels: summaryByChannel,
    breakdown: breakdownRows,
    entries,
  };
}

export async function createCashbookEntry(
  body: Record<string, unknown>,
  actorId: number,
  actorRole: string,
  ip: string | null
) {
  const entryDate = requireDateString(body.entry_date, 'Entry Date', getIstDateString());
  const channel = requireEnum(body.channel, PAYMENT_MODES, 'Channel', 'Cash');
  const entryType = requireEnum(body.entry_type, MANUAL_CASHBOOK_TYPES, 'Entry Type');
  const amount = round2(requirePositiveNumber(body.amount, 'Amount'));
  const description = requireString(body.description, 'Description', 255);

  if (entryType === 'Owner Withdrawal' && actorRole !== 'Owner') {
    throw new HttpError(403, 'Only the Owner can record Owner Withdrawals.');
  }

  let direction: 'Inflow' | 'Outflow' = 'Inflow';
  if (['Cash Expense', 'Supplier Payment', 'Refund', 'Owner Withdrawal'].includes(entryType)) {
    direction = 'Outflow';
  } else if (entryType === 'Adjustment') {
    direction = requireEnum(body.direction, ['Inflow', 'Outflow'] as const, 'Direction', 'Inflow');
  }

  const entryId = await withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO cashbook_entries (
        entry_date, channel, entry_type, direction, amount, description, reference_type, created_by
      ) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?)`,
      [entryDate, channel, entryType, direction, amount, description, actorId]
    );

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_CASHBOOK_ENTRY',
      entityType: 'cashbook_entries',
      entityId: res.insertId,
      summary: `${entryType} (${channel} ${direction}) ₹${amount}: ${description}`,
      ipAddress: ip,
    });

    return res.insertId;
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM cashbook_entries WHERE id = ? LIMIT 1', [entryId]);
  return rows[0];
}
