import {randomBytes, scrypt as scryptCallback, timingSafeEqual, createHash} from 'node:crypto';
import {promisify} from 'node:util';

const scrypt = promisify(scryptCallback);
const COST = {N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024};
const DUMMY = `scrypt$32768$8$3$${Buffer.alloc(16).toString('base64url')}$${Buffer.alloc(64).toString('base64url')}`;
let activeHashes = 0;

export class AppError extends Error {
  constructor(code, message, status = 400, retryable = false) {
    super(message); this.code = code; this.status = status; this.retryable = retryable;
  }
}

export function registrationInput(input) {
  const username = typeof input.username === 'string' ? input.username.trim().toLowerCase() : '';
  const displayName = typeof input.displayName === 'string' && input.displayName.trim() ? input.displayName.trim() : username;
  if (!/^[a-z0-9][a-z0-9_.-]{2,31}$/.test(username)) throw new AppError('INVALID_USERNAME', '用户名需为 3–32 位字母、数字、点、横线或下划线。');
  if (Array.from(displayName).length > 40 || /[\u0000-\u001f\u007f]/.test(displayName)) throw new AppError('INVALID_DISPLAY_NAME', '昵称不能超过 40 个字符，且不能包含控制字符。');
  passwordInput(input.password);
  return {username, displayName, password: input.password};
}

export function passwordInput(password) {
  if (typeof password !== 'string' || Array.from(password).length < 12 || Array.from(password).length > 128 || Buffer.byteLength(password) > 1024)
    throw new AppError('INVALID_PASSWORD', '密码需为 12–128 个字符。');
}

async function derive(password, salt) {
  if (activeHashes >= 2) throw new AppError('AUTH_BUSY', '登录请求较多，请稍后重试。', 503, true);
  activeHashes++;
  try { return await scrypt(password, salt, 64, COST); }
  finally { activeHashes--; }
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = await derive(password, salt);
  return `scrypt$32768$8$3$${salt.toString('base64url')}$${hash.toString('base64url')}`;
}

export async function verifyPassword(password, record) {
  const value = typeof record === 'string' ? record : DUMMY;
  const parts = value.split('$');
  if (parts.length !== 6 || parts.slice(0, 4).join('$') !== 'scrypt$32768$8$3') throw new AppError('AUTH_UNAVAILABLE', '登录服务暂时不可用。', 503, true);
  const actual = await derive(password, Buffer.from(parts[4], 'base64url'));
  const expected = Buffer.from(parts[5], 'base64url');
  return expected.length === actual.length && timingSafeEqual(actual, expected) && Boolean(record);
}

export const randomToken = () => randomBytes(32).toString('base64url');
export const tokenHash = token => createHash('sha256').update(token).digest('hex');
export function csrfMatches(expected, value) {
  if (typeof value !== 'string' || value.length > 256) return false;
  const a = Buffer.from(expected || ''), b = Buffer.from(value);
  return a.length === b.length && a.length > 0 && timingSafeEqual(a, b);
}

export function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  if (header.length > 8192) return null;
  const matches = header.split(';').map(part => part.trim()).filter(part => part.startsWith(`${name}=`));
  if (matches.length !== 1) return null;
  const value = matches[0].slice(name.length + 1);
  return /^[A-Za-z0-9_-]{43}$/.test(value) ? value : null;
}
