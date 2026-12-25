import { Router } from 'express';
import * as settingsController from '../controllers/settingsController.ts';
import { requireAuth, requireDbReady, requireRole } from '../middleware/auth.ts';

const router = Router();

router.use(requireDbReady, requireAuth);

router.get('/', settingsController.getSettings);
router.put('/', requireRole('Owner'), settingsController.updateSettings);
router.get('/audit-logs', requireRole('Owner', 'Manager'), settingsController.getAuditLogs);

export default router;
