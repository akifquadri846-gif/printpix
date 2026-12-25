import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import * as cashbookService from '../services/cashbookService.ts';
import * as expenseService from '../services/expenseService.ts';
import * as inventoryService from '../services/inventoryService.ts';
import * as qualityService from '../services/qualityService.ts';
import * as supplierService from '../services/supplierPurchaseService.ts';

// Inventory
export async function listInventory(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const items = await inventoryService.listInventory({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      lowStockOnly: req.query.low_stock === '1',
    });
    res.json({ ok: true, items });
  } catch (err) {
    next(err);
  }
}

export async function createInventoryItem(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const item = await inventoryService.createInventoryItem(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, item });
  } catch (err) {
    next(err);
  }
}

export async function updateInventoryItem(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await inventoryService.updateInventoryItemMeta(Number(req.params.id), req.body || {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function recordInventoryMovement(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const item = await inventoryService.recordStockMovement(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, item });
  } catch (err) {
    next(err);
  }
}

export async function listInventoryTransactions(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const transactions = await inventoryService.listInventoryTransactions(
      req.query.item_id ? Number(req.query.item_id) : undefined
    );
    res.json({ ok: true, transactions });
  } catch (err) {
    next(err);
  }
}

// Suppliers & Purchases
export async function listSuppliers(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const suppliers = await supplierService.listSuppliers(
      typeof req.query.search === 'string' ? req.query.search : undefined
    );
    res.json({ ok: true, suppliers });
  } catch (err) {
    next(err);
  }
}

export async function createSupplier(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const supplier = await supplierService.createSupplier(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, supplier });
  } catch (err) {
    next(err);
  }
}

export async function updateSupplier(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await supplierService.updateSupplier(Number(req.params.id), req.body || {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function paySupplier(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await supplierService.paySupplierBalance(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function listPurchases(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const purchases = await supplierService.listPurchases({
      supplierId: req.query.supplier_id ? Number(req.query.supplier_id) : undefined,
      startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
    });
    res.json({ ok: true, purchases });
  } catch (err) {
    next(err);
  }
}

export async function createPurchase(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const purchase = await supplierService.createPurchase(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, purchase });
  } catch (err) {
    next(err);
  }
}

// Expenses
export async function listExpenseCategories(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const categories = await expenseService.listExpenseCategories();
    res.json({ ok: true, categories });
  } catch (err) {
    next(err);
  }
}

export async function createExpenseCategory(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const category = await expenseService.createExpenseCategory(req.body || {});
    res.status(201).json({ ok: true, category });
  } catch (err) {
    next(err);
  }
}

export async function listExpenses(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const expenses = await expenseService.listExpenses({
      startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
      categoryId: req.query.category_id ? Number(req.query.category_id) : undefined,
      costNature: typeof req.query.cost_nature === 'string' ? req.query.cost_nature : undefined,
    });
    res.json({ ok: true, expenses });
  } catch (err) {
    next(err);
  }
}

export async function createExpense(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const expense = await expenseService.createExpense(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, expense });
  } catch (err) {
    next(err);
  }
}

export async function deleteExpense(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await expenseService.deleteExpense(Number(req.params.id), req.user!.id, req.ip || null);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// Cashbook
export async function getCashbook(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await cashbookService.getCashbook({
      startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
      channel: typeof req.query.channel === 'string' ? req.query.channel : undefined,
    });
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function createCashbookEntry(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const entry = await cashbookService.createCashbookEntry(
      req.body || {},
      req.user!.id,
      req.user!.role,
      req.ip || null
    );
    res.status(201).json({ ok: true, entry });
  } catch (err) {
    next(err);
  }
}

// Quality & Reprints
export async function listQualityLogs(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await qualityService.listQualityLogs(
      typeof req.query.month === 'string' ? req.query.month : undefined
    );
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function createQualityLog(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const log = await qualityService.createQualityLog(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, log });
  } catch (err) {
    next(err);
  }
}
