import { NextFunction, Request, Response } from 'express';
import rateLimit from 'express-rate-limit';
import helmet from 'helmet';
import { HttpError } from '../validators/common.ts';

export const helmetMiddleware = helmet({
  frameguard: false,
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'"],
      styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      fontSrc: ["'self'", 'https://fonts.gstatic.com', 'data:'],
      imgSrc: ["'self'", 'data:', 'blob:'],
      connectSrc: ["'self'"],
      frameSrc: ["'self'", 'blob:'],
      objectSrc: ["'self'", 'blob:'],
      frameAncestors: ['*'],
      upgradeInsecureRequests: null,
    },
  },
  crossOriginEmbedderPolicy: false,
  crossOriginOpenerPolicy: false,
  crossOriginResourcePolicy: { policy: 'cross-origin' },
});

export const authRateLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 40,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Too many authentication attempts. Please wait a few minutes and try again.' },
});

export const apiRateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  message: { ok: false, message: 'Rate limit exceeded. Please slow down requests.' },
});

export function originCsrfGuard(req: Request, _res: Response, next: NextFunction): void {
  const safeMethods = new Set(['GET', 'HEAD', 'OPTIONS']);
  if (safeMethods.has(req.method.toUpperCase())) {
    return next();
  }

  // Allow first-run setup or login if same-origin / X-Requested-With is provided
  const xRequestedWith = req.headers['x-requested-with'];
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();

  if (origin) {
    try {
      const originHost = new URL(origin).host;
      if (host && originHost === host) {
        return next();
      }
    } catch {
      return next(new HttpError(403, 'Invalid request origin.'));
    }
  }

  if (referer) {
    try {
      const refHost = new URL(referer).host;
      if (host && refHost === host) {
        return next();
      }
    } catch {
      return next(new HttpError(403, 'Invalid request referer.'));
    }
  }

  if (xRequestedWith === 'XMLHttpRequest' || xRequestedWith === 'PRINTPIX') {
    return next();
  }

  // If neither Origin nor Referer was sent (e.g., direct same-server API client without browser context),
  // require X-Requested-With on cookie-bearing mutations; otherwise allow Bearer-authenticated calls.
  if (req.cookies?.pp_session && !req.headers.authorization) {
    return next(new HttpError(403, 'Cross-site request blocked: missing matching origin header.'));
  }

  return next();
}

export function errorHandler(err: unknown, _req: Request, res: Response, _next: NextFunction): void {
  if (err instanceof HttpError) {
    res.status(err.statusCode).json({
      ok: false,
      message: err.message,
      details: err.details,
    });
    return;
  }

  const anyErr = err as { code?: string; message?: string; status?: number };
  if (anyErr?.code === 'LIMIT_FILE_SIZE') {
    res.status(413).json({
      ok: false,
      message: 'Uploaded file exceeds the configured maximum upload size limit.',
    });
    return;
  }

  if (anyErr?.code === 'ER_DUP_ENTRY') {
    res.status(409).json({
      ok: false,
      message: 'A record with the same unique code or identifier already exists.',
    });
    return;
  }

  if (anyErr?.code === 'ER_ROW_IS_REFERENCED_2') {
    res.status(409).json({
      ok: false,
      message: 'This record is linked to existing transactions and cannot be deleted.',
    });
    return;
  }

  console.error('[API Error]', err);
  res.status(anyErr?.status || 500).json({
    ok: false,
    message: anyErr?.message || 'Internal server error',
  });
}
