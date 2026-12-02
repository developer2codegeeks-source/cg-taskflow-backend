import { pool, withTransaction } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { generateId } from '../utils/crypto.js';
import { getBoardAccess } from './board.service.js';

function formatList(row) {
  return {
    id: row.id,
    boardId: row.board_id,
    title: row.title,
    position: row.position,
    isArchived: Boolean(row.is_archived),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export async function getBoardListsWithCards(boardId, userId) {
  const { canView } = await getBoardAccess(boardId, userId);
  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [lists] = await pool.execute(
    `SELECT * FROM lists
     WHERE board_id = ? AND is_archived = FALSE
     ORDER BY position ASC, created_at ASC`,
    [boardId]
  );

  const [cards] = await pool.execute(
    `SELECT c.*,
            (SELECT COUNT(*) FROM card_comments cc WHERE cc.card_id = c.id) AS comment_count,
            (SELECT COUNT(*) FROM checklist_items ci WHERE ci.card_id = c.id) AS checklist_total,
            (SELECT COUNT(*) FROM checklist_items ci WHERE ci.card_id = c.id AND ci.is_completed = TRUE) AS checklist_done,
            (SELECT COUNT(*) FROM card_attachments ca WHERE ca.card_id = c.id) AS attachment_count,
            (SELECT ca.url FROM card_attachments ca WHERE ca.card_id = c.id AND ca.is_cover = TRUE LIMIT 1) AS cover_image
     FROM cards c
     WHERE c.board_id = ? AND c.is_archived = FALSE
     ORDER BY c.position ASC, c.created_at ASC`,
    [boardId]
  );

  const cardIds = cards.map((c) => c.id);
  const labelsByCard = new Map();
  const assigneesByCard = new Map();

  if (cardIds.length > 0) {
    const placeholders = cardIds.map(() => '?').join(',');

    const [[cardLabelRows], [assigneeRows]] = await Promise.all([
      pool.execute(
        `SELECT cl.card_id, l.id, l.name, l.color
         FROM card_labels cl
         INNER JOIN labels l ON l.id = cl.label_id
         WHERE cl.card_id IN (${placeholders})`,
        cardIds
      ),
      pool.execute(
        `SELECT ca.card_id, u.id, u.name, u.email, u.avatar_url
         FROM card_assignees ca
         INNER JOIN users u ON u.id = ca.user_id
         WHERE ca.card_id IN (${placeholders})`,
        cardIds
      ),
    ]);

    for (const row of cardLabelRows) {
      if (!labelsByCard.has(row.card_id)) labelsByCard.set(row.card_id, []);
      labelsByCard.get(row.card_id).push({ id: row.id, name: row.name, color: row.color });
    }

    for (const row of assigneeRows) {
      if (!assigneesByCard.has(row.card_id)) assigneesByCard.set(row.card_id, []);
      assigneesByCard.get(row.card_id).push({
        id: row.id,
        name: row.name,
        email: row.email,
        avatarUrl: row.avatar_url || null,
      });
    }
  }

  const cardsByList = new Map();
  for (const c of cards) {
    if (!cardsByList.has(c.list_id)) cardsByList.set(c.list_id, []);
    cardsByList.get(c.list_id).push({
      id: c.id,
      listId: c.list_id,
      boardId: c.board_id,
      title: c.title,
      description: c.description || null,
      position: c.position,
      coverColor: c.cover_color || null,
      dueDate: c.due_date || null,
      dueComplete: Boolean(c.due_complete),
      isArchived: Boolean(c.is_archived),
      labels: labelsByCard.get(c.id) || [],
      assignees: assigneesByCard.get(c.id) || [],
      commentCount: Number(c.comment_count || 0),
      checklistTotal: Number(c.checklist_total || 0),
      checklistDone: Number(c.checklist_done || 0),
      attachmentCount: Number(c.attachment_count || 0),
      coverImage: c.cover_image || null,
      createdAt: c.created_at,
      updatedAt: c.updated_at,
    });
  }

  return lists.map((list) => ({
    ...formatList(list),
    cards: cardsByList.get(list.id) || [],
  }));
}

export async function createList(userId, { boardId, title }) {
  const { canEdit } = await getBoardAccess(boardId, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to edit this board', 403);
  }

  const id = generateId();

  await withTransaction(async (connection) => {
    // Lock parent board row so concurrent list creations receive distinct positions
    await connection.execute('SELECT id FROM boards WHERE id = ? FOR UPDATE', [boardId]);

    const [maxRows] = await connection.execute(
      'SELECT COALESCE(MAX(position), -1) AS max_pos FROM lists WHERE board_id = ? AND is_archived = FALSE',
      [boardId]
    );
    const nextPosition = Number(maxRows[0].max_pos) + 1;

    await connection.execute(
      'INSERT INTO lists (id, board_id, title, position) VALUES (?, ?, ?, ?)',
      [id, boardId, title, nextPosition]
    );
  });

  const [rows] = await pool.execute('SELECT * FROM lists WHERE id = ? LIMIT 1', [id]);
  return { ...formatList(rows[0]), cards: [] };
}

export async function updateList(listId, userId, updates) {
  const [rows] = await pool.execute('SELECT * FROM lists WHERE id = ? LIMIT 1', [listId]);
  if (rows.length === 0) {
    throw new AppError('List not found', 404);
  }
  const list = rows[0];

  const { canEdit } = await getBoardAccess(list.board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to edit this board', 403);
  }

  const fields = [];
  const values = [];

  if (updates.title !== undefined) {
    fields.push('title = ?');
    values.push(updates.title);
  }
  if (updates.isArchived !== undefined) {
    fields.push('is_archived = ?');
    values.push(updates.isArchived ? 1 : 0);
  }

  if (fields.length > 0) {
    values.push(listId);
    await pool.execute(`UPDATE lists SET ${fields.join(', ')} WHERE id = ?`, values);
  }

  if (updates.position !== undefined) {
    await withTransaction(async (connection) => {
      await connection.execute('SELECT id FROM boards WHERE id = ? FOR UPDATE', [list.board_id]);

      const [siblings] = await connection.execute(
        'SELECT id FROM lists WHERE board_id = ? AND is_archived = FALSE AND id != ? ORDER BY position ASC, created_at ASC FOR UPDATE',
        [list.board_id, listId]
      );
      const orderedIds = siblings.map((s) => s.id);
      const clampedPos = Math.max(0, Math.min(updates.position, orderedIds.length));
      orderedIds.splice(clampedPos, 0, listId);

      for (let i = 0; i < orderedIds.length; i += 1) {
        await connection.execute('UPDATE lists SET position = ? WHERE id = ?', [i, orderedIds[i]]);
      }
    });
  }

  const [updated] = await pool.execute('SELECT * FROM lists WHERE id = ? LIMIT 1', [listId]);
  return formatList(updated[0]);
}

export async function deleteList(listId, userId) {
  const [rows] = await pool.execute('SELECT * FROM lists WHERE id = ? LIMIT 1', [listId]);
  if (rows.length === 0) {
    throw new AppError('List not found', 404);
  }

  const { canEdit } = await getBoardAccess(rows[0].board_id, userId);
  if (!canEdit) {
    throw new AppError('You do not have permission to delete this list', 403);
  }

  await pool.execute('DELETE FROM lists WHERE id = ?', [listId]);
}

export async function getArchivedItems(boardId, userId) {
  const { canView } = await getBoardAccess(boardId, userId);
  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [[archivedLists], [archivedCards]] = await Promise.all([
    pool.execute(
      `SELECT * FROM lists
       WHERE board_id = ? AND is_archived = TRUE
       ORDER BY updated_at DESC`,
      [boardId]
    ),
    pool.execute(
      `SELECT c.id, c.list_id, c.board_id, c.title, c.cover_color, c.due_date, c.due_complete, c.updated_at,
              l.title AS list_title
       FROM cards c
       INNER JOIN lists l ON l.id = c.list_id
       WHERE c.board_id = ? AND c.is_archived = TRUE
       ORDER BY c.updated_at DESC`,
      [boardId]
    ),
  ]);

  return {
    lists: archivedLists.map(formatList),
    cards: archivedCards.map((c) => ({
      id: c.id,
      listId: c.list_id,
      listTitle: c.list_title,
      boardId: c.board_id,
      title: c.title,
      coverColor: c.cover_color || null,
      dueDate: c.due_date || null,
      dueComplete: Boolean(c.due_complete),
      updatedAt: c.updated_at,
    })),
  };
}
