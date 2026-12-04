import { InvalidCursorError } from '@wdp/domain';
import { describe, expect, it } from 'vitest';
import { decodeAttemptCursor, encodeAttemptCursor } from './cursor-codec.js';

const position = {
  ts: new Date('2026-12-04T10:15:30.123Z'),
  id: '6750a1b2c3d4e5f6a7b8c9d0',
};

/** A token built by hand, to feed the decoder shapes the encoder never makes. */
const token = (value: unknown): string =>
  Buffer.from(JSON.stringify(value)).toString('base64url');

describe('attempt cursor', () => {
  it('decodes what it encodes, to the millisecond', () => {
    const decoded = decodeAttemptCursor(encodeAttemptCursor(position));

    expect(decoded.ts.getTime()).toBe(position.ts.getTime());
    expect(decoded.id).toBe(position.id);
  });

  it('is safe to put in a query string as it is', () => {
    // An id and time whose JSON encodes to base64 with `+`, `/` and padding.
    const encoded = encodeAttemptCursor({
      ts: new Date(1_733_307_330_123),
      id: 'ffffffffffffffffffffffff',
    });

    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it.each([
    ['an empty string', ''],
    ['text that is not base64url', 'not a cursor!'],
    // Node's decoder would skip the dot and read a valid position.
    [
      'a valid token with a stray character',
      `.${token({ ts: 1, _id: position.id })}`,
    ],
    [
      'base64url of text that is not JSON',
      Buffer.from('ts=1').toString('base64url'),
    ],
    ['a JSON array', token([1, 'a'])],
    ['JSON null', token(null)],
    ['a missing ts', token({ _id: position.id })],
    ['a missing _id', token({ ts: 1 })],
    ['an extra key', token({ ts: 1, _id: position.id, tenant_id: 't-2' })],
    ['a ts given as a string', token({ ts: '1', _id: position.id })],
    ['a fractional ts', token({ ts: 1.5, _id: position.id })],
    ['a negative ts', token({ ts: -1, _id: position.id })],
    ['a ts past the safe integers', token({ ts: 2 ** 53, _id: position.id })],
    [
      'a ts past the largest date',
      token({ ts: 8.64e15 + 1, _id: position.id }),
    ],
    ['a short _id', token({ ts: 1, _id: 'abc' })],
    [
      'an _id that is not hex',
      token({ ts: 1, _id: 'zzzzzzzzzzzzzzzzzzzzzzzz' }),
    ],
    ['an _id in upper case', token({ ts: 1, _id: position.id.toUpperCase() })],
    ['an _id given as a number', token({ ts: 1, _id: 42 })],
  ])('refuses %s', (_name, value) => {
    expect(() => decodeAttemptCursor(value)).toThrow(InvalidCursorError);
  });
});
