import { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { RowDataPacket } from 'mysql2/promise';
import { env, isDbConfigured } from '../config/env.ts';
import { query, testDatabaseConnection } from '../database/mysql.ts';
import { HttpError } from '../validators/common.ts';

export type UserRole = 'Owner' | 'Manager' | 'Employee';

export interface AuthUser {
  id: number;
  user_uid: string;
  full_name: string;
  email: string;
  phone: string | null;
  role: UserRole;
  is_active: boolean;
}

export interface AuthenticatedRequest extends Request {
  user?: AuthUser;
}

export const SESSION_COOKIE_NAME = 'pp_session';

interface JwtPayload {
  sub: number;
  uid: string;
  role: UserRole;
}

export function signSessionToken(user: AuthUser): string {
  const payload: JwtPayload = {
    sub: user.id,
    uid: user.user_uid,
    role: user.role,
  };
  return jwt.sign(payload, env.jwtSecret, { expiresIn: '7d' });
}

function isHttpsRequest(req: Request): boolean {
  const forwardedProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim();
  const origin = String(req.headers.origin || '');
  const referer = String(req.headers.referer || '');
  return (
    req.secure ||
    forwardedProto === 'https' ||
    origin.startsWith('https://') ||
    referer.startsWith('https://')
  );
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = isHttpsRequest(req);

  res.cookie(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = isHttpsRequest(req);

  res.clearCookie(SESSION_COOKIE_NAME, {
    httpOnly: true,
    secure: isHttps,
    sameSite: isHttps ? 'none' : 'lax',
    partitioned: isHttps,
    path: '/',
  });
}

export function extractToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const bearer = authHeader.slice(7).trim();
    if (bearer) return bearer;
  }
  const cookieToken = req.cookies?.[SESSION_COOKIE_NAME];
  if (typeof cookieToken === 'string' && cookieToken.trim()) {
    return cookieToken.trim();
  }
  return null;
}

export async function resolveAuthenticatedUser(req: Request): Promise<AuthUser | null> {
  const token = extractToken(req);
  if (!token) return null;

  try {
    const decoded = jwt.verify(token, env.jwtSecret) as unknown as JwtPayload;
    const rows = await query<RowDataPacket[]>(
      'SELECT id, user_uid, full_name, email, phone, role, is_active FROM users WHERE id = ? AND user_uid = ? LIMIT 1',
      [decoded.sub, decoded.uid]
    );
    const row = rows[0];
    if (!row || !row.is_active) return null;
    return {
      id: Number(row.id),
      user_uid: String(row.user_uid),
      full_name: String(row.full_name),
      email: String(row.email),
      phone: row.phone ? String(row.phone) : null,
      role: row.role as UserRole,
      is_active: Boolean(row.is_active),
    };
  } catch {
    return null;
  }
}

export async function requireDbReady(_req: Request, res: Response, next: NextFunction): Promise<void> {
  if (!isDbConfigured()) {
    res.status(503).json({
      ok: false,
      dbReady: false,
      message: 'Aiven MySQL environment variables are not configured yet.',
    });
    return;
  }
  const status = await testDatabaseConnection();
  if (!status.connected || !status.migrationsReady) {
    res.status(503).json({
      ok: false,
      dbReady: false,
      message: status.error || 'Database connection not ready.',
    });
    return;
  }
  next();
}

export async function requireAuth(req: AuthenticatedRequest, _res: Response, next: NextFunction): Promise<void> {
  try {
    const user = await resolveAuthenticatedUser(req);
    if (!user) {
      return next(new HttpError(401, 'Authentication required. Please sign in.'));
    }
    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (req: AuthenticatedRequest, _res: Response, next: NextFunction): void => {
    if (!req.user) {
      return next(new HttpError(401, 'Authentication required.'));
    }
    if (!allowedRoles.includes(req.user.role)) {
      return next(new HttpError(403, `Access restricted. Required role: ${allowedRoles.join(' or ')}.`));
    }
    next();
  };
}
