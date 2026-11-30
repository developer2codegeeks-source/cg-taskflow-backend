import amqp from 'amqplib';
import { env } from './env.js';

let connection = null;
let channel = null;

async function getChannel() {
  if (!env.rabbitmq.url) return null;
  if (channel) return channel;

  connection = await amqp.connect(env.rabbitmq.url);
  connection.on('close', () => {
    connection = null;
    channel = null;
  });
  connection.on('error', () => {
    connection = null;
    channel = null;
  });

  channel = await connection.createChannel();
  await channel.assertExchange(env.rabbitmq.exchange, 'topic', { durable: true });
  return channel;
}

/**
 * Publishes an event to the RabbitMQ topic exchange.
 * Gracefully no-ops if RABBITMQ_URL is not configured or temporarily unreachable.
 */
export async function publishEvent(routingKey, payload) {
  if (!env.rabbitmq.url) return false;
  try {
    const ch = await getChannel();
    if (!ch) return false;
    const message = Buffer.from(
      JSON.stringify({
        event: routingKey,
        timestamp: new Date().toISOString(),
        data: payload,
      })
    );
    ch.publish(env.rabbitmq.exchange, routingKey, message, {
      persistent: true,
      contentType: 'application/json',
    });
    return true;
  } catch (err) {
    console.warn(`[RabbitMQ] Failed to publish ${routingKey}:`, err.message);
    return false;
  }
}
