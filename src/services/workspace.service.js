import { pool, withTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { generateId, generateRandomToken, hashToken } from '../utils/crypto.js';
import { sendWorkspaceInviteEmail } from '../utils/mailer.js';

function slugify(text) {
  const base = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
  return `${base || 'workspace'}-${generateRandomToken(3)}`;
}

function formatWorkspace(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description || null,
    visibility: row.visibility || 'private',
    ownerId: row.owner_id,
    role: row.role || undefined,
    memberCount: row.member_count !== undefined ? Number(row.member_count) : undefined,
    boardCount: row.board_count !== undefined ? Number(row.board_count) : undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getWorkspaceMembership(workspaceId, userId) {
  const [rows] = await pool.execute(
    'SELECT * FROM workspace_members WHERE workspace_id = ? AND user_id = ? LIMIT 1',
    [workspaceId, userId]
  );
  return rows[0] || null;
}

export async function requireWorkspaceRole(workspaceId, userId, allowedRoles = ['admin', 'member', 'observer']) {
  const membership = await getWorkspaceMembership(workspaceId, userId);
  if (!membership) {
    throw new AppError('You do not have access to this workspace', 403);
  }
  if (!allowedRoles.includes(membership.role)) {
    throw new AppError('Insufficient workspace permissions for this action', 403);
  }
  return membership;
}

export async function createWorkspace(userId, { name, description = null }) {
  const workspaceId = generateId();
  const slug = slugify(name);

  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    await connection.execute(
      `INSERT INTO workspaces (id, name, slug, description, owner_id)
       VALUES (?, ?, ?, ?, ?)`,
      [workspaceId, name, slug, description, userId]
    );

    await connection.execute(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role)
       VALUES (?, ?, ?, 'admin')`,
      [generateId(), workspaceId, userId]
    );

    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }

  return getWorkspaceById(workspaceId, userId);
}

export async function listUserWorkspaces(userId) {
  const [rows] = await pool.execute(
    `SELECT w.*, wm.role,
            (SELECT COUNT(*) FROM workspace_members wm2 WHERE wm2.workspace_id = w.id) AS member_count,
            (SELECT COUNT(*) FROM boards b WHERE b.workspace_id = w.id AND b.is_archived = FALSE) AS board_count
     FROM workspaces w
     INNER JOIN workspace_members wm ON wm.workspace_id = w.id
     WHERE wm.user_id = ?
     ORDER BY w.created_at DESC`,
    [userId]
  );

  return rows.map(formatWorkspace);
}

export async function getWorkspaceById(workspaceId, userId) {
  const membership = await requireWorkspaceRole(workspaceId, userId);

  const [rows] = await pool.execute('SELECT * FROM workspaces WHERE id = ? LIMIT 1', [workspaceId]);
  if (rows.length === 0) {
    throw new AppError('Workspace not found', 404);
  }

  const [members] = await pool.execute(
    `SELECT wm.id, wm.user_id, wm.role, wm.joined_at, u.name, u.email, u.avatar_url
     FROM workspace_members wm
     INNER JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ?
     ORDER BY wm.joined_at ASC`,
    [workspaceId]
  );

  return {
    ...formatWorkspace({ ...rows[0], role: membership.role }),
    members: members.map((m) => ({
      id: m.id,
      userId: m.user_id,
      name: m.name,
      email: m.email,
      avatarUrl: m.avatar_url || null,
      role: m.role,
      joinedAt: m.joined_at,
    })),
  };
}

export async function updateWorkspace(workspaceId, userId, updates) {
  await requireWorkspaceRole(workspaceId, userId, ['admin']);

  const fields = [];
  const values = [];

  if (updates.name !== undefined) {
    fields.push('name = ?');
    values.push(updates.name);
  }
  if (updates.description !== undefined) {
    fields.push('description = ?');
    values.push(updates.description);
  }
  if (updates.visibility !== undefined) {
    fields.push('visibility = ?');
    values.push(updates.visibility);
  }

  if (fields.length > 0) {
    values.push(workspaceId);
    await pool.execute(`UPDATE workspaces SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  return getWorkspaceById(workspaceId, userId);
}

export async function deleteWorkspace(workspaceId, userId) {
  await requireWorkspaceRole(workspaceId, userId, ['admin']);
  const [result] = await pool.execute('DELETE FROM workspaces WHERE id = ?', [workspaceId]);
  if (result.affectedRows === 0) {
    throw new AppError('Workspace not found', 404);
  }
}

export async function inviteToWorkspace(workspaceId, inviterId, { email, role }) {
  await requireWorkspaceRole(workspaceId, inviterId, ['admin']);

  const [wsRows] = await pool.execute('SELECT id, name FROM workspaces WHERE id = ? LIMIT 1', [
    workspaceId,
  ]);
  if (wsRows.length === 0) {
    throw new AppError('Workspace not found', 404);
  }

  // Check if user is already a member
  const [existingMember] = await pool.execute(
    `SELECT wm.id FROM workspace_members wm
     INNER JOIN users u ON u.id = wm.user_id
     WHERE wm.workspace_id = ? AND u.email = ? LIMIT 1`,
    [workspaceId, email]
  );
  if (existingMember.length > 0) {
    throw new AppError('This user is already a member of the workspace', 409);
  }

  const [inviterRows] = await pool.execute('SELECT name FROM users WHERE id = ? LIMIT 1', [
    inviterId,
  ]);
  const inviterName = inviterRows[0]?.name || 'A teammate';

  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000); // 7 days

  await pool.execute(
    `INSERT INTO workspace_invitations (id, workspace_id, email, role, token_hash, invited_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [generateId(), workspaceId, email, role, tokenHash, inviterId, expiresAt]
  );

  const inviteUrl = `${env.frontendUrl.replace(/\/$/, '')}/workspaces/invite?token=${rawToken}`;
  const mailResult = await sendWorkspaceInviteEmail({
    to: email,
    inviterName,
    workspaceName: wsRows[0].name,
    inviteUrl,
    role,
  });

  return {
    email,
    role,
    expiresAt,
    ...(env.isProd ? {} : { devInviteUrl: mailResult.previewUrl, devInviteToken: rawToken }),
  };
}

export async function acceptWorkspaceInvitation(userId, userEmail, token) {
  const tokenHash = hashToken(token);

  const workspaceId = await withTransaction(async (connection) => {
    // Lock single-use invitation row to prevent concurrent double-acceptance
    const [rows] = await connection.execute(
      `SELECT * FROM workspace_invitations
       WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > UTC_TIMESTAMP()
       LIMIT 1 FOR UPDATE`,
      [tokenHash]
    );

    if (rows.length === 0) {
      throw new AppError('Invitation is invalid or has expired', 400);
    }

    const invitation = rows[0];
    if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
      throw new AppError('This invitation was sent to a different email address', 403);
    }

    await connection.execute(
      `INSERT INTO workspace_members (id, workspace_id, user_id, role)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role)`,
      [generateId(), invitation.workspace_id, userId, invitation.role]
    );

    const [updateRes] = await connection.execute(
      'UPDATE workspace_invitations SET accepted_at = UTC_TIMESTAMP() WHERE id = ? AND accepted_at IS NULL',
      [invitation.id]
    );

    if (updateRes.affectedRows === 0) {
      throw new AppError('Invitation has already been accepted', 409);
    }

    return invitation.workspace_id;
  });

  return getWorkspaceById(workspaceId, userId);
}

export async function updateWorkspaceMemberRole(workspaceId, actorId, targetUserId, newRole) {
  await requireWorkspaceRole(workspaceId, actorId, ['admin']);

  await withTransaction(async (connection) => {
    // Lock admin rows so two concurrent demotions cannot leave a workspace with 0 admins
    const [members] = await connection.execute(
      'SELECT user_id, role FROM workspace_members WHERE workspace_id = ? FOR UPDATE',
      [workspaceId]
    );

    const target = members.find((m) => m.user_id === targetUserId);
    if (!target) {
      throw new AppError('Member not found in this workspace', 404);
    }

    if (target.role === 'admin' && newRole !== 'admin') {
      const adminCount = members.filter((m) => m.role === 'admin').length;
      if (adminCount <= 1) {
        throw new AppError('Cannot demote the last admin of a workspace', 400);
      }
    }

    await connection.execute(
      'UPDATE workspace_members SET role = ? WHERE workspace_id = ? AND user_id = ?',
      [newRole, workspaceId, targetUserId]
    );
  });

  return getWorkspaceById(workspaceId, actorId);
}

export async function removeWorkspaceMember(workspaceId, actorId, targetUserId) {
  const actor = await getWorkspaceMembership(workspaceId, actorId);
  if (!actor) {
    throw new AppError('You do not have access to this workspace', 403);
  }

  const isSelf = actorId === targetUserId;
  if (!isSelf && actor.role !== 'admin') {
    throw new AppError('Only workspace admins can remove other members', 403);
  }

  const target = await getWorkspaceMembership(workspaceId, targetUserId);
  if (!target) {
    throw new AppError('Member not found in this workspace', 404);
  }

  if (target.role === 'admin') {
    const [admins] = await pool.execute(
      "SELECT COUNT(*) AS count FROM workspace_members WHERE workspace_id = ? AND role = 'admin'",
      [workspaceId]
    );
    if (Number(admins[0].count) <= 1) {
      throw new AppError('Cannot remove the last admin of a workspace', 400);
    }
  }

  await pool.execute('DELETE FROM workspace_members WHERE workspace_id = ? AND user_id = ?', [
    workspaceId,
    targetUserId,
  ]);
}
