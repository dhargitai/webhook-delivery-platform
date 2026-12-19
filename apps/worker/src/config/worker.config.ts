import { registerAs } from '@nestjs/config';
import { loadEnv } from './env.schema.js';

export const workerConfig = registerAs('worker', () => {
  const env = loadEnv();
  return {
    port: env.PORT,
    databaseUrl: env.DATABASE_URL,
    rabbitmqUrl: env.RABBITMQ_URL,
    mongoUrl: env.MONGO_URL,
    mongoDb: env.MONGO_DB,
    redisUrl: env.REDIS_URL,
    secretsKek: env.SECRETS_KEK_V1,
    brokerNamespace: env.BROKER_NAMESPACE,
    laneCount: env.LANE_COUNT,
    prefetch: env.WORKER_PREFETCH,
    retryPrefetch: env.WORKER_RETRY_PREFETCH,
    timeScale: env.TIME_SCALE,
    retryMinDelayMs: env.RETRY_MIN_DELAY_MS,
    circuitDeferralBudgetMs: env.CIRCUIT_DEFERRAL_BUDGET_MS,
    ssrfAllowHosts: env.SSRF_ALLOW_HOSTS,
    ssrfAllowHostsOnly: env.SSRF_ALLOW_HOSTS_ONLY,
    chaosToken: env.CHAOS_TOKEN,
  };
});
