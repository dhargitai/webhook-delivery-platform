import {
  randomBytes,
  scrypt,
  type ScryptOptions,
  timingSafeEqual,
} from 'node:crypto';

const SCHEME = 'scrypt';
const SALT_BYTES = 16;
const KEY_BYTES = 32;
const GENERATED_PASSWORD_BYTES = 24;

/**
 * Node's defaults: N=16384 with r=8 takes 16 MiB (128 * N * r bytes) and tens
 * of milliseconds per hash.
 */
const DEFAULT_COST = 16_384;
const BLOCK_SIZE = 8;
const PARALLELIZATION = 1;
/**
 * scrypt refuses parameters that need more memory than this, so a corrupt or
 * planted hash cannot make a login allocate without bound. Four times what
 * the defaults need, room to raise them later.
 */
const MAX_MEMORY_BYTES = 64 * 1024 * 1024;

const DECIMAL = /^[1-9]\d*$/;
const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

export interface PasswordHashOptions {
  /** scrypt's N, a power of two. Lower only in tests that need speed. */
  cost?: number;
}

function deriveKey(
  password: string,
  salt: Buffer,
  keyLength: number,
  options: ScryptOptions,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, salt, keyLength, options, (error, key) => {
      if (error) reject(error);
      else resolve(key);
    });
  });
}

function scryptOptions(
  cost: number,
  blockSize: number,
  parallelization: number,
) {
  return {
    N: cost,
    r: blockSize,
    p: parallelization,
    maxmem: MAX_MEMORY_BYTES,
  } satisfies ScryptOptions;
}

/**
 * Hashes a dashboard password as `scrypt$N$r$p$<salt>$<hash>` (base64). The
 * parameters travel with the hash, so they can be raised later and older
 * hashes still verify.
 */
export async function hashPassword(
  password: string,
  { cost = DEFAULT_COST }: PasswordHashOptions = {},
): Promise<string> {
  const salt = randomBytes(SALT_BYTES);
  const key = await deriveKey(
    password,
    salt,
    KEY_BYTES,
    scryptOptions(cost, BLOCK_SIZE, PARALLELIZATION),
  );
  return [
    SCHEME,
    cost,
    BLOCK_SIZE,
    PARALLELIZATION,
    salt.toString('base64'),
    key.toString('base64'),
  ].join('$');
}

interface ParsedHash {
  cost: number;
  blockSize: number;
  parallelization: number;
  salt: Buffer;
  key: Buffer;
}

function parseHash(stored: string): ParsedHash | null {
  const parts = stored.split('$');
  if (parts.length !== 6) return null;
  const [scheme, n, r, p, salt, key] = parts;
  if (
    scheme !== SCHEME ||
    n === undefined ||
    r === undefined ||
    p === undefined ||
    salt === undefined ||
    key === undefined ||
    ![n, r, p].every((value) => DECIMAL.test(value)) ||
    ![salt, key].every((value) => BASE64.test(value))
  ) {
    return null;
  }
  // Whether the numbers suit scrypt (N a power of two, the memory they need)
  // is scrypt's own check, made when the key is derived.
  return {
    cost: Number(n),
    blockSize: Number(r),
    parallelization: Number(p),
    salt: Buffer.from(salt, 'base64'),
    key: Buffer.from(key, 'base64'),
  };
}

/**
 * Checks a password against a stored hash in constant time. A stored value
 * that is not a hash this module wrote answers false rather than throwing, so
 * a corrupt row reads as a failed login, not a 500.
 */
export async function verifyPassword(
  password: string,
  stored: string,
): Promise<boolean> {
  const parsed = parseHash(stored);
  if (parsed === null) return false;
  let derived: Buffer;
  try {
    derived = await deriveKey(
      password,
      parsed.salt,
      parsed.key.length,
      scryptOptions(parsed.cost, parsed.blockSize, parsed.parallelization),
    );
  } catch {
    // Parameters scrypt refuses (N not a power of two, more memory than
    // MAX_MEMORY_BYTES) mean the row is not a usable hash.
    return false;
  }
  return timingSafeEqual(derived, parsed.key);
}

/** A random password for a seeded dashboard user: 24 bytes in base64url. */
export function generatePassword(): string {
  return randomBytes(GENERATED_PASSWORD_BYTES).toString('base64url');
}
