import { NextFunction, Response } from 'express';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import {
  generateFinancialCsv,
  generateFinancialExcel,
  generateFinancialPdf,
} from '../reports/financialExports.ts';
import * as backupService from '../services/backupService.ts';
import * as reportService from '../services/reportService.ts';
import { HttpError } from '../validators/common.ts';

function extractPeriodParams(req: AuthenticatedRequest) {
  return {
    preset: typeof req.query.preset === 'string' ? req.query.preset : 'today',
    startDate: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
    endDate: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
  };
}

export async function getDashboard(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await reportService.getDashboardAndReportData(extractPeriodParams(req));
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function getDailyReport(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const data = await reportService.getDashboardAndReportData({
      preset: typeof req.query.date === 'string' ? 'custom' : 'today',
      startDate: typeof req.query.date === 'string' ? req.query.date : undefined,
      endDate: typeof req.query.date === 'string' ? req.query.date : undefined,
    });
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function getMonthlyReport(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const month = typeof req.query.month === 'string' && /^\d{4}-\d{2}$/.test(req.query.month)
      ? req.query.month
      : null;
    if (month) {
      const [y, m] = month.split('-').map(Number);
      const lastDay = new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
      const data = await reportService.getDashboardAndReportData({
        preset: 'custom',
        startDate: `${month}-01`,
        endDate: lastDay,
      });
      res.json({ ok: true, ...data });
      return;
    }
    const data = await reportService.getDashboardAndReportData({ preset: 'this_month' });
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function exportReport(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const format = String(req.query.format || 'csv').toLowerCase();
    const params = extractPeriodParams(req);

    if (format === 'pdf') {
      const { buffer, filename } = await generateFinancialPdf(params);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
      return;
    }
    if (format === 'xlsx' || format === 'excel') {
      const { buffer, filename } = await generateFinancialExcel(params);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      res.send(buffer);
      return;
    }

    const { content, filename } = await generateFinancialCsv(params);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  } catch (err) {
    next(err);
  }
}

// Backups & Restore
export async function listBackups(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const backups = await backupService.listBackups();
    res.json({ ok: true, backups });
  } catch (err) {
    next(err);
  }
}

export async function createBackup(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const backup = await backupService.createFullBackup(req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, backup });
  } catch (err) {
    next(err);
  }
}

export async function restoreBackup(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    if (req.file) {
      await backupService.restoreFromBackupFile(req.file.buffer, req.user!.id, req.ip || null);
      res.json({ ok: true, message: 'Backup uploaded and restored successfully.' });
      return;
    }
    const fileId = Number(req.body?.file_id);
    if (!Number.isInteger(fileId) || fileId <= 0) {
      throw new HttpError(400, 'Provide a backup file ID or upload a .zip backup archive.');
    }
    await backupService.restoreFromBackupFile(fileId, req.user!.id, req.ip || null);
    res.json({ ok: true, message: 'Backup restored successfully.' });
  } catch (err) {
    next(err);
  }
}
