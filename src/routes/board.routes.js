import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as boardController from '../controllers/board.controller.js';

const router = Router();

router.use(requireAuth);

router.post('/', boardController.createBoard);
router.get('/', boardController.listBoards);
router.post('/invitations/accept', boardController.acceptInvitation);

router.get('/:boardId', boardController.getBoard);
router.patch('/:boardId', boardController.updateBoard);
router.delete('/:boardId', boardController.deleteBoard);

router.post('/:boardId/star', boardController.toggleStar);
router.post('/:boardId/members', boardController.addMember);
router.delete('/:boardId/members/:memberUserId', boardController.removeMember);

router.post('/:boardId/invitations', boardController.inviteMember);
router.get('/:boardId/invitations', boardController.listInvitations);
router.delete('/:boardId/invitations/:invitationId', boardController.revokeInvitation);

export default router;
