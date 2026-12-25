import { Router } from 'express';
import * as fileController from '../controllers/fileController.ts';
import { requireAuth, requireDbReady, requireRole } from '../middleware/auth.ts';
import { uploadMiddleware } from '../middleware/upload.ts';

const router = Router();

router.use(requireDbReady, requireAuth);

router.get('/', fileController.listFiles);
router.post('/upload', uploadMiddleware.single('file'), fileController.uploadFile);
router.get('/:id', fileController.downloadFile);
router.delete('/:id', requireRole('Owner', 'Manager'), fileController.removeFile);

export default router;
