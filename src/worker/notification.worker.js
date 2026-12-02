import amqp from 'amqplib';
import { env } from '../config/env.js';
import { pool } from '../config/db.js';
import { generateId } from '../utils/crypto.js';
import { logMajorError } from '../utils/errorLogger.js';

const QUEUE_NAME = 'cg_taskflow.notifications';

async function getActorName(actorId) {
  if (!actorId) return 'A teammate';
  const [rows] = await pool.execute('SELECT name FROM users WHERE id = ? LIMIT 1', [actorId]);
  return rows[0]?.name || 'A teammate';
}

async function getRecipients(boardId, cardId, actorId) {
  const recipientIds = new Set();

  if (cardId) {
    const [assignees] = await pool.execute(
      'SELECT user_id FROM card_assignees WHERE card_id = ?',
      [cardId]
    );
    for (const row of assignees) recipientIds.add(row.user_id);
  }

  if (boardId) {
    const [members] = await pool.execute(
      'SELECT user_id FROM board_members WHERE board_id = ?',
      [boardId]
    );
    for (const row of members) recipientIds.add(row.user_id);

    // Also include workspace members when the board is visible to the workspace
    const [boardRows] = await pool.execute(
      'SELECT workspace_id, visibility FROM boards WHERE id = ? LIMIT 1',
      [boardId]
    );
    if (boardRows.length > 0 && boardRows[0].visibility !== 'private') {
      const [wsMembers] = await pool.execute(
        'SELECT user_id FROM workspace_members WHERE workspace_id = ?',
        [boardRows[0].workspace_id]
      );
      for (const row of wsMembers) recipientIds.add(row.user_id);
    }
  }

  // Never notify the actor about their own action
  return [...recipientIds].filter((id) => id !== actorId);
}

async function createNotificationsBatch(userIds, { boardId, cardId, type, title, body }) {
  if (!userIds || userIds.length === 0) return;
  const placeholders = userIds.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ');
  const values = [];
  for (const userId of userIds) {
    values.push(generateId(), userId, boardId || null, cardId || null, type, title, body || null);
  }
  await pool.execute(
    `INSERT INTO notifications (id, user_id, board_id, card_id, type, title, body)
     VALUES ${placeholders}`,
    values
  );
}

async function handleEvent(eventName, data) {
  const actorName = data.actorName || (await getActorName(data.actorId));

  if (eventName === 'card.assigned') {
    if (data.targetUserId && data.targetUserId !== data.actorId) {
      await createNotificationsBatch([data.targetUserId], {
        boardId: data.boardId,
        cardId: data.cardId,
        type: 'card_assigned',
        title: `Assigned to "${data.cardTitle}"`,
        body: `Assigned by ${actorName}`,
      });
    }
    return;
  }

  const recipients = await getRecipients(data.boardId, data.cardId, data.actorId);

  if (eventName === 'card.created') {
    await createNotificationsBatch(recipients, {
      boardId: data.boardId,
      cardId: data.cardId,
      type: 'card_created',
      title: `New card "${data.cardTitle}"`,
      body: `Added to ${data.listTitle || 'board'} by ${actorName}`,
    });
    return;
  }

  if (eventName === 'card.moved') {
    await createNotificationsBatch(recipients, {
      boardId: data.boardId,
      cardId: data.cardId,
      type: 'card_moved',
      title: `"${data.cardTitle}" moved to ${data.toList}`,
      body: `Moved by ${actorName}`,
    });
    return;
  }

  if (eventName === 'card.commented') {
    await createNotificationsBatch(recipients, {
      boardId: data.boardId,
      cardId: data.cardId,
      type: 'card_comment',
      title: `New comment on "${data.cardTitle}"`,
      body: `${actorName}: ${data.content?.slice(0, 140) || ''}`,
    });
    return;
  }

  if (eventName === 'card.deleted') {
    await createNotificationsBatch(recipients, {
      boardId: data.boardId,
      cardId: null,
      type: 'card_deleted',
      title: `Card "${data.cardTitle}" deleted`,
      body: `Deleted by ${actorName}`,
    });
  }
}

async function startWorker() {
  if (!env.rabbitmq.url) {
    console.error('Missing RABBITMQ_URL in backend/.env. Paste your CloudAMQP URL to run the worker.');
    process.exit(1);
  }

  const connection = await amqp.connect(env.rabbitmq.url);
  const channel = await connection.createChannel();

  await channel.assertExchange(env.rabbitmq.exchange, 'topic', { durable: true });
  await channel.assertQueue(QUEUE_NAME, { durable: true });
  await channel.bindQueue(QUEUE_NAME, env.rabbitmq.exchange, 'card.#');
  channel.prefetch(10);

  console.log(`[Worker] Listening for RabbitMQ events on "${QUEUE_NAME}"...`);

  channel.consume(QUEUE_NAME, async (msg) => {
    if (!msg) return;
    try {
      const parsed = JSON.parse(msg.content.toString());
      await handleEvent(parsed.event, parsed.data || {});
      console.log(`[Worker] Processed ${parsed.event}`);
      channel.ack(msg);
    } catch (err) {
      logMajorError({
        level: 'ERROR',
        source: 'rabbitmq-worker',
        err,
        message: `Failed to process RabbitMQ message: ${err.message}`,
      });
      channel.nack(msg, false, false);
    }
  });
}

startWorker().catch((err) => {
  logMajorError({
    level: 'CRITICAL',
    source: 'rabbitmq-worker-fatal',
    err,
    message: `Worker fatal crash: ${err.message}`,
  });
  process.exit(1);
});
