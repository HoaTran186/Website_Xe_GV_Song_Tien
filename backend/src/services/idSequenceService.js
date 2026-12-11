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

function syncSqliteSequence(db, tableName, maxId) {
  db.prepare('DELETE FROM sqlite_sequence WHERE name = ?').run(tableName);
  if (maxId > 0) {
    db.prepare('INSERT INTO sqlite_sequence (name, seq) VALUES (?, ?)').run(tableName, maxId);
  }
}

/**
 * Đánh lại ID của một bảng về 1..N theo đúng thứ tự hiển thị.
 * Trả về Map(oldId -> newId) để caller có thể tra ID mới nếu cần.
 */
function renumberTableIds(db, tableName, customOrderBy = null) {
  const schema = TABLE_SCHEMAS[tableName];
  if (!schema) {
    throw new Error(`Không hỗ trợ đánh lại ID cho bảng: ${tableName}`);
  }

  const orderBy = customOrderBy || schema.orderBy;
  const rows = db.prepare(`SELECT id FROM ${tableName} ORDER BY ${orderBy}`).all();
  const count = rows.length;
  const idMap = new Map();

  if (count === 0) {
    syncSqliteSequence(db, tableName, 0);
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
    syncSqliteSequence(db, tableName, count);
    return idMap;
  }

  // Dịch chuyển 2 pha qua khoảng tạm disjoint hoàn toàn để tránh đụng UNIQUE PK
  const offset = maxOldId + count + 10000;

  db.exec('PRAGMA foreign_keys = OFF;');
  db.exec('BEGIN TRANSACTION;');
  try {
    const updateParentTemp = db.prepare(`UPDATE ${tableName} SET id = ? WHERE id = ?`);
    const updateChildTemps = schema.references.map((ref) => ({
      ...ref,
      stmt: db.prepare(`UPDATE ${ref.table} SET ${ref.column} = ? WHERE ${ref.column} = ?`),
    }));

    // Pha 1: Đưa toàn bộ ID cũ -> newId + offset (vùng hoàn toàn không trùng với oldId)
    for (const [oldId, newId] of idMap.entries()) {
      const tempId = newId + offset;
      for (const child of updateChildTemps) {
        child.stmt.run(tempId, oldId);
      }
      updateParentTemp.run(tempId, oldId);
    }

    // Pha 2: Hạ từ tempId -> newId (1..N)
    db.prepare(`UPDATE ${tableName} SET id = id - ? WHERE id > ?`).run(offset, offset);
    for (const ref of schema.references) {
      db.prepare(`UPDATE ${ref.table} SET ${ref.column} = ${ref.column} - ? WHERE ${ref.column} > ?`).run(
        offset,
        offset
      );
    }

    syncSqliteSequence(db, tableName, count);
    db.exec('COMMIT;');
  } catch (err) {
    db.exec('ROLLBACK;');
    throw err;
  } finally {
    db.exec('PRAGMA foreign_keys = ON;');
  }

  return idMap;
}

function renumberCourses(db) {
  return renumberTableIds(db, 'opening_courses');
}

function renumberAllBusinessTables(db) {
  renumberTableIds(db, 'teacher_groups');
  renumberTableIds(db, 'teachers');
  renumberTableIds(db, 'vehicles');
  renumberTableIds(db, 'opening_courses');
  renumberTableIds(db, 'course_allocations');
}

module.exports = {
  renumberTableIds,
  renumberCourses,
  renumberAllBusinessTables,
};
