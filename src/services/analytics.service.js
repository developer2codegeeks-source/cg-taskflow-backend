import { pool } from '../config/db.js';
import { AppError } from '../utils/errors.js';
import { getBoardAccess } from './board.service.js';

function escapeCsvCell(value) {
  const str = value === null || value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export async function getBoardAnalytics(boardId, userId) {
  const { board, canView } = await getBoardAccess(boardId, userId);
  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [
    [summaryRows],
    [checklistRows],
    [cardsPerList],
    [cardsPerLabel],
    [cardsPerAssignee],
    [recentActivity],
  ] = await Promise.all([
    pool.execute(
      `SELECT
         COUNT(*) AS total_cards,
         SUM(CASE WHEN due_complete = TRUE THEN 1 ELSE 0 END) AS completed_cards,
         SUM(CASE WHEN due_date IS NOT NULL AND due_complete = FALSE AND due_date < UTC_TIMESTAMP() THEN 1 ELSE 0 END) AS overdue_cards
       FROM cards
       WHERE board_id = ? AND is_archived = FALSE`,
      [boardId]
    ),
    pool.execute(
      `SELECT
         COUNT(*) AS total_items,
         SUM(CASE WHEN ci.is_completed = TRUE THEN 1 ELSE 0 END) AS completed_items
       FROM checklist_items ci
       INNER JOIN cards c ON c.id = ci.card_id
       WHERE c.board_id = ? AND c.is_archived = FALSE`,
      [boardId]
    ),
    pool.execute(
      `SELECT l.id, l.title, COUNT(c.id) AS card_count
       FROM lists l
       LEFT JOIN cards c ON c.list_id = l.id AND c.is_archived = FALSE
       WHERE l.board_id = ? AND l.is_archived = FALSE
       GROUP BY l.id, l.title, l.position
       ORDER BY l.position ASC`,
      [boardId]
    ),
    pool.execute(
      `SELECT lb.id, lb.name, lb.color, COUNT(cl.card_id) AS card_count
       FROM labels lb
       LEFT JOIN card_labels cl ON cl.label_id = lb.id
       WHERE lb.board_id = ?
       GROUP BY lb.id, lb.name, lb.color`,
      [boardId]
    ),
    pool.execute(
      `SELECT u.id, u.name, COUNT(ca.card_id) AS card_count
       FROM card_assignees ca
       INNER JOIN cards c ON c.id = ca.card_id
       INNER JOIN users u ON u.id = ca.user_id
       WHERE c.board_id = ? AND c.is_archived = FALSE
       GROUP BY u.id, u.name
       ORDER BY card_count DESC`,
      [boardId]
    ),
    pool.execute(
      `SELECT a.id, a.action, a.details, a.created_at, u.name AS user_name
       FROM activity_logs a
       INNER JOIN users u ON u.id = a.user_id
       WHERE a.board_id = ?
       ORDER BY a.created_at DESC
       LIMIT 20`,
      [boardId]
    ),
  ]);

  const summary = summaryRows[0] || {};
  const checklist = checklistRows[0] || {};
  const totalItems = Number(checklist.total_items || 0);
  const completedItems = Number(checklist.completed_items || 0);

  const formattedActivity = recentActivity.map((item) => {
    let details = item.details;
    if (typeof details === 'string') {
      try {
        details = JSON.parse(details);
      } catch {
        // leave as string
      }
    }
    return { ...item, details };
  });

  return {
    board: { id: board.id, title: board.title },
    summary: {
      totalCards: Number(summary.total_cards || 0),
      completedCards: Number(summary.completed_cards || 0),
      overdueCards: Number(summary.overdue_cards || 0),
      checklistTotal: totalItems,
      checklistCompleted: completedItems,
      checklistCompletionRate:
        totalItems > 0 ? Math.round((completedItems / totalItems) * 1000) / 10 : 0,
    },
    cardsPerList: cardsPerList.map((r) => ({ ...r, card_count: Number(r.card_count || 0) })),
    cardsPerLabel: cardsPerLabel.map((r) => ({ ...r, card_count: Number(r.card_count || 0) })),
    cardsPerAssignee: cardsPerAssignee.map((r) => ({
      ...r,
      card_count: Number(r.card_count || 0),
    })),
    recentActivity: formattedActivity,
  };
}

export async function searchCards(userId, query = {}) {
  const { q, board_id: boardId, label_id: labelId, assignee_id: assigneeId, due } = query;

  const conditions = [
    'c.is_archived = FALSE',
    'b.is_archived = FALSE',
    `(
      bm.user_id IS NOT NULL
      OR (b.visibility = 'workspace' AND wm.user_id IS NOT NULL)
      OR wm.role = 'admin'
    )`,
  ];
  const params = [userId, userId];

  if (q && q.trim()) {
    conditions.push('(c.title LIKE ? OR c.description LIKE ?)');
    const like = `%${q.trim()}%`;
    params.push(like, like);
  }

  if (boardId) {
    conditions.push('c.board_id = ?');
    params.push(boardId);
  }

  if (labelId) {
    conditions.push(
      'EXISTS (SELECT 1 FROM card_labels cl WHERE cl.card_id = c.id AND cl.label_id = ?)'
    );
    params.push(labelId);
  }

  if (assigneeId) {
    conditions.push(
      'EXISTS (SELECT 1 FROM card_assignees ca WHERE ca.card_id = c.id AND ca.user_id = ?)'
    );
    params.push(assigneeId);
  }

  if (due === 'overdue') {
    conditions.push(
      'c.due_date IS NOT NULL AND c.due_complete = FALSE AND c.due_date < UTC_TIMESTAMP()'
    );
  } else if (due === 'upcoming') {
    conditions.push(
      'c.due_date IS NOT NULL AND c.due_complete = FALSE AND c.due_date >= UTC_TIMESTAMP()'
    );
  } else if (due === 'complete') {
    conditions.push('c.due_complete = TRUE');
  }

  const sql = `
    SELECT c.id, c.title, c.description, c.board_id, b.title AS board_title,
           c.list_id, l.title AS list_title, c.due_date, c.due_complete, c.cover_color
    FROM cards c
    INNER JOIN boards b ON b.id = c.board_id
    INNER JOIN lists l ON l.id = c.list_id
    LEFT JOIN board_members bm ON bm.board_id = b.id AND bm.user_id = ?
    LEFT JOIN workspace_members wm ON wm.workspace_id = b.workspace_id AND wm.user_id = ?
    WHERE ${conditions.join(' AND ')}
    ORDER BY c.updated_at DESC
    LIMIT 50
  `;

  const [results] = await pool.execute(sql, params);
  return { count: results.length, cards: results };
}

export async function exportBoardData(boardId, userId, format = 'json') {
  const { board, canView } = await getBoardAccess(boardId, userId);
  if (!canView) {
    throw new AppError('You do not have access to this board', 403);
  }

  const [rows] = await pool.execute(
    `SELECT l.title AS list_title, c.id AS card_id, c.title AS card_title,
            c.description, c.due_date, c.due_complete, c.created_at
     FROM lists l
     LEFT JOIN cards c ON c.list_id = l.id AND c.is_archived = FALSE
     WHERE l.board_id = ? AND l.is_archived = FALSE
     ORDER BY l.position ASC, c.position ASC`,
    [boardId]
  );

  const safeFilename = `${(board.title || 'board')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '') || 'board'}.${format === 'csv' ? 'csv' : 'json'}`;

  if (format === 'csv') {
    const header = [
      'List',
      'Card ID',
      'Card Title',
      'Description',
      'Due Date',
      'Completed',
      'Created At',
    ];
    const lines = [header.map(escapeCsvCell).join(',')];

    for (const r of rows) {
      if (!r.card_id) continue;
      lines.push(
        [
          r.list_title,
          r.card_id,
          r.card_title,
          r.description || '',
          r.due_date ? new Date(r.due_date).toISOString() : '',
          Boolean(r.due_complete),
          r.created_at ? new Date(r.created_at).toISOString() : '',
        ]
          .map(escapeCsvCell)
          .join(',')
      );
    }

    return {
      format: 'csv',
      filename: safeFilename,
      csv: lines.join('\r\n'),
    };
  }

  return {
    format: 'json',
    filename: safeFilename,
    data: {
      board: {
        id: board.id,
        workspace_id: board.workspace_id,
        title: board.title,
        visibility: board.visibility,
      },
      items: rows,
    },
  };
}
