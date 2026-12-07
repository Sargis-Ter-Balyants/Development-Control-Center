import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { chmodSync, closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

export const cookieName = 'dcc_owner';
const sessionTime = 8 * 60 * 60;
const tokenPattern = /^[a-f\d]{64}$/;
const token = () => randomBytes(32).toString('hex');
const hash = value => createHash('sha256').update(value).digest('hex');
export const equals = (a, b) => typeof a === 'string' && typeof b === 'string' &&
  Buffer.byteLength(a) === Buffer.byteLength(b) && timingSafeEqual(Buffer.from(a), Buffer.from(b));

export function openAuth(directory, now = Date.now) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const location = lstatSync(directory);
  if (!location.isDirectory() || location.mode & 0o077 ||
      (process.getuid && location.uid !== process.getuid())) throw new Error('Use an owner-only auth directory');
  const file = join(directory, 'auth.sqlite');
  const descriptor = openSync(file, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
  try {
    if (!fstatSync(descriptor).isFile()) throw new Error('Auth storage must be a regular file');
  } finally {
    closeSync(descriptor);
  }
  chmodSync(file, 0o600);
  const db = new DatabaseSync(file);
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS auth (
      kind TEXT PRIMARY KEY, digest TEXT NOT NULL, expires INTEGER NOT NULL, csrf TEXT
    )`);
  const replace = db.prepare('INSERT OR REPLACE INTO auth VALUES (?, ?, ?, ?)');
  const consume = db.prepare("DELETE FROM auth WHERE kind = 'login' AND digest = ? AND expires > ? RETURNING digest");
  const session = db.prepare("SELECT digest, expires, csrf FROM auth WHERE kind = 'session' AND expires > ?");
  const remove = db.prepare("DELETE FROM auth WHERE kind = 'session' AND digest = ?");
  return {
    code() {
      const value = token();
      replace.run('login', hash(value), now() + 5 * 60_000, null);
      return value;
    },
    login(code) {
      if (typeof code !== 'string' || !tokenPattern.test(code)) return null;
      db.exec('BEGIN IMMEDIATE');
      try {
        let value = null;
        if (consume.get(hash(code), now())) {
          value = token();
          replace.run('session', hash(value), now() + sessionTime * 1000, token());
        }
        db.exec('COMMIT');
        return value;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    session(cookie) {
      const value = cookie?.split(/;\s*/).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      if (!tokenPattern.test(value ?? '')) return null;
      const stored = session.get(now());
      return stored && equals(hash(value), stored.digest) ? stored : null;
    },
    logout(owner) { remove.run(owner.digest); },
    close() { db.close(); }
  };
}

export function cookie(value) {
  return `${cookieName}=${value}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? sessionTime : 0}`;
}
