import 'dotenv/config';
import { pool } from '../config/db.js';

const COMPOSITE_INDEXES = [
  {
    table: 'lists',
    name: 'idx_lists_board_active_pos',
    columns: '(board_id, is_archived, position)',
  },
  {
    table: 'cards',
    name: 'idx_cards_board_active_pos',
    columns: '(board_id, is_archived, position)',
  },
  {
    table: 'cards',
    name: 'idx_cards_list_active_pos',
    columns: '(list_id, is_archived, position)',
  },
  {
    table: 'cards',
    name: 'idx_cards_due_lookup',
    columns: '(board_id, is_archived, due_complete, due_date)',
  },
  {
    table: 'notifications',
    name: 'idx_notifications_user_read_time',
    columns: '(user_id, is_read, created_at)',
  },
];

async function ensureIndexes() {
  for (const idx of COMPOSITE_INDEXES) {
    const [existing] = await pool.execute(
      `SELECT 1 FROM information_schema.STATISTICS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND INDEX_NAME = ?
       LIMIT 1`,
      [idx.table, idx.name]
    );
    if (existing.length === 0) {
      await pool.execute(`CREATE INDEX ${idx.name} ON ${idx.table} ${idx.columns}`);
      console.log(`[Indexes] Created ${idx.name} on ${idx.table}`);
    } else {
      console.log(`[Indexes] Already exists: ${idx.name} on ${idx.table}`);
    }
  }
}

ensureIndexes()
  .then(async () => {
    console.log('INDEXES_READY');
    await pool.end();
  })
  .catch(async (err) => {
    console.error('Failed to ensure indexes:', err.message);
    await pool.end();
    process.exit(1);
  });
