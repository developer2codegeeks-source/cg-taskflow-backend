import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as analyticsController from '../controllers/analytics.controller.js';

const router = Router();

router.use(requireAuth);

router.get('/search', analyticsController.searchCards);
router.get('/boards/:boardId', analyticsController.getBoardAnalytics);
router.get('/boards/:boardId/export', analyticsController.exportBoard);

export default router;
