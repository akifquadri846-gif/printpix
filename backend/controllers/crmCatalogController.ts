import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import * as calculatorService from '../services/calculatorService.ts';
import * as catalogService from '../services/catalogService.ts';
import * as customerService from '../services/customerService.ts';

// Customers & Followups
export async function listCustomers(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const customers = await customerService.listCustomers({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      segment: typeof req.query.segment === 'string' ? req.query.segment : undefined,
    });
    res.json({ ok: true, customers });
  } catch (err) {
    next(err);
  }
}

export async function getCustomer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await customerService.getCustomerById(Number(req.params.id));
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function createCustomer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const customer = await customerService.createCustomer(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, customer });
  } catch (err) {
    next(err);
  }
}

export async function updateCustomer(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const customer = await customerService.updateCustomer(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, customer });
  } catch (err) {
    next(err);
  }
}

export async function listFollowups(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const followups = await customerService.listFollowups(
      typeof req.query.status === 'string' ? req.query.status : undefined
    );
    res.json({ ok: true, followups });
  } catch (err) {
    next(err);
  }
}

export async function createFollowup(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const followup = await customerService.createFollowup(req.body || {}, req.user!.id);
    res.status(201).json({ ok: true, followup });
  } catch (err) {
    next(err);
  }
}

export async function updateFollowup(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await customerService.updateFollowup(Number(req.params.id), req.body || {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

// Departments, Products & Printer Profiles
export async function listDepartments(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const departments = await catalogService.listDepartments();
    res.json({ ok: true, departments });
  } catch (err) {
    next(err);
  }
}

export async function createDepartment(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const department = await catalogService.createDepartment(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, department });
  } catch (err) {
    next(err);
  }
}

export async function updateDepartment(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await catalogService.updateDepartment(Number(req.params.id), req.body || {});
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
}

export async function listProducts(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const products = await catalogService.listProducts({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      departmentId: req.query.department_id ? Number(req.query.department_id) : undefined,
      activeOnly: req.query.active_only === '1' || req.query.active_only === 'true',
    });
    res.json({ ok: true, products });
  } catch (err) {
    next(err);
  }
}

export async function createProduct(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const product = await catalogService.createProduct(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, product });
  } catch (err) {
    next(err);
  }
}

export async function updateProduct(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const product = await catalogService.updateProduct(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, product });
  } catch (err) {
    next(err);
  }
}

export async function listPrinterProfiles(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const profiles = await catalogService.listPrinterProfiles();
    res.json({ ok: true, profiles });
  } catch (err) {
    next(err);
  }
}

export async function createPrinterProfile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const profile = await catalogService.createPrinterProfile(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, profile });
  } catch (err) {
    next(err);
  }
}

export async function updatePrinterProfile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const profile = await catalogService.updatePrinterProfile(Number(req.params.id), req.body || {});
    res.json({ ok: true, profile });
  } catch (err) {
    next(err);
  }
}

export async function calculateCost(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const result = await calculatorService.calculatePrintingCost(req.body || {});
    res.json({ ok: true, ...result });
  } catch (err) {
    next(err);
  }
}
