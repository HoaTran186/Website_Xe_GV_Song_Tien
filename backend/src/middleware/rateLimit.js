// Bảo vệ chống dò mật khẩu (Brute-Force / Credential Stuffing) theo IP & tên đăng nhập
const WINDOW_MS = 15 * 60 * 1000; // 15 phút
const MAX_ATTEMPTS_PER_ACCOUNT = 5; // Tối đa 5 lần sai / tài khoản / IP trong 15 phút
const MAX_ATTEMPTS_PER_IP = 15; // Tối đa 15 lần sai / IP (chống dò nhiều tài khoản) trong 15 phút

const accountAttempts = new Map();
const ipAttempts = new Map();

function getClientIp(req) {
  const ip = req.ip || req.socket?.remoteAddress || 'unknown';
  return String(ip).replace(/^::ffff:/, '');
}

function cleanupExpired(store, now) {
  if (store.size < 200) return;
  for (const [key, entry] of store.entries()) {
    if (entry.resetAt <= now) {
      store.delete(key);
    }
  }
}

function getBucket(store, key, now) {
  const existing = store.get(key);
  if (!existing || existing.resetAt <= now) {
    return null;
  }
  return existing;
}

function incrementBucket(store, key, now) {
  cleanupExpired(store, now);
  const existing = getBucket(store, key, now);
  if (existing) {
    existing.count += 1;
    return existing;
  }
  const fresh = { count: 1, resetAt: now + WINDOW_MS };
  store.set(key, fresh);
  return fresh;
}

function checkLoginRateLimit(req, res, next) {
  const now = Date.now();
  const ip = getClientIp(req);
  const username = String(req.body?.username || '').trim().toLowerCase();

  const ipBucket = getBucket(ipAttempts, ip, now);
  if (ipBucket && ipBucket.count >= MAX_ATTEMPTS_PER_IP) {
    const retryAfterSec = Math.max(1, Math.ceil((ipBucket.resetAt - now) / 1000));
    const retryMinutes = Math.max(1, Math.ceil(retryAfterSec / 60));
    res.setHeader('Retry-After', String(retryAfterSec));
    return res.status(429).json({
      error: `Thiết bị này đã đăng nhập sai quá nhiều lần. Vui lòng thử lại sau ${retryMinutes} phút.`,
    });
  }

  if (username) {
    const accountKey = `${ip}:${username}`;
    const accBucket = getBucket(accountAttempts, accountKey, now);
    if (accBucket && accBucket.count >= MAX_ATTEMPTS_PER_ACCOUNT) {
      const retryAfterSec = Math.max(1, Math.ceil((accBucket.resetAt - now) / 1000));
      const retryMinutes = Math.max(1, Math.ceil(retryAfterSec / 60));
      res.setHeader('Retry-After', String(retryAfterSec));
      return res.status(429).json({
        error: `Bạn đã nhập sai mật khẩu quá ${MAX_ATTEMPTS_PER_ACCOUNT} lần. Vui lòng chờ ${retryMinutes} phút rồi thử lại.`,
      });
    }
  }

  return next();
}

function recordFailedLogin(req, username) {
  const now = Date.now();
  const ip = getClientIp(req);
  incrementBucket(ipAttempts, ip, now);
  if (username) {
    incrementBucket(accountAttempts, `${ip}:${String(username).trim().toLowerCase()}`, now);
  }
}

function clearFailedLogin(req, username) {
  const ip = getClientIp(req);
  if (username) {
    accountAttempts.delete(`${ip}:${String(username).trim().toLowerCase()}`);
  }
}

function clearAllFailedLoginsForUsername(username) {
  const clean = String(username || '').trim().toLowerCase();
  if (!clean) return;
  const suffix = `:${clean}`;
  for (const key of accountAttempts.keys()) {
    if (key.endsWith(suffix)) {
      accountAttempts.delete(key);
    }
  }
}

function resetRateLimitStore() {
  accountAttempts.clear();
  ipAttempts.clear();
}

module.exports = {
  checkLoginRateLimit,
  recordFailedLogin,
  clearFailedLogin,
  clearAllFailedLoginsForUsername,
  resetRateLimitStore,
  MAX_ATTEMPTS_PER_ACCOUNT,
  MAX_ATTEMPTS_PER_IP,
};
