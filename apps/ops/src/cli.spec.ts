import { describe, expect, it } from 'vitest';
import {
  describeError,
  parseDemoArgs,
  parseExplainArgs,
  parseFaultRunArgs,
  parseLoadTestArgs,
  parseSeedArgs,
  readDatabaseUrl,
  readKek,
  readDemoEnv,
  readExplainEnv,
  readFaultRunEnv,
  readLoadTestEnv,
} from './cli.js';

describe('readDatabaseUrl', () => {
  it('returns DATABASE_URL', () => {
    expect(readDatabaseUrl({ DATABASE_URL: 'postgres://u:p@h/db' })).toBe(
      'postgres://u:p@h/db',
    );
  });

  it.each([
    { name: 'missing', env: {} },
    { name: 'empty', env: { DATABASE_URL: '' } },
    { name: 'blank', env: { DATABASE_URL: '   ' } },
  ])('explains what to set when it is $name', ({ env }) => {
    expect(() => readDatabaseUrl(env)).toThrow(/DATABASE_URL/);
  });
});

describe('readKek', () => {
  const key = Buffer.from(Array.from({ length: 32 }, (_, i) => i));

  it('decodes SECRETS_KEK_V1', () => {
    expect(readKek({ SECRETS_KEK_V1: key.toString('base64') })).toEqual(key);
  });

  it.each([
    { name: 'missing', env: {} },
    { name: 'empty', env: { SECRETS_KEK_V1: '' } },
  ])('explains what to set when it is $name', ({ env }) => {
    expect(() => readKek(env)).toThrow(/SECRETS_KEK_V1.*openssl rand/s);
  });

  it('refuses a malformed key without echoing it', () => {
    const value = Buffer.alloc(31, 9).toString('base64');

    expect(() => readKek({ SECRETS_KEK_V1: value })).toThrow(/SECRETS_KEK_V1/);
    expect(() => readKek({ SECRETS_KEK_V1: value })).toThrow(
      expect.objectContaining({
        message: expect.not.stringContaining(value),
      }),
    );
  });
});

describe('parseSeedArgs', () => {
  it('names the tenant "demo" by default', () => {
    expect(parseSeedArgs([])).toEqual({ tenantName: 'demo' });
  });

  it.each([
    { argv: ['--tenant', 'acme'], name: 'acme' },
    { argv: ['--tenant=acme'], name: 'acme' },
    { argv: ['--tenant', 'Acme Corp'], name: 'Acme Corp' },
  ])('reads $argv', ({ argv, name }) => {
    expect(parseSeedArgs(argv)).toEqual({ tenantName: name });
  });

  it.each([
    { argv: ['--email', 'ops@acme.test'], email: 'ops@acme.test' },
    { argv: ['--email=ops@acme.test'], email: 'ops@acme.test' },
  ])('reads the login email from $argv', ({ argv, email }) => {
    expect(parseSeedArgs(argv)).toEqual({ tenantName: 'demo', email });
  });

  it('reads the tenant and the email together', () => {
    expect(
      parseSeedArgs(['--tenant', 'acme', '--email', 'ops@acme.test']),
    ).toEqual({ tenantName: 'acme', email: 'ops@acme.test' });
  });

  it.each([
    { name: 'an --email without a value', argv: ['--email'] },
    { name: 'an empty email', argv: ['--email', ''] },
    { name: 'an email without an @', argv: ['--email', 'ops.acme.test'] },
    {
      name: 'an email with nothing before the @',
      argv: ['--email', '@acme.test'],
    },
    { name: 'an email with nothing after the @', argv: ['--email', 'ops@'] },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseSeedArgs(argv)).toThrow(/usage/i);
  });

  it.each([
    { name: 'a flag it does not know', argv: ['--nope'] },
    { name: 'a --tenant without a value', argv: ['--tenant'] },
    { name: 'an empty tenant name', argv: ['--tenant', ''] },
    { name: 'a stray positional argument', argv: ['acme'] },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseSeedArgs(argv)).toThrow(/usage/i);
  });
});

describe('parseLoadTestArgs', () => {
  it('needs only a label, and defaults the rest to the isolation scenario', () => {
    expect(parseLoadTestArgs(['--label', 'one-worker'])).toEqual({
      label: 'one-worker',
      durationSeconds: 120,
      tenants: 6,
      ratePerTenant: 90,
      fanout: 1,
      noisyRate: 400,
      drainSeconds: 60,
      victimFailRatio: 0,
    });
  });

  it('reads every flag, in either form', () => {
    expect(
      parseLoadTestArgs([
        '--label=two-workers',
        '--duration',
        '30',
        '--tenants=7',
        '--rate',
        '80',
        '--fanout=3',
        '--noisy-rate',
        '0',
        '--drain=90',
        '--victim-fail',
        '0.2',
      ]),
    ).toEqual({
      label: 'two-workers',
      durationSeconds: 30,
      tenants: 7,
      ratePerTenant: 80,
      fanout: 3,
      noisyRate: 0,
      drainSeconds: 90,
      victimFailRatio: 0.2,
    });
  });

  it('reads a decimal failure share in the inline form too', () => {
    expect(
      parseLoadTestArgs(['--label', 'a', '--victim-fail=0.25']),
    ).toMatchObject({ victimFailRatio: 0.25 });
  });

  it.each([
    { name: 'no label', argv: ['--rate', '90'] },
    { name: 'a flag it does not know', argv: ['--label', 'a', '--nope', '1'] },
    { name: 'a flag without a value', argv: ['--label', 'a', '--rate'] },
    {
      name: 'a value that is not a number',
      argv: ['--label', 'a', '--rate', 'abc'],
    },
    { name: 'a fractional value', argv: ['--label', 'a', '--rate', '1.5'] },
    { name: 'a negative value', argv: ['--label', 'a', '--drain', '-1'] },
    { name: 'a stray positional argument', argv: ['--label', 'a', 'extra'] },
    {
      name: 'a failure share that is not a number',
      argv: ['--label', 'a', '--victim-fail', 'abc'],
    },
    {
      name: 'a failure share without a value',
      argv: ['--label', 'a', '--victim-fail='],
    },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseLoadTestArgs(argv)).toThrow(/usage/i);
  });
});

describe('readLoadTestEnv', () => {
  const env = {
    API_URL: 'http://api:3000',
    RECEIVER_URL: 'http://mock-receiver:4000',
    MONGO_URL: 'mongodb://mongo:27017',
  };

  it('defaults the Mongo database and the lane count', () => {
    expect(readLoadTestEnv(env)).toEqual({
      apiUrl: 'http://api:3000',
      receiverUrl: 'http://mock-receiver:4000',
      mongoUrl: 'mongodb://mongo:27017',
      mongoDb: 'wdp',
      laneCount: 4,
      timeScale: 1,
      retryMinDelayMs: 0,
    });
  });

  it('treats an empty MONGO_DB or LANE_COUNT as unset', () => {
    // Compose and shells pass `VAR=` through as an empty string.
    expect(
      readLoadTestEnv({ ...env, MONGO_DB: '', LANE_COUNT: '' }),
    ).toMatchObject({ mongoDb: 'wdp', laneCount: 4 });
  });

  it('reads MONGO_DB and LANE_COUNT', () => {
    expect(
      readLoadTestEnv({ ...env, MONGO_DB: 'other', LANE_COUNT: '16' }),
    ).toMatchObject({ mongoDb: 'other', laneCount: 16 });
  });

  it("reads the worker's TIME_SCALE and RETRY_MIN_DELAY_MS", () => {
    expect(
      readLoadTestEnv({ ...env, TIME_SCALE: '30', RETRY_MIN_DELAY_MS: '500' }),
    ).toMatchObject({ timeScale: 30, retryMinDelayMs: 500 });
  });

  it.each([
    { variable: 'API_URL', patch: { API_URL: undefined } },
    { variable: 'RECEIVER_URL', patch: { RECEIVER_URL: '' } },
    { variable: 'MONGO_URL', patch: { MONGO_URL: undefined } },
    { variable: 'API_URL', patch: { API_URL: 'not a url' } },
    { variable: 'LANE_COUNT', patch: { LANE_COUNT: '0' } },
    { variable: 'LANE_COUNT', patch: { LANE_COUNT: 'four' } },
    { variable: 'TIME_SCALE', patch: { TIME_SCALE: '0' } },
    { variable: 'TIME_SCALE', patch: { TIME_SCALE: 'fast' } },
    { variable: 'RETRY_MIN_DELAY_MS', patch: { RETRY_MIN_DELAY_MS: '-1' } },
  ])('names $variable when it is missing or invalid', ({ variable, patch }) => {
    expect(() => readLoadTestEnv({ ...env, ...patch })).toThrow(variable);
  });
});

describe('parseFaultRunArgs', () => {
  it('needs only a label, and defaults the rest to the fault-injection run', () => {
    expect(parseFaultRunArgs(['--label', 'fault-1'])).toEqual({
      label: 'fault-1',
      durationSeconds: 150,
      tenants: 3,
      ratePerTenant: 30,
      fanout: 2,
      failRatio: 0.3,
      drainSeconds: 600,
      stopsPath: '/fault/stops.log',
    });
  });

  it('reads every flag, in either form', () => {
    expect(
      parseFaultRunArgs([
        '--label=fault-2',
        '--duration',
        '60',
        '--tenants=5',
        '--rate',
        '40',
        '--fanout=1',
        '--fail',
        '0.1',
        '--drain=120',
        '--stops',
        '/tmp/stops.log',
      ]),
    ).toEqual({
      label: 'fault-2',
      durationSeconds: 60,
      tenants: 5,
      ratePerTenant: 40,
      fanout: 1,
      failRatio: 0.1,
      drainSeconds: 120,
      stopsPath: '/tmp/stops.log',
    });
  });

  it.each([
    { name: 'no label', argv: ['--rate', '30'] },
    {
      name: 'a flag it does not know',
      argv: ['--label', 'a', '--noisy-rate', '1'],
    },
    { name: 'a flag without a value', argv: ['--label', 'a', '--stops'] },
    { name: 'a fractional rate', argv: ['--label', 'a', '--rate', '1.5'] },
    {
      name: 'a failure share that is not a number',
      argv: ['--label', 'a', '--fail', 'x'],
    },
    { name: 'a stray positional argument', argv: ['--label', 'a', 'extra'] },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseFaultRunArgs(argv)).toThrow(/usage: fault-run/i);
  });
});

describe('readFaultRunEnv', () => {
  const env = {
    API_URL: 'http://api:3000',
    RECEIVER_URL: 'http://mock-receiver:4000',
    MONGO_URL: 'mongodb://mongo:27017',
    RABBITMQ_URL: 'amqp://guest:guest@rabbitmq:5672',
  };

  it("reads the load test's settings plus the broker, whose DLQ it browses", () => {
    expect(readFaultRunEnv(env)).toEqual({
      apiUrl: 'http://api:3000',
      receiverUrl: 'http://mock-receiver:4000',
      mongoUrl: 'mongodb://mongo:27017',
      mongoDb: 'wdp',
      laneCount: 4,
      timeScale: 1,
      retryMinDelayMs: 0,
      rabbitmqUrl: 'amqp://guest:guest@rabbitmq:5672',
      brokerNamespace: 'wdp',
    });
  });

  it('reads BROKER_NAMESPACE', () => {
    expect(readFaultRunEnv({ ...env, BROKER_NAMESPACE: 'demo' })).toMatchObject(
      { brokerNamespace: 'demo' },
    );
  });

  it.each([
    { variable: 'RABBITMQ_URL', patch: { RABBITMQ_URL: undefined } },
    { variable: 'RABBITMQ_URL', patch: { RABBITMQ_URL: '' } },
    { variable: 'MONGO_URL', patch: { MONGO_URL: undefined } },
  ])('names $variable when it is missing', ({ variable, patch }) => {
    expect(() => readFaultRunEnv({ ...env, ...patch })).toThrow(variable);
  });
});

describe('parseDemoArgs', () => {
  const key = 'whk_abcd1234_secret';

  it('needs only the API key, and runs every scene by default', () => {
    expect(parseDemoArgs(['--api-key', key])).toEqual({
      apiKey: key,
      scenes: [1, 2, 3],
    });
  });

  it('runs one scene when asked, in either form', () => {
    expect(parseDemoArgs([`--api-key=${key}`, '--scene', '2'])).toEqual({
      apiKey: key,
      scenes: [2],
    });
    expect(parseDemoArgs(['--scene=all', '--api-key', key])).toEqual({
      apiKey: key,
      scenes: [1, 2, 3],
    });
  });

  it.each([
    { name: 'no API key', argv: ['--scene', '1'] },
    { name: 'an empty API key', argv: ['--api-key='] },
    {
      name: 'a scene that does not exist',
      argv: ['--api-key', key, '--scene', '4'],
    },
    {
      name: 'a flag it does not know',
      argv: ['--api-key', key, '--label', 'x'],
    },
    { name: 'a flag without a value', argv: ['--api-key', key, '--scene'] },
    { name: 'a stray positional argument', argv: ['--api-key', key, 'extra'] },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseDemoArgs(argv)).toThrow(/usage: demo/i);
  });
});

describe('readDemoEnv', () => {
  it('defaults to the Compose stack as seen from the host', () => {
    expect(readDemoEnv({})).toEqual({
      apiUrl: 'http://localhost:3000',
      receiverUrl: 'http://mock-receiver:4000',
      receiverControlUrl: 'http://localhost:4000',
    });
  });

  it('reads each address', () => {
    expect(
      readDemoEnv({
        API_URL: 'https://api.example.test',
        RECEIVER_URL: 'http://receiver.internal:4000',
        RECEIVER_CONTROL_URL: 'https://receiver.example.test',
      }),
    ).toEqual({
      apiUrl: 'https://api.example.test',
      receiverUrl: 'http://receiver.internal:4000',
      receiverControlUrl: 'https://receiver.example.test',
    });
  });

  it('names a variable that is not a URL', () => {
    expect(() => readDemoEnv({ RECEIVER_CONTROL_URL: 'localhost' })).toThrow(
      'RECEIVER_CONTROL_URL',
    );
  });
});

describe('parseExplainArgs', () => {
  it('needs nothing, and then picks the tenant itself', () => {
    expect(parseExplainArgs([])).toEqual({});
  });

  it('reads a tenant, in either form', () => {
    const id = '851f684a-9c7e-4a67-8795-2c6c18c6d033';
    expect(parseExplainArgs(['--tenant', id])).toEqual({ tenantId: id });
    expect(parseExplainArgs([`--tenant=${id}`])).toEqual({ tenantId: id });
  });

  it.each([
    { name: 'a flag it does not know', argv: ['--label', 'x'] },
    { name: 'a flag without a value', argv: ['--tenant'] },
    { name: 'a stray positional argument', argv: ['extra'] },
  ])('rejects $name with a usage hint', ({ argv }) => {
    expect(() => parseExplainArgs(argv)).toThrow(/usage: explain/i);
  });
});

describe('readExplainEnv', () => {
  it('reads the attempt log, in the database wdp by default', () => {
    expect(readExplainEnv({ MONGO_URL: 'mongodb://mongo:27017' })).toEqual({
      mongoUrl: 'mongodb://mongo:27017',
      mongoDb: 'wdp',
    });
    expect(
      readExplainEnv({ MONGO_URL: 'mongodb://mongo:27017', MONGO_DB: 'other' }),
    ).toMatchObject({ mongoDb: 'other' });
  });

  it('names MONGO_URL when it is missing', () => {
    expect(() => readExplainEnv({})).toThrow('MONGO_URL');
  });
});

describe('describeError', () => {
  it('uses the message', () => {
    expect(describeError(new Error('boom'))).toBe('boom');
  });

  it('explains an empty AggregateError by its causes', () => {
    // What `pg` rejects with when neither ::1 nor 127.0.0.1 accepts a connection.
    const refused = (address: string) =>
      Object.assign(new Error(`connect ECONNREFUSED ${address}:5432`), {
        code: 'ECONNREFUSED',
      });
    const error = new AggregateError(
      [refused('::1'), refused('127.0.0.1')],
      '',
    );

    expect(describeError(error)).toBe(
      'connect ECONNREFUSED ::1:5432; connect ECONNREFUSED 127.0.0.1:5432',
    );
  });

  it('falls back to the code, then the name, of an error without a message', () => {
    expect(
      describeError(Object.assign(new Error(''), { code: 'ECONNRESET' })),
    ).toBe('ECONNRESET');
    expect(describeError(new TypeError(''))).toBe('TypeError');
  });

  it('describes a thrown non-error', () => {
    expect(describeError('plain')).toBe('plain');
  });
});
