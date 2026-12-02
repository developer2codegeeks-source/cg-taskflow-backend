import amqp from 'amqplib';
import { env } from '../config/env.js';
import { pool } from '../config/db.js';
import { generateId } from '../utils/crypto.js';
import { logMajorError } from '../utils/errorLogger.js';

const QUEUE_NAME = 'cg_taskflow.notifications';
const DLQ_NAME = 'cg_taskflow.notifications.dlq';
const MAX_RECONNECT_DELAY_MS = 30000;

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

let activeConnection = null;
let activeChannel = null;
let shuttingDown = false;
let reconnectAttempt = 0;

function scheduleReconnect() {
  if (shuttingDown) return;
  reconnectAttempt += 1;
  const delay = Math.min(MAX_RECONNECT_DELAY_MS, 2000 * 2 ** (reconnectAttempt - 1));
  console.warn(`[Worker] Reconnecting to RabbitMQ in ${delay}ms (attempt ${reconnectAttempt})...`);
  setTimeout(() => {
    startWorker().catch((err) => {
      logMajorError({
        level: 'ERROR',
        source: 'rabbitmq-worker-reconnect',
        err,
        message: `RabbitMQ reconnect failed: ${err.message}`,
      });
      scheduleReconnect();
    });
  }, delay);
}

async function startWorker() {
  if (!env.rabbitmq.url) {
    console.error('Missing RABBITMQ_URL in backend/.env. Paste your CloudAMQP URL to run the worker.');
    process.exit(1);
  }

  const connection = await amqp.connect(env.rabbitmq.url);
  activeConnection = connection;
  reconnectAttempt = 0;

  connection.on('error', (err) => {
    logMajorError({
      level: 'ERROR',
      source: 'rabbitmq-worker-connection',
      err,
      message: `RabbitMQ connection error: ${err.message}`,
    });
  });

  connection.on('close', () => {
    activeConnection = null;
    activeChannel = null;
    if (!shuttingDown) {
      console.warn('[Worker] RabbitMQ connection closed unexpectedly.');
      scheduleReconnect();
    }
  });

  const channel = await connection.createChannel();
  activeChannel = channel;

  await channel.assertExchange(env.rabbitmq.exchange, 'topic', { durable: true });
  await channel.assertQueue(QUEUE_NAME, { durable: true });
  await channel.assertQueue(DLQ_NAME, { durable: true });
  await channel.bindQueue(QUEUE_NAME, env.rabbitmq.exchange, 'card.#');
  channel.prefetch(10);

  console.log(`[Worker] Listening for RabbitMQ events on "${QUEUE_NAME}" (DLQ: "${DLQ_NAME}")...`);

  channel.consume(QUEUE_NAME, async (msg) => {
    if (!msg) return;
    const raw = msg.content.toString();
    try {
      const parsed = JSON.parse(raw);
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
      // Route failed message to durable Dead-Letter Queue so no event is silently lost
      try {
        channel.sendToQueue(
          DLQ_NAME,
          Buffer.from(
            JSON.stringify({
              failedAt: new Date().toISOString(),
              error: err.message,
              rawPayload: raw,
            })
          ),
          { persistent: true }
        );
      } catch {
        // ignore DLQ publish error if channel is closing
      }
      channel.ack(msg);
    }
  });
}

async function shutdownWorker(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[Worker] Received ${signal}. Shutting down cleanly...`);
  try {
    if (activeChannel) await activeChannel.close();
    if (activeConnection) await activeConnection.close();
    await pool.end();
  } catch (err) {
    console.error('[Worker] Shutdown error:', err.message);
  }
  process.exit(0);
}

process.on('SIGTERM', () => shutdownWorker('SIGTERM'));
process.on('SIGINT', () => shutdownWorker('SIGINT'));

startWorker().catch((err) => {
  logMajorError({
    level: 'CRITICAL',
    source: 'rabbitmq-worker-startup',
    err,
    message: `Worker startup error: ${err.message}`,
  });
  scheduleReconnect();
});
