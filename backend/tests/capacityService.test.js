const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { initDb } = require('../src/db/database');
const {
  CENTER_CONFIG,
  TOTAL_MAX_CAPACITY,
  buildTrainingCapacityReport,
  validateCenterCapacity,
  validateCourseUpdateCapacity,
} = require('../src/services/capacityService');

async function createTestDb() {
  const db = await initDb(':memory:');
  const gId = (
    await db
      .prepare(
        `INSERT INTO teacher_groups (name, has_business_household) VALUES ('Nhóm Test', 1)`
      )
      .run()
  ).lastInsertRowid;
  const tId = (
    await db
      .prepare(
        `INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'GV Test', 1)`
      )
      .run(gId)
  ).lastInsertRowid;
  const vId = (
    await db
      .prepare(
        `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
         VALUES (?, ?, '63A-999.99', '63A99999', 'B2', 5)`
      )
      .run(gId, tId)
  ).lastInsertRowid;
  return { db, gId, tId, vId };
}

async function addCourseWithStudents(db, { tId, vId, name, center, opening, closing, students }) {
  const cId = (
    await db
      .prepare(
        `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
         VALUES (?, ?, ?, ?)`
      )
      .run(name, opening, closing, center)
  ).lastInsertRowid;

  if (students > 0) {
    await db
      .prepare(
        `INSERT INTO course_allocations (
           course_id, teacher_id, vehicle_id, student_count, closing_date,
           next_eligible_date, turnaround_date
         ) VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(cId, tId, vId, students, closing, opening, opening);
  }
  return cId;
}

test('Tách riêng lưu lượng 2 trung tâm (TT Chính 1.000 HV | TT Thuê 250 HV | Tổng 1.250 HV) và tự giải phóng qua ngày bế giảng', async () => {
  assert.equal(CENTER_CONFIG.MAIN.max_capacity, 1000);
  assert.equal(CENTER_CONFIG.RENTED.max_capacity, 250);
  assert.equal(TOTAL_MAX_CAPACITY, 1250);

  const { db, tId, vId } = await createTestDb();

  // Hai trung tâm cùng mở khóa ngày 2026-03-01 (đã gỡ ràng buộc trùng ngày)
  await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK26001-CHINH',
    center: 'MAIN',
    opening: '2026-03-01',
    closing: '2026-06-01',
    students: 600,
  });
  await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK26001-THUE',
    center: 'RENTED',
    opening: '2026-03-01',
    closing: '2026-05-15',
    students: 200,
  });

  // Trước ngày khai giảng (2026-02-28): cả 2 trung tâm đều = 0
  const before = await buildTrainingCapacityReport(db, '2026-02-28');
  assert.equal(before.centers.MAIN.active_students, 0);
  assert.equal(before.centers.RENTED.active_students, 0);

  // Trong thời gian đào tạo (2026-04-10): tách riêng TT Chính 600/1000 và TT Thuê 200/250
  const during = await buildTrainingCapacityReport(db, '2026-04-10');
  assert.equal(during.centers.MAIN.active_students, 600);
  assert.equal(during.centers.MAIN.remaining_capacity, 400);
  assert.equal(during.centers.RENTED.active_students, 200);
  assert.equal(during.centers.RENTED.remaining_capacity, 50);
  assert.equal(during.combined.active_students, 800);
  assert.equal(during.combined.remaining_capacity, 450);

  // Ngày 2026-05-16 (qua ngày bế giảng TT Thuê 15/05, TT Chính vẫn đang học đến 01/06):
  // TT Thuê tự giải phóng về 0/250, TT Chính vẫn giữ 600/1000
  const afterRentedClose = await buildTrainingCapacityReport(db, '2026-05-16');
  assert.equal(afterRentedClose.centers.RENTED.active_students, 0);
  assert.equal(afterRentedClose.centers.RENTED.remaining_capacity, 250);
  assert.equal(afterRentedClose.centers.MAIN.active_students, 600);

  // Ngày 2026-06-02 (qua ngày bế giảng TT Chính 01/06): cả 2 trung tâm giải phóng sạch về 0
  const afterAllClose = await buildTrainingCapacityReport(db, '2026-06-02');
  assert.equal(afterAllClose.centers.MAIN.active_students, 0);
  assert.equal(afterAllClose.centers.MAIN.remaining_capacity, 1000);
});

test('Chặn cứng khi vượt định mức riêng của từng trung tâm (TT Chính > 1.000 hoặc TT Thuê > 250)', async () => {
  const { db, tId, vId } = await createTestDb();

  await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK-THUE-FULL',
    center: 'RENTED',
    opening: '2026-03-01',
    closing: '2026-06-01',
    students: 248,
  });

  // TT Thuê còn trống đúng 2 HV: lên 3 HV bị chặn cứng dù TT Chính đang trống đủ 1.000 HV!
  const rentedExceed = await validateCenterCapacity({
    db,
    trainingCenter: 'RENTED',
    openingDate: '2026-04-01',
    closingDate: '2026-07-01',
    requestedStudents: 3,
  });
  assert.equal(rentedExceed.valid, false);
  assert.match(rentedExceed.error, /250 HV/);

  // Lên 2 HV cho TT Thuê (đủ 250/250) -> hợp lệ
  const rentedOk = await validateCenterCapacity({
    db,
    trainingCenter: 'RENTED',
    openingDate: '2026-04-01',
    closingDate: '2026-07-01',
    requestedStudents: 2,
  });
  assert.equal(rentedOk.valid, true);

  // Trong lúc TT Thuê gần đầy (248/250), TT Chính vẫn lên bình thường độc lập
  await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK-CHINH-998',
    center: 'MAIN',
    opening: '2026-03-01',
    closing: '2026-06-01',
    students: 998,
  });

  const mainExceed = await validateCenterCapacity({
    db,
    trainingCenter: 'MAIN',
    openingDate: '2026-04-01',
    closingDate: '2026-07-01',
    requestedStudents: 3,
  });
  assert.equal(mainExceed.valid, false);
  assert.match(mainExceed.error, /1000 HV/);

  const mainOk = await validateCenterCapacity({
    db,
    trainingCenter: 'MAIN',
    openingDate: '2026-04-01',
    closingDate: '2026-07-01',
    requestedStudents: 2,
  });
  assert.equal(mainOk.valid, true);
});

test('Phát hiện và chặn cứng chồng lịch (overlap) giữa các khóa cùng trung tâm và khi đổi trung tâm của khóa', async () => {
  const { db, tId, vId } = await createTestDb();

  // Khóa 1 (TT Chính): 01/01 -> 01/04 (400 HV)
  const c1Id = await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK-C1',
    center: 'MAIN',
    opening: '2026-01-01',
    closing: '2026-04-01',
    students: 400,
  });

  // Khóa 2 (TT Chính): 15/02 -> 15/05 (600 HV) -> ngày 15/02 tổng đúng 1.000 HV
  await addCourseWithStudents(db, {
    tId,
    vId,
    name: 'BK-C2',
    center: 'MAIN',
    opening: '2026-02-15',
    closing: '2026-05-15',
    students: 600,
  });

  // Thử lên thêm +5 HV vào Khóa 1 (01/01 -> 01/04): tuy ngày 01/01 mới có 400 HV,
  // nhưng đến 15/02 sẽ chồng với Khóa 2 thành 1.005 > 1.000 -> PHẢI BỊ CHẶN!
  const overlapCheck = await validateCenterCapacity({
    db,
    trainingCenter: 'MAIN',
    openingDate: '2026-01-01',
    closingDate: '2026-04-01',
    requestedStudents: 5,
  });
  assert.equal(overlapCheck.valid, false);
  assert.equal(overlapCheck.peak_date, '2026-02-15');
  assert.equal(overlapCheck.projected_after, 1005);

  // Thử chuyển Khóa 1 (400 HV) từ TT Chính sang TT Thuê (giới hạn 250 HV) -> PHẢI BỊ CHẶN!
  const moveCourseCheck = await validateCourseUpdateCapacity({
    db,
    courseId: c1Id,
    nextTrainingCenter: 'RENTED',
    nextOpeningDate: '2026-01-01',
    nextClosingDate: '2026-04-01',
  });
  assert.equal(moveCourseCheck.valid, false);
  assert.match(moveCourseCheck.error, /250 HV/);
});
