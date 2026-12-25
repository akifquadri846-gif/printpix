import { RowDataPacket } from 'mysql2/promise';
import { execute, query } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { HttpError, optionalString, requireNonNegativeNumber, requirePositiveInt, requireString } from '../validators/common.ts';

export async function getBusinessSettings() {
  const rows = await query<RowDataPacket[]>('SELECT * FROM business_settings WHERE id = 1 LIMIT 1');
  if (!rows[0]) throw new HttpError(404, 'Business settings not initialized.');
  return rows[0];
}

export async function updateBusinessSettings(
  body: Record<string, unknown>,
  actorId: number,
  ipAddress: string | null
) {
  const businessName = body.business_name !== undefined ? requireString(body.business_name, 'Business Name', 160) : undefined;
  const brandName = body.brand_name !== undefined ? requireString(body.brand_name, 'Brand Name', 160) : undefined;
  const tagline = body.tagline !== undefined ? optionalString(body.tagline, 200) : undefined;
  const address = body.address !== undefined ? optionalString(body.address, 1000) : undefined;
  const phone = body.phone !== undefined ? optionalString(body.phone, 40) : undefined;
  const email = body.email !== undefined ? optionalString(body.email, 160) : undefined;
  const gstin = body.gstin !== undefined ? optionalString(body.gstin, 30) : undefined;
  const taxEnabled = body.tax_enabled !== undefined ? (body.tax_enabled ? 1 : 0) : undefined;
  const defaultTax = body.default_tax_percent !== undefined ? requireNonNegativeNumber(body.default_tax_percent, 'Tax %') : undefined;
  const invoicePrefix = body.invoice_prefix !== undefined ? requireString(body.invoice_prefix, 'Invoice Prefix', 20) : undefined;
  const orderPrefix = body.order_prefix !== undefined ? requireString(body.order_prefix, 'Order Prefix', 20) : undefined;
  const quotationPrefix = body.quotation_prefix !== undefined ? requireString(body.quotation_prefix, 'Quotation Prefix', 20) : undefined;
  const salePrefix = body.sale_prefix !== undefined ? requireString(body.sale_prefix, 'Sale Prefix', 20) : undefined;
  const receiptPrefix = body.receipt_prefix !== undefined ? requireString(body.receipt_prefix, 'Receipt Prefix', 20) : undefined;
  const dateFormat = body.date_format !== undefined ? requireString(body.date_format, 'Date Format', 30) : undefined;
  const invoiceTerms = body.invoice_terms !== undefined ? optionalString(body.invoice_terms, 2000) : undefined;
  const invoiceFooter = body.invoice_footer !== undefined ? optionalString(body.invoice_footer, 255) : undefined;
  const maxUploadMb = body.max_upload_mb !== undefined ? requirePositiveInt(body.max_upload_mb, 'Max Upload MB') : undefined;
  const autoBackupEnabled = body.auto_backup_enabled !== undefined ? (body.auto_backup_enabled ? 1 : 0) : undefined;
  const autoBackupHour = body.auto_backup_hour !== undefined ? Math.min(23, Math.max(0, Number(body.auto_backup_hour))) : undefined;
  const clearLogo = body.clear_logo === true || body.logo_file_id === null;
  const logoFileId = body.logo_file_id !== undefined ? (body.logo_file_id ? Number(body.logo_file_id) : null) : undefined;
  const paymentMethodsJson = body.payment_methods !== undefined ? JSON.stringify(body.payment_methods) : undefined;

  await execute(
    `UPDATE business_settings SET
      business_name = COALESCE(?, business_name),
      brand_name = COALESCE(?, brand_name),
      tagline = COALESCE(?, tagline),
      address = COALESCE(?, address),
      phone = COALESCE(?, phone),
      email = COALESCE(?, email),
      gstin = COALESCE(?, gstin),
      tax_enabled = COALESCE(?, tax_enabled),
      default_tax_percent = COALESCE(?, default_tax_percent),
      invoice_prefix = COALESCE(?, invoice_prefix),
      order_prefix = COALESCE(?, order_prefix),
      quotation_prefix = COALESCE(?, quotation_prefix),
      sale_prefix = COALESCE(?, sale_prefix),
      receipt_prefix = COALESCE(?, receipt_prefix),
      date_format = COALESCE(?, date_format),
      invoice_terms = COALESCE(?, invoice_terms),
      invoice_footer = COALESCE(?, invoice_footer),
      max_upload_mb = COALESCE(?, max_upload_mb),
      auto_backup_enabled = COALESCE(?, auto_backup_enabled),
      auto_backup_hour = COALESCE(?, auto_backup_hour),
      logo_file_id = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(?, logo_file_id) END,
      payment_methods_json = COALESCE(?, payment_methods_json)
    WHERE id = 1`,
    [
      businessName ?? null,
      brandName ?? null,
      tagline ?? null,
      address ?? null,
      phone ?? null,
      email ?? null,
      gstin ?? null,
      taxEnabled ?? null,
      defaultTax ?? null,
      invoicePrefix ?? null,
      orderPrefix ?? null,
      quotationPrefix ?? null,
      salePrefix ?? null,
      receiptPrefix ?? null,
      dateFormat ?? null,
      invoiceTerms ?? null,
      invoiceFooter ?? null,
      maxUploadMb ?? null,
      autoBackupEnabled ?? null,
      autoBackupHour ?? null,
      clearLogo ? 1 : 0,
      logoFileId ?? null,
      paymentMethodsJson ?? null,
    ]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'UPDATE_SETTINGS',
    entityType: 'business_settings',
    entityId: 1,
    summary: 'Updated business profile and system settings',
    ipAddress,
  });

  return getBusinessSettings();
}

export async function listAuditLogs(limit = 100) {
  return query<RowDataPacket[]>(
    `SELECT a.*, u.full_name AS user_name, u.role AS user_role
     FROM audit_logs a
     LEFT JOIN users u ON u.id = a.user_id
     ORDER BY a.created_at DESC
     LIMIT ?`,
    [Math.min(500, Math.max(1, limit))]
  );
}
