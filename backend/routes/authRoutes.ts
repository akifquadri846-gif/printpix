import { Router } from 'express';
import * as authController from '../controllers/authController.ts';
import { requireAuth, requireDbReady, requireRole } from '../middleware/auth.ts';
import { authRateLimiter } from '../middleware/security.ts';

const router = Router();

router.get('/status', authController.status);
router.post('/setup-owner', requireDbReady, authRateLimiter, authController.setupOwner);
router.post('/login', requireDbReady, authRateLimiter, authController.login);
router.post('/logout', authController.logout);
router.get('/me', requireDbReady, requireAuth, authController.me);
router.post('/change-password', requireDbReady, requireAuth, authController.changePassword);

router.get('/users', requireDbReady, requireAuth, requireRole('Owner'), authController.listUsers);
router.post('/users', requireDbReady, requireAuth, requireRole('Owner'), authController.createUser);
router.put('/users/:id', requireDbReady, requireAuth, requireRole('Owner'), authController.updateUser);

export default router;
