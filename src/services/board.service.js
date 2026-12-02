import { pool, withTransaction } from '../config/db.js';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { generateId, generateRandomToken, hashToken } from '../utils/crypto.js';
import { sendBoardInviteEmail } from '../utils/mailer.js';
import { getWorkspaceMembership, requireWorkspaceRole } from './workspace.service.js';

function formatBoard(row) {
  return {
    id: row.id,
    workspaceId: row.workspace_id,
    title: row.title,
    description: row.description || null,
    visibility: row.visibility,
    background: {
      type: row.background_type,
      value: row.background_value,
    },
    isArchived: Boolean(row.is_archived),
    isStarred: Boolean(row.is_starred),
    createdBy: row.created_by,
    role: row.board_role || row.workspace_role || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getBoardAccess(boardId, userId) {
  const [rows] = await pool.execute('SELECT * FROM boards WHERE id = ? LIMIT 1', [boardId]);
  if (rows.length === 0) {
    throw new AppError('Board not found', 404);
  }
  const board = rows[0];

  const [[boardMemberRows], workspaceMembership] = await Promise.all([
    pool.execute('SELECT * FROM board_members WHERE board_id = ? AND user_id = ? LIMIT 1', [
      boardId,
      userId,
    ]),
    getWorkspaceMembership(board.workspace_id, userId),
  ]);

  const boardMembership = boardMemberRows[0] || null;
  const isBoardAdmin = boardMembership?.role === 'admin';
  const isWorkspaceAdmin = workspaceMembership?.role === 'admin';
  const canManage = isBoardAdmin || isWorkspaceAdmin;
  const canEdit =
    canManage ||
    boardMembership?.role === 'member' ||
    (board.visibility === 'workspace' && workspaceMembership?.role === 'member');

  const canView =
    board.visibility === 'public' ||
    Boolean(boardMembership) ||
    (board.visibility === 'workspace' && Boolean(workspaceMembership)) ||
    isWorkspaceAdmin;

  return { board, boardMembership, workspaceMembership, canView, canEdit, canManage };
}

export async function createBoard(userId, data) {
  await requireWorkspaceRole(data.workspaceId, userId, ['admin', 'member']);

  const boardId = generateId();
  const connection = await pool.getConnection();
  try {
    await connection.beginTransaction();

    await connection.execute(
      `INSERT INTO boards
         (id, workspace_id, title, description, visibility, background_type, background_value, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        boardId,
        data.workspaceId,
        data.title,
        data.description ?? null,
        data.visibility,
        data.backgroundType,
        data.backgroundValue,
        userId,
      ]
    );

    await connection.execute(
      `INSERT INTO board_members (id, board_id, user_id, role)
       VALUES (?, ?, ?, 'admin')`,
      [generateId(), boardId, userId]
    );

    await connection.commit();
  } catch (err) {
    await connection.rollback();
    throw err;
  } finally {
    connection.release();
  }

  return getBoardById(boardId, userId);
}

export async function listAccessibleBoards(userId, filters = {}) {
  const conditions = [
    `(
      bm.user_id IS NOT NULL
      OR (b.visibility = 'workspace' AND wm.user_id IS NOT NULL)
      OR (wm.role = 'admin')
    )`,
  ];
  const params = [userId, userId, userId];

  if (filters.workspaceId) {
    conditions.push('b.workspace_id = ?');
    params.push(filters.workspaceId);
  }

  if (filters.archived === 'true') {
    conditions.push('b.is_archived = TRUE');
  } else if (filters.archived !== 'all') {
    conditions.push('b.is_archived = FALSE');
  }

  if (filters.starred === 'true') {
    conditions.push('bs.user_id IS NOT NULL');
  }

  const [rows] = await pool.execute(
    `SELECT b.*,
            bm.role AS board_role,
            wm.role AS workspace_role,
            IF(bs.user_id IS NULL, FALSE, TRUE) AS is_starred
     FROM boards b
     LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
     LEFT JOIN workspace_members wm ON wm.workspace_id = b.workspace_id AND wm.user_id = ?
     LEFT JOIN board_stars bs ON bs.board_id = b.id AND bs.user_id = ?
     WHERE ${conditions.join(' AND ')}
     ORDER BY is_starred DESC, b.updated_at DESC`,
    params
  );

  return rows.map(formatBoard);
}

export async function getBoardById(boardId, userId) {
  const { board, boardMembership, workspaceMembership, canView } = await getBoardAccess(
    boardId,
    userId
  );

  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [[starRows], [members]] = await Promise.all([
    pool.execute('SELECT 1 FROM board_stars WHERE board_id = ? AND user_id = ? LIMIT 1', [
      boardId,
      userId,
    ]),
    pool.execute(
      `SELECT bm.id, bm.user_id, bm.role, bm.joined_at, u.name, u.email, u.avatar_url
       FROM board_members bm
       INNER JOIN users u ON u.id = bm.user_id
       WHERE bm.board_id = ?
       ORDER BY bm.joined_at ASC`,
      [boardId]
    ),
  ]);

  return {
    ...formatBoard({
      ...board,
      board_role: boardMembership?.role,
      workspace_role: workspaceMembership?.role,
      is_starred: starRows.length > 0,
    }),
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

export async function updateBoard(boardId, userId, updates) {
  const { canManage } = await getBoardAccess(boardId, userId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can update this board', 403);
  }

  const fields = [];
  const values = [];

  if (updates.title !== undefined) {
    fields.push('title = ?');
    values.push(updates.title);
  }
  if (updates.description !== undefined) {
    fields.push('description = ?');
    values.push(updates.description);
  }
  if (updates.visibility !== undefined) {
    fields.push('visibility = ?');
    values.push(updates.visibility);
  }
  if (updates.backgroundType !== undefined) {
    fields.push('background_type = ?');
    values.push(updates.backgroundType);
  }
  if (updates.backgroundValue !== undefined) {
    fields.push('background_value = ?');
    values.push(updates.backgroundValue);
  }
  if (updates.isArchived !== undefined) {
    fields.push('is_archived = ?');
    values.push(updates.isArchived ? 1 : 0);
  }

  if (fields.length > 0) {
    values.push(boardId);
    await pool.execute(`UPDATE boards SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  return getBoardById(boardId, userId);
}

export async function deleteBoard(boardId, userId) {
  const { canManage } = await getBoardAccess(boardId, userId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can delete this board', 403);
  }

  await pool.execute('DELETE FROM boards WHERE id = ?', [boardId]);
}

export async function toggleBoardStar(boardId, userId) {
  const { canView } = await getBoardAccess(boardId, userId);
  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [existing] = await pool.execute(
    'SELECT 1 FROM board_stars WHERE board_id = ? AND user_id = ? LIMIT 1',
    [boardId, userId]
  );

  if (existing.length > 0) {
    await pool.execute('DELETE FROM board_stars WHERE board_id = ? AND user_id = ?', [
      boardId,
      userId,
    ]);
    return { boardId, isStarred: false };
  }

  await pool.execute('INSERT INTO board_stars (user_id, board_id) VALUES (?, ?)', [
    userId,
    boardId,
  ]);
  return { boardId, isStarred: true };
}

export async function addBoardMember(boardId, actorId, { userId, email, role }) {
  const { canManage } = await getBoardAccess(boardId, actorId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can add board members', 403);
  }

  let targetUserId = userId;
  if (!targetUserId && email) {
    const [users] = await pool.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email]);
    if (users.length === 0) {
      throw new AppError('No user found with that email address', 404);
    }
    targetUserId = users[0].id;
  }

  await pool.execute(
    `INSERT INTO board_members (id, board_id, user_id, role)
     VALUES (?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE role = VALUES(role)`,
    [generateId(), boardId, targetUserId, role]
  );

  return getBoardById(boardId, actorId);
}

export async function removeBoardMember(boardId, actorId, targetUserId) {
  const { canManage } = await getBoardAccess(boardId, actorId);
  const isSelf = actorId === targetUserId;

  if (!isSelf && !canManage) {
    throw new AppError('Only board or workspace admins can remove members', 403);
  }

  const [targetRows] = await pool.execute(
    'SELECT role FROM board_members WHERE board_id = ? AND user_id = ? LIMIT 1',
    [boardId, targetUserId]
  );
  if (targetRows.length === 0) {
    throw new AppError('User is not a member of this board', 404);
  }

  if (targetRows[0].role === 'admin') {
    const [admins] = await pool.execute(
      "SELECT COUNT(*) AS count FROM board_members WHERE board_id = ? AND role = 'admin'",
      [boardId]
    );
    if (Number(admins[0].count) <= 1) {
      throw new AppError('Cannot remove the last admin of a board', 400);
    }
  }

  await pool.execute('DELETE FROM board_members WHERE board_id = ? AND user_id = ?', [
    boardId,
    targetUserId,
  ]);
}

export async function inviteToBoard(boardId, inviterId, { email, role }) {
  const { board, canManage } = await getBoardAccess(boardId, inviterId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can send invitations', 403);
  }

  const [existingMember] = await pool.execute(
    `SELECT bm.id FROM board_members bm
     INNER JOIN users u ON u.id = bm.user_id
     WHERE bm.board_id = ? AND u.email = ? LIMIT 1`,
    [boardId, email]
  );
  if (existingMember.length > 0) {
    throw new AppError('This user is already a member of this board', 409);
  }

  const [inviterRows] = await pool.execute('SELECT name FROM users WHERE id = ? LIMIT 1', [
    inviterId,
  ]);
  const inviterName = inviterRows[0]?.name || 'A teammate';

  const rawToken = generateRandomToken(32);
  const tokenHash = hashToken(rawToken);
  const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const id = generateId();

  await pool.execute(
    `INSERT INTO board_invitations (id, board_id, email, role, token_hash, invited_by, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [id, boardId, email, role, tokenHash, inviterId, expiresAt]
  );

  const primaryFrontend = env.frontendUrl.split(',')[0].trim().replace(/\/$/, '');
  const inviteUrl = `${primaryFrontend}/boards/invite?token=${rawToken}`;

  const mailResult = await sendBoardInviteEmail({
    to: email,
    inviterName,
    boardTitle: board.title,
    inviteUrl,
    role,
  });

  return {
    id,
    email,
    role,
    expiresAt,
    emailSent: mailResult.delivered,
    ...(env.isProd || mailResult.delivered ? {} : { devInviteUrl: mailResult.previewUrl }),
  };
}

export async function listBoardInvitations(boardId, userId) {
  const { canManage } = await getBoardAccess(boardId, userId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can view invitations', 403);
  }

  const [rows] = await pool.execute(
    `SELECT id, email, role, expires_at, created_at
     FROM board_invitations
     WHERE board_id = ? AND accepted_at IS NULL AND expires_at > UTC_TIMESTAMP()
     ORDER BY created_at DESC`,
    [boardId]
  );

  return rows.map((r) => ({
    id: r.id,
    email: r.email,
    role: r.role,
    expiresAt: r.expires_at,
    createdAt: r.created_at,
  }));
}

export async function revokeBoardInvitation(boardId, invitationId, userId) {
  const { canManage } = await getBoardAccess(boardId, userId);
  if (!canManage) {
    throw new AppError('Only board or workspace admins can revoke invitations', 403);
  }

  await pool.execute('DELETE FROM board_invitations WHERE id = ? AND board_id = ?', [
    invitationId,
    boardId,
  ]);
}

export async function acceptBoardInvitation(userId, userEmail, token) {
  const tokenHash = hashToken(token);

  const boardId = await withTransaction(async (connection) => {
    // Lock invitation row so concurrent clicks cannot accept a single-use token twice
    const [rows] = await connection.execute(
      `SELECT * FROM board_invitations
       WHERE token_hash = ? AND accepted_at IS NULL AND expires_at > UTC_TIMESTAMP()
       LIMIT 1 FOR UPDATE`,
      [tokenHash]
    );

    if (rows.length === 0) {
      throw new AppError('This invitation link is invalid, already used, or expired', 400);
    }

    const invitation = rows[0];
    if (invitation.email.toLowerCase() !== userEmail.toLowerCase()) {
      throw new AppError(
        `This private invitation was sent to ${invitation.email}. Please sign in with that email address.`,
        403
      );
    }

    await connection.execute(
      `INSERT INTO board_members (id, board_id, user_id, role)
       VALUES (?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE role = VALUES(role)`,
      [generateId(), invitation.board_id, userId, invitation.role]
    );

    const [updateRes] = await connection.execute(
      'UPDATE board_invitations SET accepted_at = UTC_TIMESTAMP() WHERE id = ? AND accepted_at IS NULL',
      [invitation.id]
    );

    if (updateRes.affectedRows === 0) {
      throw new AppError('This invitation link has already been used', 409);
    }

    return invitation.board_id;
  });

  return getBoardById(boardId, userId);
}
