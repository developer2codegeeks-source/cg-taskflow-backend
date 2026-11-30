import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as cardController from '../controllers/card.controller.js';

const router = Router();

router.use(requireAuth);

// Board-level labels
router.get('/board/:boardId/labels', cardController.listBoardLabels);
router.post('/board/:boardId/labels', cardController.createBoardLabel);
router.patch('/labels/:labelId', cardController.updateBoardLabel);

// Checklist, comment & attachment item operations
router.patch('/checklist/:itemId', cardController.updateChecklistItem);
router.delete('/checklist/:itemId', cardController.deleteChecklistItem);
router.delete('/comments/:commentId', cardController.deleteComment);
router.patch('/attachments/:attachmentId/cover', cardController.toggleAttachmentCover);
router.delete('/attachments/:attachmentId', cardController.deleteAttachment);

// Card CRUD & move
router.post('/', cardController.createCard);
router.get('/:cardId', cardController.getCard);
router.patch('/:cardId', cardController.updateCard);
router.patch('/:cardId/move', cardController.moveCard);
router.delete('/:cardId', cardController.deleteCard);

// Card sub-resources
router.post('/:cardId/labels/:labelId', cardController.toggleCardLabel);
router.post('/:cardId/assignees', cardController.toggleAssignee);
router.post('/:cardId/checklist', cardController.addChecklistItem);
router.post('/:cardId/comments', cardController.addComment);
router.post('/:cardId/attachments', cardController.addAttachment);

export default router;
