import { ResultSetHeader, RowDataPacket } from 'mysql2/promise';
import { execute, query, withTransaction } from '../database/mysql.ts';
import { logAudit } from '../utils/audit.ts';
import { generateShortCode, round2, round4 } from '../utils/helpers.ts';
import {
  HttpError,
  optionalString,
  requireEnum,
  requireNonNegativeNumber,
  requirePositiveInt,
  requireString,
} from '../validators/common.ts';

export const PRICE_TIERS = [
  'Retail',
  'Wholesale',
  'Shopkeeper',
  'Bulk',
  'Budget',
  'Standard',
  'Premium',
] as const;

export type PriceTier = (typeof PRICE_TIERS)[number];

export async function listDepartments() {
  return query<RowDataPacket[]>('SELECT * FROM departments ORDER BY sort_order ASC, id ASC');
}

export async function createDepartment(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Department Name', 100).toUpperCase();
  const code = name.replace(/[^A-Z0-9]+/g, '_');
  const description = optionalString(body.description, 255);
  const res = await execute(
    'INSERT INTO departments (code, name, description, is_active) VALUES (?, ?, ?, 1)',
    [code, name, description]
  );
  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_DEPARTMENT',
    entityType: 'departments',
    entityId: res.insertId,
    summary: `Created department ${name}`,
    ipAddress: ip,
  });
  const rows = await query<RowDataPacket[]>('SELECT * FROM departments WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function updateDepartment(id: number, body: Record<string, unknown>) {
  const name = body.name !== undefined ? requireString(body.name, 'Department Name', 100) : undefined;
  const description = body.description !== undefined ? optionalString(body.description, 255) : undefined;
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : undefined;
  await execute(
    `UPDATE departments SET
      name = COALESCE(?, name),
      description = COALESCE(?, description),
      is_active = COALESCE(?, is_active)
     WHERE id = ?`,
    [name ?? null, description ?? null, isActive ?? null, id]
  );
}

export async function listProducts(filters: {
  search?: string;
  departmentId?: number;
  activeOnly?: boolean;
}) {
  const where: string[] = [];
  const params: unknown[] = [];

  if (filters.search) {
    where.push('(p.name LIKE ? OR p.sku LIKE ? OR p.product_code LIKE ? OR p.description LIKE ?)');
    params.push(`%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`, `%${filters.search}%`);
  }
  if (filters.departmentId) {
    where.push('p.department_id = ?');
    params.push(filters.departmentId);
  }
  if (filters.activeOnly) {
    where.push('p.is_active = 1');
  }

  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const products = await query<RowDataPacket[]>(
    `SELECT p.*, d.name AS department_name, d.code AS department_code
     FROM products p
     JOIN departments d ON d.id = p.department_id
     ${whereSql}
     ORDER BY d.sort_order ASC, p.name ASC`,
    params
  );

  if (products.length === 0) return [];

  const productIds = products.map((p) => Number(p.id));
  const placeholders = productIds.map(() => '?').join(',');
  const priceRows = await query<RowDataPacket[]>(
    `SELECT * FROM product_prices WHERE product_id IN (${placeholders})`,
    productIds
  );

  const priceMap = new Map<number, Record<string, { price: number; min_quantity: number }>>();
  for (const pr of priceRows) {
    const pid = Number(pr.product_id);
    if (!priceMap.has(pid)) priceMap.set(pid, {});
    priceMap.get(pid)![String(pr.tier_name)] = {
      price: round2(pr.price),
      min_quantity: Number(pr.min_quantity || 1),
    };
  }

  return products.map((p): RowDataPacket & { tiers: Record<string, { price: number; min_quantity: number }> } => ({
    ...(p as RowDataPacket),
    tiers: priceMap.get(Number(p.id)) || {},
  }));
}

function computeProductEconomics(body: Record<string, unknown>) {
  const sellingPrice = requireNonNegativeNumber(body.selling_price, 'Selling Price', 0);
  const materialCost = requireNonNegativeNumber(body.material_cost, 'Material Cost', 0);
  const inkCost = requireNonNegativeNumber(body.ink_cost, 'Ink Cost', 0);
  const labourCost = requireNonNegativeNumber(body.labour_cost, 'Labour Cost', 0);
  const packagingCost = requireNonNegativeNumber(body.packaging_cost, 'Packaging Cost', 0);
  const otherCost = requireNonNegativeNumber(body.other_cost, 'Other Cost', 0);

  const totalProductionCost = round2(materialCost + inkCost + labourCost + packagingCost + otherCost);
  const expectedContribution = round2(sellingPrice - totalProductionCost);
  const profitMarginPct = sellingPrice > 0 ? round2((expectedContribution / sellingPrice) * 100) : 0;

  return {
    sellingPrice: round2(sellingPrice),
    materialCost: round2(materialCost),
    inkCost: round2(inkCost),
    labourCost: round2(labourCost),
    packagingCost: round2(packagingCost),
    otherCost: round2(otherCost),
    totalProductionCost,
    expectedContribution,
    profitMarginPct,
  };
}

export async function createProduct(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Product Name', 160);
  const departmentId = requirePositiveInt(body.department_id, 'Department');
  const sku = (optionalString(body.sku, 60) || generateShortCode('SKU')).toUpperCase();
  const description = optionalString(body.description, 2000);
  const unit = requireString(body.unit || 'Piece', 'Unit', 40);
  const imageFileId = body.image_file_id ? Number(body.image_file_id) : null;
  const econ = computeProductEconomics(body);
  const productCode = generateShortCode('PRD');
  const tiersInput = (body.tiers && typeof body.tiers === 'object' ? body.tiers : {}) as Record<
    string,
    { price?: unknown; min_quantity?: unknown } | number
  >;

  const productId = await withTransaction(async (conn) => {
    const [res] = await conn.execute<ResultSetHeader>(
      `INSERT INTO products (
        product_code, department_id, name, sku, description, unit,
        selling_price, material_cost, ink_cost, labour_cost, packaging_cost, other_cost,
        total_production_cost, expected_contribution, profit_margin_pct, image_file_id, is_active
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [
        productCode,
        departmentId,
        name,
        sku,
        description,
        unit,
        econ.sellingPrice,
        econ.materialCost,
        econ.inkCost,
        econ.labourCost,
        econ.packagingCost,
        econ.otherCost,
        econ.totalProductionCost,
        econ.expectedContribution,
        econ.profitMarginPct,
        imageFileId,
      ]
    );

    const pid = res.insertId;
    for (const tier of PRICE_TIERS) {
      const raw = tiersInput[tier];
      let price = tier === 'Retail' || tier === 'Standard' ? econ.sellingPrice : 0;
      let minQty = 1;
      if (typeof raw === 'number' || typeof raw === 'string') {
        price = round2(raw);
      } else if (raw && typeof raw === 'object') {
        price = round2(raw.price ?? price);
        minQty = Math.max(1, Number(raw.min_quantity || 1));
      }
      await conn.execute(
        `INSERT INTO product_prices (product_id, tier_name, price, min_quantity) VALUES (?, ?, ?, ?)`,
        [pid, tier, price, minQty]
      );
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'CREATE_PRODUCT',
      entityType: 'products',
      entityId: pid,
      summary: `Created product ${name} (${sku})`,
      ipAddress: ip,
    });

    return pid;
  });

  const list = await listProducts({});
  return list.find((p) => Number(p.id) === productId);
}

export async function updateProduct(
  id: number,
  body: Record<string, unknown>,
  actorId: number,
  ip: string | null
) {
  const existingRows = await query<RowDataPacket[]>('SELECT * FROM products WHERE id = ? LIMIT 1', [id]);
  const existing = existingRows[0];
  if (!existing) throw new HttpError(404, 'Product not found.');

  const merged = {
    selling_price: body.selling_price ?? existing.selling_price,
    material_cost: body.material_cost ?? existing.material_cost,
    ink_cost: body.ink_cost ?? existing.ink_cost,
    labour_cost: body.labour_cost ?? existing.labour_cost,
    packaging_cost: body.packaging_cost ?? existing.packaging_cost,
    other_cost: body.other_cost ?? existing.other_cost,
  };
  const econ = computeProductEconomics(merged);

  const name = body.name !== undefined ? requireString(body.name, 'Product Name', 160) : String(existing.name);
  const departmentId = body.department_id !== undefined ? requirePositiveInt(body.department_id, 'Department') : Number(existing.department_id);
  const sku = body.sku !== undefined ? requireString(body.sku, 'SKU', 60).toUpperCase() : String(existing.sku);
  const description = body.description !== undefined ? optionalString(body.description, 2000) : existing.description;
  const unit = body.unit !== undefined ? requireString(body.unit, 'Unit', 40) : String(existing.unit);
  const isActive = body.is_active !== undefined ? (body.is_active ? 1 : 0) : Number(existing.is_active);
  const imageFileId = body.image_file_id !== undefined ? (body.image_file_id ? Number(body.image_file_id) : null) : existing.image_file_id;

  const tiersInput = (body.tiers && typeof body.tiers === 'object' ? body.tiers : null) as Record<
    string,
    { price?: unknown; min_quantity?: unknown } | number
  > | null;

  await withTransaction(async (conn) => {
    await conn.execute(
      `UPDATE products SET
        department_id = ?, name = ?, sku = ?, description = ?, unit = ?,
        selling_price = ?, material_cost = ?, ink_cost = ?, labour_cost = ?,
        packaging_cost = ?, other_cost = ?, total_production_cost = ?,
        expected_contribution = ?, profit_margin_pct = ?, image_file_id = ?, is_active = ?
       WHERE id = ?`,
      [
        departmentId,
        name,
        sku,
        description,
        unit,
        econ.sellingPrice,
        econ.materialCost,
        econ.inkCost,
        econ.labourCost,
        econ.packagingCost,
        econ.otherCost,
        econ.totalProductionCost,
        econ.expectedContribution,
        econ.profitMarginPct,
        imageFileId,
        isActive,
        id,
      ]
    );

    if (tiersInput) {
      for (const tier of PRICE_TIERS) {
        if (tiersInput[tier] === undefined) continue;
        const raw = tiersInput[tier];
        let price = 0;
        let minQty = 1;
        if (typeof raw === 'number' || typeof raw === 'string') {
          price = round2(raw);
        } else if (raw && typeof raw === 'object') {
          price = round2(raw.price ?? 0);
          minQty = Math.max(1, Number(raw.min_quantity || 1));
        }
        await conn.execute(
          `INSERT INTO product_prices (product_id, tier_name, price, min_quantity)
           VALUES (?, ?, ?, ?)
           ON DUPLICATE KEY UPDATE price = VALUES(price), min_quantity = VALUES(min_quantity)`,
          [id, tier, price, minQty]
        );
      }
    }

    await logAudit(conn, {
      userId: actorId,
      action: 'UPDATE_PRODUCT',
      entityType: 'products',
      entityId: id,
      summary: `Updated product ${name}`,
      ipAddress: ip,
    });
  });

  const list = await listProducts({});
  return list.find((p) => Number(p.id) === id);
}

export async function listPrinterProfiles() {
  return query<RowDataPacket[]>('SELECT * FROM printer_profiles ORDER BY id ASC');
}

export async function createPrinterProfile(body: Record<string, unknown>, actorId: number, ip: string | null) {
  const name = requireString(body.name, 'Printer Profile Name', 120);
  const modelInfo = optionalString(body.model_info, 160);
  const colorMode = requireEnum(body.color_mode, ['Color', 'B&W', 'Both'] as const, 'Color Mode', 'Both');
  const inkColor = round4(requireNonNegativeNumber(body.ink_cost_per_color_side, 'Ink Cost (Color Side)', 1.5));
  const inkBw = round4(requireNonNegativeNumber(body.ink_cost_per_bw_side, 'Ink Cost (B&W Side)', 0.35));
  const maint = round4(requireNonNegativeNumber(body.maintenance_cost_per_sheet, 'Maintenance Cost/Sheet', 0.25));
  const elec = round4(requireNonNegativeNumber(body.electricity_cost_per_sheet, 'Electricity Cost/Sheet', 0.15));
  const wastage = round2(requireNonNegativeNumber(body.default_wastage_pct, 'Default Wastage %', 3));

  const res = await execute(
    `INSERT INTO printer_profiles (name, model_info, color_mode, ink_cost_per_color_side, ink_cost_per_bw_side, maintenance_cost_per_sheet, electricity_cost_per_sheet, default_wastage_pct, is_active)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1)`,
    [name, modelInfo, colorMode, inkColor, inkBw, maint, elec, wastage]
  );

  await logAudit(null, {
    userId: actorId,
    action: 'CREATE_PRINTER_PROFILE',
    entityType: 'printer_profiles',
    entityId: res.insertId,
    summary: `Added printer profile ${name}`,
    ipAddress: ip,
  });

  const rows = await query<RowDataPacket[]>('SELECT * FROM printer_profiles WHERE id = ? LIMIT 1', [res.insertId]);
  return rows[0];
}

export async function updatePrinterProfile(id: number, body: Record<string, unknown>) {
  const existing = await query<RowDataPacket[]>('SELECT * FROM printer_profiles WHERE id = ? LIMIT 1', [id]);
  if (!existing[0]) throw new HttpError(404, 'Printer profile not found.');

  await execute(
    `UPDATE printer_profiles SET
      name = COALESCE(?, name),
      model_info = COALESCE(?, model_info),
      color_mode = COALESCE(?, color_mode),
      ink_cost_per_color_side = COALESCE(?, ink_cost_per_color_side),
      ink_cost_per_bw_side = COALESCE(?, ink_cost_per_bw_side),
      maintenance_cost_per_sheet = COALESCE(?, maintenance_cost_per_sheet),
      electricity_cost_per_sheet = COALESCE(?, electricity_cost_per_sheet),
      default_wastage_pct = COALESCE(?, default_wastage_pct),
      is_active = COALESCE(?, is_active)
     WHERE id = ?`,
    [
      body.name !== undefined ? requireString(body.name, 'Name', 120) : null,
      body.model_info !== undefined ? optionalString(body.model_info, 160) : null,
      body.color_mode !== undefined ? requireEnum(body.color_mode, ['Color', 'B&W', 'Both'] as const, 'Color Mode') : null,
      body.ink_cost_per_color_side !== undefined ? round4(body.ink_cost_per_color_side) : null,
      body.ink_cost_per_bw_side !== undefined ? round4(body.ink_cost_per_bw_side) : null,
      body.maintenance_cost_per_sheet !== undefined ? round4(body.maintenance_cost_per_sheet) : null,
      body.electricity_cost_per_sheet !== undefined ? round4(body.electricity_cost_per_sheet) : null,
      body.default_wastage_pct !== undefined ? round2(body.default_wastage_pct) : null,
      body.is_active !== undefined ? (body.is_active ? 1 : 0) : null,
      id,
    ]
  );
  const rows = await query<RowDataPacket[]>('SELECT * FROM printer_profiles WHERE id = ? LIMIT 1', [id]);
  return rows[0];
}
