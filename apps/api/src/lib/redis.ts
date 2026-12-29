import { Redis as IORedis } from 'ioredis';
import { config } from '../config.js';

/** Shared connection for regular commands and publishing. */
export const redis = new IORedis(config.redisUrl, {
  maxRetriesPerRequest: null,
  connectTimeout: 10_000,
  keepAlive: 10_000,
});
redis.on('error', (err) => {
  console.warn('[redis] error:', err?.message || err);
});

export function newRedis(): IORedis {
  const client = new IORedis(config.redisUrl, {
    maxRetriesPerRequest: null,
    connectTimeout: 10_000,
    keepAlive: 10_000,
  });
  client.on('error', (err) => {
    console.warn('[redis] client error:', err?.message || err);
  });
  return client;
}

/**
 * Ping the shared Redis client with a hard timeout. If a half-open TCP socket
 * causes PING to stall, destroy the underlying stream so ioredis reconnects.
 */
export async function pingRedisWithTimeout(timeoutMs = 2500): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      redis.ping(),
      new Promise<string>((_, reject) => {
        timer = setTimeout(() => {
          try {
            (redis as any).stream?.destroy?.(new Error(`Redis ping timed out after ${timeoutMs}ms`));
          } catch {
            /* ignore */
          }
          reject(new Error(`Redis ping timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        timer.unref?.();
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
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
