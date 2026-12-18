import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import {
  CircuitStatusUnavailableError,
  DemoBusyError,
  DemoNotAvailableError,
  DemoRunNotFoundError,
  EndpointNotFoundError,
  GuestCapacityReachedError,
  GuestQuotaExceededError,
  IdempotencyConflictError,
  InvalidInviteError,
  IpRateLimitedError,
  InvalidCursorError,
  RateLimitExceededError,
  InvalidCredentialsError,
  SecretRotationInProgressError,
  UrlNotAllowedError,
} from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import { toProblem } from './problem-details.js';
import { RequestValidationError } from './request-validation.error.js';

/** Shaped like the errors body-parser raises for bad or oversized bodies. */
const bodyParserError = (status: number, type: string) =>
  Object.assign(new Error(`body-parser: ${type}`), { status, type });

describe('toProblem', () => {
  it('maps a validation failure to 422 and lists each issue', () => {
    const problem = toProblem(
      new RequestValidationError([
        { path: 'type', message: 'Required' },
        { path: 'payload.a', message: 'Expected string' },
      ]),
    );

    expect(problem.status).toBe(422);
    expect(problem.body).toMatchObject({
      status: 422,
      title: 'Validation failed',
      errors: [
        { path: 'type', message: 'Required' },
        { path: 'payload.a', message: 'Expected string' },
      ],
    });
  });

  it('maps an idempotency conflict to 422 with its code', () => {
    const problem = toProblem(new IdempotencyConflictError('key reused'));

    expect(problem.status).toBe(422);
    expect(problem.body).toMatchObject({
      status: 422,
      code: 'IDEMPOTENCY_KEY_CONFLICT',
      detail: 'key reused',
    });
  });

  it('maps a refused endpoint URL to 422, naming the reason on the url field', () => {
    const problem = toProblem(
      new UrlNotAllowedError('169.254.169.254 is link-local'),
    );

    expect(problem.status).toBe(422);
    expect(problem.body).toEqual({
      type: 'about:blank',
      title: 'URL not allowed',
      status: 422,
      code: 'URL_NOT_ALLOWED',
      detail: '169.254.169.254 is link-local',
      errors: [{ path: 'url', message: '169.254.169.254 is link-local' }],
    });
  });

  it('maps a malformed cursor to 400 with its code', () => {
    const problem = toProblem(new InvalidCursorError());

    expect(problem.status).toBe(400);
    expect(problem.body).toMatchObject({
      status: 400,
      title: 'Bad Request',
      code: 'INVALID_CURSOR',
      detail: 'cursor is malformed',
    });
  });

  it('maps a missing resource to 404 with its code', () => {
    const problem = toProblem(new EndpointNotFoundError('ep-1'));

    expect(problem.status).toBe(404);
    expect(problem.body).toMatchObject({
      status: 404,
      code: 'ENDPOINT_NOT_FOUND',
    });
  });

  it('maps refused login credentials to 401 with one message for every cause', () => {
    const problem = toProblem(new InvalidCredentialsError());

    expect(problem.status).toBe(401);
    expect(problem.body).toEqual({
      type: 'about:blank',
      title: 'Unauthorized',
      status: 401,
      code: 'INVALID_CREDENTIALS',
      detail: 'Invalid email or password',
    });
  });

  it('maps a rotation still in its overlap to 409, saying when it ends', () => {
    const problem = toProblem(
      new SecretRotationInProgressError(new Date('2026-11-29T12:00:00.000Z')),
    );

    expect(problem.status).toBe(409);
    expect(problem.body).toEqual({
      type: 'about:blank',
      title: 'Secret rotation in progress',
      status: 409,
      code: 'SECRET_ROTATION_IN_PROGRESS',
      detail:
        'the previous signing secret is in use until 2026-11-29T12:00:00.000Z',
    });
  });

  it('maps an unreadable circuit to 503 with its code, keeping the cause out of the body', () => {
    const problem = toProblem(
      new CircuitStatusUnavailableError(
        new Error('connect ECONNREFUSED redis.internal:6379'),
      ),
    );

    expect(problem.status).toBe(503);
    expect(problem.body).toMatchObject({
      status: 503,
      title: 'Service Unavailable',
      code: 'CIRCUIT_STATUS_UNAVAILABLE',
    });
    expect(JSON.stringify(problem.body)).not.toContain('redis.internal');
  });

  it('maps an invite that is not valid to 403', () => {
    const problem = toProblem(new InvalidInviteError());

    expect(problem.status).toBe(403);
    expect(problem.body).toMatchObject({
      status: 403,
      code: 'INVALID_INVITE',
      detail: 'This invite link is not valid',
    });
  });

  it('maps a full demo to 503 with a Retry-After header', () => {
    const problem = toProblem(new GuestCapacityReachedError(42));

    expect(problem.status).toBe(503);
    expect(problem.headers).toEqual({ 'Retry-After': '42' });
    expect(problem.body).toMatchObject({
      status: 503,
      code: 'GUEST_CAPACITY_REACHED',
    });
  });

  it('maps a busy demo to 409 with a Retry-After header', () => {
    const problem = toProblem(new DemoBusyError(90));

    expect(problem.status).toBe(409);
    expect(problem.headers).toEqual({ 'Retry-After': '90' });
    expect(problem.body).toMatchObject({ status: 409, code: 'DEMO_BUSY' });
  });

  it.each([
    [new DemoNotAvailableError(), 'DEMO_NOT_AVAILABLE'],
    [new DemoRunNotFoundError('run-1'), 'DEMO_RUN_NOT_FOUND'],
  ])('maps %s to 404', (error, code) => {
    const problem = toProblem(error);

    expect(problem.status).toBe(404);
    expect(problem.body).toMatchObject({ code });
  });

  it("maps a guest's used-up quota to 429, with no Retry-After since it never refills", () => {
    const problem = toProblem(new GuestQuotaExceededError('events', 400));

    expect(problem.status).toBe(429);
    expect(problem.headers).toEqual({});
    expect(problem.body).toMatchObject({
      status: 429,
      code: 'GUEST_QUOTA_EXCEEDED',
      detail:
        'This guest session has used all its 400 events. Open your invite link again for a fresh one.',
    });
  });

  it("maps a visitor's IP over its limit to 429 with a Retry-After header", () => {
    const problem = toProblem(new IpRateLimitedError(1800));

    expect(problem.status).toBe(429);
    expect(problem.headers).toEqual({ 'Retry-After': '1800' });
    expect(problem.body).toMatchObject({
      status: 429,
      code: 'IP_RATE_LIMITED',
    });
  });

  it('maps a rate limit to 429 with a Retry-After header', () => {
    const problem = toProblem(new RateLimitExceededError(7));

    expect(problem.status).toBe(429);
    expect(problem.headers).toEqual({ 'Retry-After': '7' });
    expect(problem.body).toMatchObject({
      status: 429,
      code: 'RATE_LIMIT_EXCEEDED',
    });
  });

  it.each([
    { name: 'unauthorized', error: new UnauthorizedException(), status: 401 },
    { name: 'not found', error: new NotFoundException(), status: 404 },
    {
      name: 'a payload that is too large',
      error: bodyParserError(413, 'entity.too.large'),
      status: 413,
    },
    {
      name: 'malformed JSON',
      error: bodyParserError(400, 'entity.parse.failed'),
      status: 400,
    },
  ])('keeps the status of $name', ({ error, status }) => {
    const problem = toProblem(error);

    expect(problem.status).toBe(status);
    expect(problem.body.status).toBe(status);
  });

  it('turns an unexpected error into a generic 500 without leaking its message', () => {
    const problem = toProblem(
      new Error('connect ECONNREFUSED db password=hunter2'),
    );

    expect(problem.status).toBe(500);
    expect(problem.body.title).toBe('Internal Server Error');
    expect(JSON.stringify(problem.body)).not.toContain('hunter2');
  });

  it('does not pass through the status of a non-client error from a library', () => {
    const problem = toProblem(bodyParserError(503, 'something.internal'));

    expect(problem.status).toBe(500);
  });

  it('handles a thrown non-Error value', () => {
    expect(toProblem('boom').status).toBe(500);
  });
});
