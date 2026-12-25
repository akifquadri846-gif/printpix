import { NextFunction, Request, Response } from 'express';
import {
  AuthenticatedRequest,
  clearSessionCookie,
  setSessionCookie,
  signSessionToken,
} from '../middleware/auth.ts';
import * as authService from '../services/authService.ts';

export async function status(req: Request, res: Response, next: NextFunction) {
  try {
    const data = await authService.getSystemStatus(req);
    res.json({ ok: true, ...data });
  } catch (err) {
    next(err);
  }
}

export async function setupOwner(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await authService.setupFirstOwner(req.body || {}, req.ip || null);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.status(201).json({ ok: true, user, token });
  } catch (err) {
    next(err);
  }
}

export async function login(req: Request, res: Response, next: NextFunction) {
  try {
    const user = await authService.loginUser(req.body || {}, req.ip || null);
    const token = signSessionToken(user);
    setSessionCookie(req, res, token);
    res.json({ ok: true, user, token });
  } catch (err) {
    next(err);
  }
}

export function logout(req: Request, res: Response) {
  clearSessionCookie(req, res);
  res.json({ ok: true, message: 'Signed out successfully.' });
}

export async function me(req: AuthenticatedRequest, res: Response) {
  res.json({ ok: true, user: req.user });
}

export async function changePassword(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await authService.changePassword(req.user!.id, req.body || {}, req.ip || null);
    res.json({ ok: true, message: 'Password updated successfully.' });
  } catch (err) {
    next(err);
  }
}

export async function listUsers(_req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const users = await authService.listUsers();
    res.json({ ok: true, users });
  } catch (err) {
    next(err);
  }
}

export async function createUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    const user = await authService.createUser(req.body || {}, req.user!.id, req.ip || null);
    res.status(201).json({ ok: true, user });
  } catch (err) {
    next(err);
  }
}

export async function updateUser(req: AuthenticatedRequest, res: Response, next: NextFunction) {
  try {
    await authService.updateUser(Number(req.params.id), req.body || {}, req.user!.id, req.ip || null);
    res.json({ ok: true, message: 'User updated.' });
  } catch (err) {
    next(err);
  }
}
