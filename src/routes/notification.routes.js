import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { pool } from '../config/db.js';

const router = Router();
router.use(requireAuth);

router.get('/', async (req, res, next) => {
  try {
    const [rows] = await pool.execute(
      `SELECT id, board_id, card_id, type, title, body, is_read, created_at
       FROM notifications
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT 30`,
      [req.user.id]
    );
    return res.status(200).json({
      success: true,
      data: {
        notifications: rows.map((r) => ({
          id: r.id,
          boardId: r.board_id,
          cardId: r.card_id,
          type: r.type,
          title: r.title,
          body: r.body,
          isRead: Boolean(r.is_read),
          createdAt: r.created_at,
        })),
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.patch('/read-all', async (req, res, next) => {
  try {
    await pool.execute(
      'UPDATE notifications SET is_read = TRUE WHERE user_id = ? AND is_read = FALSE',
      [req.user.id]
    );
    return res.status(200).json({ success: true, message: 'All notifications marked as read' });
  } catch (err) {
    return next(err);
  }
});

router.patch('/:notificationId/read', async (req, res, next) => {
  try {
    await pool.execute(
      'UPDATE notifications SET is_read = TRUE WHERE id = ? AND user_id = ?',
      [req.params.notificationId, req.user.id]
    );
    return res.status(200).json({ success: true, message: 'Notification marked as read' });
  } catch (err) {
    return next(err);
  }
});

export default router;
