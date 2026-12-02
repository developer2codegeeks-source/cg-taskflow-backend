import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as listController from '../controllers/list.controller.js';

const router = Router();

router.use(requireAuth);

router.get('/board/:boardId', listController.getBoardLists);
router.get('/board/:boardId/archived', listController.getArchivedItems);
router.post('/', listController.createList);
router.patch('/:listId', listController.updateList);
router.delete('/:listId', listController.deleteList);

export default router;
