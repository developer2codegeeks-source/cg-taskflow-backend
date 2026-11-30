import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import * as workspaceController from '../controllers/workspace.controller.js';

const router = Router();

router.use(requireAuth);

router.post('/', workspaceController.createWorkspace);
router.get('/', workspaceController.listWorkspaces);
router.post('/invitations/accept', workspaceController.acceptInvitation);

router.get('/:workspaceId', workspaceController.getWorkspace);
router.patch('/:workspaceId', workspaceController.updateWorkspace);
router.delete('/:workspaceId', workspaceController.deleteWorkspace);

router.post('/:workspaceId/invitations', workspaceController.inviteMember);
router.patch('/:workspaceId/members/:memberUserId', workspaceController.updateMemberRole);
router.delete('/:workspaceId/members/:memberUserId', workspaceController.removeMember);

export default router;
