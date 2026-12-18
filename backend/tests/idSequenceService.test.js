const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { initDb } = require('../src/db/database');
const {
  renumberCourses,
  renumberTableIds,
  renumberAllBusinessTables,
} = require('../src/services/idSequenceService');

test('Xóa khóa khai giảng sẽ tự động đánh lại ID liên tục 1..N theo thứ tự ngày khai giảng và giữ đúng khóa ngoại course_allocations', async () => {
  const db = await initDb(':memory:');

  const gId = (
    await db
      .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('Nhóm A', 1)`)
      .run()
  ).lastInsertRowid;
  const tId = (
    await db
      .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Thầy An', 1)`)
      .run(gId)
  ).lastInsertRowid;
  const vId = (
    await db
      .prepare(
        `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
         VALUES (?, ?, '63A-111.11', '63A11111', 'B2', 5)`
      )
      .run(gId, tId)
  ).lastInsertRowid;

  // Tạo 4 khóa với ngày khai giảng tăng dần
  const c1 = (
    await db
      .prepare(`INSERT INTO opening_courses (course_name, opening_date) VALUES ('K01', '2026-09-01')`)
      .run()
  ).lastInsertRowid;
  const c2 = (
    await db
      .prepare(`INSERT INTO opening_courses (course_name, opening_date) VALUES ('K02', '2026-10-01')`)
      .run()
  ).lastInsertRowid;
  const c3 = (
    await db
      .prepare(`INSERT INTO opening_courses (course_name, opening_date) VALUES ('K03', '2026-11-01')`)
      .run()
  ).lastInsertRowid;
  const c4 = (
    await db
      .prepare(`INSERT INTO opening_courses (course_name, opening_date) VALUES ('K04', '2026-12-01')`)
      .run()
  ).lastInsertRowid;

  // Gắn bản ghi lên khóa cho K01 và K04
  await db
    .prepare(
      `INSERT INTO course_allocations (course_id, allocating_group_id, teacher_id, vehicle_id, student_count, next_eligible_date, turnaround_date)
       VALUES (?, ?, ?, ?, 3, '2026-09-22', '2026-10-13')`
    )
    .run(c1, gId, tId, vId);
  await db
    .prepare(
      `INSERT INTO course_allocations (course_id, allocating_group_id, teacher_id, vehicle_id, student_count, next_eligible_date, turnaround_date)
       VALUES (?, ?, ?, ?, 4, '2026-12-22', '2027-01-12')`
    )
    .run(c4, gId, tId, vId);

  // Xóa K02 và K03 (tạo lỗ hổng ID) -> đánh lại ID theo ngày khai giảng mới nhất trước
  await db.prepare('DELETE FROM opening_courses WHERE id IN (?, ?)').run(c2, c3);
  await renumberCourses(db);

  const coursesAfter = await db
    .prepare('SELECT id, course_name, opening_date FROM opening_courses ORDER BY id ASC')
    .all();

  assert.deepEqual(
    coursesAfter.map((c) => ({ id: c.id, name: c.course_name })),
    [
      { id: 1, name: 'K04' }, // 2026-12-01 (mới nhất -> #1)
      { id: 2, name: 'K01' }, // 2026-09-01 (-> #2)
    ]
  );

  // Kiểm tra course_allocations vẫn trỏ ĐÚNG sang K04 (#1) và K01 (#2)
  const allocsAfter = await db
    .prepare(
      `SELECT ca.student_count, oc.id AS course_id, oc.course_name
       FROM course_allocations ca
       JOIN opening_courses oc ON oc.id = ca.course_id
       ORDER BY oc.id ASC`
    )
    .all();

  assert.deepEqual(
    allocsAfter.map((r) => ({ ...r })),
    [
      { student_count: 4, course_id: 1, course_name: 'K04' },
      { student_count: 3, course_id: 2, course_name: 'K01' },
    ]
  );

  // Kiểm tra sqlite_sequence đã reset về 2 và khóa ngoại không có lỗi
  const seq = await db.prepare("SELECT seq FROM sqlite_sequence WHERE name = 'opening_courses'").get();
  assert.equal(seq.seq, 2);
  assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all(), []);
});

test('Đánh lại ID cho nhóm, giáo viên và xe khi xóa giữa danh sách vẫn giữ toàn vẹn liên kết', async () => {
  const db = await initDb(':memory:');

  const g1 = (
    await db
      .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('Nhóm 1', 1)`)
      .run()
  ).lastInsertRowid;
  const g2 = (
    await db
      .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('Nhóm 2', 1)`)
      .run()
  ).lastInsertRowid;
  const g3 = (
    await db
      .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('Nhóm 3', 1)`)
      .run()
  ).lastInsertRowid;

  const t1 = (
    await db
      .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'GV 1', 1)`)
      .run(g1)
  ).lastInsertRowid;
  const t3 = (
    await db
      .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'GV 3', 1)`)
      .run(g3)
  ).lastInsertRowid;

  await db
    .prepare(
      `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
       VALUES (?, ?, '63A-333.33', '63A33333', 'B2', 5)`
    )
    .run(g3, t3);

  // Xóa Nhóm 2 (ở giữa) -> Nhóm 3 phải nhảy từ #3 về #2, đồng thời GV 3 & Xe 63A-333.33 trỏ đúng group_id = 2
  await db.prepare('DELETE FROM teacher_groups WHERE id = ?').run(g2);
  await renumberAllBusinessTables(db);

  const groups = await db.prepare('SELECT id, name FROM teacher_groups ORDER BY id ASC').all();
  assert.deepEqual(
    groups.map((r) => ({ ...r })),
    [
      { id: 1, name: 'Nhóm 1' },
      { id: 2, name: 'Nhóm 3' },
    ]
  );

  const gv3 = await db
    .prepare(
      `SELECT t.id, t.full_name, t.group_id, v.license_plate, v.group_id AS vehicle_group_id
       FROM teachers t
       JOIN vehicles v ON v.teacher_id = t.id
       WHERE t.full_name = 'GV 3'`
    )
    .get();
  assert.equal(gv3.id, 2);
  assert.equal(gv3.group_id, 2);
  assert.equal(gv3.vehicle_group_id, 2);
  assert.equal(gv3.license_plate, '63A-333.33');
  assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all(), []);

  // Xóa GV 1 -> GV 3 phải nhảy từ #2 về #1 và xe 63A-333.33 vẫn gắn với teacher_id = 1
  await db.prepare('DELETE FROM teachers WHERE id = ?').run(t1);
  await renumberTableIds(db, 'teachers');

  const remainingTeacher = await db
    .prepare(
      `SELECT t.id, t.full_name, v.teacher_id, v.license_plate
       FROM teachers t
       JOIN vehicles v ON v.teacher_id = t.id`
    )
    .get();
  assert.equal(remainingTeacher.id, 1);
  assert.equal(remainingTeacher.full_name, 'GV 3');
  assert.equal(remainingTeacher.teacher_id, 1);
  assert.deepEqual(await db.prepare('PRAGMA foreign_key_check').all(), []);
});
