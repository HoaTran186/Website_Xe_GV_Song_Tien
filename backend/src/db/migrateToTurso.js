const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const LOCAL_DB_PATH = path.join(__dirname, '..', '..', 'data', 'song_tien.db');
const SCHEMA_PATH = path.join(__dirname, 'schema.sql');

const TABLES_IN_ORDER = [
  {
    name: 'teacher_groups',
    columns: ['id', 'name', 'has_business_household', 'business_household_info', 'notes', 'created_at'],
  },
  {
    name: 'teachers',
    columns: ['id', 'group_id', 'full_name', 'phone', 'has_business_household', 'created_at'],
  },
  {
    name: 'vehicles',
    columns: [
      'id',
      'group_id',
      'teacher_id',
      'license_plate',
      'normalized_plate',
      'vehicle_class',
      'max_quota',
      'created_at',
    ],
  },
  {
    name: 'opening_courses',
    columns: ['id', 'course_name', 'opening_date', 'closing_date', 'training_center', 'notes', 'created_at'],
  },
  {
    name: 'course_allocations',
    columns: [
      'id',
      'course_id',
      'allocating_group_id',
      'teacher_id',
      'vehicle_id',
      'student_count',
      'closing_date',
      'next_eligible_date',
      'turnaround_date',
      'had_business_household_warning',
      'is_borrowed',
      'borrow_note',
      'notes',
      'created_at',
    ],
  },
  {
    name: 'users',
    columns: [
      'id',
      'username',
      'password_hash',
      'salt',
      'full_name',
      'role',
      'is_active',
      'must_change_password',
      'created_at',
    ],
  },
];

async function migrate() {
  const url = process.env.TURSO_DATABASE_URL;
  const authToken = process.env.TURSO_AUTH_TOKEN;

  if (!url || !authToken) {
    console.error('❌ Thiếu TURSO_DATABASE_URL hoặc TURSO_AUTH_TOKEN trong backend/.env');
    process.exit(1);
  }

  if (!fs.existsSync(LOCAL_DB_PATH)) {
    console.error(`❌ Không tìm thấy file CSDL local tại: ${LOCAL_DB_PATH}`);
    process.exit(1);
  }

  console.log(`📂 Đọc dữ liệu từ: ${LOCAL_DB_PATH}`);
  const localDb = new DatabaseSync(LOCAL_DB_PATH);

  console.log(`☁️  Kết nối Turso: ${url}`);
  const client = createClient({ url, authToken });

  // 1. Khởi tạo schema trên Turso
  const schemaSql = fs.readFileSync(SCHEMA_PATH, 'utf8');
  await client.executeMultiple(schemaSql);

  // Đảm bảo bảng users có cột must_change_password
  const userColsRes = await client.execute("PRAGMA table_info('users')");
  const hasMustChange = userColsRes.rows.some((r) => r[1] === 'must_change_password');
  if (!hasMustChange) {
    await client.execute('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;');
  }

  // 2. Xóa dữ liệu cũ trên Turso (nếu có) theo thứ tự ngược để tránh lỗi FK
  console.log('🧹 Làm sạch dữ liệu cũ trên Turso để đồng bộ bản sạch nhất...');
  await client.executeMultiple(`
    PRAGMA foreign_keys = OFF;
    DELETE FROM user_sessions;
    DELETE FROM course_allocations;
    DELETE FROM opening_courses;
    DELETE FROM vehicles;
    DELETE FROM teachers;
    DELETE FROM teacher_groups;
    DELETE FROM users;
    DELETE FROM sqlite_sequence;
  `);

  // 3. Đẩy từng bảng lên Turso theo batch (50 dòng/lần)
  const summary = [];
  for (const tbl of TABLES_IN_ORDER) {
    const localCols = localDb
      .prepare(`PRAGMA table_info('${tbl.name}')`)
      .all()
      .map((c) => c.name);
    const cols = tbl.columns.filter((c) => localCols.includes(c));
    const rows = localDb.prepare(`SELECT ${cols.join(', ')} FROM ${tbl.name} ORDER BY id ASC`).all();

    if (rows.length > 0) {
      const placeholders = cols.map(() => '?').join(', ');
      const sql = `INSERT INTO ${tbl.name} (${cols.join(', ')}) VALUES (${placeholders})`;

      const BATCH_SIZE = 50;
      for (let i = 0; i < rows.length; i += BATCH_SIZE) {
        const chunk = rows.slice(i, i + BATCH_SIZE);
        const stmts = chunk.map((row) => ({
          sql,
          args: cols.map((c) => (row[c] === undefined ? null : row[c])),
        }));
        await client.batch(stmts, 'write');
      }

      const maxId = Math.max(...rows.map((r) => Number(r.id) || 0));
      if (maxId > 0) {
        await client.execute({
          sql: 'INSERT OR REPLACE INTO sqlite_sequence (name, seq) VALUES (?, ?)',
          args: [tbl.name, maxId],
        });
      }
    }

    const remoteCountRes = await client.execute(`SELECT COUNT(*) AS c FROM ${tbl.name}`);
    const remoteCount = Number(remoteCountRes.rows[0][0] || 0);
    summary.push({ table: tbl.name, local: rows.length, turso: remoteCount });
    console.log(`  ✅ ${tbl.name}: Local = ${rows.length} | Turso = ${remoteCount}`);
  }

  await client.execute('PRAGMA foreign_keys = ON;');
  client.close();
  localDb.close();

  console.log('\n🎉 ĐỒNG BỘ DỮ LIỆU LÊN TURSO HOÀN TẤT!');
}

migrate().catch((err) => {
  console.error('❌ Lỗi đồng bộ lên Turso:', err);
  process.exit(1);
});
