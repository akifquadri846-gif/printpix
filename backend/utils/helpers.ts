import crypto from 'crypto';
import { PoolConnection, RowDataPacket } from 'mysql2/promise';

export function generateUid(): string {
  return crypto.randomUUID();
}

export function round2(val: unknown): number {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function round4(val: unknown): number {
  const num = Number(val || 0);
  if (!Number.isFinite(num)) return 0;
  return Math.round((num + Number.EPSILON) * 10000) / 10000;
}

export function getIstDateString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  return `${year}-${month}-${day}`;
}

export function getIstDateTimeString(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  }).formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value || '00';
  return `${get('year')}-${get('month')}-${get('day')} ${get('hour')}:${get('minute')}:${get('second')}`;
}

export function formatInr(amount: unknown): string {
  const num = round2(amount);
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(num);
}

type SeqType = 'invoice' | 'order' | 'quotation' | 'sale' | 'receipt';

const SEQ_MAP: Record<SeqType, { seqCol: string; prefixCol: string; fallbackPrefix: string }> = {
  invoice: { seqCol: 'next_invoice_seq', prefixCol: 'invoice_prefix', fallbackPrefix: 'INV' },
  order: { seqCol: 'next_order_seq', prefixCol: 'order_prefix', fallbackPrefix: 'ORD' },
  quotation: { seqCol: 'next_quotation_seq', prefixCol: 'quotation_prefix', fallbackPrefix: 'QTN' },
  sale: { seqCol: 'next_sale_seq', prefixCol: 'sale_prefix', fallbackPrefix: 'POS' },
  receipt: { seqCol: 'next_receipt_seq', prefixCol: 'receipt_prefix', fallbackPrefix: 'RCP' },
};

export async function generateSequenceNumber(conn: PoolConnection, type: SeqType): Promise<string> {
  const cfg = SEQ_MAP[type];
  const [rows] = await conn.query<RowDataPacket[]>(
    `SELECT ${cfg.seqCol} AS seq_val, ${cfg.prefixCol} AS prefix_val FROM business_settings WHERE id = 1 FOR UPDATE`
  );
  const row = rows[0];
  const seq = Number(row?.seq_val || 1001);
  const prefix = String(row?.prefix_val || cfg.fallbackPrefix).trim().toUpperCase();

  await conn.query(`UPDATE business_settings SET ${cfg.seqCol} = ? WHERE id = 1`, [seq + 1]);

  const dateTag = getIstDateString().replace(/-/g, '').slice(2, 6); // YYMM
  return `${prefix}-${dateTag}-${String(seq).padStart(4, '0')}`;
}

export function generateShortCode(prefix: string): string {
  const rand = crypto.randomBytes(3).toString('hex').toUpperCase();
  return `${prefix}-${rand}`;
}
