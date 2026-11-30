import * as workspaceService from '../services/workspace.service.js';
import {
  acceptInviteSchema,
  createWorkspaceSchema,
  inviteMemberSchema,
  updateMemberRoleSchema,
  updateWorkspaceSchema,
} from '../validators/workspace.validator.js';

export async function createWorkspace(req, res, next) {
  try {
    const data = createWorkspaceSchema.parse(req.body);
    const workspace = await workspaceService.createWorkspace(req.user.id, data);
    return res.status(201).json({ success: true, data: { workspace } });
  } catch (err) {
    return next(err);
  }
}

export async function listWorkspaces(req, res, next) {
  try {
    const workspaces = await workspaceService.listUserWorkspaces(req.user.id);
    return res.status(200).json({ success: true, data: { workspaces } });
  } catch (err) {
    return next(err);
  }
}

export async function getWorkspace(req, res, next) {
  try {
    const workspace = await workspaceService.getWorkspaceById(
      req.params.workspaceId,
      req.user.id
    );
    return res.status(200).json({ success: true, data: { workspace } });
  } catch (err) {
    return next(err);
  }
}

export async function updateWorkspace(req, res, next) {
  try {
    const data = updateWorkspaceSchema.parse(req.body);
    const workspace = await workspaceService.updateWorkspace(
      req.params.workspaceId,
      req.user.id,
      data
    );
    return res.status(200).json({ success: true, data: { workspace } });
  } catch (err) {
    return next(err);
  }
}

export async function deleteWorkspace(req, res, next) {
  try {
    await workspaceService.deleteWorkspace(req.params.workspaceId, req.user.id);
    return res.status(200).json({ success: true, message: 'Workspace deleted successfully' });
  } catch (err) {
    return next(err);
  }
}

export async function inviteMember(req, res, next) {
  try {
    const data = inviteMemberSchema.parse(req.body);
    const invitation = await workspaceService.inviteToWorkspace(
      req.params.workspaceId,
      req.user.id,
      data
    );
    return res.status(201).json({
      success: true,
      message: 'Invitation sent successfully',
      data: { invitation },
    });
  } catch (err) {
    return next(err);
  }
}

export async function acceptInvitation(req, res, next) {
  try {
    const { token } = acceptInviteSchema.parse(req.body);
    const workspace = await workspaceService.acceptWorkspaceInvitation(
      req.user.id,
      req.user.email,
      token
    );
    return res.status(200).json({
      success: true,
      message: 'Joined workspace successfully',
      data: { workspace },
    });
  } catch (err) {
    return next(err);
  }
}

export async function updateMemberRole(req, res, next) {
  try {
    const { role } = updateMemberRoleSchema.parse(req.body);
    const workspace = await workspaceService.updateWorkspaceMemberRole(
      req.params.workspaceId,
      req.user.id,
      req.params.memberUserId,
      role
    );
    return res.status(200).json({ success: true, data: { workspace } });
  } catch (err) {
    return next(err);
  }
}

export async function removeMember(req, res, next) {
  try {
    await workspaceService.removeWorkspaceMember(
      req.params.workspaceId,
      req.user.id,
      req.params.memberUserId
    );
    return res.status(200).json({ success: true, message: 'Member removed successfully' });
  } catch (err) {
    return next(err);
  }
}
