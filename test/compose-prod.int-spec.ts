import { execFile } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { beforeAll, describe, expect, it } from 'vitest';

const run = promisify(execFile);

/** What the public demo needs from Coolify, given dummy values here. */
const SECRETS: Record<string, string> = {
  IMAGE_TAG: 'test',
  POSTGRES_PASSWORD: 'pg-password',
  RABBITMQ_PASSWORD: 'mq-password',
  SECRETS_KEK_V1: 'a'.repeat(44),
  DASHBOARD_JWT_SECRET: 'a-dashboard-secret-of-at-least-32-chars',
  CHAOS_TOKEN: 'a-chaos-token-of-at-least-32-characters',
  DEMO_INVITE_CODES: 'invite',
  DASHBOARD_ORIGIN: 'https://webhook-platform.example.com',
};

/** The parts of `docker compose config --format json` these checks read. */
interface Service {
  image?: string;
  build?: unknown;
  ports?: unknown[];
  restart?: string;
  init?: boolean;
  environment?: Record<string, string | null>;
  exclude_from_hc?: boolean;
  deploy?: { resources?: { limits?: { cpus?: unknown; memory?: unknown } } };
  depends_on?: Record<string, { condition?: string }>;
  healthcheck?: { timeout?: string; start_period?: string };
}

type Services = Record<string, Service>;

const FILE = readFileSync('docker-compose.prod.yml', 'utf8');

/**
 * `exclude_from_hc` is Coolify's key: Coolify reads it and removes it before
 * Docker sees the file, so the copy given to Compose here goes without it.
 */
const forCompose = FILE.replace(/^\s*exclude_from_hc: true\n/gm, '');

async function config(env: Record<string, string>): Promise<Services> {
  const compose = run(
    'docker',
    ['compose', '-f', '-', 'config', '--format', 'json'],
    { env: { ...process.env, ...env } },
  );
  compose.child.stdin?.end(forCompose);
  const { stdout } = await compose;
  return (JSON.parse(stdout) as { services: Services }).services;
}

/** The services that run on, as opposed to the one-shot migration. */
const LONG_RUNNING = [
  'postgres',
  'mongo',
  'redis',
  'rabbitmq',
  'api',
  'relay',
  'dispatcher',
  'worker',
  'gateway',
  'dashboard',
  'mock-receiver',
];

describe('docker-compose.prod.yml, the public demo', () => {
  let services: Services;

  beforeAll(async () => {
    services = await config(SECRETS);
  });

  const service = (name: string) => {
    const found = services[name];
    if (found === undefined) throw new Error(`no service ${name}`);
    return found;
  };

  it('runs every service of the stack, and none of the tools', () => {
    expect(Object.keys(services).sort()).toEqual(
      [...LONG_RUNNING, 'migrate'].sort(),
    );
  });

  it('publishes no port: only the proxy reaches the stack, by domain', () => {
    for (const [name, s] of Object.entries(services)) {
      expect({ name, ports: s.ports ?? [] }).toEqual({ name, ports: [] });
    }
  });

  it('pulls every application image from the registry instead of building it', () => {
    for (const [name, s] of Object.entries(services)) {
      expect({ name, build: s.build }).toEqual({ name, build: undefined });
    }
    expect(service('api').image).toBe('ghcr.io/dhargitai/wdp-app:test');
    expect(service('dashboard').image).toBe(
      'ghcr.io/dhargitai/wdp-dashboard:test',
    );
  });

  it('restarts every long-running service and limits what each may use', () => {
    for (const name of LONG_RUNNING) {
      const s = service(name);
      expect({ name, restart: s.restart }).toEqual({
        name,
        restart: 'unless-stopped',
      });
      expect(s.deploy?.resources?.limits?.cpus).toBeDefined();
      expect(s.deploy?.resources?.limits?.memory).toBeDefined();
    }
  });

  it('runs the migration once, outside the health check', () => {
    expect(service('migrate').restart).toBe('no');
    const migrate = /^ {2}migrate:\n((?: {4}.*\n|\n)*)/m.exec(FILE)?.[1];
    expect(migrate).toMatch(/^ {4}exclude_from_hc: true$/m);
  });

  it('gives the worker an init, so its own SIGKILL reaches Node', () => {
    expect(service('worker').init).toBe(true);
  });

  it('lets the platform call nothing but its own mock receiver', () => {
    for (const name of ['api', 'worker']) {
      expect(service(name).environment).toMatchObject({
        SSRF_ALLOW_HOSTS: 'mock-receiver',
        SSRF_ALLOW_HOSTS_ONLY: 'true',
      });
    }
  });

  it('believes the two proxies in front of the API, Cloudflare and Coolify’s, for the visitor’s address', () => {
    expect(service('api').environment).toMatchObject({
      TRUSTED_PROXY_HOPS: '2',
    });
  });

  // A first deploy found Compose giving up on the gateway, left at "Created",
  // because RabbitMQ read unhealthy for a moment while it booted. A service
  // that cannot reach the broker exits with code 1 and is restarted, so none
  // has to wait for the broker's health to be started at all.
  it("starts the broker's users once RabbitMQ has started, without waiting on its health", () => {
    for (const name of ['relay', 'dispatcher', 'worker', 'gateway']) {
      expect({
        name,
        condition: service(name).depends_on?.['rabbitmq']?.condition,
      }).toEqual({ name, condition: 'service_started' });
    }
  });

  it('gives RabbitMQ a whole CPU and its health check time to boot', () => {
    const rabbitmq = service('rabbitmq');

    expect(
      Number(rabbitmq.deploy?.resources?.limits?.cpus),
    ).toBeGreaterThanOrEqual(1);
    expect(rabbitmq.healthcheck).toMatchObject({
      timeout: '30s',
      start_period: '1m0s',
    });
  });

  it("hands the dashboard the deployment's Clarity project, and none when it is unset", async () => {
    const tagged = await config({ ...SECRETS, CLARITY_PROJECT_ID: 'abc123' });
    expect(tagged['dashboard']?.environment).toMatchObject({
      CLARITY_PROJECT_ID: 'abc123',
    });

    expect(service('dashboard').environment).toMatchObject({
      CLARITY_PROJECT_ID: '',
    });
  });

  it('takes each secret from the deployment, never a default', async () => {
    for (const name of Object.keys(SECRETS)) {
      await expect(
        config({ ...SECRETS, [name]: '' }),
        `${name} left empty`,
      ).rejects.toThrow();
    }
  });
});
