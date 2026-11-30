import * as boardService from '../services/board.service.js';
import {
  acceptBoardInviteSchema,
  addBoardMemberSchema,
  createBoardSchema,
  inviteToBoardSchema,
  updateBoardSchema,
} from '../validators/board.validator.js';

export async function createBoard(req, res, next) {
  try {
    const data = createBoardSchema.parse(req.body);
    const board = await boardService.createBoard(req.user.id, data);
    return res.status(201).json({ success: true, data: { board } });
  } catch (err) {
    return next(err);
  }
}

export async function listBoards(req, res, next) {
  try {
    const boards = await boardService.listAccessibleBoards(req.user.id, {
      workspaceId: req.query.workspaceId,
      starred: req.query.starred,
      archived: req.query.archived,
    });
    return res.status(200).json({ success: true, data: { boards } });
  } catch (err) {
    return next(err);
  }
}

export async function getBoard(req, res, next) {
  try {
    const board = await boardService.getBoardById(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: { board } });
  } catch (err) {
    return next(err);
  }
}

export async function updateBoard(req, res, next) {
  try {
    const data = updateBoardSchema.parse(req.body);
    const board = await boardService.updateBoard(req.params.boardId, req.user.id, data);
    return res.status(200).json({ success: true, data: { board } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteBoard(req, res, next) {
  try {
    await boardService.deleteBoard(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, message: 'Board deleted successfully' });
  } catch (err) {
    return next(err);
  }
}

export async function toggleStar(req, res, next) {
  try {
    const result = await boardService.toggleBoardStar(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: result });
  } catch (err) {
    return next(err);
  }
}

export async function addMember(req, res, next) {
  try {
    const data = addBoardMemberSchema.parse(req.body);
    const board = await boardService.addBoardMember(req.params.boardId, req.user.id, data);
    return res.status(200).json({ success: true, data: { board } });
  } catch (err) {
    return next(err);
  }
}

export async function removeMember(req, res, next) {
  try {
    await boardService.removeBoardMember(
      req.params.boardId,
      req.user.id,
      req.params.memberUserId
    );
    return res.status(200).json({ success: true, message: 'Board member removed successfully' });
  } catch (err) {
    return next(err);
  }
}

export async function inviteMember(req, res, next) {
  try {
    const data = inviteToBoardSchema.parse(req.body);
    const invitation = await boardService.inviteToBoard(req.params.boardId, req.user.id, data);
    return res.status(201).json({
      success: true,
      message: invitation.emailSent
        ? `Invitation email sent to ${invitation.email}`
        : `Invitation created for ${invitation.email}`,
      data: { invitation },
    });
  } catch (err) {
    return next(err);
  }
}

export async function listInvitations(req, res, next) {
  try {
    const invitations = await boardService.listBoardInvitations(req.params.boardId, req.user.id);
    return res.status(200).json({ success: true, data: { invitations } });
  } catch (err) {
    return next(err);
  }
}

export async function revokeInvitation(req, res, next) {
  try {
    await boardService.revokeBoardInvitation(
      req.params.boardId,
      req.params.invitationId,
      req.user.id
    );
    return res.status(200).json({ success: true, message: 'Invitation revoked' });
  } catch (err) {
    return next(err);
  }
}

export async function acceptInvitation(req, res, next) {
  try {
    const { token } = acceptBoardInviteSchema.parse(req.body);
    const board = await boardService.acceptBoardInvitation(req.user.id, req.user.email, token);
    return res.status(200).json({
      success: true,
      message: 'Joined board successfully',
      data: { board },
    });
  } catch (err) {
    return next(err);
  }
}
