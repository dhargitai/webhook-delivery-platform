import { describe, expect, it } from 'vitest';
import {
  generatePassword,
  hashPassword,
  verifyPassword,
} from './password-hash.js';

/** Replaces one character of the base64 at `part` (4 salt, 5 hash) with another. */
function tamper(stored: string, part: 4 | 5): string {
  const parts = stored.split('$');
  const value = parts[part] ?? '';
  const first = value.charAt(0) === 'A' ? 'B' : 'A';
  parts[part] = `${first}${value.slice(1)}`;
  return parts.join('$');
}

describe('hashPassword and verifyPassword', () => {
  it('verifies the password it hashed', async () => {
    const stored = await hashPassword('correct horse battery staple');

    await expect(
      verifyPassword('correct horse battery staple', stored),
    ).resolves.toBe(true);
  });

  it('refuses a different password', async () => {
    const stored = await hashPassword('correct horse battery staple');

    await expect(
      verifyPassword('correct horse battery stapler', stored),
    ).resolves.toBe(false);
  });

  it('stores the scrypt parameters with the salt and the hash, never the password', async () => {
    const stored = await hashPassword('s3cret-pass');

    expect(stored).toMatch(
      /^scrypt\$16384\$8\$1\$[A-Za-z0-9+/]+=*\$[A-Za-z0-9+/]+=*$/,
    );
    expect(stored).not.toContain('s3cret-pass');
  });

  it('salts every hash, so one password never hashes the same twice', async () => {
    const first = await hashPassword('same password');
    const second = await hashPassword('same password');

    expect(first).not.toBe(second);
    await expect(verifyPassword('same password', second)).resolves.toBe(true);
  });

  it.each([
    { name: 'the salt', part: 4 as const },
    { name: 'the hash', part: 5 as const },
  ])('refuses the right password when $name was altered', async ({ part }) => {
    const stored = await hashPassword('right password');

    await expect(
      verifyPassword('right password', tamper(stored, part)),
    ).resolves.toBe(false);
  });

  it('verifies with the parameters stored in the hash, not the current defaults', async () => {
    const stored = await hashPassword('older hash', { cost: 1024 });

    expect(stored.startsWith('scrypt$1024$8$1$')).toBe(true);
    await expect(verifyPassword('older hash', stored)).resolves.toBe(true);
  });

  // Each starts from a real hash of the password, so only the alteration can
  // make it fail.
  it.each([
    {
      name: 'its scheme renamed',
      alter: (stored: string) => stored.replace(/^scrypt\$/, 'bcrypt$'),
    },
    { name: 'an extra part', alter: (stored: string) => `${stored}$x` },
    {
      name: 'a block size whose memory scrypt refuses',
      alter: (stored: string) =>
        stored.replace(/^scrypt\$1024\$8\$/, 'scrypt$1024$131072$'),
    },
  ])('refuses the right password on a hash with $name', async ({ alter }) => {
    const stored = await hashPassword('right password', { cost: 1024 });

    await expect(verifyPassword('right password', alter(stored))).resolves.toBe(
      false,
    );
  });

  it.each([
    { name: 'an empty value', stored: '' },
    { name: 'another scheme', stored: 'bcrypt$16384$8$1$c2FsdA==$aGFzaA==' },
    { name: 'a missing part', stored: 'scrypt$16384$8$1$c2FsdA==' },
    { name: 'an extra part', stored: 'scrypt$16384$8$1$c2FsdA==$aGFzaA==$x' },
    { name: 'a non-numeric cost', stored: 'scrypt$lots$8$1$c2FsdA==$aGFzaA==' },
    {
      name: 'a cost that is not a power of two',
      stored: 'scrypt$1000$8$1$c2FsdA==$aGFzaA==',
    },
    { name: 'an empty salt', stored: 'scrypt$16384$8$1$$aGFzaA==' },
    { name: 'an empty hash', stored: 'scrypt$16384$8$1$c2FsdA==$' },
  ])('answers false, without throwing, for $name', async ({ stored }) => {
    await expect(verifyPassword('anything', stored)).resolves.toBe(false);
  });
});

describe('generatePassword', () => {
  it('gives 24 random bytes in base64url', () => {
    const password = generatePassword();

    expect(password).toMatch(/^[A-Za-z0-9_-]{32}$/);
    expect(Buffer.from(password, 'base64url')).toHaveLength(24);
  });

  it('never repeats a password across calls', () => {
    const passwords = Array.from({ length: 1000 }, () => generatePassword());

    expect(new Set(passwords).size).toBe(1000);
  });
});
