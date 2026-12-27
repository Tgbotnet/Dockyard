import { Redis as IORedis } from 'ioredis';
import { config } from '../config.js';

/** Shared connection for regular commands and publishing. */
export const redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
redis.on('error', (err) => {
  console.warn('[redis] error:', err?.message || err);
});

export function newRedis(): IORedis {
  const client = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
  client.on('error', (err) => {
    console.warn('[redis] client error:', err?.message || err);
  });
  return client;
}

export const CHANNELS = {
  buildLogs: (deploymentId: string) => `rc:build:${deploymentId}`,
  serviceEvents: (serviceId: string) => `rc:events:${serviceId}`,
  envEvents: (environmentId: string) => `rc:env-events:${environmentId}`,
};

export async function publish(channel: string, message: string): Promise<void> {
  try {
    await redis.publish(channel, message);
  } catch {
    // Pub/sub failures must never break a deploy.
  }
}
