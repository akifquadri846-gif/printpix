import fs from 'fs';
import PDFDocument from 'pdfkit';
import { RowDataPacket } from 'mysql2/promise';
import { resolveSafeRelativeStoragePath } from '../config/storage.ts';
import { query } from '../database/mysql.ts';
import { saveBufferToStorage } from '../services/fileService.ts';
import { round2 } from '../utils/helpers.ts';
import { HttpError } from '../validators/common.ts';

function money(val: unknown): string {
  return `Rs. ${round2(val).toFixed(2)}`;
}

async function renderPdfBuffer(buildFn: (doc: InstanceType<typeof PDFDocument>) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ autoFirstPage: false });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    buildFn(doc);
    doc.end();
  });
}

async function resolveLogoPath(logoFileId: unknown): Promise<string | null> {
  if (!logoFileId) return null;
  try {
    const rows = await query<RowDataPacket[]>(
      'SELECT relative_path, extension FROM files WHERE id = ? LIMIT 1',
      [Number(logoFileId)]
    );
    const f = rows[0];
    if (!f) return null;
    const ext = String(f.extension || '').toLowerCase();
    if (!['png', 'jpg', 'jpeg'].includes(ext)) return null;
    const absPath = resolveSafeRelativeStoragePath(String(f.relative_path));
    return fs.existsSync(absPath) ? absPath : null;
  } catch {
    return null;
  }
}

async function archiveOnceIfMissing(opts: {
  buffer: Buffer;
  filename: string;
  category: 'invoices' | 'receipts';
  entityType: string;
  entityId: number;
  description: string;
  userId: number;
}): Promise<void> {
  const existing = await query<RowDataPacket[]>(
    'SELECT id FROM files WHERE category = ? AND entity_type = ? AND entity_id = ? LIMIT 1',
    [opts.category, opts.entityType, opts.entityId]
  );
  if (existing.length > 0) return;

  await saveBufferToStorage({
    buffer: opts.buffer,
    originalName: opts.filename,
    mimeType: 'application/pdf',
    category: opts.category,
    entityType: opts.entityType,
    entityId: opts.entityId,
    description: opts.description,
    userId: opts.userId,
  });
}

export async function generateA4DocumentPdf(opts: {
  sourceType: 'sale' | 'order';
  sourceId: number;
  userId: number;
  archiveToStorage?: boolean;
}): Promise<{ buffer: Buffer; filename: string }> {
  const settingsRows = await query<RowDataPacket[]>('SELECT * FROM business_settings WHERE id = 1 LIMIT 1');
  const biz: Record<string, unknown> = settingsRows[0] || {};
  const logoPath = await resolveLogoPath(biz.logo_file_id);

  let docNumber = '';
  let docDate = '';
  let customerName = '';
  let customerPhone = '';
  let customerAddress = '';
  let subtotal = 0;
  let discount = 0;
  let tax = 0;
  let total = 0;
  let paid = 0;
  let balance = 0;
  let items: { name: string; qty: number; rate: number; total: number }[] = [];
  let extraLines: string[] = [];

  if (opts.sourceType === 'sale') {
    const sRows = await query<RowDataPacket[]>(
      `SELECT s.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address
       FROM sales s JOIN customers c ON c.id = s.customer_id WHERE s.id = ? LIMIT 1`,
      [opts.sourceId]
    );
    const s = sRows[0];
    if (!s) throw new HttpError(404, 'Sale not found.');

    const siRows = await query<RowDataPacket[]>('SELECT * FROM sale_items WHERE sale_id = ?', [opts.sourceId]);
    docNumber = String(s.sale_number);
    docDate = String(s.sale_date).slice(0, 10);
    customerName = String(s.customer_name);
    customerPhone = String(s.customer_phone || '');
    customerAddress = String(s.customer_address || '');
    subtotal = round2(s.subtotal);
    discount = round2(s.discount_amount);
    tax = round2(s.tax_amount);
    total = round2(s.total_amount);
    paid = round2(s.payment_received);
    balance = round2(s.balance_amount);
    items = siRows.map((it) => ({
      name: String(it.product_name),
      qty: Number(it.quantity),
      rate: round2(it.unit_price),
      total: round2(it.line_total),
    }));
  } else {
    const oRows = await query<RowDataPacket[]>(
      `SELECT o.*, c.name AS customer_name, c.phone AS customer_phone, c.address AS customer_address, d.name AS dept_name
       FROM orders o
       JOIN customers c ON c.id = o.customer_id
       JOIN departments d ON d.id = o.department_id
       WHERE o.id = ? LIMIT 1`,
      [opts.sourceId]
    );
    const o = oRows[0];
    if (!o) throw new HttpError(404, 'Order not found.');

    const oiRows = await query<RowDataPacket[]>('SELECT * FROM order_items WHERE order_id = ?', [opts.sourceId]);
    docNumber = String(o.order_number);
    docDate = String(o.order_date).slice(0, 10);
    customerName = String(o.customer_name);
    customerPhone = String(o.customer_phone || '');
    customerAddress = String(o.customer_address || '');
    discount = round2(o.discount_amount);
    tax = round2(o.tax_amount);
    total = round2(o.total_quotation);
    paid = round2(o.amount_received);
    balance = round2(o.balance_amount);

    items = oiRows.map((it) => ({
      name: String(it.item_name),
      qty: Number(it.quantity),
      rate: round2(it.unit_price),
      total: round2(it.line_total),
    }));
    if (Number(o.design_charges) > 0) items.push({ name: 'Design Charges', qty: 1, rate: round2(o.design_charges), total: round2(o.design_charges) });
    if (Number(o.printing_charges) > 0) items.push({ name: 'Printing Charges', qty: 1, rate: round2(o.printing_charges), total: round2(o.printing_charges) });
    if (Number(o.delivery_charges) > 0) items.push({ name: 'Delivery Charges', qty: 1, rate: round2(o.delivery_charges), total: round2(o.delivery_charges) });

    subtotal = round2(items.reduce((acc, i) => acc + i.total, 0));
    extraLines = [
      `Department: ${o.dept_name} | Status: ${o.status}`,
      o.paper_size || o.gsm || o.finishing
        ? `Specs: ${[o.paper_size, o.gsm, o.color_mode, o.sides_mode, o.finishing].filter(Boolean).join(' · ')}`
        : '',
    ].filter(Boolean);
  }

  const buffer = await renderPdfBuffer((doc) => {
    doc.addPage({ size: 'A4', margin: 42 });

    // Navy Header Banner
    doc.rect(42, 42, 511, 78).fill('#0F213E');

    let headerTextX = 58;
    if (logoPath) {
      try {
        doc.image(logoPath, 54, 54, { fit: [52, 52] });
        headerTextX = 116;
      } catch {
        headerTextX = 58;
      }
    }

    const bizTitleWidth = 365 - headerTextX;
    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(17).text(String(biz.business_name || "AKIF'S CREATIVE HUB"), headerTextX, 55, {
      width: bizTitleWidth,
    });
    doc.font('Helvetica').fontSize(9.5).fillColor('#CBD5E1').text(String(biz.tagline || 'Printing • Publishing • Creative Solutions'), headerTextX, 77, {
      width: bizTitleWidth,
    });
    if (biz.gstin) {
      doc.text(`GSTIN: ${biz.gstin}`, headerTextX, 93, { width: bizTitleWidth });
    }

    doc.fillColor('#FFFFFF').font('Helvetica-Bold').fontSize(14).text(opts.sourceType === 'order' ? 'ORDER INVOICE' : 'TAX / RETAIL INVOICE', 370, 56, { align: 'right', width: 168 });
    doc.font('Helvetica').fontSize(9.5).text(`No: ${docNumber}`, 370, 76, { align: 'right', width: 168 });
    doc.text(`Date: ${docDate}`, 370, 91, { align: 'right', width: 168 });

    // Business & Customer Details (measured heights prevent overlap)
    const startY = 136;
    doc.fillColor('#0F172A').font('Helvetica-Bold').fontSize(10).text('BILL FROM', 42, startY);
    doc.text('BILL TO', 310, startY);

    let leftY = startY + 16;
    let rightY = startY + 16;

    doc.font('Helvetica').fontSize(9.5).fillColor('#334155');
    const bizNameStr = String(biz.business_name || "AKIF'S CREATIVE HUB");
    doc.text(bizNameStr, 42, leftY, { width: 245 });
    leftY += doc.heightOfString(bizNameStr, { width: 245 }) + 3;

    if (biz.address) {
      const addrStr = String(biz.address);
      doc.text(addrStr, 42, leftY, { width: 245 });
      leftY += doc.heightOfString(addrStr, { width: 245 }) + 3;
    }
    if (biz.phone) {
      const phStr = `Phone: ${biz.phone}`;
      doc.text(phStr, 42, leftY, { width: 245 });
      leftY += doc.heightOfString(phStr, { width: 245 }) + 3;
    }
    if (biz.email) {
      const emStr = `Email: ${biz.email}`;
      doc.text(emStr, 42, leftY, { width: 245 });
      leftY += doc.heightOfString(emStr, { width: 245 }) + 3;
    }

    doc.text(customerName, 310, rightY, { width: 235 });
    rightY += doc.heightOfString(customerName, { width: 235 }) + 3;
    if (customerPhone) {
      const cPh = `Phone: ${customerPhone}`;
      doc.text(cPh, 310, rightY, { width: 235 });
      rightY += doc.heightOfString(cPh, { width: 235 }) + 3;
    }
    if (customerAddress) {
      doc.text(customerAddress, 310, rightY, { width: 235 });
      rightY += doc.heightOfString(customerAddress, { width: 235 }) + 3;
    }

    let y = Math.max(leftY, rightY, 200) + 8;
    for (const line of extraLines) {
      doc.font('Helvetica').fontSize(9).fillColor('#475569');
      const h = doc.heightOfString(line, { width: 511 });
      doc.text(line, 42, y, { width: 511 });
      y += h + 5;
    }

    y += 8;
    // Table Header
    const drawTableHeader = (topY: number) => {
      doc.rect(42, topY, 511, 24).fill('#F1F5F9');
      doc.fillColor('#0F213E').font('Helvetica-Bold').fontSize(9);
      doc.text('#', 50, topY + 7, { width: 24 });
      doc.text('DESCRIPTION', 76, topY + 7, { width: 230 });
      doc.text('QTY', 310, topY + 7, { width: 55, align: 'right' });
      doc.text('RATE', 375, topY + 7, { width: 80, align: 'right' });
      doc.text('AMOUNT', 462, topY + 7, { width: 82, align: 'right' });
      return topY + 28;
    };

    y = drawTableHeader(y);

    items.forEach((item, idx) => {
      doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B');
      const descH = doc.heightOfString(item.name, { width: 230 });
      const rowH = Math.max(18, descH + 6);
      if (y + rowH > 720) {
        doc.addPage({ size: 'A4', margin: 42 });
        y = drawTableHeader(48);
      }
      doc.font('Helvetica').fontSize(9.5).fillColor('#1E293B');
      doc.text(String(idx + 1), 50, y, { width: 24 });
      doc.text(item.name, 76, y, { width: 230 });
      doc.text(String(item.qty), 310, y, { width: 55, align: 'right' });
      doc.text(money(item.rate), 375, y, { width: 80, align: 'right' });
      doc.text(money(item.total), 462, y, { width: 82, align: 'right' });
      y += rowH;
      doc.moveTo(42, y - 3).lineTo(553, y - 3).strokeColor('#E2E8F0').lineWidth(0.5).stroke();
    });

    if (y > 620) {
      doc.addPage({ size: 'A4', margin: 42 });
      y = 48;
    }

    y += 12;
    const summaryX = 345;
    const drawSumRow = (label: string, value: string, bold = false) => {
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(bold ? 10.5 : 9.5).fillColor('#0F172A');
      doc.text(label, summaryX, y, { width: 110 });
      doc.text(value, 462, y, { width: 82, align: 'right' });
      y += 17;
    };

    drawSumRow('Subtotal', money(subtotal));
    if (discount > 0) drawSumRow('Discount', `- ${money(discount)}`);
    if (tax > 0) drawSumRow('Tax', money(tax));
    drawSumRow('Grand Total', money(total), true);
    drawSumRow('Amount Received', money(paid));
    drawSumRow('Balance Due', money(balance), true);

    y += 18;
    if (biz.invoice_terms) {
      const termsStr = String(biz.invoice_terms);
      doc.font('Helvetica-Bold').fontSize(8.5).fillColor('#475569').text('Terms & Conditions:', 42, y);
      y += 12;
      doc.font('Helvetica').fontSize(8.5).text(termsStr, 42, y, { width: 510 });
    }

    doc.font('Helvetica').fontSize(9).fillColor('#64748B').text(
      String(biz.invoice_footer || "Thank you for choosing AKIF'S CREATIVE HUB!"),
      42,
      772,
      { align: 'center', width: 511 }
    );
  });

  const filename = `Invoice_${docNumber}.pdf`;
  if (opts.archiveToStorage) {
    await archiveOnceIfMissing({
      buffer,
      filename,
      category: 'invoices',
      entityType: opts.sourceType,
      entityId: opts.sourceId,
      description: `A4 Invoice ${docNumber}`,
      userId: opts.userId,
    });
  }

  return { buffer, filename };
}

export async function generateThermalReceiptPdf(opts: {
  sourceType: 'sale' | 'payment';
  sourceId: number;
  userId: number;
  archiveToStorage?: boolean;
}): Promise<{ buffer: Buffer; filename: string }> {
  const settingsRows = await query<RowDataPacket[]>('SELECT * FROM business_settings WHERE id = 1 LIMIT 1');
  const biz: Record<string, unknown> = settingsRows[0] || {};

  // 80mm thermal paper = 226.77pt width
  const width = 226.77;
  let title = 'POS RECEIPT';
  let refNo = '';
  let dateStr = '';
  let customerName = '';
  let total = 0;
  let paid = 0;
  let balance = 0;
  let mode = '';
  let items: { name: string; qty: number; total: number }[] = [];

  if (opts.sourceType === 'sale') {
    const sRows = await query<RowDataPacket[]>(
      `SELECT s.*, c.name AS customer_name FROM sales s JOIN customers c ON c.id = s.customer_id WHERE s.id = ? LIMIT 1`,
      [opts.sourceId]
    );
    const s = sRows[0];
    if (!s) throw new HttpError(404, 'Sale not found.');
    const siRows = await query<RowDataPacket[]>('SELECT * FROM sale_items WHERE sale_id = ?', [opts.sourceId]);

    refNo = String(s.sale_number);
    dateStr = String(s.sale_date).slice(0, 16);
    customerName = String(s.customer_name);
    total = round2(s.total_amount);
    paid = round2(s.payment_received);
    balance = round2(s.balance_amount);
    mode = String(s.payment_mode);
    items = siRows.map((i) => ({
      name: String(i.product_name),
      qty: Number(i.quantity),
      total: round2(i.line_total),
    }));
  } else {
    const pRows = await query<RowDataPacket[]>(
      `SELECT p.*, c.name AS customer_name, o.order_number, s.sale_number
       FROM payments p
       JOIN customers c ON c.id = p.customer_id
       LEFT JOIN orders o ON o.id = p.order_id
       LEFT JOIN sales s ON s.id = p.sale_id
       WHERE p.id = ? LIMIT 1`,
      [opts.sourceId]
    );
    const p = pRows[0];
    if (!p) throw new HttpError(404, 'Payment receipt not found.');
    title = 'PAYMENT RECEIPT';
    refNo = String(p.receipt_number);
    dateStr = String(p.payment_date).slice(0, 16);
    customerName = String(p.customer_name);
    paid = round2(p.amount);
    total = paid;
    balance = 0;
    mode = String(p.payment_mode);
    items = [
      {
        name: `Payment (${p.order_number || p.sale_number || 'Account'})`,
        qty: 1,
        total: paid,
      },
    ];
  }

  // First pass measurement to compute exact pageHeight so long items never clip
  const estimatedHeight = await new Promise<number>((resolve) => {
    const mDoc = new PDFDocument({ size: [width, 1000], margin: 12 });
    let my = 14;
    const bizName = String(biz.business_name || "AKIF'S CREATIVE HUB");
    const tagline = String(biz.tagline || 'Printing • Publishing • Creative Solutions');
    my += mDoc.font('Helvetica-Bold').fontSize(11).heightOfString(bizName, { width: width - 24 }) + 3;
    my += mDoc.font('Helvetica').fontSize(7.5).heightOfString(tagline, { width: width - 24 }) + 3;
    if (biz.phone) my += 11;
    my += 12 + 13 + 11 + 11;
    my += mDoc.font('Helvetica').fontSize(8).heightOfString(`Customer: ${customerName}`, { width: width - 24 }) + 10;
    for (const item of items) {
      const h = mDoc.font('Helvetica').fontSize(8).heightOfString(`${item.name} x${item.qty}`, { width: 132 });
      my += Math.max(14, h + 4);
    }
    my += 65;
    const footer = String(biz.invoice_footer || 'Thank you for your business!');
    my += mDoc.font('Helvetica').fontSize(7.5).heightOfString(footer, { width: width - 24 }) + 24;
    mDoc.end();
    resolve(Math.max(300, Math.ceil(my)));
  });

  const buffer = await renderPdfBuffer((doc) => {
    doc.addPage({ size: [width, estimatedHeight], margin: 12 });
    let y = 14;

    const bizName = String(biz.business_name || "AKIF'S CREATIVE HUB");
    doc.font('Helvetica-Bold').fontSize(11).fillColor('#0F172A').text(bizName, 12, y, {
      align: 'center',
      width: width - 24,
    });
    y += doc.heightOfString(bizName, { width: width - 24 }) + 3;

    const tagline = String(biz.tagline || 'Printing • Publishing • Creative Solutions');
    doc.font('Helvetica').fontSize(7.5).fillColor('#334155').text(tagline, 12, y, {
      align: 'center',
      width: width - 24,
    });
    y += doc.heightOfString(tagline, { width: width - 24 }) + 3;

    if (biz.phone) {
      doc.text(`Ph: ${biz.phone}`, 12, y, { align: 'center', width: width - 24 });
      y += 11;
    }
    doc.moveTo(12, y + 2).lineTo(width - 12, y + 2).dash(2, { space: 2 }).strokeColor('#64748B').stroke().undash();
    y += 9;

    doc.font('Helvetica-Bold').fontSize(9).fillColor('#0F172A').text(title, 12, y, { align: 'center', width: width - 24 });
    y += 13;
    doc.font('Helvetica').fontSize(8).text(`No: ${refNo}`, 12, y, { width: width - 24 });
    y += 11;
    doc.text(`Date: ${dateStr}`, 12, y, { width: width - 24 });
    y += 11;
    const custLabel = `Customer: ${customerName}`;
    doc.text(custLabel, 12, y, { width: width - 24 });
    y += doc.heightOfString(custLabel, { width: width - 24 }) + 5;

    doc.moveTo(12, y).lineTo(width - 12, y).dash(2, { space: 2 }).stroke().undash();
    y += 6;

    for (const item of items) {
      const label = `${item.name} x${item.qty}`;
      doc.font('Helvetica').fontSize(8).fillColor('#0F172A');
      const itemH = doc.heightOfString(label, { width: 132 });
      doc.text(label, 12, y, { width: 132 });
      doc.text(money(item.total), 146, y, { width: 68, align: 'right' });
      y += Math.max(14, itemH + 4);
    }

    doc.moveTo(12, y).lineTo(width - 12, y).dash(2, { space: 2 }).stroke().undash();
    y += 7;

    doc.font('Helvetica-Bold').fontSize(9).text('Total', 12, y);
    doc.text(money(total), 110, y, { width: 104, align: 'right' });
    y += 13;

    doc.font('Helvetica').fontSize(8.5).text(`Paid (${mode})`, 12, y);
    doc.text(money(paid), 110, y, { width: 104, align: 'right' });
    y += 12;

    if (balance > 0) {
      doc.font('Helvetica-Bold').fontSize(8.5).text('Balance Due', 12, y);
      doc.text(money(balance), 110, y, { width: 104, align: 'right' });
      y += 13;
    }

    y += 10;
    doc.font('Helvetica').fontSize(7.5).fillColor('#475569').text(
      String(biz.invoice_footer || 'Thank you for your business!'),
      12,
      y,
      { align: 'center', width: width - 24 }
    );
  });

  const filename = `Receipt_${refNo}.pdf`;
  if (opts.archiveToStorage) {
    await archiveOnceIfMissing({
      buffer,
      filename,
      category: 'receipts',
      entityType: opts.sourceType,
      entityId: opts.sourceId,
      description: `80mm Thermal Receipt ${refNo}`,
      userId: opts.userId,
    });
  }

  return { buffer, filename };
}
