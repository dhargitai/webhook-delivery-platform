import { afterEach, describe, expect, it } from 'vitest';
import { SessionStorage } from './session-storage.js';

const KEY = 'wdp.session';

describe('SessionStorage', () => {
  const storage = window.sessionStorage;
  const sessions = new SessionStorage(storage);

  afterEach(() => {
    storage.clear();
  });

  it('reads back a session it saved, while it lasts', () => {
    sessions.save({ token: 't', expiresAt: 2_000 });

    expect(sessions.load(1_999)).toEqual({ token: 't', expiresAt: 2_000 });
  });

  it("keeps a guest session's mark across a reload", () => {
    sessions.save({ token: 't', expiresAt: 2_000, guest: true });

    expect(sessions.load(1_999)).toEqual({
      token: 't',
      expiresAt: 2_000,
      guest: true,
    });
  });

  it('forgets a session once it has expired', () => {
    sessions.save({ token: 't', expiresAt: 2_000 });

    expect(sessions.load(2_000)).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it.each([
    { name: 'a value that is not JSON', value: '{oops' },
    { name: 'a session without a token', value: '{"expiresAt":2000}' },
    {
      name: 'an expiry that is not a number',
      value: '{"token":"t","expiresAt":"soon"}',
    },
    { name: 'an empty token', value: '{"token":"","expiresAt":2000}' },
  ])('forgets $name', ({ value }) => {
    storage.setItem(KEY, value);

    expect(sessions.load(1_000)).toBeNull();
    expect(storage.getItem(KEY)).toBeNull();
  });

  it('reads no session when none is stored', () => {
    expect(sessions.load(1_000)).toBeNull();
  });

  it('clears a session', () => {
    sessions.save({ token: 't', expiresAt: 2_000 });

    sessions.clear();

    expect(storage.getItem(KEY)).toBeNull();
  });
});
