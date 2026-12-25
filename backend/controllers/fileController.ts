import { NextFunction, Response } from 'express';
import { STORAGE_CATEGORIES, StorageCategory } from '../config/storage.ts';
import { AuthenticatedRequest } from '../middleware/auth.ts';
import * as fileService from '../services/fileService.ts';
import { HttpError, optionalString } from '../validators/common.ts';

const INLINE_PREVIEW_MIMES = new Set(['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

export async function uploadFile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    if (!req.file) {
      throw new HttpError(400, 'Please attach a file to upload.');
    }
    const rawCat = String(req.body?.category || 'uploads');
    const category = STORAGE_CATEGORIES.includes(rawCat as StorageCategory)
      ? (rawCat as StorageCategory)
      : 'uploads';

    const entityType = optionalString(req.body?.entity_type, 60);
    const entityId = req.body?.entity_id ? Number(req.body.entity_id) : null;
    const description = optionalString(req.body?.description, 255);

    const record = await fileService.saveBufferToStorage({
      buffer: req.file.buffer,
      originalName: req.file.originalname,
      mimeType: req.file.mimetype,
      category,
      entityType,
      entityId: Number.isFinite(entityId) ? entityId : null,
      description,
      userId: req.user!.id,
      ipAddress: req.ip || null,
    });

    res.status(201).json({ ok: true, file: record });
  } catch (err) {
    next(err);
  }
}

export async function listFiles(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const files = await fileService.listFiles({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      entityType: typeof req.query.entity_type === 'string' ? req.query.entity_type : undefined,
      entityId: req.query.entity_id ? Number(req.query.entity_id) : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    });
    res.json({ ok: true, files });
  } catch (err) {
    next(err);
  }
}

export async function downloadFile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const { file, absPath } = await fileService.getFileWithPath(String(req.params.id));
    const inlineRequested = req.query.inline === '1' || req.query.inline === 'true';
    const mime = String(file.mime_type || 'application/octet-stream');
    const safeDisp = inlineRequested && INLINE_PREVIEW_MIMES.has(mime) ? 'inline' : 'attachment';

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', mime);
    res.setHeader(
      'Content-Disposition',
      `${safeDisp}; filename="${String(file.original_name).replace(/"/g, '')}"`
    );
    res.sendFile(absPath);
  } catch (err) {
    next(err);
  }
}

export async function removeFile(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await fileService.deleteFileById(Number(req.params.id), req.user!.id, req.ip || null);
    res.json({ ok: true, message: 'File deleted from storage.' });
  } catch (err) {
    next(err);
  }
}
