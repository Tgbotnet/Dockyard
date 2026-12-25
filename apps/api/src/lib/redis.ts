import { Redis as IORedis } from 'ioredis';
import { config } from '../config.js';

/** Shared connection for regular commands and publishing. */
export const redis = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
/** Dedicated subscriber connection for WebSocket fan-out. */
export const redisSub = new IORedis(config.redisUrl);

export function newRedis(): IORedis {
  return new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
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
