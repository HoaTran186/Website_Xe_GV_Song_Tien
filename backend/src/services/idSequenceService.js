/**
 * Dịch vụ đánh lại số thứ tự ID liên tục (1, 2, 3, ..., N) an toàn tuyệt đối cho SQLite:
 * - Bảo toàn toàn vẹn khóa ngoại (Foreign Keys) cho mọi bảng liên quan trong cùng 1 transaction.
 * - Dùng thuật toán dịch chuyển 2 pha (Offset Shift) nên không bao giờ bị lỗi trùng khóa chính (UNIQUE).
 * - Tự động đặt lại sqlite_sequence = N để bản ghi thêm mới tiếp theo có ID = N + 1.
 */

const TABLE_SCHEMAS = {
  opening_courses: {
    orderBy: 'opening_date DESC, id ASC',
    references: [{ table: 'course_allocations', column: 'course_id' }],
  },
  teacher_groups: {
    orderBy: 'id ASC',
    references: [
      { table: 'teachers', column: 'group_id' },
      { table: 'vehicles', column: 'group_id' },
      { table: 'course_allocations', column: 'allocating_group_id' },
    ],
  },
  teachers: {
    orderBy: 'id ASC',
    references: [
      { table: 'vehicles', column: 'teacher_id' },
      { table: 'course_allocations', column: 'teacher_id' },
    ],
  },
  vehicles: {
    orderBy: 'id ASC',
    references: [{ table: 'course_allocations', column: 'vehicle_id' }],
  },
  course_allocations: {
    orderBy: 'id ASC',
    references: [],
  },
};

async function syncSqliteSequence(db, tableName, maxId) {
  await db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(tableName);
  if (maxId > 0) {
    await db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(tableName, maxId);
  }
}

/**
 * Đánh lại ID của một bảng về 1..N theo đúng thứ tự hiển thị.
 * Trả về Map(oldId -> newId) để caller có thể tra ID mới nếu cần.
 */
async function renumberTableIds(db, tableName, customOrderBy = null) {
  const schema = TABLE_SCHEMAS[tableName];
  if (!schema) {
    throw new Error(`Không hỗ trợ đánh lại ID cho bảng: ${tableName}`);
  }

  const orderBy = customOrderBy || schema.orderBy;
  const rows = await db.prepare(`SELECT id FROM ${tableName} ORDER BY ${orderBy}`).all();
  const count = rows.length;
  const idMap = new Map();

  if (count === 0) {
    await syncSqliteSequence(db, tableName, 0);
    return idMap;
  }

  let alreadySequential = true;
  let maxOldId = 0;

  for (let i = 0; i < count; i++) {
    const oldId = Number(rows[i].id);
    const newId = i + 1;
    idMap.set(oldId, newId);
    if (oldId > maxOldId) maxOldId = oldId;
    if (oldId !== newId) alreadySequential = false;
  }

  if (alreadySequential) {
    await syncSqliteSequence(db, tableName, count);
    return idMap;
  }

  // Dịch chuyển 2 pha qua khoảng tạm disjoint hoàn toàn để tránh đụng UNIQUE PK
  // Gom toàn bộ câu lệnh vào 1 batch duy nhất (1 HTTP request trên Turso) để tránh timeout / HTTP error
  const offset = maxOldId + count + 10000;
  const statements = [{ sql: 'PRAGMA defer_foreign_keys = ON', args: [] }];

  // Pha 1: Đưa toàn bộ ID cũ -> newId + offset (chỉ cập nhật những dòng thực sự thay đổi)
  for (const [oldId, newId] of idMap.entries()) {
    const tempId = newId + offset;
    for (const ref of schema.references) {
      statements.push({
        sql: `UPDATE ${ref.table} SET ${ref.column} = ? WHERE ${ref.column} = ?`,
        args: [tempId, oldId],
      });
    }
    statements.push({
      sql: `UPDATE ${tableName} SET id = ? WHERE id = ?`,
      args: [tempId, oldId],
    });
  }

  // Pha 2: Hạ từ tempId -> newId (1..N)
  statements.push({
    sql: `UPDATE ${tableName} SET id = id - ? WHERE id > ?`,
    args: [offset, offset],
  });
  for (const ref of schema.references) {
    statements.push({
      sql: `UPDATE ${ref.table} SET ${ref.column} = ${ref.column} - ? WHERE ${ref.column} > ?`,
      args: [offset, offset],
    });
  }

  statements.push({
    sql: 'DELETE FROM sqlite_sequence WHERE name = ?',
    args: [tableName],
  });
  if (count > 0) {
    statements.push({
      sql: 'INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)',
      args: [tableName, count],
    });
  }

  if (!db.isRemote) {
    await db.exec('PRAGMA foreign_keys = OFF;');
  }
  try {
    await db.batch(statements);
  } finally {
    if (!db.isRemote) {
      await db.exec('PRAGMA foreign_keys = ON;');
    }
  }

  return idMap;
}

async function renumberCourses(db) {
  return renumberTableIds(db, 'opening_courses');
}

async function renumberAllBusinessTables(db) {
  await renumberTableIds(db, 'teacher_groups');
  await renumberTableIds(db, 'teachers');
  await renumberTableIds(db, 'vehicles');
  await renumberTableIds(db, 'opening_courses');
  await renumberTableIds(db, 'course_allocations');
}

module.exports = {
  renumberTableIds,
  renumberCourses,
  renumberAllBusinessTables,
};
