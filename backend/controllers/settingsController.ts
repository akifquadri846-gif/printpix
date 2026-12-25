import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import * as settingsService from '../services/settingsService.ts';

export async function getSettings(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const settings = await settingsService.getBusinessSettings();
    res.json({ ok: true, settings });
  } catch (err) {
    next(err);
  }
}

export async function updateSettings(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const settings = await settingsService.updateBusinessSettings(
      req.body || {},
      req.user!.id,
      req.ip || null
    );
    res.json({ ok: true, settings });
  } catch (err) {
    next(err);
  }
}

export async function getAuditLogs(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const limit = req.query.limit ? Number(req.query.limit) : 100;
    const logs = await settingsService.listAuditLogs(limit);
    res.json({ ok: true, logs });
  } catch (err) {
    next(err);
  }
}
