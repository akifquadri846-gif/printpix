import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import { generateA4DocumentPdf, generateThermalReceiptPdf } from '../reports/pdfDocuments.ts';
import * as orderService from '../services/orderService.ts';
import * as paymentService from '../services/paymentService.ts';
import * as salesService from '../services/salesService.ts';

// Quick Sales / POS
export async function listSales(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const sales = await salesService.listSales({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
    });
    res.json({ ok: true, sales });
  } catch (err) {
    next(err);
  }
}

export async function getSale(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await salesService.getSaleById(Number(req.params.id));
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function createSale(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await salesService.createSale(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function updateSale(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await salesService.updateSale(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

// Orders
export async function listOrders(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const orders = await orderService.listOrders({
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      departmentId: req.query.department_id ? Number(req.query.department_id) : undefined,
      startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
    });
    res.json({ ok: true, orders });
  } catch (err) {
    next(err);
  }
}

export async function getOrder(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await orderService.getOrderById(Number(req.params.id));
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function createOrder(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await orderService.createOrder(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function updateOrder(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await orderService.updateOrder(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function recordOrderUsage(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await orderService.recordOrderMaterialUsage(
      Number(req.params.id),
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.status(201).json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

// Payments & Ledger
export async function listLedger(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await paymentService.listLedger({
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      customerId: req.query.customer_id ? Number(req.query.customer_id) : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function recordPayment(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const payment = await paymentService.recordPayment(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, payment });
  } catch (err) {
    next(err);
  }
}

// PDF Invoices & 80mm Thermal Receipts
export async function downloadA4Invoice(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const sourceType = req.params.type === 'order' ? 'order' : 'sale';
    const sourceId = Number(req.params.id);
    const { buffer, filename } = await generateA4DocumentPdf({
      sourceType,
      sourceId,
      userId: req.user!.id,
      archiveToStorage: req.query.archive === '1',
    });

    const disp = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}

export async function downloadThermalReceipt(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const sourceType = req.params.type === 'payment' ? 'payment' : 'sale';
    const sourceId = Number(req.params.id);
    const { buffer, filename } = await generateThermalReceiptPdf({
      sourceType,
      sourceId,
      userId: req.user!.id,
      archiveToStorage: req.query.archive === '1',
    });

    const disp = req.query.inline === '1' ? 'inline' : 'attachment';
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `${disp}; filename="${filename}"`);
    res.send(buffer);
  } catch (err) {
    next(err);
  }
}
