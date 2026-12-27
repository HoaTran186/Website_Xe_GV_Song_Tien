const { getDb } = require('../db/database');
const {
  SESSION_TTL_HOURS,
  hashPassword,
  verifyPassword,
  verifyDummyPassword,
  validateUsername,
  validatePasswordStrength,
  generateTemporaryPassword,
  findUserByUsername,
  findUserById,
  createSession,
  deleteSession,
  deleteAllUserSessions,
  deleteOtherUserSessions,
  cleanupExpiredSessions,
} = require('../services/authService');
const {
  recordFailedLogin,
  clearFailedLogin,
  clearAllFailedLoginsForUsername,
} = require('../middleware/rateLimit');

const { SESSION_COOKIE_NAME } = require('../middleware/authMiddleware');

function getSessionCookieOptions(req) {
  const isHttps =
    Boolean(req.secure) ||
    String(req.headers['x-forwarded-proto'] || '').toLowerCase() === 'https' ||
    process.env.NODE_ENV === 'production';

  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isHttps,
    path: '/',
    maxAge: SESSION_TTL_HOURS * 60 * 60 * 1000,
  };
}

async function login(req, res) {
  try {
    const { username, password } = req.body || {};
    const cleanUsername = String(username || '').trim().toLowerCase();
    const cleanPassword = String(password || '');

    if (!cleanUsername || !cleanPassword) {
      return res.status(400).json({ error: 'Vui lòng nhập Tên đăng nhập và Mật khẩu.' });
    }

    const user = await findUserByUsername(cleanUsername);
    if (!user) {
      verifyDummyPassword(cleanPassword);
      recordFailedLogin(req, cleanUsername);
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
    }

    const isValid = verifyPassword(cleanPassword, user.password_hash, user.salt);
    if (!isValid) {
      recordFailedLogin(req, cleanUsername);
      return res.status(401).json({ error: 'Tên đăng nhập hoặc mật khẩu không chính xác.' });
    }

    if (user.is_active === 0) {
      return res.status(403).json({
        error: 'Tài khoản này đã bị Quản Trị Viên tạm khóa. Vui lòng liên hệ nội bộ công ty.',
      });
    }

    clearFailedLogin(req, cleanUsername);
    const token = await createSession(user.id);
    res.cookie(SESSION_COOKIE_NAME, token, getSessionCookieOptions(req));

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        full_name: user.full_name,
        role: user.role,
        is_active: true,
        must_change_password: Boolean(user.must_change_password),
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function getMe(req, res) {
  if (!req.user) {
    return res.status(401).json({ error: 'Chưa đăng nhập.' });
  }
  res.json({ user: req.user });
}

async function logout(req, res) {
  try {
    if (req.token) {
      await deleteSession(req.token);
    }
    const opts = getSessionCookieOptions(req);
    res.clearCookie(SESSION_COOKIE_NAME, {
      httpOnly: opts.httpOnly,
      sameSite: opts.sameSite,
      secure: opts.secure,
      path: opts.path,
    });
    res.json({ message: 'Đăng xuất thành công.' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function changeMyPassword(req, res) {
  try {
    const db = getDb();
    const { current_password, new_password } = req.body || {};
    const currentPwd = String(current_password || '');
    const newPwd = String(new_password || '');

    if (!currentPwd || !newPwd) {
      return res
        .status(400)
        .json({ error: 'Vui lòng nhập đầy đủ Mật khẩu hiện tại và Mật khẩu mới.' });
    }

    const userRecord = await db
      .prepare('SELECT * FROM users WHERE id = ?')
      .get(Number(req.user.id));

    if (!userRecord) {
      return res.status(404).json({ error: 'Không tìm thấy tài khoản.' });
    }

    const isCurrentValid = verifyPassword(
      currentPwd,
      userRecord.password_hash,
      userRecord.salt
    );
    if (!isCurrentValid) {
      return res.status(400).json({ error: 'Mật khẩu hiện tại không chính xác.' });
    }

    if (currentPwd === newPwd) {
      return res
        .status(400)
        .json({ error: 'Mật khẩu mới phải khác với mật khẩu hiện tại.' });
    }

    const strength = validatePasswordStrength(newPwd);
    if (!strength.valid) {
      return res.status(400).json({ error: strength.error });
    }

    const { hash, salt } = hashPassword(newPwd);
    await db.prepare(
      'UPDATE users SET password_hash = ?, salt = ?, must_change_password = 0 WHERE id = ?'
    ).run(hash, salt, Number(req.user.id));

    // Đăng xuất tất cả các thiết bị khác để bảo vệ tài khoản ngay lập tức
    await deleteOtherUserSessions(req.user.id, req.token);

    res.json({
      message: 'Đổi mật khẩu thành công! Tất cả các thiết bị khác đã được đăng xuất tự động.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// ================= ADMIN USER MANAGEMENT =================
async function listUsers(req, res) {
  try {
    const db = getDb();
    await cleanupExpiredSessions(db);
    const users = await db
      .prepare(
        `SELECT u.id, u.username, u.full_name, u.role,
                COALESCE(u.is_active, 1) AS is_active,
                COALESCE(u.must_change_password, 0) AS must_change_password,
                u.created_at,
                (SELECT COUNT(*) FROM user_sessions s
                 WHERE s.user_id = u.id AND s.expires_at > datetime('now')) AS active_sessions
         FROM users u
         ORDER BY u.id ASC`
      )
      .all();

    res.json(
      users.map((u) => ({
        ...u,
        is_active: Boolean(u.is_active),
        must_change_password: Boolean(u.must_change_password),
        active_sessions: Number(u.active_sessions || 0),
      }))
    );
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function createUser(req, res) {
  try {
    const db = getDb();
    const { username, password, full_name, role } = req.body || {};

    const usernameCheck = validateUsername(username);
    if (!usernameCheck.valid) {
      return res.status(400).json({ error: usernameCheck.error });
    }

    const cleanFullName = String(full_name || '').trim();
    const cleanPassword = String(password || '');
    const targetRole = role === 'admin' ? 'admin' : 'user';

    if (!cleanFullName || cleanFullName.length < 2) {
      return res.status(400).json({ error: 'Họ tên người dùng phải có ít nhất 2 ký tự.' });
    }

    const passwordCheck = validatePasswordStrength(cleanPassword);
    if (!passwordCheck.valid) {
      return res.status(400).json({ error: passwordCheck.error });
    }

    const existing = await findUserByUsername(usernameCheck.value);
    if (existing) {
      return res
        .status(400)
        .json({ error: `Tên đăng nhập "${usernameCheck.value}" đã tồn tại.` });
    }

    const { hash, salt } = hashPassword(cleanPassword);
    const info = await db
      .prepare(
        `INSERT INTO users (username, password_hash, salt, full_name, role, is_active)
         VALUES (?, ?, ?, ?, ?, 1)`
      )
      .run(usernameCheck.value, hash, salt, cleanFullName, targetRole);

    const created = await findUserById(info.lastInsertRowid);
    res.status(201).json({ ...created, active_sessions: 0 });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function updateUser(req, res) {
  try {
    const db = getDb();
    const { id } = req.params;
    const { full_name, role, password, is_active } = req.body || {};
    const targetId = Number(id);

    const existing = await findUserById(targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Tài khoản không tồn tại.' });
    }

    const isSelf = targetId === Number(req.user.id);
    const targetFullName = full_name ? String(full_name).trim() : existing.full_name;
    const targetRole = role ? (role === 'admin' ? 'admin' : 'user') : existing.role;
    const targetActive =
      is_active !== undefined ? (Boolean(is_active) ? 1 : 0) : existing.is_active ? 1 : 0;

    if (isSelf && targetRole !== 'admin') {
      return res
        .status(400)
        .json({ error: 'Bạn không thể tự hạ quyền Quản Trị Viên của chính mình.' });
    }
    if (isSelf && targetActive === 0) {
      return res.status(400).json({ error: 'Bạn không thể tự khóa tài khoản của chính mình.' });
    }

    const passwordProvided = password !== undefined && String(password).length > 0;
    if (passwordProvided) {
      const passwordCheck = validatePasswordStrength(String(password));
      if (!passwordCheck.valid) {
        return res.status(400).json({ error: passwordCheck.error });
      }
      const { hash, salt } = hashPassword(String(password));
      await db.prepare(
        `UPDATE users
         SET full_name = ?, role = ?, is_active = ?, password_hash = ?, salt = ?, must_change_password = 0
         WHERE id = ?`
      ).run(targetFullName, targetRole, targetActive, hash, salt, targetId);
      clearAllFailedLoginsForUsername(existing.username);
    } else {
      await db.prepare(
        `UPDATE users
         SET full_name = ?, role = ?, is_active = ?
         WHERE id = ?`
      ).run(targetFullName, targetRole, targetActive, targetId);
    }

    // Thu hồi ngay toàn bộ phiên đăng nhập khi đổi mật khẩu, đổi quyền hoặc khóa tài khoản
    const roleChanged = targetRole !== existing.role;
    const lockedNow = targetActive === 0;
    if (passwordProvided || roleChanged || lockedNow) {
      if (isSelf) {
        await deleteOtherUserSessions(targetId, req.token);
      } else {
        await deleteAllUserSessions(targetId);
      }
    }

    const updated = await findUserById(targetId);
    res.json(updated);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function resetUserPassword(req, res) {
  try {
    const db = getDb();
    const targetId = Number(req.params.id);
    const { new_password, must_change_password = true } = req.body || {};

    if (targetId === Number(req.user.id)) {
      return res.status(400).json({
        error: 'Vui lòng dùng nút "Đổi Mật Khẩu" trên thanh điều hướng để đổi mật khẩu của chính bạn.',
      });
    }

    const existing = await findUserById(targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Tài khoản không tồn tại.' });
    }

    const customPwd = String(new_password || '').trim();
    let finalPassword;

    if (customPwd) {
      const strength = validatePasswordStrength(customPwd);
      if (!strength.valid) {
        return res.status(400).json({ error: strength.error });
      }
      finalPassword = customPwd;
    } else {
      finalPassword = generateTemporaryPassword();
    }

    const requireChange = Boolean(must_change_password) ? 1 : 0;
    const { hash, salt } = hashPassword(finalPassword);

    await db.prepare(
      `UPDATE users
       SET password_hash = ?, salt = ?, must_change_password = ?
       WHERE id = ?`
    ).run(hash, salt, requireChange, targetId);

    // Thu hồi mọi phiên cũ & gỡ khóa chống brute-force để nhân viên đăng nhập được ngay bằng MK mới
    await deleteAllUserSessions(targetId);
    clearAllFailedLoginsForUsername(existing.username);

    const updated = await findUserById(targetId);
    res.json({
      user: updated,
      temporary_password: finalPassword,
      must_change_password: Boolean(requireChange),
      message: `Đã cấp lại mật khẩu mới cho tài khoản "${existing.username}" và đăng xuất mọi phiên cũ.`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function revokeUserSessions(req, res) {
  try {
    const targetId = Number(req.params.id);
    const existing = await findUserById(targetId);
    if (!existing) {
      return res.status(404).json({ error: 'Tài khoản không tồn tại.' });
    }

    if (targetId === Number(req.user.id)) {
      await deleteOtherUserSessions(targetId, req.token);
      return res.json({
        message: 'Đã đăng xuất toàn bộ các thiết bị khác của tài khoản bạn.',
      });
    }

    await deleteAllUserSessions(targetId);
    res.json({
      message: `Đã thu hồi toàn bộ phiên đăng nhập của tài khoản "${existing.username}".`,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function deleteUser(req, res) {
  try {
    const db = getDb();
    const { id } = req.params;

    if (Number(id) === Number(req.user.id)) {
      return res.status(400).json({ error: 'Bạn không thể tự xóa tài khoản của chính mình.' });
    }

    const existing = await findUserById(Number(id));
    if (!existing) {
      return res.status(404).json({ error: 'Tài khoản không tồn tại.' });
    }

    await deleteAllUserSessions(Number(id));
    await db.prepare('DELETE FROM users WHERE id = ?').run(Number(id));
    res.json({ message: `Đã xóa tài khoản "${existing.username}".` });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

module.exports = {
  login,
  getMe,
  logout,
  changeMyPassword,
  listUsers,
  createUser,
  updateUser,
  resetUserPassword,
  revokeUserSessions,
  deleteUser,
};
