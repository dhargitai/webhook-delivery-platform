import { parseKek } from '@wdp/core';
import { z } from 'zod';

const SEED_USAGE = 'usage: seed [--tenant <name>] [--email <address>]';
// Only the shape: something on each side of a single @.
const EMAIL = /^[^@\s]+@[^@\s]+$/;
const KEK_HINT =
  'Set it to the standard base64 of 32 random bytes, the same key the API and the worker use (generate one with `openssl rand -base64 32`).';

/** `DATABASE_URL`, or an error that says what to set. */
export function readDatabaseUrl(
  env: Record<string, string | undefined>,
): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) {
    throw new Error(
      'DATABASE_URL is not set. Point it at the Postgres to use, for example postgres://wdp:wdp@localhost:5432/wdp',
    );
  }
  return url;
}

/** `SECRETS_KEK_V1`, decoded, or an error that says what to set. Never echoes the value. */
export function readKek(env: Record<string, string | undefined>): Buffer {
  const value = env.SECRETS_KEK_V1;
  if (value === undefined || value === '') {
    throw new Error(`SECRETS_KEK_V1 is not set. ${KEK_HINT}`);
  }
  try {
    return parseKek(value);
  } catch (error) {
    throw new Error(`SECRETS_KEK_V1 is not a valid key. ${KEK_HINT}`, {
      cause: error,
    });
  }
}

export interface SeedArgs {
  tenantName: string;
  /** The dashboard user's login; absent means the seed's default for the tenant. */
  email?: string;
}

/**
 * Reads `--tenant <name>` and `--email <address>`, each also as `--flag=value`.
 * The tenant is called "demo" by default.
 */
export function parseSeedArgs(argv: readonly string[]): SeedArgs {
  const args: SeedArgs = { tenantName: 'demo' };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (flag !== '--tenant' && flag !== '--email') {
      throw new Error(`unexpected argument "${arg}"\n${SEED_USAGE}`);
    }
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value.trim() === '') {
      throw new Error(`${flag} needs a value\n${SEED_USAGE}`);
    }
    if (flag === '--tenant') {
      args.tenantName = value;
    } else if (EMAIL.test(value)) {
      args.email = value;
    } else {
      throw new Error(
        `--email must be an address such as ops@acme.test, got "${value}"\n${SEED_USAGE}`,
      );
    }
  }
  return args;
}

const LOAD_TEST_USAGE =
  'usage: load-test --label <name> [--duration <s>] [--tenants <n>] [--rate <events/s>] [--fanout <n>] [--noisy-rate <events/s>] [--drain <s>] [--victim-fail <ratio>]';

export interface LoadTestArgs {
  label: string;
  durationSeconds: number;
  tenants: number;
  ratePerTenant: number;
  fanout: number;
  noisyRate: number;
  drainSeconds: number;
  /** The share of requests each victim endpoint fails, e.g. 0.2. */
  victimFailRatio: number;
}

// The flag of each numeric option. Zero and above pass here; whether zero is
// allowed is the scenario's and the pacer's call.
const NUMERIC_FLAGS = {
  '--duration': 'durationSeconds',
  '--tenants': 'tenants',
  '--rate': 'ratePerTenant',
  '--fanout': 'fanout',
  '--noisy-rate': 'noisyRate',
  '--drain': 'drainSeconds',
} as const satisfies Record<string, keyof LoadTestArgs>;

function isNumericFlag(flag: string): flag is keyof typeof NUMERIC_FLAGS {
  return Object.hasOwn(NUMERIC_FLAGS, flag);
}

/**
 * Reads `--flag <value>` or `--flag=value`. The defaults are the isolation
 * scenario of Task 30: 6 tenants at 90 events/s (540/s, each under the
 * 100/s ingest limit) and a noisy tenant trying 400/s, for 2 minutes.
 */
export function parseLoadTestArgs(argv: readonly string[]): LoadTestArgs {
  const usage = (problem: string) =>
    new Error(`${problem}\n${LOAD_TEST_USAGE}`);
  let label: string | undefined;
  const args: Omit<LoadTestArgs, 'label'> = {
    durationSeconds: 120,
    tenants: 6,
    ratePerTenant: 90,
    fanout: 1,
    noisyRate: 400,
    drainSeconds: 60,
    victimFailRatio: 0,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!flag.startsWith('--')) {
      throw usage(`unexpected argument "${arg}"`);
    }
    if (
      flag !== '--label' &&
      flag !== '--victim-fail' &&
      !isNumericFlag(flag)
    ) {
      throw usage(`unknown flag "${flag}"`);
    }
    if (value === undefined || value === '') {
      throw usage(`${flag} needs a value`);
    }
    if (flag === '--label') {
      label = value;
    } else if (flag === '--victim-fail') {
      // A share, so a decimal; its range is the scenario's to check.
      if (!/^\d+(\.\d+)?$/.test(value)) {
        throw usage(`${flag} must be a decimal such as 0.2, got "${value}"`);
      }
      args.victimFailRatio = Number(value);
    } else {
      if (!/^\d+$/.test(value)) {
        throw usage(`${flag} must be a whole number, got "${value}"`);
      }
      args[NUMERIC_FLAGS[flag]] = Number(value);
    }
  }

  if (label === undefined) {
    throw usage('--label is required, so every run gets its own tenants');
  }
  return { label, ...args };
}

const FAULT_RUN_USAGE =
  'usage: fault-run --label <name> [--duration <s>] [--tenants <n>] [--rate <events/s>] [--fanout <n>] [--fail <ratio>] [--drain <s>] [--stops <path>]';

export interface FaultRunArgs {
  label: string;
  durationSeconds: number;
  tenants: number;
  ratePerTenant: number;
  fanout: number;
  /** The share of requests every endpoint fails, e.g. 0.3. */
  failRatio: number;
  /** The longest to wait, after the load, for every delivery to settle. */
  drainSeconds: number;
  /** The stop log the host script writes, as mounted in the container. */
  stopsPath: string;
}

const FAULT_RUN_WHOLE_FLAGS = {
  '--duration': 'durationSeconds',
  '--tenants': 'tenants',
  '--rate': 'ratePerTenant',
  '--fanout': 'fanout',
  '--drain': 'drainSeconds',
} as const satisfies Record<string, keyof FaultRunArgs>;

function isFaultRunWholeFlag(
  flag: string,
): flag is keyof typeof FAULT_RUN_WHOLE_FLAGS {
  return Object.hasOwn(FAULT_RUN_WHOLE_FLAGS, flag);
}

/**
 * Reads `--flag <value>` or `--flag=value`. The defaults are Task 45's run:
 * 3 tenants at 30 events/s for 150 s (13,500 events, 27,000 deliveries at
 * fan-out 2), every endpoint failing 30% of requests.
 */
export function parseFaultRunArgs(argv: readonly string[]): FaultRunArgs {
  const usage = (problem: string) =>
    new Error(`${problem}\n${FAULT_RUN_USAGE}`);
  let label: string | undefined;
  const args: Omit<FaultRunArgs, 'label'> = {
    durationSeconds: 150,
    tenants: 3,
    ratePerTenant: 30,
    fanout: 2,
    failRatio: 0.3,
    drainSeconds: 600,
    stopsPath: '/fault/stops.log',
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (!flag.startsWith('--')) {
      throw usage(`unexpected argument "${arg}"`);
    }
    if (value === undefined || value === '') {
      throw usage(`${flag} needs a value`);
    }
    if (flag === '--label') {
      label = value;
    } else if (flag === '--stops') {
      args.stopsPath = value;
    } else if (flag === '--fail') {
      // A share, so a decimal; its range is the scenario's to check.
      if (!/^\d+(\.\d+)?$/.test(value)) {
        throw usage(`${flag} must be a decimal such as 0.3, got "${value}"`);
      }
      args.failRatio = Number(value);
    } else if (isFaultRunWholeFlag(flag)) {
      if (!/^\d+$/.test(value)) {
        throw usage(`${flag} must be a whole number, got "${value}"`);
      }
      args[FAULT_RUN_WHOLE_FLAGS[flag]] = Number(value);
    } else {
      throw usage(`unknown flag "${flag}"`);
    }
  }

  if (label === undefined) {
    throw usage('--label is required, so every run gets its own tenants');
  }
  return { label, ...args };
}

const loadTestEnvSchema = z.object({
  API_URL: z.url(),
  RECEIVER_URL: z.url(),
  MONGO_URL: z.string().min(1),
  MONGO_DB: z.string().min(1).default('wdp'),
  // Must be the dispatcher's, or victims are put on the wrong lanes.
  LANE_COUNT: z.coerce.number().int().positive().default(4),
  // Must be the worker's, or retry lateness is judged against the wrong
  // schedule.
  TIME_SCALE: z.coerce.number().positive().default(1),
  RETRY_MIN_DELAY_MS: z.coerce.number().int().nonnegative().default(0),
});

export interface LoadTestEnv {
  apiUrl: string;
  /** The mock receiver as the worker reaches it. */
  receiverUrl: string;
  mongoUrl: string;
  mongoDb: string;
  laneCount: number;
  timeScale: number;
  retryMinDelayMs: number;
}

/** The load test's settings, or an error naming each variable to fix. */
export function readLoadTestEnv(
  env: Record<string, string | undefined>,
): LoadTestEnv {
  return toLoadTestEnv(parseEnv(loadTestEnvSchema, env, 'load-test'));
}

const faultRunEnvSchema = loadTestEnvSchema.extend({
  // The DLQ it browses for the run's dead-lettered jobs.
  RABBITMQ_URL: z.string().min(1),
  BROKER_NAMESPACE: z.string().min(1).default('wdp'),
});

export interface FaultRunEnv extends LoadTestEnv {
  rabbitmqUrl: string;
  brokerNamespace: string;
}

/** The fault run's settings, or an error naming each variable to fix. */
export function readFaultRunEnv(
  env: Record<string, string | undefined>,
): FaultRunEnv {
  const parsed = parseEnv(faultRunEnvSchema, env, 'fault-run');
  return {
    ...toLoadTestEnv(parsed),
    rabbitmqUrl: parsed.RABBITMQ_URL,
    brokerNamespace: parsed.BROKER_NAMESPACE,
  };
}

const DEMO_USAGE = 'usage: demo --api-key <key> [--scene 1|2|3|all]';
const DEMO_SCENES = [1, 2, 3] as const;
export type DemoScene = (typeof DEMO_SCENES)[number];

export interface DemoArgs {
  /** The demo tenant's API key, as `seed` prints it. */
  apiKey: string;
  scenes: DemoScene[];
}

/**
 * Reads `--api-key <key>` and `--scene <n|all>`, each also as `--flag=value`.
 * Every scene runs by default, in order.
 */
export function parseDemoArgs(argv: readonly string[]): DemoArgs {
  const usage = (problem: string) => new Error(`${problem}\n${DEMO_USAGE}`);
  let apiKey: string | undefined;
  let scenes: DemoScene[] = [...DEMO_SCENES];

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (flag !== '--api-key' && flag !== '--scene') {
      throw usage(
        flag.startsWith('--')
          ? `unknown flag "${flag}"`
          : `unexpected argument "${arg}"`,
      );
    }
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value.trim() === '') {
      throw usage(`${flag} needs a value`);
    }
    if (flag === '--api-key') {
      apiKey = value;
    } else if (value !== 'all') {
      const scene = DEMO_SCENES.find((n) => String(n) === value);
      if (scene === undefined) {
        throw usage(`--scene must be 1, 2, 3 or all, got "${value}"`);
      }
      scenes = [scene];
    } else {
      scenes = [...DEMO_SCENES];
    }
  }

  if (apiKey === undefined) {
    throw usage('--api-key is required: seed a tenant and pass its key');
  }
  return { apiKey, scenes };
}

// The demo runs on the host, since it kills a worker container, so its
// defaults are the Compose stack's published ports, except the receiver's
// address for endpoints, which is where the worker reaches it.
const demoEnvSchema = z.object({
  API_URL: z.url().default('http://localhost:3000'),
  RECEIVER_URL: z.url().default('http://mock-receiver:4000'),
  RECEIVER_CONTROL_URL: z.url().default('http://localhost:4000'),
});

export interface DemoEnv {
  apiUrl: string;
  /** The receiver as the worker reaches it: the base of the demo's endpoints. */
  receiverUrl: string;
  /** The receiver as the demo reaches it: its outages and statistics. */
  receiverControlUrl: string;
}

/** The demo's addresses, or an error naming each variable to fix. */
export function readDemoEnv(env: Record<string, string | undefined>): DemoEnv {
  const parsed = parseEnv(demoEnvSchema, env, 'demo');
  return {
    apiUrl: parsed.API_URL,
    receiverUrl: parsed.RECEIVER_URL,
    receiverControlUrl: parsed.RECEIVER_CONTROL_URL,
  };
}

const EXPLAIN_USAGE = 'usage: explain [--tenant <id>]';

export interface ExplainArgs {
  /** The tenant whose log is explained; absent means the one with most attempts. */
  tenantId?: string;
}

/** Reads `--tenant <id>`, also as `--tenant=<id>`. */
export function parseExplainArgs(argv: readonly string[]): ExplainArgs {
  const usage = (problem: string) => new Error(`${problem}\n${EXPLAIN_USAGE}`);
  const args: ExplainArgs = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? '';
    const eq = arg.indexOf('=');
    const flag = eq === -1 ? arg : arg.slice(0, eq);
    if (flag !== '--tenant') {
      throw usage(
        flag.startsWith('--')
          ? `unknown flag "${flag}"`
          : `unexpected argument "${arg}"`,
      );
    }
    const value = eq === -1 ? argv[++i] : arg.slice(eq + 1);
    if (value === undefined || value.trim() === '') {
      throw usage(`${flag} needs a value`);
    }
    args.tenantId = value;
  }
  return args;
}

const explainEnvSchema = z.object({
  MONGO_URL: z.string().min(1),
  MONGO_DB: z.string().min(1).default('wdp'),
});

export interface ExplainEnv {
  mongoUrl: string;
  mongoDb: string;
}

/** The attempt log to explain, or an error naming each variable to fix. */
export function readExplainEnv(
  env: Record<string, string | undefined>,
): ExplainEnv {
  const parsed = parseEnv(explainEnvSchema, env, 'explain');
  return { mongoUrl: parsed.MONGO_URL, mongoDb: parsed.MONGO_DB };
}

function parseEnv<T extends z.ZodType>(
  schema: T,
  env: Record<string, string | undefined>,
  command: string,
): z.output<T> {
  // An empty value counts as unset, as it does for the other ops commands.
  const present = Object.fromEntries(
    Object.entries(env).filter(
      ([, value]) => value !== undefined && value !== '',
    ),
  );
  const result = schema.safeParse(present);
  if (!result.success) {
    const problems = result.error.issues.map(
      (issue) => `${String(issue.path[0])}: ${issue.message}`,
    );
    throw new Error(
      `Invalid ${command} environment (see .env.example):\n${problems.join('\n')}`,
    );
  }
  return result.data;
}

function toLoadTestEnv({
  API_URL,
  RECEIVER_URL,
  MONGO_URL,
  MONGO_DB,
  LANE_COUNT,
  TIME_SCALE,
  RETRY_MIN_DELAY_MS,
}: z.output<typeof loadTestEnvSchema>): LoadTestEnv {
  return {
    apiUrl: API_URL,
    receiverUrl: RECEIVER_URL,
    mongoUrl: MONGO_URL,
    mongoDb: MONGO_DB,
    laneCount: LANE_COUNT,
    timeScale: TIME_SCALE,
    retryMinDelayMs: RETRY_MIN_DELAY_MS,
  };
}

/**
 * A one-line reason for a failed command. A connection refused on every
 * address is an `AggregateError` with an empty message (what `pg` and Node's
 * dual-stack connect reject with), which would otherwise print nothing.
 */
export function describeError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (error.message !== '') return error.message;
  if (error instanceof AggregateError && error.errors.length > 0) {
    return error.errors.map(describeError).join('; ');
  }
  const code: unknown = Reflect.get(error, 'code');
  return typeof code === 'string' && code !== '' ? code : error.name;
}
