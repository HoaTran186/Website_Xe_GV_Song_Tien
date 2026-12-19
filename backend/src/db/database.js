const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');

require('dotenv').config({ path: path.join(__dirname, '..', '..', '.env') });

const DATA_DIR = path.join(__dirname, '..', '..', 'data');
const DEFAULT_DB_PATH = path.join(DATA_DIR, 'song_tien.db');

let dbInstance = null;
let initPromise = null;

function normalizePlate(plate) {
  if (!plate) return '';
  return String(plate).replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
}

function toPlainRows(result) {
  if (!result || !Array.isArray(result.rows)) return [];
  const cols = result.columns || [];
  return result.rows.map((row) => {
    const obj = {};
    for (let i = 0; i < cols.length; i += 1) {
      const val = row[i];
      obj[cols[i]] = typeof val === 'bigint' ? Number(val) : val;
    }
    return obj;
  });
}

function normalizeArg(val) {
  if (val === undefined) return null;
  if (typeof val === 'boolean') return val ? 1 : 0;
  return val;
}

function normalizeArgs(args) {
  if (args.length === 1 && Array.isArray(args[0])) {
    return args[0].map(normalizeArg);
  }
  return args.map(normalizeArg);
}

/**
 * Bọc DatabaseSync (node:sqlite) theo giao diện async thống nhất
 */
function createLocalWrapper(rawDb) {
  const wrapper = {
    isRemote: false,
    raw: rawDb,
    async all(sql, ...args) {
      const flat = normalizeArgs(args);
      return rawDb.prepare(sql).all(...flat);
    },
    async get(sql, ...args) {
      const flat = normalizeArgs(args);
      return rawDb.prepare(sql).get(...flat);
    },
    async run(sql, ...args) {
      const flat = normalizeArgs(args);
      const res = rawDb.prepare(sql).run(...flat);
      return {
        changes: Number(res.changes || 0),
        lastInsertRowid:
          res.lastInsertRowid !== undefined && res.lastInsertRowid !== null
            ? Number(res.lastInsertRowid)
            : 0,
      };
    },
    async exec(sql) {
      rawDb.exec(sql);
    },
    async batch(statements) {
      rawDb.exec('BEGIN TRANSACTION;');
      try {
        for (const stmt of statements) {
          const sql = typeof stmt === 'string' ? stmt : stmt.sql;
          const args = typeof stmt === 'string' ? [] : normalizeArgs([stmt.args || []]);
          rawDb.prepare(sql).run(...args);
        }
        rawDb.exec('COMMIT;');
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK;');
        } catch (_) {
          // ignore rollback error
        }
        throw err;
      }
    },
    prepare(sql) {
      return {
        all: (...args) => wrapper.all(sql, ...args),
        get: (...args) => wrapper.get(sql, ...args),
        run: (...args) => wrapper.run(sql, ...args),
      };
    },
    async transaction(fn) {
      rawDb.exec('BEGIN TRANSACTION;');
      try {
        const result = await fn(wrapper);
        rawDb.exec('COMMIT;');
        return result;
      } catch (err) {
        try {
          rawDb.exec('ROLLBACK;');
        } catch (_) {
          // ignore rollback error
        }
        throw err;
      }
    },
  };
  return wrapper;
}

/**
 * Bọc @libsql/client (Turso) theo giao diện async thống nhất
 */
function createTursoWrapper(client) {
  const makeExecutor = (executor) => {
    const w = {
      isRemote: true,
      raw: executor,
      async all(sql, ...args) {
        const flat = normalizeArgs(args);
        const res = await executor.execute({ sql, args: flat });
        return toPlainRows(res);
      },
      async get(sql, ...args) {
        const rows = await w.all(sql, ...args);
        return rows[0];
      },
      async run(sql, ...args) {
        const flat = normalizeArgs(args);
        const res = await executor.execute({ sql, args: flat });
        return {
          changes: Number(res.rowsAffected || 0),
          lastInsertRowid:
            res.lastInsertRowid !== undefined && res.lastInsertRowid !== null
              ? Number(res.lastInsertRowid)
              : 0,
        };
      },
      async exec(sql) {
        await executor.executeMultiple(sql);
      },
      async batch(statements) {
        const formatted = statements.map((stmt) => {
          if (typeof stmt === 'string') return { sql: stmt, args: [] };
          return { sql: stmt.sql, args: normalizeArgs([stmt.args || []]) };
        });
        await client.batch(formatted, 'write');
      },
      prepare(sql) {
        return {
          all: (...args) => w.all(sql, ...args),
          get: (...args) => w.get(sql, ...args),
          run: (...args) => w.run(sql, ...args),
        };
      },
      async transaction(fn) {
        const tx = await client.transaction('write');
        const txWrapper = makeExecutor(tx);
        try {
          const result = await fn(txWrapper);
          await tx.commit();
          return result;
        } catch (err) {
          try {
            await tx.rollback();
          } catch (_) {
            // ignore rollback error
          }
          throw err;
        } finally {
          tx.close();
        }
      },
    };
    return w;
  };

  return makeExecutor(client);
}

/**
 * Nâng cấp cấu trúc bảng an toàn (Zero Data Loss Migration)
 */
async function runSafeMigrations(db) {
  // Kiểm tra bảng vehicles
  const vehicleCols = await db.prepare("PRAGMA table_info('vehicles')").all();
  if (vehicleCols.length > 0) {
    const hasGroupId = vehicleCols.some((c) => c.name === 'group_id');
    const teacherCol = vehicleCols.find((c) => c.name === 'teacher_id');
    const teacherNotNull = teacherCol && Number(teacherCol.notnull) === 1;

    if (!hasGroupId || teacherNotNull) {
      await db.exec('PRAGMA foreign_keys = OFF;');
      try {
        await db.transaction(async (tx) => {
          await tx.exec(`
            CREATE TABLE vehicles_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                group_id INTEGER,
                teacher_id INTEGER UNIQUE,
                license_plate TEXT NOT NULL UNIQUE,
                normalized_plate TEXT NOT NULL,
                vehicle_class TEXT NOT NULL DEFAULT 'B2',
                max_quota INTEGER NOT NULL DEFAULT 5 CHECK(max_quota >= 1),
                created_at TEXT NOT NULL DEFAULT (date('now')),
                FOREIGN KEY (group_id) REFERENCES teacher_groups(id) ON DELETE SET NULL,
                FOREIGN KEY (teacher_id) REFERENCES teachers(id) ON DELETE SET NULL
            );
          `);

          if (hasGroupId) {
            await tx.exec(`
              INSERT INTO vehicles_new (id, group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota, created_at)
              SELECT v.id, COALESCE(v.group_id, t.group_id), v.teacher_id, v.license_plate, v.normalized_plate, v.vehicle_class, v.max_quota, v.created_at
              FROM vehicles v
              LEFT JOIN teachers t ON t.id = v.teacher_id;
            `);
          } else {
            await tx.exec(`
              INSERT INTO vehicles_new (id, group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota, created_at)
              SELECT v.id, t.group_id, v.teacher_id, v.license_plate, v.normalized_plate, v.vehicle_class, v.max_quota, v.created_at
              FROM vehicles v
              LEFT JOIN teachers t ON t.id = v.teacher_id;
            `);
          }

          await tx.exec('DROP TABLE vehicles;');
          await tx.exec('ALTER TABLE vehicles_new RENAME TO vehicles;');
          await tx.exec('CREATE INDEX IF NOT EXISTS idx_vehicles_normalized_plate ON vehicles(normalized_plate);');
        });
      } finally {
        await db.exec('PRAGMA foreign_keys = ON;');
      }
    }
  }

  // Kiểm tra bảng opening_courses
  const courseCols = await db.prepare("PRAGMA table_info('opening_courses')").all();
  if (courseCols.length > 0) {
    const cNames = new Set(courseCols.map((c) => c.name));
    const tableSqlRow = await db
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'opening_courses'")
      .get();
    const hasOldOpeningDateUnique =
      tableSqlRow && /opening_date\s+TEXT\s+NOT\s+NULL\s+UNIQUE/i.test(tableSqlRow.sql || '');

    if (!cNames.has('closing_date')) {
      await db.exec("ALTER TABLE opening_courses ADD COLUMN closing_date TEXT DEFAULT '';");
    }

    if (!cNames.has('training_center') || hasOldOpeningDateUnique) {
      await db.exec('PRAGMA foreign_keys = OFF;');
      try {
        await db.transaction(async (tx) => {
          await tx.exec(`
            CREATE TABLE opening_courses_new (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                course_name TEXT NOT NULL,
                opening_date TEXT NOT NULL,
                closing_date TEXT DEFAULT '',
                training_center TEXT NOT NULL DEFAULT 'MAIN' CHECK(training_center IN ('MAIN', 'RENTED')),
                notes TEXT DEFAULT '',
                created_at TEXT NOT NULL DEFAULT (date('now')),
                UNIQUE(course_name, opening_date, training_center)
            );
          `);

          if (cNames.has('training_center')) {
            await tx.exec(`
              INSERT INTO opening_courses_new (id, course_name, opening_date, closing_date, training_center, notes, created_at)
              SELECT id, course_name, opening_date, COALESCE(closing_date, ''),
                     CASE WHEN UPPER(COALESCE(training_center, 'MAIN')) = 'RENTED' THEN 'RENTED' ELSE 'MAIN' END,
                     COALESCE(notes, ''), created_at
              FROM opening_courses;
            `);
          } else {
            await tx.exec(`
              INSERT INTO opening_courses_new (id, course_name, opening_date, closing_date, training_center, notes, created_at)
              SELECT id, course_name, opening_date, COALESCE(closing_date, ''), 'MAIN', COALESCE(notes, ''), created_at
              FROM opening_courses;
            `);
          }

          await tx.exec('DROP TABLE opening_courses;');
          await tx.exec('ALTER TABLE opening_courses_new RENAME TO opening_courses;');
        });
      } finally {
        await db.exec('PRAGMA foreign_keys = ON;');
      }
    }
    await db.exec(
      'CREATE INDEX IF NOT EXISTS idx_opening_courses_center_date ON opening_courses(training_center, opening_date);'
    );
  }

  // Kiểm tra bảng course_allocations
  const allocCols = await db.prepare("PRAGMA table_info('course_allocations')").all();
  if (allocCols.length > 0) {
    const colNames = new Set(allocCols.map((c) => c.name));
    if (!colNames.has('closing_date')) {
      await db.exec("ALTER TABLE course_allocations ADD COLUMN closing_date TEXT DEFAULT '';");
    }
    if (!colNames.has('allocating_group_id')) {
      await db.exec('ALTER TABLE course_allocations ADD COLUMN allocating_group_id INTEGER;');
      await db.exec(`
        UPDATE course_allocations
        SET allocating_group_id = (
          SELECT t.group_id FROM teachers t WHERE t.id = course_allocations.teacher_id
        )
        WHERE allocating_group_id IS NULL;
      `);
    }
    if (!colNames.has('is_borrowed')) {
      await db.exec('ALTER TABLE course_allocations ADD COLUMN is_borrowed INTEGER NOT NULL DEFAULT 0;');
    }
    if (!colNames.has('borrow_note')) {
      await db.exec("ALTER TABLE course_allocations ADD COLUMN borrow_note TEXT DEFAULT '';");
    }
  }

  // Đảm bảo có bảng users và user_sessions
  await db.exec(`
    CREATE TABLE IF NOT EXISTS users (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        username TEXT NOT NULL UNIQUE CHECK(length(trim(username)) >= 3),
        password_hash TEXT NOT NULL,
        salt TEXT NOT NULL,
        full_name TEXT NOT NULL CHECK(length(trim(full_name)) >= 2),
        role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('admin', 'user')),
        is_active INTEGER NOT NULL DEFAULT 1,
        created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS user_sessions (
        token TEXT PRIMARY KEY,
        user_id INTEGER NOT NULL,
        created_at TEXT NOT NULL DEFAULT (datetime('now')),
        expires_at TEXT,
        FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
    );
  `);

  const userCols = await db.prepare("PRAGMA table_info('users')").all();
  const userColNames = new Set(userCols.map((c) => c.name));
  if (!userColNames.has('is_active')) {
    await db.exec('ALTER TABLE users ADD COLUMN is_active INTEGER NOT NULL DEFAULT 1;');
  }
  if (!userColNames.has('must_change_password')) {
    await db.exec('ALTER TABLE users ADD COLUMN must_change_password INTEGER NOT NULL DEFAULT 0;');
  }

  const sessionCols = await db.prepare("PRAGMA table_info('user_sessions')").all();
  const sessionColNames = new Set(sessionCols.map((c) => c.name));
  if (!sessionColNames.has('expires_at')) {
    await db.exec('ALTER TABLE user_sessions ADD COLUMN expires_at TEXT;');
  }
  await db.exec("DELETE FROM user_sessions WHERE expires_at IS NULL OR expires_at <= datetime('now');");
  await db.exec('CREATE INDEX IF NOT EXISTS idx_user_sessions_user_id ON user_sessions(user_id);');
  await db.exec('CREATE INDEX IF NOT EXISTS idx_user_sessions_expires_at ON user_sessions(expires_at);');

  try {
    const { seedDefaultUsers } = require('../services/authService');
    await seedDefaultUsers(db);
  } catch (err) {
    console.error('Error seeding default users:', err);
  }

  if (!db.isRemote) {
    try {
      const { renumberAllBusinessTables } = require('../services/idSequenceService');
      await renumberAllBusinessTables(db);
    } catch (err) {
      console.error('Error renumbering sequential IDs:', err);
    }
  }
}

async function initDb(customPath) {
  if (dbInstance && !customPath) {
    return dbInstance;
  }

  if (!customPath && initPromise) {
    return initPromise;
  }

  const doInit = async () => {
    let db;
    const useTurso =
      !customPath &&
      Boolean(process.env.TURSO_DATABASE_URL) &&
      process.env.NODE_ENV !== 'test';

    if (useTurso) {
      const client = createClient({
        url: process.env.TURSO_DATABASE_URL,
        authToken: process.env.TURSO_AUTH_TOKEN,
      });
      db = createTursoWrapper(client);
      console.log(`☁️  Đang kết nối CSDL đám mây Turso: ${process.env.TURSO_DATABASE_URL}`);
    } else {
      const targetPath = customPath || process.env.DB_PATH || DEFAULT_DB_PATH;
      if (targetPath !== ':memory:') {
        const dir = path.dirname(targetPath);
        if (!fs.existsSync(dir)) {
          fs.mkdirSync(dir, { recursive: true });
        }
      }
      const rawDb = new DatabaseSync(targetPath);
      db = createLocalWrapper(rawDb);
    }

    await db.exec('PRAGMA foreign_keys = ON;');

    const schemaPath = path.join(__dirname, 'schema.sql');
    const schemaSql = fs.readFileSync(schemaPath, 'utf8');
    await db.exec(schemaSql);

    await runSafeMigrations(db);

    if (!customPath) {
      dbInstance = db;
    }
    return db;
  };

  if (!customPath) {
    initPromise = doInit().catch((err) => {
      initPromise = null;
      throw err;
    });
    return initPromise;
  }

  return doInit();
}

function getDb() {
  if (!dbInstance) {
    throw new Error('Database chưa được khởi tạo. Hãy gọi await initDb() trước.');
  }
  return dbInstance;
}

function resetDbForTesting(db) {
  dbInstance = db;
  initPromise = db ? Promise.resolve(db) : null;
}

module.exports = {
  initDb,
  getDb,
  resetDbForTesting,
  normalizePlate,
  DEFAULT_DB_PATH,
};
