const fs = require('node:fs');
const path = require('node:path');
const express = require('express');
const cors = require('cors');
const apiRoutes = require('./routes/api');
const { initDb } = require('./db/database');

const app = express();

// Tin tưởng 1 lớp reverse proxy (Render / Nginx) để lấy đúng IP thật cho chống brute-force
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Thiết lập HTTP Security Headers & chặn công cụ tìm kiếm (Google/Bing) lập chỉ mục hệ thống nội bộ
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  if (req.path.startsWith('/api')) {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
    res.setHeader('Pragma', 'no-cache');
  }
  next();
});

// Hạn chế CORS: chỉ cho phép cùng nguồn gốc (Render/domain chính), localhost dev, hoặc danh sách CORS_ORIGIN
const configuredOrigins = String(process.env.CORS_ORIGIN || '')
  .split(',')
  .map((o) => o.trim())
  .filter(Boolean);

app.use(
  cors((req, callback) => {
    const origin = req.headers.origin;
    if (!origin) {
      return callback(null, { origin: false });
    }

    const host = req.headers.host;
    const sameOriginAllowed =
      host && (origin === `https://${host}` || origin === `http://${host}`);
    const isLocalDev = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const isExplicitlyAllowed = configuredOrigins.includes(origin);

    if (sameOriginAllowed || isLocalDev || isExplicitlyAllowed) {
      return callback(null, { origin: true, credentials: true });
    }
    return callback(null, { origin: false });
  })
);

app.use(express.json({ limit: '10mb' }));

// Đảm bảo CSDL được khởi tạo trước khi xử lý API
app.use('/api', async (req, res, next) => {
  try {
    await initDb();
    next();
  } catch (err) {
    next(err);
  }
});

// Chặn toàn bộ bot tìm kiếm thu thập dữ liệu trang nội bộ
app.get('/robots.txt', (req, res) => {
  res.type('text/plain').send('User-agent: *\nDisallow: /\n');
});

app.get('/api/health', (req, res) => {
  res.json({
    status: 'ok',
    backend_version: '2026-12-17-mau4-v2',
    features: {
      mau4_course_match: true,
      mau4_group_borrow: true,
    },
  });
});

app.use('/api', apiRoutes);

// Phục vụ giao diện React (frontend/dist) khi triển khai trên Render / Production
const frontendDistPath = path.join(__dirname, '..', '..', 'frontend', 'dist');
if (fs.existsSync(frontendDistPath)) {
  app.use(express.static(frontendDistPath));
  app.get('*', (req, res, next) => {
    if (req.path.startsWith('/api')) return next();
    res.sendFile(path.join(frontendDistPath, 'index.html'));
  });
}

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'Lỗi máy chủ nội bộ. Vui lòng thử lại sau.' });
});

module.exports = app;
