const crypto = require('node:crypto');
const { getDb } = require('../db/database');

const SESSION_TTL_HOURS = Math.max(1, Number(process.env.SESSION_TTL_HOURS) || 24);
const MAX_CONCURRENT_SESSIONS_PER_USER = Math.max(
  1,
  Number(process.env.MAX_SESSIONS_PER_USER) || 5
);

const WEAK_PASSWORDS = new Set([
  'admin123',
  'admin1234',
  'user1234',
  'password',
  'password1',
  'password123',
  '12345678',
  '123456789',
  'qwerty123',
  'abc12345',
  'songtien123',
]);

function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return { hash, salt };
}

// Hash giả để chạy kiểm tra thời gian hằng số (chống dò tên đăng nhập qua timing attack)
const DUMMY_CREDENTIALS = hashPassword('dummy-timing-guard-password-999');

function verifyPassword(password, hash, salt) {
  try {
    const testHash = crypto.scryptSync(String(password), salt, 64).toString('hex');
    const a = Buffer.from(hash, 'hex');
    const b = Buffer.from(testHash, 'hex');
    if (a.length !== b.length) return false;
    return crypto.timingSafeEqual(a, b);
  } catch (_) {
    return false;
  }
}

function verifyDummyPassword(password) {
  verifyPassword(password, DUMMY_CREDENTIALS.hash, DUMMY_CREDENTIALS.salt);
}

function validateUsername(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean || clean.length < 3 || clean.length > 32) {
    return { valid: false, error: 'Tên đăng nhập phải từ 3 đến 32 ký tự.' };
  }
  if (!/^[a-z0-9._-]+$/.test(clean)) {
    return {
      valid: false,
      error: 'Tên đăng nhập chỉ được gồm chữ thường (a-z), số (0-9) và các ký tự . _ -',
    };
  }
  return { valid: true, value: clean };
}

function validatePasswordStrength(password) {
  const raw = String(password || '');
  if (raw.length < 8) {
    return { valid: false, error: 'Mật khẩu phải có ít nhất 8 ký tự.' };
  }
  if (raw.length > 128) {
    return { valid: false, error: 'Mật khẩu không được vượt quá 128 ký tự.' };
  }
  if (!/[a-zA-Z]/.test(raw) || !/[0-9]/.test(raw)) {
    return {
      valid: false,
      error: 'Mật khẩu phải chứa ít nhất 1 chữ cái và 1 chữ số để đảm bảo an toàn nội bộ.',
    };
  }
  if (WEAK_PASSWORDS.has(raw.toLowerCase())) {
    return {
      valid: false,
      error: 'Mật khẩu này quá phổ biến và dễ đoán. Vui lòng đặt mật khẩu mạnh hơn.',
    };
  }
  return { valid: true };
}

function generateTemporaryPassword() {
  // Sinh mật khẩu tạm dễ đọc (tránh ký tự dễ nhầm lẫn như 0/O, 1/l/I) gồm chữ hoa, chữ thường và số
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghjkmnpqrstuvwxyz';
  const digits = '23456789';
  const all = upper + lower + digits;

  const pick = (charset) => charset[crypto.randomInt(0, charset.length)];
  const chars = [
    pick(upper),
    pick(upper),
    pick(lower),
    pick(lower),
    pick(digits),
    pick(digits),
  ];
  for (let i = 0; i < 4; i++) {
    chars.push(pick(all));
  }
  // Trộn ngẫu nhiên các ký tự bằng Fisher-Yates dùng crypto.randomInt
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function hashSessionToken(rawToken) {
  return crypto.createHash('sha256').update(String(rawToken || '')).digest('hex');
}

async function findUserByUsername(username) {
  const db = getDb();
  return db
    .prepare('SELECT * FROM users WHERE username = ?')
    .get(String(username || '').trim().toLowerCase());
}

async function findUserById(id) {
  const db = getDb();
  const row = await db
    .prepare(
      `SELECT id, username, full_name, role,
              COALESCE(is_active, 1) AS is_active,
              COALESCE(must_change_password, 0) AS must_change_password,
              created_at
       FROM users
       WHERE id = ?`
    )
    .get(id);
  if (!row) return null;
  return {
    ...row,
    is_active: Boolean(row.is_active),
    must_change_password: Boolean(row.must_change_password),
  };
}

async function cleanupExpiredSessions(db = getDb()) {
  await db.prepare(
    "DELETE FROM user_sessions WHERE expires_at IS NULL OR expires_at <= datetime('now')"
  ).run();
}

async function createSession(userId, ttlHours = SESSION_TTL_HOURS) {
  const db = getDb();
  await cleanupExpiredSessions(db);

  // Giới hạn số thiết bị đăng nhập đồng thời trên cùng 1 tài khoản
  const existing = await db
    .prepare(
      `SELECT token FROM user_sessions
       WHERE user_id = ?
       ORDER BY created_at DESC`
    )
    .all(userId);

  if (existing.length >= MAX_CONCURRENT_SESSIONS_PER_USER) {
    const toRemove = existing.slice(MAX_CONCURRENT_SESSIONS_PER_USER - 1);
    const delStmt = db.prepare('DELETE FROM user_sessions WHERE token = ?');
    for (const s of toRemove) {
      await delStmt.run(s.token);
    }
  }

  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const safeTtl = Math.max(1, Math.floor(Number(ttlHours) || SESSION_TTL_HOURS));

  await db.prepare(
    `INSERT INTO user_sessions (token, user_id, expires_at)
     VALUES (?, ?, datetime('now', ?))`
  ).run(tokenHash, userId, `+${safeTtl} hours`);

  return rawToken;
}

async function deleteSession(rawToken) {
  if (!rawToken) return;
  const db = getDb();
  await db.prepare('DELETE FROM user_sessions WHERE token = ?').run(hashSessionToken(rawToken));
}

async function deleteAllUserSessions(userId) {
  const db = getDb();
  await db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(Number(userId));
}

async function deleteOtherUserSessions(userId, keepRawToken) {
  const db = getDb();
  if (!keepRawToken) {
    return deleteAllUserSessions(userId);
  }
  await db.prepare('DELETE FROM user_sessions WHERE user_id = ? AND token != ?').run(
    Number(userId),
    hashSessionToken(keepRawToken)
  );
}

async function getUserByToken(rawToken) {
  if (!rawToken) return null;
  const db = getDb();
  const tokenHash = hashSessionToken(rawToken);
  const row = await db
    .prepare(
      `SELECT u.id, u.username, u.full_name, u.role,
              COALESCE(u.is_active, 1) AS is_active,
              COALESCE(u.must_change_password, 0) AS must_change_password,
              u.created_at, s.expires_at
       FROM user_sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token = ?
         AND s.expires_at IS NOT NULL
         AND s.expires_at > datetime('now')
         AND COALESCE(u.is_active, 1) = 1`
    )
    .get(tokenHash);

  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    full_name: row.full_name,
    role: row.role,
    is_active: Boolean(row.is_active),
    must_change_password: Boolean(row.must_change_password),
    created_at: row.created_at,
    session_expires_at: row.expires_at,
  };
}

/**
 * Khởi tạo hoặc đồng bộ tài khoản Quản trị viên nội bộ an toàn:
 * - Nếu đặt biến môi trường INITIAL_ADMIN_PASSWORD (khuyến nghị trên Render),
 *   hệ thống tự tạo hoặc đồng bộ mật khẩu cho tài khoản INITIAL_ADMIN_USERNAME (mặc định 'admin').
 * - Nếu CSDL hoàn toàn trống và chưa đặt biến môi trường, tạo 1 tài khoản admin duy nhất
 *   với mật khẩu ngẫu nhiên mạnh và chỉ in 1 lần ra log máy chủ (KHÔNG hardcode mật khẩu yếu trong mã nguồn).
 */
async function seedDefaultUsers(db) {
  const envAdminUsername = String(process.env.INITIAL_ADMIN_USERNAME || 'admin')
    .trim()
    .toLowerCase();
  const envAdminPassword = String(process.env.INITIAL_ADMIN_PASSWORD || '').trim();
  const envAdminName = String(process.env.INITIAL_ADMIN_NAME || 'Quản Trị Viên Sông Tiền').trim();

  if (envAdminPassword) {
    const existingAdmin = await db
      .prepare('SELECT * FROM users WHERE username = ?')
      .get(envAdminUsername);

    if (!existingAdmin) {
      const { hash, salt } = hashPassword(envAdminPassword);
      await db.prepare(
        `INSERT INTO users (username, password_hash, salt, full_name, role, is_active)
         VALUES (?, ?, ?, ?, 'admin', 1)`
      ).run(envAdminUsername, hash, salt, envAdminName);
    } else if (!verifyPassword(envAdminPassword, existingAdmin.password_hash, existingAdmin.salt)) {
      const { hash, salt } = hashPassword(envAdminPassword);
      await db.prepare(
        `UPDATE users
         SET password_hash = ?, salt = ?, role = 'admin', is_active = 1
         WHERE id = ?`
      ).run(hash, salt, existingAdmin.id);
      await db.prepare('DELETE FROM user_sessions WHERE user_id = ?').run(existingAdmin.id);
    }
    return;
  }

  const userCount = await db.prepare('SELECT COUNT(*) as count FROM users').get();
  if (!userCount || Number(userCount.count) === 0) {
    const generatedPassword = `${crypto.randomBytes(9).toString('base64url')}A9`;
    const { hash, salt } = hashPassword(generatedPassword);
    await db.prepare(
      `INSERT INTO users (username, password_hash, salt, full_name, role, is_active)
       VALUES (?, ?, ?, ?, 'admin', 1)`
    ).run(envAdminUsername, hash, salt, envAdminName);

    if (process.env.NODE_ENV !== 'test') {
      console.warn('================================================================');
      console.warn('[BẢO MẬT NỘI BỘ] Đã tạo tài khoản Quản Trị Viên khởi tạo lần đầu:');
      console.warn(`  Tên đăng nhập : ${envAdminUsername}`);
      console.warn(`  Mật khẩu tạm  : ${generatedPassword}`);
      console.warn('  Khuyến nghị: Đặt INITIAL_ADMIN_PASSWORD trên Render hoặc đổi ngay sau khi đăng nhập.');
      console.warn('================================================================');
    }
  }
}

module.exports = {
  SESSION_TTL_HOURS,
  hashPassword,
  verifyPassword,
  verifyDummyPassword,
  validateUsername,
  validatePasswordStrength,
  generateTemporaryPassword,
  hashSessionToken,
  findUserByUsername,
  findUserById,
  createSession,
  deleteSession,
  deleteAllUserSessions,
  deleteOtherUserSessions,
  cleanupExpiredSessions,
  getUserByToken,
  seedDefaultUsers,
};
