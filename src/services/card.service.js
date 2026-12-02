import { pool, withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { generateId } from '../utils/crypto.js';
import { publishEvent } from '../config/rabbitmq.js';
import { getBoardAccess } from './board.service.js';

async function logActivity({ boardId, cardId = null, userId, action, details = null }) {
  await pool.execute(
    `INSERT INTO activity_logs (id, board_id, card_id, user_id, action, details)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [generateId(), boardId, cardId, userId, action, details ? JSON.stringify(details) : null]
  );
}

async function getCardOrThrow(cardId) {
  const [rows] = await pool.execute('SELECT * FROM cards WHERE id = ? LIMIT 1', [cardId]);
  if (rows.length === 0) {
    throw new AppError('Card not found', 404);
  }
  return rows[0];
}

export async function createCard(userId, data) {
  const [listRows] = await pool.execute('SELECT * FROM lists WHERE id = ? LIMIT 1', [data.listId]);
  if (listRows.length === 0) {
    throw new AppError('List not found', 404);
  }
  const list = listRows[0];

  const { canEdit } = await getBoardAccess(list.board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to add cards to this board', 403);
  }

  const cardId = generateId();

  await withTransaction(async (connection) => {
    // Lock parent list row so concurrent card creations receive unique, ordered positions
    await connection.execute('SELECT id FROM lists WHERE id = ? FOR UPDATE', [list.id]);

    const [maxRows] = await connection.execute(
      'SELECT COALESCE(MAX(position), -1) AS max_pos FROM cards WHERE list_id = ? AND is_archived = FALSE',
      [list.id]
    );
    const nextPosition = Number(maxRows[0].max_pos) + 1;

    await connection.execute(
      `INSERT INTO cards (id, list_id, board_id, title, description, position, cover_color, due_date, created_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        cardId,
        list.id,
        list.board_id,
        data.title,
        data.description ?? null,
        nextPosition,
        data.coverColor ?? null,
        data.dueDate ? new Date(data.dueDate) : null,
        userId,
      ]
    );
  });

  await logActivity({
    boardId: list.board_id,
    cardId,
    userId,
    action: 'card_created',
    details: { title: data.title, listTitle: list.title },
  });

  publishEvent('card.created', {
    boardId: list.board_id,
    cardId,
    cardTitle: data.title,
    listTitle: list.title,
    actorId: userId,
  });

  return getCardById(cardId, userId);
}

export async function getCardById(cardId, userId) {
  const card = await getCardOrThrow(cardId);
  const { canView } = await getBoardAccess(card.board_id, userId);
  if (!canView) {
    throw new AppError('You do not have access to this card', 403);
  }

  const [[labels], [assignees], [checklist], [comments], [attachments], [activity]] = await Promise.all([
    pool.execute(
      `SELECT l.id, l.name, l.color
       FROM card_labels cl
       INNER JOIN labels l ON l.id = cl.label_id
       WHERE cl.card_id = ?`,
      [cardId]
    ),
    pool.execute(
      `SELECT u.id, u.name, u.email, u.avatar_url
       FROM card_assignees ca
       INNER JOIN users u ON u.id = ca.user_id
       WHERE ca.card_id = ?`,
      [cardId]
    ),
    pool.execute(
      `SELECT id, title, is_completed, position, created_at
       FROM checklist_items
       WHERE card_id = ?
       ORDER BY position ASC, created_at ASC`,
      [cardId]
    ),
    pool.execute(
      `SELECT cc.id, cc.content, cc.created_at, cc.updated_at,
              u.id AS user_id, u.name AS user_name, u.avatar_url AS user_avatar
       FROM card_comments cc
       INNER JOIN users u ON u.id = cc.user_id
       WHERE cc.card_id = ?
       ORDER BY cc.created_at DESC`,
      [cardId]
    ),
    pool.execute(
      `SELECT id, name, url, mime_type, is_cover, uploaded_by, created_at
       FROM card_attachments
       WHERE card_id = ?
       ORDER BY created_at DESC`,
      [cardId]
    ),
    pool.execute(
      `SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name
       FROM activity_logs a
       INNER JOIN users u ON u.id = a.user_id
       WHERE a.card_id = ?
       ORDER BY a.created_at DESC
       LIMIT 20`,
      [cardId]
    ),
  ]);

  return {
    id: card.id,
    listId: card.list_id,
    boardId: card.board_id,
    title: card.title,
    description: card.description || null,
    position: card.position,
    coverColor: card.cover_color || null,
    dueDate: card.due_date || null,
    dueComplete: Boolean(card.due_complete),
    isArchived: Boolean(card.is_archived),
    labels,
    assignees: assignees.map((a) => ({
      id: a.id,
      name: a.name,
      email: a.email,
      avatarUrl: a.avatar_url || null,
    })),
    checklist: checklist.map((item) => ({
      id: item.id,
      title: item.title,
      isCompleted: Boolean(item.is_completed),
      position: item.position,
    })),
    comments: comments.map((c) => ({
      id: c.id,
      content: c.content,
      createdAt: c.created_at,
      user: {
        id: c.user_id,
        name: c.user_name,
        avatarUrl: c.user_avatar || null,
      },
    })),
    attachments: attachments.map((att) => ({
      id: att.id,
      name: att.name,
      url: att.url,
      mimeType: att.mime_type || null,
      isCover: Boolean(att.is_cover),
      uploadedBy: att.uploaded_by,
      createdAt: att.created_at,
    })),
    activity: activity.map((a) => ({
      id: a.id,
      action: a.action,
      userName: a.user_name,
      details: typeof a.details === 'string' ? JSON.parse(a.details) : a.details,
      createdAt: a.created_at,
    })),
    createdAt: card.created_at,
    updatedAt: card.updated_at,
  };
}

export async function updateCard(cardId, userId, updates) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to edit this card', 403);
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
  if (updates.coverColor !== undefined) {
    fields.push('cover_color = ?');
    values.push(updates.coverColor);
  }
  if (updates.dueDate !== undefined) {
    fields.push('due_date = ?');
    values.push(updates.dueDate ? new Date(updates.dueDate) : null);
  }
  if (updates.dueComplete !== undefined) {
    fields.push('due_complete = ?');
    values.push(updates.dueComplete ? 1 : 0);
  }
  if (updates.isArchived !== undefined) {
    fields.push('is_archived = ?');
    values.push(updates.isArchived ? 1 : 0);
  }

  if (fields.length > 0) {
    values.push(cardId);
    await pool.execute(`UPDATE cards SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  return getCardById(cardId, userId);
}

export async function moveCard(cardId, userId, { targetListId, position }) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to move this card', 403);
  }

  const [targetListRows] = await pool.execute(
    'SELECT * FROM lists WHERE id = ? AND board_id = ? LIMIT 1',
    [targetListId, card.board_id]
  );
  if (targetListRows.length === 0) {
    throw new AppError('Target list not found on this board', 404);
  }

  const sourceListId = card.list_id;

  await withTransaction(async (connection) => {
    // Deterministic lock ordering prevents A <-> B circular deadlocks on concurrent moves
    const listsToLock = [...new Set([sourceListId, targetListId])].sort();
    const lockPlaceholders = listsToLock.map(() => '?').join(',');
    await connection.execute(
      `SELECT id FROM lists WHERE id IN (${lockPlaceholders}) ORDER BY id ASC FOR UPDATE`,
      listsToLock
    );

    // Update target list cards order under lock
    const [targetCards] = await connection.execute(
      'SELECT id FROM cards WHERE list_id = ? AND is_archived = FALSE AND id != ? ORDER BY position ASC, created_at ASC FOR UPDATE',
      [targetListId, cardId]
    );
    const targetIds = targetCards.map((c) => c.id);
    const clampedPos = Math.max(0, Math.min(position, targetIds.length));
    targetIds.splice(clampedPos, 0, cardId);

    for (let i = 0; i < targetIds.length; i += 1) {
      await connection.execute('UPDATE cards SET list_id = ?, position = ? WHERE id = ?', [
        targetListId,
        i,
        targetIds[i],
      ]);
    }

    // Re-index source list if card moved across lists
    if (sourceListId !== targetListId) {
      const [sourceCards] = await connection.execute(
        'SELECT id FROM cards WHERE list_id = ? AND is_archived = FALSE ORDER BY position ASC, created_at ASC FOR UPDATE',
        [sourceListId]
      );
      for (let i = 0; i < sourceCards.length; i += 1) {
        await connection.execute('UPDATE cards SET position = ? WHERE id = ?', [
          i,
          sourceCards[i].id,
        ]);
      }
    }
  });

  const [sourceListRows] = await pool.execute('SELECT title FROM lists WHERE id = ? LIMIT 1', [
    sourceListId,
  ]);
  const fromListTitle = sourceListRows[0]?.title || null;

  if (sourceListId !== targetListId) {
    await logActivity({
      boardId: card.board_id,
      cardId,
      userId,
      action: 'card_moved',
      details: {
        cardTitle: card.title,
        fromList: fromListTitle,
        toList: targetListRows[0].title,
      },
    });
    publishEvent('card.moved', {
      boardId: card.board_id,
      cardId,
      cardTitle: card.title,
      toList: targetListRows[0].title,
      actorId: userId,
    });
  }

  return getCardById(cardId, userId);
}

export async function deleteCard(cardId, userId) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to delete this card', 403);
  }
  await pool.execute('DELETE FROM cards WHERE id = ?', [cardId]);

  publishEvent('card.deleted', {
    boardId: card.board_id,
    cardId,
    cardTitle: card.title,
    actorId: userId,
  });
}

// Labels
const DEFAULT_CG_LABELS = [
  { name: '', color: '#216e4e' },
  { name: '', color: '#7f5f01' },
  { name: '', color: '#a54800' },
  { name: '', color: '#ae2e24' },
  { name: '', color: '#5e4db2' },
  { name: '', color: '#0055cc' },
];

export async function listBoardLabels(boardId, userId) {
  const { canView } = await getBoardAccess(boardId, userId);
  if (!canView) throw new AppError('Access denied', 403);

  let [rows] = await pool.execute(
    'SELECT id, board_id, name, color FROM labels WHERE board_id = ? ORDER BY created_at ASC',
    [boardId]
  );

  if (rows.length === 0) {
    for (const lbl of DEFAULT_CG_LABELS) {
      await pool.execute(
        'INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)',
        [generateId(), boardId, lbl.name, lbl.color]
      );
    }
    [rows] = await pool.execute(
      'SELECT id, board_id, name, color FROM labels WHERE board_id = ? ORDER BY created_at ASC',
      [boardId]
    );
  }

  return rows;
}

export async function createBoardLabel(boardId, userId, { name, color }) {
  const { canEdit } = await getBoardAccess(boardId, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const id = generateId();
  await pool.execute('INSERT INTO labels (id, board_id, name, color) VALUES (?, ?, ?, ?)', [
    id,
    boardId,
    name,
    color,
  ]);
  return { id, boardId, name, color };
}

export async function updateBoardLabel(labelId, userId, updates) {
  const [rows] = await pool.execute('SELECT * FROM labels WHERE id = ? LIMIT 1', [labelId]);
  if (rows.length === 0) throw new AppError('Label not found', 404);
  const label = rows[0];
  const { canEdit } = await getBoardAccess(label.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const fields = [];
  const values = [];
  if (updates.name !== undefined) {
    fields.push('name = ?');
    values.push(updates.name);
  }
  if (updates.color !== undefined) {
    fields.push('color = ?');
    values.push(updates.color);
  }
  if (fields.length > 0) {
    values.push(labelId);
    await pool.execute(`UPDATE labels SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  const [updated] = await pool.execute(
    'SELECT id, board_id, name, color FROM labels WHERE id = ? LIMIT 1',
    [labelId]
  );
  return updated[0];
}

export async function toggleCardLabel(cardId, labelId, userId) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const [existing] = await pool.execute(
    'SELECT 1 FROM card_labels WHERE card_id = ? AND label_id = ? LIMIT 1',
    [cardId, labelId]
  );
  if (existing.length > 0) {
    await pool.execute('DELETE FROM card_labels WHERE card_id = ? AND label_id = ?', [
      cardId,
      labelId,
    ]);
  } else {
    await pool.execute('INSERT INTO card_labels (card_id, label_id) VALUES (?, ?)', [
      cardId,
      labelId,
    ]);
  }
  return getCardById(cardId, userId);
}

// Assignees
export async function toggleCardAssignee(cardId, actorId, targetUserId) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, actorId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const [existing] = await pool.execute(
    'SELECT 1 FROM card_assignees WHERE card_id = ? AND user_id = ? LIMIT 1',
    [cardId, targetUserId]
  );
  if (existing.length > 0) {
    await pool.execute('DELETE FROM card_assignees WHERE card_id = ? AND user_id = ?', [
      cardId,
      targetUserId,
    ]);
  } else {
    await pool.execute('INSERT INTO card_assignees (card_id, user_id) VALUES (?, ?)', [
      cardId,
      targetUserId,
    ]);
    publishEvent('card.assigned', {
      boardId: card.board_id,
      cardId,
      cardTitle: card.title,
      actorId,
      targetUserId,
    });
  }
  return getCardById(cardId, actorId);
}

// Checklists
export async function addChecklistItem(cardId, userId, { title }) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const [maxRows] = await pool.execute(
    'SELECT COALESCE(MAX(position), -1) AS max_pos FROM checklist_items WHERE card_id = ?',
    [cardId]
  );
  await pool.execute(
    'INSERT INTO checklist_items (id, card_id, title, position) VALUES (?, ?, ?, ?)',
    [generateId(), cardId, title, Number(maxRows[0].max_pos) + 1]
  );
  return getCardById(cardId, userId);
}

export async function updateChecklistItem(itemId, userId, updates) {
  const [rows] = await pool.execute('SELECT * FROM checklist_items WHERE id = ? LIMIT 1', [itemId]);
  if (rows.length === 0) throw new AppError('Checklist item not found', 404);
  const item = rows[0];
  const card = await getCardOrThrow(item.card_id);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const fields = [];
  const values = [];
  if (updates.title !== undefined) {
    fields.push('title = ?');
    values.push(updates.title);
  }
  if (updates.isCompleted !== undefined) {
    fields.push('is_completed = ?');
    values.push(updates.isCompleted ? 1 : 0);
  }
  if (fields.length > 0) {
    values.push(itemId);
    await pool.execute(`UPDATE checklist_items SET ${fields.join(', ')} WHERE id = ?`, values);
  }
  return getCardById(item.card_id, userId);
}

export async function deleteChecklistItem(itemId, userId) {
  const [rows] = await pool.execute('SELECT * FROM checklist_items WHERE id = ? LIMIT 1', [itemId]);
  if (rows.length === 0) throw new AppError('Checklist item not found', 404);
  const item = rows[0];
  const card = await getCardOrThrow(item.card_id);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  await pool.execute('DELETE FROM checklist_items WHERE id = ?', [itemId]);
  return getCardById(item.card_id, userId);
}

// Comments
export async function addComment(cardId, userId, { content }) {
  const card = await getCardOrThrow(cardId);
  const { canView } = await getBoardAccess(card.board_id, userId);
  if (!canView) throw new AppError('Access denied', 403);

  await pool.execute(
    'INSERT INTO card_comments (id, card_id, user_id, content) VALUES (?, ?, ?, ?)',
    [generateId(), cardId, userId, content]
  );

  await logActivity({
    boardId: card.board_id,
    cardId,
    userId,
    action: 'comment_added',
  });

  publishEvent('card.commented', {
    boardId: card.board_id,
    cardId,
    cardTitle: card.title,
    actorId: userId,
    content,
  });

  return getCardById(cardId, userId);
}

export async function deleteComment(commentId, userId) {
  const [rows] = await pool.execute('SELECT * FROM card_comments WHERE id = ? LIMIT 1', [commentId]);
  if (rows.length === 0) throw new AppError('Comment not found', 404);
  const comment = rows[0];
  const card = await getCardOrThrow(comment.card_id);
  const { canManage } = await getBoardAccess(card.board_id, userId);

  if (comment.user_id !== userId && !canManage) {
    throw new AppError('You can only delete your own comments', 403);
  }

  await pool.execute('DELETE FROM card_comments WHERE id = ?', [commentId]);
  return getCardById(comment.card_id, userId);
}

// Attachments (Images)
export async function addAttachment(cardId, userId, { name, url, mimeType = null }) {
  const card = await getCardOrThrow(cardId);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  await pool.execute(
    `INSERT INTO card_attachments (id, card_id, name, url, mime_type, uploaded_by)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [generateId(), cardId, name, url, mimeType, userId]
  );

  await logActivity({
    boardId: card.board_id,
    cardId,
    userId,
    action: 'attachment_added',
    details: { name },
  });

  return getCardById(cardId, userId);
}

export async function toggleAttachmentCover(attachmentId, userId) {
  const [rows] = await pool.execute('SELECT * FROM card_attachments WHERE id = ? LIMIT 1', [
    attachmentId,
  ]);
  if (rows.length === 0) throw new AppError('Attachment not found', 404);
  const att = rows[0];
  const card = await getCardOrThrow(att.card_id);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  const nextState = !Boolean(att.is_cover);
  await pool.execute('UPDATE card_attachments SET is_cover = FALSE WHERE card_id = ?', [
    att.card_id,
  ]);
  if (nextState) {
    await pool.execute('UPDATE card_attachments SET is_cover = TRUE WHERE id = ?', [attachmentId]);
  }
  return getCardById(att.card_id, userId);
}

export async function deleteAttachment(attachmentId, userId) {
  const [rows] = await pool.execute('SELECT * FROM card_attachments WHERE id = ? LIMIT 1', [
    attachmentId,
  ]);
  if (rows.length === 0) throw new AppError('Attachment not found', 404);
  const att = rows[0];
  const card = await getCardOrThrow(att.card_id);
  const { canEdit } = await getBoardAccess(card.board_id, userId);
  if (!canEdit) throw new AppError('Insufficient permissions', 403);

  await pool.execute('DELETE FROM card_attachments WHERE id = ?', [attachmentId]);
  return getCardById(att.card_id, userId);
}
