import crypto from 'node:crypto';
import { hashPassword } from '../db/seedData.js';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000; // 8 jam

export function sanitizeText(value, maxLen = 200) {
  if (typeof value !== 'string') return '';
  return value
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export class AuthService {
  constructor(store) {
    this.store = store;
    this.sessions = new Map();
  }

  login(username, password) {
    const cleanUsername = sanitizeText(username, 50).toLowerCase();
    const user = this.store.state.users.find((u) => u.username === cleanUsername);

    if (!user || typeof password !== 'string') {
      this.store.addAuditLog({
        actor: cleanUsername || 'unknown',
        role: 'guest',
        action: 'LOGIN_FAILED',
        detail: `Percobaan login gagal untuk username "${cleanUsername}"`,
        status: 'DENIED',
      });
      return { ok: false, error: 'Username atau password salah.' };
    }

    const computedHash = hashPassword(password, user.salt);
    const a = Buffer.from(computedHash, 'hex');
    const b = Buffer.from(user.passwordHash, 'hex');
    const valid = a.length === b.length && crypto.timingSafeEqual(a, b);

    if (!valid) {
      this.store.addAuditLog({
        actor: user.username,
        role: user.role,
        action: 'LOGIN_FAILED',
        detail: 'Password tidak cocok',
        status: 'DENIED',
      });
      return { ok: false, error: 'Username atau password salah.' };
    }

    const token = crypto.randomBytes(24).toString('hex');
    const session = {
      token,
      userId: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      expiresAt: Date.now() + SESSION_TTL_MS,
    };
    this.sessions.set(token, session);

    this.store.addAuditLog({
      actor: user.username,
      role: user.role,
      action: 'LOGIN_SUCCESS',
      detail: `${user.name} berhasil masuk ke sistem`,
      status: 'SUCCESS',
    });

    return {
      ok: true,
      token,
      user: {
        id: user.id,
        username: user.username,
        name: user.name,
        role: user.role,
      },
    };
  }

  verifyToken(token) {
    if (!token) return null;
    const session = this.sessions.get(token);
    if (!session) return null;
    if (Date.now() > session.expiresAt) {
      this.sessions.delete(token);
      return null;
    }
    return session;
  }

  logout(token) {
    const session = this.sessions.get(token);
    if (session) {
      this.sessions.delete(token);
      this.store.addAuditLog({
        actor: session.username,
        role: session.role,
        action: 'LOGOUT',
        detail: `${session.name} keluar dari sistem`,
        status: 'SUCCESS',
      });
    }
    return { ok: true };
  }

  requireRole(session, allowedRoles) {
    if (!session) {
      return { ok: false, statusCode: 401, error: 'Autentikasi diperlukan. Silakan login terlebih dahulu.' };
    }
    if (!allowedRoles.includes(session.role)) {
      this.store.addAuditLog({
        actor: session.username,
        role: session.role,
        action: 'RBAC_DENIED',
        detail: `Akses ditolak untuk role "${session.role}" (butuh: ${allowedRoles.join(', ')})`,
        status: 'DENIED',
      });
      return { ok: false, statusCode: 403, error: 'Akses ditolak. Fitur ini hanya untuk Pemilik (Owner).' };
    }
    return { ok: true };
  }
}
