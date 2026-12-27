const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { PassThrough } = require('node:stream');

process.env.NODE_ENV = 'test';
process.env.INITIAL_ADMIN_USERNAME = 'boss_st';
process.env.INITIAL_ADMIN_PASSWORD = 'BossStrong2026!';

const { initDb, resetDbForTesting } = require('../src/db/database');
const { resetRateLimitStore } = require('../src/middleware/rateLimit');

// Dùng CSDL SQLite in-memory tách biệt hoàn toàn với dữ liệu thật
let memDb = null;

test.before(async () => {
  memDb = await initDb(':memory:');
  resetDbForTesting(memDb);
});

const app = require('../src/app');

test.beforeEach(() => {
  resetRateLimitStore();
});

// Gọi trực tiếp Express app trong tiến trình bằng Duplex stream (không cần mở cổng TCP)
function apiFetch(urlPath, options = {}) {
  return new Promise((resolve, reject) => {
    const method = (options.method || 'GET').toUpperCase();
    const rawBody = options.body ? Buffer.from(String(options.body), 'utf8') : null;

    const reqHeaders = {};
    for (const [k, v] of Object.entries(options.headers || {})) {
      reqHeaders[k.toLowerCase()] = v;
    }
    if (!reqHeaders['content-type']) {
      reqHeaders['content-type'] = 'application/json';
    }
    if (rawBody) {
      reqHeaders['content-length'] = String(rawBody.length);
    }

    const socket = new PassThrough();
    socket.remoteAddress = options.remoteIp || '127.0.0.1';
    socket.writable = true;

    const req = new http.IncomingMessage(socket);
    req.url = urlPath;
    req.method = method;
    req.headers = reqHeaders;
    req.httpVersion = '1.1';
    req.httpVersionMajor = 1;
    req.httpVersionMinor = 1;

    const res = new http.ServerResponse(req);
    const outChunks = [];
    socket.on('data', (chunk) => outChunks.push(chunk));
    res.assignSocket(socket);

    let resolved = false;
    let fallbackBody = '';
    const finalizeResponse = () => {
      if (resolved) return;
      resolved = true;
      const rawResponse = Buffer.concat(outChunks).toString('utf8');
      const headerEnd = rawResponse.indexOf('\r\n\r\n');
      const text =
        outChunks.length > 0
          ? headerEnd >= 0
            ? rawResponse.slice(headerEnd + 4)
            : rawResponse
          : fallbackBody;
      let json = null;
      try {
        json = JSON.parse(text);
      } catch (_) {}

      const headersMap = new Map();
      for (const [k, v] of Object.entries(res.getHeaders())) {
        headersMap.set(k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v));
      }

      resolve({
        status: res.statusCode,
        headers: {
          get: (name) => headersMap.get(String(name).toLowerCase()) ?? null,
        },
        json,
        text,
      });
    };

    res.on('finish', finalizeResponse);
    const origEnd = res.end.bind(res);
    res.end = (chunk, ...rest) => {
      if (chunk !== undefined && chunk !== null && typeof chunk !== 'function') {
        fallbackBody += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk);
      }
      const ret = origEnd(chunk, ...rest);
      setImmediate(finalizeResponse);
      return ret;
    };

    if (rawBody) {
      req.push(rawBody);
    }
    req.push(null);

    app.handle(req, res, (err) => {
      if (err) reject(err);
    });
  });
}

test('Chặn hoàn toàn truy cập không đăng nhập trên mọi API nghiệp vụ & Admin', async () => {
  const protectedEndpoints = [
    ['GET', '/api/groups'],
    ['POST', '/api/groups'],
    ['GET', '/api/teachers'],
    ['GET', '/api/vehicles'],
    ['GET', '/api/vehicles/search?plate=63A'],
    ['GET', '/api/courses'],
    ['GET', '/api/allocations'],
    ['GET', '/api/dashboard/attention-groups'],
    ['GET', '/api/auth/me'],
    ['GET', '/api/admin/users'],
    ['GET', '/api/admin/export'],
  ];

  for (const [method, endpoint] of protectedEndpoints) {
    const res = await apiFetch(endpoint, { method });
    assert.equal(res.status, 401, `Endpoint ${method} ${endpoint} phải trả về 401 khi chưa đăng nhập`);
  }
});

test('Có đủ HTTP Security Headers và robots.txt chặn lập chỉ mục tìm kiếm', async () => {
  const robots = await apiFetch('/robots.txt');
  assert.equal(robots.status, 200);
  assert.match(robots.text, /Disallow:\s*\//);
  assert.equal(robots.headers.get('x-frame-options'), 'DENY');
  assert.equal(robots.headers.get('x-content-type-options'), 'nosniff');
  assert.match(robots.headers.get('x-robots-tag') || '', /noindex/);

  const health = await apiFetch('/api/health');
  assert.equal(health.status, 200);
  assert.match(health.headers.get('cache-control') || '', /no-store/);
  assert.equal(health.headers.get('x-powered-by'), null);
});

test('Chống dò mật khẩu (Brute-force): nhập sai 5 lần liên tiếp bị khóa tạm thời (429)', async () => {
  for (let i = 1; i <= 5; i++) {
    const res = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'boss_st', password: `WrongPass${i}` }),
    });
    assert.equal(res.status, 401);
  }

  const blocked = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'boss_st', password: 'BossStrong2026!' }),
  });
  assert.equal(blocked.status, 429);
  assert.ok(blocked.headers.get('retry-after'));
  assert.match(blocked.json.error, /quá 5 lần/);
});

test('Đăng nhập hợp lệ, mã hóa SHA-256 token trong CSDL, phân quyền, đổi mật khẩu, khóa và thu hồi phiên', async () => {
  // 1. Admin đăng nhập bằng tài khoản khởi tạo từ biến môi trường
  const adminLogin = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'boss_st', password: 'BossStrong2026!' }),
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.json.token;
  assert.ok(adminToken && adminToken.length >= 64);

  // Token thô không được lưu plaintext trong bảng user_sessions
  const rawTokenInDb = await memDb
    .prepare('SELECT token FROM user_sessions WHERE token = ?')
    .get(adminToken);
  assert.equal(rawTokenInDb, undefined);

  // 2. Tạo tài khoản nhân viên bị từ chối nếu mật khẩu yếu
  const weakUserRes = await apiFetch('/api/admin/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      username: 'nhanvien1',
      password: 'user123',
      full_name: 'Nhân Viên Nội Bộ 1',
      role: 'user',
    }),
  });
  assert.equal(weakUserRes.status, 400);

  // 3. Tạo tài khoản nhân viên với mật khẩu mạnh -> thành công
  const createStaff = await apiFetch('/api/admin/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      username: 'nhanvien1',
      password: 'StaffPass2026',
      full_name: 'Nhân Viên Nội Bộ 1',
      role: 'user',
    }),
  });
  assert.equal(createStaff.status, 201);
  const staffId = createStaff.json.id;

  // 4. Nhân viên đăng nhập trên 2 thiết bị
  const staffLogin1 = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'nhanvien1', password: 'StaffPass2026' }),
  });
  const staffLogin2 = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'nhanvien1', password: 'StaffPass2026' }),
  });
  assert.equal(staffLogin1.status, 200);
  assert.equal(staffLogin2.status, 200);
  const staffToken1 = staffLogin1.json.token;
  const staffToken2 = staffLogin2.json.token;

  // Nhân viên xem được tra cứu xe nhưng bị chặn (403) ở API Admin
  const searchRes = await apiFetch('/api/vehicles/search', {
    headers: { Authorization: `Bearer ${staffToken1}` },
  });
  assert.equal(searchRes.status, 200);

  const adminUsersByStaff = await apiFetch('/api/admin/users', {
    headers: { Authorization: `Bearer ${staffToken1}` },
  });
  assert.equal(adminUsersByStaff.status, 403);

  // 5. Nhân viên tự đổi mật khẩu trên thiết bị 1 -> thiết bị 2 tự bị đăng xuất ngay lập tức
  const changePwdRes = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { Authorization: `Bearer ${staffToken1}` },
    body: JSON.stringify({
      current_password: 'StaffPass2026',
      new_password: 'NewStaffPass2027',
    }),
  });
  assert.equal(changePwdRes.status, 200);

  const device1Check = await apiFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${staffToken1}` },
  });
  assert.equal(device1Check.status, 200);

  const device2Check = await apiFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${staffToken2}` },
  });
  assert.equal(device2Check.status, 401);

  // 6. Admin khóa tài khoản nhân viên -> phiên đang mở lập tức bị đá ra (401) & không đăng nhập lại được (403)
  const lockRes = await apiFetch(`/api/admin/users/${staffId}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ is_active: false }),
  });
  assert.equal(lockRes.status, 200);

  const afterLockMe = await apiFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${staffToken1}` },
  });
  assert.equal(afterLockMe.status, 401);

  const lockedLogin = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'nhanvien1', password: 'NewStaffPass2027' }),
  });
  assert.equal(lockedLogin.status, 403);

  // 7. Hết hạn phiên -> tự động từ chối (401)
  await memDb.exec("UPDATE user_sessions SET expires_at = datetime('now', '-1 minute')");
  const expiredCheck = await apiFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${adminToken}` },
  });
  assert.equal(expiredCheck.status, 401);
});

test('Quy trình Admin cấp lại mật khẩu khi nhân viên quên mật khẩu (tự tạo MK tạm, gỡ khóa brute-force, bắt buộc đổi MK)', async () => {
  // 1. Admin đăng nhập và tạo 1 tài khoản nhân viên
  const adminLogin = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'boss_st', password: 'BossStrong2026!' }),
  });
  assert.equal(adminLogin.status, 200);
  const adminToken = adminLogin.json.token;

  const created = await apiFetch('/api/admin/users', {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({
      username: 'quenmk_user',
      password: 'OldPassword2026',
      full_name: 'Nhân Viên Quên MK',
      role: 'user',
    }),
  });
  assert.equal(created.status, 201);
  const userId = created.json.id;

  // Nhân viên đang có 1 phiên cũ mở sẵn
  const oldSessionLogin = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'quenmk_user', password: 'OldPassword2026' }),
  });
  const oldToken = oldSessionLogin.json.token;

  // 2. Nhân viên quên mật khẩu nên thử sai 5 lần -> bị khóa brute-force (429)
  for (let i = 0; i < 5; i++) {
    const r = await apiFetch('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'quenmk_user', password: `GuessWrong${i}` }),
    });
    assert.equal(r.status, 401);
  }
  const lockedOut = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'quenmk_user', password: 'OldPassword2026' }),
  });
  assert.equal(lockedOut.status, 429);

  // Nhân viên thường không có quyền gọi API cấp lại mật khẩu (403)
  const unauthorizedReset = await apiFetch(`/api/admin/users/${userId}/reset-password`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${oldToken}` },
    body: JSON.stringify({}),
  });
  assert.equal(unauthorizedReset.status, 403);

  // 3. Admin bấm "Cấp lại mật khẩu" (tự động tạo MK tạm, bắt buộc đổi lần đầu)
  const resetRes = await apiFetch(`/api/admin/users/${userId}/reset-password`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${adminToken}` },
    body: JSON.stringify({ must_change_password: true }),
  });
  assert.equal(resetRes.status, 200);
  const tempPassword = resetRes.json.temporary_password;
  assert.ok(tempPassword && tempPassword.length >= 8);
  assert.equal(resetRes.json.must_change_password, true);

  // Phiên cũ bị thu hồi ngay lập tức
  const oldSessionCheck = await apiFetch('/api/auth/me', {
    headers: { Authorization: `Bearer ${oldToken}` },
  });
  assert.equal(oldSessionCheck.status, 401);

  // 4. Nhân viên đăng nhập lại NGAY LẬP TỨC bằng mật khẩu tạm (đã được gỡ khóa brute-force)
  const tempLogin = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'quenmk_user', password: tempPassword }),
  });
  assert.equal(tempLogin.status, 200);
  assert.equal(tempLogin.json.user.must_change_password, true);
  const tempToken = tempLogin.json.token;

  // Chưa đổi MK tạm -> bị chặn truy cập dữ liệu nghiệp vụ (403 PASSWORD_CHANGE_REQUIRED)
  const blockedData = await apiFetch('/api/vehicles/search', {
    headers: { Authorization: `Bearer ${tempToken}` },
  });
  assert.equal(blockedData.status, 403);
  assert.equal(blockedData.json.code, 'PASSWORD_CHANGE_REQUIRED');

  // 5. Nhân viên đổi sang mật khẩu riêng -> mở khóa truy cập bình thường
  const finishChange = await apiFetch('/api/auth/change-password', {
    method: 'POST',
    headers: { Authorization: `Bearer ${tempToken}` },
    body: JSON.stringify({
      current_password: tempPassword,
      new_password: 'MyPrivatePass2027',
    }),
  });
  assert.equal(finishChange.status, 200);

  const allowedData = await apiFetch('/api/vehicles/search', {
    headers: { Authorization: `Bearer ${tempToken}` },
  });
  assert.equal(allowedData.status, 200);
});

test('Xác thực bằng HttpOnly Cookie Session Token (Set-Cookie khi login, đọc Cookie khi gọi API, xóa Cookie khi logout)', async () => {
  const loginRes = await apiFetch('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username: 'boss_st', password: 'BossStrong2026!' }),
  });
  assert.equal(loginRes.status, 200);

  const setCookie = loginRes.headers.get('set-cookie') || '';
  assert.match(setCookie, /st_session=[a-f0-9]{64}/);
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=Lax/i);

  const cookiePair = setCookie.split(';')[0];

  // Gọi /api/auth/me chỉ bằng Cookie (không gửi Authorization header)
  const meRes = await apiFetch('/api/auth/me', {
    headers: { Cookie: cookiePair },
  });
  assert.equal(meRes.status, 200);
  assert.equal(meRes.json.user.username, 'boss_st');

  // Đăng xuất bằng Cookie -> xóa phiên trong DB và xóa Cookie
  const logoutRes = await apiFetch('/api/auth/logout', {
    method: 'POST',
    headers: { Cookie: cookiePair },
  });
  assert.equal(logoutRes.status, 200);
  const clearCookie = logoutRes.headers.get('set-cookie') || '';
  assert.match(clearCookie, /st_session=;/);

  // Dùng lại Cookie cũ sau khi đăng xuất phải bị từ chối (401)
  const afterLogout = await apiFetch('/api/auth/me', {
    headers: { Cookie: cookiePair },
  });
  assert.equal(afterLogout.status, 401);
});
