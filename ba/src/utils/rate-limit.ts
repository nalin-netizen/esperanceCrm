import crypto from "node:crypto";

interface Bucket {
  attempts: number[];
  blockedUntil?: number;
}

const store = new Map<string, Bucket>();

const WINDOW_MS = 15 * 60 * 1000; // 15 minutes
const MAX_FAILED_ATTEMPTS = 8;
const BLOCK_DURATION_MS = 15 * 60 * 1000;

export function checkLoginRateLimit(key: string, now = Date.now()): {
  allowed: boolean;
  retryAfterSeconds: number;
} {
  const bucket = store.get(key);
  if (!bucket) return { allowed: true, retryAfterSeconds: 0 };

  if (bucket.blockedUntil && bucket.blockedUntil > now) {
    return {
      allowed: false,
      retryAfterSeconds: Math.ceil((bucket.blockedUntil - now) / 1000)
    };
  }

  bucket.attempts = bucket.attempts.filter((ts) => now - ts < WINDOW_MS);
  if (bucket.attempts.length === 0) {
    store.delete(key);
  }
  return { allowed: true, retryAfterSeconds: 0 };
}

export function recordFailedLoginAttempt(key: string, now = Date.now()): void {
  const bucket = store.get(key) ?? { attempts: [] };
  bucket.attempts = bucket.attempts.filter((ts) => now - ts < WINDOW_MS);
  bucket.attempts.push(now);
  if (bucket.attempts.length >= MAX_FAILED_ATTEMPTS) {
    bucket.blockedUntil = now + BLOCK_DURATION_MS;
  }
  store.set(key, bucket);
}

export function clearLoginRateLimit(key: string): void {
  store.delete(key);
}

/**
 * Generates a cryptographically secure temporary password (14 chars, mixed classes)
 * that is returned once to the Admin and never stored in plaintext.
 */
export function generateTemporaryPassword(length = 14): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%^&*-_";
  const all = upper + lower + digits + symbols;

  const pick = (charset: string) => charset[crypto.randomInt(0, charset.length)]!;
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = chars[i]!;
    chars[i] = chars[j]!;
    chars[j] = tmp;
  }
  return chars.join("");
}
