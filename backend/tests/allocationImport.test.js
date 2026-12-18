const test = require('node:test');
const assert = require('node:assert/strict');

process.env.NODE_ENV = 'test';

const { initDb, resetDbForTesting } = require('../src/db/database');
const { importByTable } = require('../src/controllers/adminController');

test('Nhập Excel Mẫu 4 (có cột Nhóm giáo viên) tự động nhận diện nội bộ, mượn GV, mượn Xe và ghép Xe', async () => {
  const db = await initDb(':memory:');
  resetDbForTesting(db);

  // Tạo 2 nhóm A và B
  const gA = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('BT1. NGUYỄN VĂN KIỆT', 1)`)
    .run()).lastInsertRowid;
  const gB = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('BTBTT. BÙI TRUNG TÍN', 1)`)
    .run()).lastInsertRowid;

  // Nhóm A có GV Hiếu + Xe 71A-112.49
  const tHieu = (await db
    .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Nguyễn Duy Hiếu', 1)`)
    .run(gA)).lastInsertRowid;
  await db.prepare(
    `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
     VALUES (?, ?, '71A-112.49', '71A11249', 'B1', 5)`
  ).run(gA, tHieu);

  // Nhóm B có GV Tín (chưa gắn xe cố định) + 1 xe lẻ 71A-250.65
  await db.prepare(
    `INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Bùi Trung Tín', 1)`
  ).run(gB);
  await db.prepare(
    `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
     VALUES (?, NULL, '71A-250.65', '71A25065', 'B1', 5)`
  ).run(gB);

  // Tạo khóa khai giảng B.01K26067 ngày 2026-12-07
  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('B.01K26067', '2026-12-07', '2027-02-07', 'MAIN')`
  ).run();

  const rows = [
    // 1. Nội bộ Nhóm A: GV Hiếu + Xe 71A-112.49
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'B01K26067',
      'Nhóm giáo viên': 'BT1. NGUYỄN VĂN KIỆT',
      'Biển số xe': '71A-112.49',
      'Tên giáo viên': 'Nguyễn Duy Hiếu',
      'Số học viên lên': 2,
      'Ghi chú': 'Nội bộ nhóm A',
    },
    // 2. Nhóm B mượn tên GV Hiếu (của Nhóm A) ghép vào xe lẻ 71A-250.65 (của Nhóm B)
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'B01K26067',
      'Nhóm giáo viên': 'BTBTT. BÙI TRUNG TÍN',
      'Biển số xe': '71A-250.65',
      'Tên giáo viên': 'Nguyễn Duy Hiếu',
      'Số học viên lên': 3,
      'Ghi chú': 'Mượn GV Hiếu',
    },
    // 3. Nhóm B dùng GV Tín (của Nhóm B) nhưng mượn Xe 71A-112.49 (của Nhóm A) thêm 3 HV (tổng xe = 2 + 3 = 5 HV)
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'B01K26067',
      'Nhóm giáo viên': 'BTBTT. BÙI TRUNG TÍN',
      'Biển số xe': '71A-112.49',
      'Tên giáo viên': 'Bùi Trung Tín',
      'Số học viên lên': 3,
      'Ghi chú': 'Mượn xe nhóm A',
    },
  ];

  let statusCode = 200;
  let responseBody = null;
  const mockRes = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseBody = data;
      return this;
    },
  };

  await importByTable({ body: { table: 'allocations', rows } }, mockRes);

  assert.equal(statusCode, 200);
  assert.equal(responseBody.success, true);
  assert.equal(responseBody.errors.length, 0);
  assert.equal(responseBody.borrowed_count, 2);

  const saved = await db
    .prepare(
      `SELECT ca.student_count, ca.is_borrowed, ca.borrow_note,
              ag.name AS allocating_group_name, t.full_name AS teacher_name, v.license_plate
       FROM course_allocations ca
       JOIN teacher_groups ag ON ag.id = ca.allocating_group_id
       JOIN teachers t ON t.id = ca.teacher_id
       JOIN vehicles v ON v.id = ca.vehicle_id
       ORDER BY ca.id ASC`
    )
    .all();

  assert.equal(saved.length, 3);

  // Bản ghi 1: Nội bộ nhóm A
  assert.equal(saved[0].is_borrowed, 0);
  assert.equal(saved[0].borrow_note, '');
  assert.equal(saved[0].allocating_group_name, 'BT1. NGUYỄN VĂN KIỆT');

  // Bản ghi 2: Nhóm B mượn GV Hiếu (của Nhóm A)
  assert.equal(saved[1].is_borrowed, 1);
  assert.equal(saved[1].allocating_group_name, 'BTBTT. BÙI TRUNG TÍN');
  assert.match(saved[1].borrow_note, /Mượn tên GV Nguyễn Duy Hiếu \(thuộc BT1\. NGUYỄN VĂN KIỆT\)/);

  // Bản ghi 3: Nhóm B mượn Xe 71A-112.49 (của Nhóm A)
  assert.equal(saved[2].is_borrowed, 1);
  assert.equal(saved[2].allocating_group_name, 'BTBTT. BÙI TRUNG TÍN');
  assert.match(saved[2].borrow_note, /Mượn Xe 71A-112\.49 \(thuộc BT1\. NGUYỄN VĂN KIỆT\)/);
});

test('Cùng ngày 07/12/2026 có nhiều khóa (B.01K26067, BK26068, C1K26069) -> upload BK26068 gán đúng BK26068 và khóa mới không đổ nhầm sang B.01K26067', async () => {
  const db = await initDb(':memory:');
  resetDbForTesting(db);

  const gTT = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('*TT', 1)`)
    .run()).lastInsertRowid;
  const gCgo = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('CGO2. NGUYỄN CÔNG MẪN', 1)`)
    .run()).lastInsertRowid;

  const tHuan = (await db
    .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Đặng Hải Huân', 1)`)
    .run(gCgo)).lastInsertRowid;
  await db.prepare(
    `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
     VALUES (?, ?, '63A-249.24', '63A24924', 'B2', 5)`
  ).run(gCgo, tHuan);

  const tHoa = (await db
    .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Tăng Thiên Hoà', 1)`)
    .run(gTT)).lastInsertRowid;
  await db.prepare(
    `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
     VALUES (?, ?, '63A-254.48', '63A25448', 'B2', 5)`
  ).run(gTT, tHoa);

  // Tạo 3 khóa cùng ngày 2026-12-07 giống DB thực tế
  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('B.01K26067', '2026-12-07', '2027-01-30', 'MAIN')`
  ).run();
  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('BK26068', '2026-12-07', '2027-02-15', 'MAIN')`
  ).run();
  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('C1K26069', '2026-12-07', '2027-02-25', 'MAIN')`
  ).run();

  const rows = [
    // Header có khoảng trắng thừa + tên nhóm TT khớp *TT + dấu tiếng Việt Hòa/Hoà
    {
      'Ngày khai giảng ': '07/12/2026',
      'Tên khóa khai giảng ': 'BK26068',
      'Nhóm giáo viên ': 'TT',
      'Biển số xe': '63A-254.48',
      'Tên giáo viên': 'Tăng Thiên Hòa',
      'Số học viên lên ': 2,
    },
    // Tên GV viết HOA toàn bộ (ĐẶNG HẢI HUÂN) vẫn khớp Đặng Hải Huân (2 HV)
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'BK26068',
      'Nhóm giáo viên': 'CGO2. NGUYỄN CÔNG MẪN',
      'Biển số xe': '63A-249.24',
      'Tên giáo viên': 'ĐẶNG HẢI HUÂN',
      'Số học viên lên': 2,
    },
    // Tên khóa MỚI chưa có trong DB nhưng trùng ngày 07/12/2026 -> phải tạo khóa mới BK26099, KHÔNG đổ vào B.01K26067 (tổng Huân 2 + 3 = 5 HV)
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'BK26099',
      'Nhóm giáo viên': 'CGO2. NGUYỄN CÔNG MẪN',
      'Biển số xe': '63A-249.24',
      'Tên giáo viên': 'Đặng Hải Huân',
      'Số học viên lên': 3,
    },
    // Tên GV chưa có trong hệ thống -> báo lỗi rõ ràng, KHÔNG tự lấy nhầm GV chủ xe
    {
      'Ngày khai giảng': '07/12/2026',
      'Tên khóa khai giảng': 'BK26068',
      'Nhóm giáo viên': 'CGO2. NGUYỄN CÔNG MẪN',
      'Biển số xe': '63A-249.24',
      'Tên giáo viên': 'Phan Văn Tý',
      'Số học viên lên': 2,
    },
  ];

  let statusCode = 200;
  let responseBody = null;
  const mockRes = {
    status(code) {
      statusCode = code;
      return this;
    },
    json(data) {
      responseBody = data;
      return this;
    },
  };

  await importByTable({ body: { table: 'allocations', rows } }, mockRes);

  assert.equal(statusCode, 200);
  assert.equal(responseBody.success, true);
  assert.equal(responseBody.errors.length, 1);
  assert.match(responseBody.errors[0], /Phan Văn Tý/);

  const saved = await db
    .prepare(
      `SELECT oc.course_name, t.full_name AS teacher_name, v.license_plate, ca.student_count
       FROM course_allocations ca
       JOIN opening_courses oc ON oc.id = ca.course_id
       JOIN teachers t ON t.id = ca.teacher_id
       JOIN vehicles v ON v.id = ca.vehicle_id
       ORDER BY ca.id ASC`
    )
    .all();

  assert.equal(saved.length, 3);
  assert.equal(saved[0].course_name, 'BK26068');
  assert.equal(saved[0].teacher_name, 'Tăng Thiên Hoà');
  assert.equal(saved[1].course_name, 'BK26068');
  assert.equal(saved[1].teacher_name, 'Đặng Hải Huân');
  assert.equal(saved[2].course_name, 'BK26099');
  assert.equal(saved[2].student_count, 3);

  // Đảm bảo khóa B.01K26067 hoàn toàn không bị đổ nhầm bản ghi nào
  const b01Count = (await db
    .prepare(
      `SELECT COUNT(*) AS c FROM course_allocations ca
       JOIN opening_courses oc ON oc.id = ca.course_id
       WHERE oc.course_name = 'B.01K26067'`
    )
    .get()).c;
  assert.equal(b01Count, 0);
});

test('Cùng 1 khóa C1K26046: nhóm TT lên 3 HV và nhóm Quách Duy Lam mượn ghép cùng GV Lê Tuấn Anh + Xe 63C-215.43 thêm 2 HV (tổng 5 HV) đều lưu đủ 2 dòng, vượt 5 HV sẽ bị chặn', async () => {
  const db = await initDb(':memory:');
  resetDbForTesting(db);

  const gTT = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('TT', 1)`)
    .run()).lastInsertRowid;
  const gDuyLam = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('MTQDL. QUÁCH DUY LAM', 1)`)
    .run()).lastInsertRowid;
  const gOther = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('CGO2. NGUYỄN CÔNG MẪN', 1)`)
    .run()).lastInsertRowid;

  const tTuanAnh = (await db
    .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Lê Tuấn Anh', 1)`)
    .run(gTT)).lastInsertRowid;
  const vCar = (await db
    .prepare(
      `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
       VALUES (?, ?, '63C-215.43', '63C21543', 'C1', 5)`
    )
    .run(gTT, tTuanAnh)).lastInsertRowid;

  const cId = (await db
    .prepare(
      `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
       VALUES ('C1K26046', '2026-10-12', '2026-12-26', 'MAIN')`
    )
    .run()).lastInsertRowid;

  const rows = [
    {
      'Ngày khai giảng': '12/10/2026',
      'Tên khóa khai giảng': 'C1K26046',
      'Nhóm giáo viên': 'TT',
      'Biển số xe': '63C-215.43',
      'Tên giáo viên': 'Lê Tuấn Anh',
      'Số học viên lên': 3,
    },
    {
      'Ngày khai giảng': '12/10/2026',
      'Tên khóa khai giảng': 'C1K26046',
      'Nhóm giáo viên': 'MTQDL. QUÁCH DUY LAM',
      'Biển số xe': '63C-215.43',
      'Tên giáo viên': 'Lê Tuấn Anh',
      'Số học viên lên': 2,
    },
    // Dòng 3 cố mượn thêm 4 HV nữa (3 + 2 + 4 = 9 > 8) -> phải bị chặn
    {
      'Ngày khai giảng': '12/10/2026',
      'Tên khóa khai giảng': 'C1K26046',
      'Nhóm giáo viên': 'CGO2. NGUYỄN CÔNG MẪN',
      'Biển số xe': '63C-215.43',
      'Tên giáo viên': 'Lê Tuấn Anh',
      'Số học viên lên': 4,
    },
  ];

  let out;
  const mockRes = {
    status() { return this; },
    json(d) { out = d; return this; },
  };

  await importByTable({ body: { table: 'allocations', rows } }, mockRes);

  assert.equal(out.success, true);
  assert.equal(out.errors.length, 1);
  assert.match(out.errors[0], /vượt giới hạn tối đa 8 HV/);

  const saved = await db
    .prepare(
      `SELECT oc.course_name, ag.name AS group_name, t.full_name, v.license_plate,
              ca.student_count, ca.is_borrowed, ca.borrow_note
       FROM course_allocations ca
       JOIN opening_courses oc ON oc.id = ca.course_id
       JOIN teacher_groups ag ON ag.id = ca.allocating_group_id
       JOIN teachers t ON t.id = ca.teacher_id
       JOIN vehicles v ON v.id = ca.vehicle_id
       ORDER BY ca.id ASC`
    )
    .all();

  assert.equal(saved.length, 2);
  assert.equal(saved[0].group_name, 'TT');
  assert.equal(saved[0].student_count, 3);
  assert.equal(saved[0].is_borrowed, 0);

  assert.equal(saved[1].group_name, 'MTQDL. QUÁCH DUY LAM');
  assert.equal(saved[1].student_count, 2);
  assert.equal(saved[1].is_borrowed, 1);
  assert.match(saved[1].borrow_note, /Mượn tên GV Lê Tuấn Anh \(thuộc TT\)/);
  assert.match(saved[1].borrow_note, /Mượn Xe 63C-215\.43 \(thuộc TT\)/);

  // Re-upload lại 2 dòng hợp lệ phải cập nhật đúng chỗ, không tạo bản ghi trùng
  await importByTable({ body: { table: 'allocations', rows: rows.slice(0, 2) } }, mockRes);
  assert.equal(out.errors.length, 0);
  assert.equal((await db.prepare('SELECT COUNT(*) AS c FROM course_allocations').get()).c, 2);

  // Kiểm tra luôn đường API createAllocation trực tiếp (xóa sạch rồi tạo 3 + 2 hợp lệ, tạo thêm 1 bị chặn 400)
  await db.prepare('DELETE FROM course_allocations').run();
  const { createAllocation } = require('../src/controllers/courseController');
  const callCreate = async (body) => {
    let code = 200;
    let payload = null;
    await createAllocation(
      { body },
      {
        status(c) { code = c; return this; },
        json(d) { payload = d; return this; },
      }
    );
    return { code, payload };
  };

  const r1 = await callCreate({
    course_id: cId,
    allocating_group_id: gTT,
    teacher_id: tTuanAnh,
    vehicle_id: vCar,
    student_count: 3,
    confirm_without_business_household: true,
  });
  assert.equal(r1.code, 201);

  const r2 = await callCreate({
    course_id: cId,
    allocating_group_id: gDuyLam,
    teacher_id: tTuanAnh,
    vehicle_id: vCar,
    student_count: 2,
    confirm_without_business_household: true,
  });
  assert.equal(r2.code, 201);
  assert.equal(r2.payload.is_borrowed, true);

  const r3 = await callCreate({
    course_id: cId,
    allocating_group_id: gOther,
    teacher_id: tTuanAnh,
    vehicle_id: vCar,
    student_count: 1,
    confirm_without_business_household: true,
  });
  assert.equal(r3.code, 400);

  // Kiểm tra Tra cứu xe & danh sách bản ghi: tổng ghép 3 + 2 = 5 HV -> cả GV Lê Tuấn Anh lẫn Xe 63C-215.43 đều quay đầu sau 6 tuần (23/11/2026), không còn mốc 3 tuần
  const { listAllocations } = require('../src/controllers/courseController');
  const { searchVehiclesByPlate } = require('../src/controllers/vehicleController');
  let allocList = null;
  await listAllocations({ query: {} }, { status() { return this; }, json(d) { allocList = d; return this; } });
  assert.equal(allocList.length, 2);
  assert.equal(allocList[0].combined_used_on_date, 5);
  assert.equal(allocList[0].remaining_on_date, 0);
  assert.equal(allocList[1].combined_used_on_date, 5);
  assert.equal(allocList[1].remaining_on_date, 0);

  let searchRes = null;
  await searchVehiclesByPlate(
    { query: { plate: '63C-215.43', referenceDate: '2026-11-02' } },
    { status() { return this; }, json(d) { searchRes = d; return this; } }
  );
  assert.equal(searchRes.count, 1);
  assert.equal(searchRes.results[0].quota_status.used_quota, 5);
  assert.equal(searchRes.results[0].quota_status.remaining_quota, 0);
  assert.equal(searchRes.results[0].quota_status.status_code, 'FULL_WAIT_6_WEEKS');
  assert.equal(searchRes.results[0].quota_status.next_eligible_date, null);
  assert.equal(searchRes.results[0].quota_status.turnaround_date, '2026-11-23');
  assert.equal(searchRes.results[0].opening_history[0].combined_used_on_date, 5);
  assert.equal(searchRes.results[0].opening_history[0].remaining_on_date, 0);
});

test('Nhập Excel có dòng "thuê xe TT" / "Thuê gv TT" được lưu thành bản ghi chờ cập nhật sau (không bị bỏ qua)', async () => {
  const db = await initDb(':memory:');
  resetDbForTesting(db);

  await db.prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('TT', 1)`).run();
  await db.prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('LTLDD. LÊ ĐÌNH DUY', 1)`).run();
  await db.prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('CGO1. NGUYỄN VŨ HOÀI TÂM', 1)`).run();
  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('B.01K26063', '2026-11-23', '2027-01-23', 'MAIN')`
  ).run();

  const rows = [
    {
      'Ngày khai giảng': '23/11/2026',
      'Tên khóa khai giảng': 'B.01K26063',
      'Nhóm giáo viên': 'LTLDD. LÊ ĐÌNH DUY',
      'Biển số xe': 'thuê xe TT',
      'Tên giáo viên': 'Thuê gv TT',
      'Số học viên lên': 2,
    },
    {
      'Ngày khai giảng': '23/11/2026',
      'Tên khóa khai giảng': 'B.01K26063',
      'Nhóm giáo viên': 'CGO1. NGUYỄN VŨ HOÀI TÂM',
      'Biển số xe': 'thuê xe TT',
      'Tên giáo viên': 'Thuê gv TT',
      'Số học viên lên': 4,
    },
  ];

  let out;
  await importByTable(
    { body: { table: 'allocations', rows } },
    { status() { return this; }, json(d) { out = d; return this; } }
  );

  assert.equal(out.success, true);
  assert.equal(out.errors.length, 0);
  assert.equal(out.pending_update_count, 2);

  const saved = await db
    .prepare(
      `SELECT ag.name AS group_name, t.full_name, v.license_plate, ca.student_count, ca.is_borrowed, ca.borrow_note
       FROM course_allocations ca
       JOIN teacher_groups ag ON ag.id = ca.allocating_group_id
       JOIN teachers t ON t.id = ca.teacher_id
       JOIN vehicles v ON v.id = ca.vehicle_id
       ORDER BY ca.id ASC`
    )
    .all();

  assert.equal(saved.length, 2);
  assert.equal(saved[0].group_name, 'LTLDD. LÊ ĐÌNH DUY');
  assert.equal(saved[0].student_count, 2);
  assert.equal(saved[0].is_borrowed, 1);
  assert.match(saved[0].borrow_note, /Chờ cập nhật/);
  assert.equal(saved[1].group_name, 'CGO1. NGUYỄN VŨ HOÀI TÂM');
  assert.equal(saved[1].student_count, 4);
});

test('Chia 2 nhóm cùng khóa C1K26055 lên 4 + 4 = 8 HV trên 1 xe/GV -> lưu đủ 2 dòng và đồng bộ cả 2 dòng quay đầu sau 11 tuần (11/01/2027)', async () => {
  const db = await initDb(':memory:');
  resetDbForTesting(db);

  const gToan = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('DTLHT. LÊ HỮU TOÀN', 1)`)
    .run()).lastInsertRowid;
  const gQuyen = (await db
    .prepare(`INSERT INTO teacher_groups (name, has_business_household) VALUES ('BTHDQ. HUỲNH ĐĂNG QUYỀN', 1)`)
    .run()).lastInsertRowid;

  const tQuyen = (await db
    .prepare(`INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, 'Huỳnh Đăng Quyền', 1)`)
    .run(gQuyen)).lastInsertRowid;
  await db.prepare(
    `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
     VALUES (?, ?, '64A-352.03', '64A35203', 'C1', 5)`
  ).run(gQuyen, tQuyen);

  await db.prepare(
    `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center)
     VALUES ('C1K26055', '2026-10-26', '2027-01-10', 'MAIN')`
  ).run();

  const rows = [
    {
      'Ngày khai giảng': '26/10/2026',
      'Tên khóa khai giảng': 'C1K26055',
      'Nhóm giáo viên': 'DTLHT. LÊ HỮU TOÀN',
      'Biển số xe': '64A-352.03',
      'Tên giáo viên': 'Huỳnh Đăng Quyền',
      'Số học viên lên': 4,
    },
    {
      'Ngày khai giảng': '26/10/2026',
      'Tên khóa khai giảng': 'C1K26055',
      'Nhóm giáo viên': 'BTHDQ. HUỲNH ĐĂNG QUYỀN',
      'Biển số xe': '64A-352.03',
      'Tên giáo viên': 'Huỳnh Đăng Quyền',
      'Số học viên lên': 4,
    },
  ];

  let out;
  await importByTable(
    { body: { table: 'allocations', rows } },
    { status() { return this; }, json(d) { out = d; return this; } }
  );

  assert.equal(out.success, true);
  assert.equal(out.errors.length, 0);

  const saved = await db
    .prepare('SELECT student_count, turnaround_date FROM course_allocations ORDER BY id ASC')
    .all();
  assert.equal(saved.length, 2);
  // Cả 2 dòng (4 HV + 4 HV = 8 HV) đều phải đồng bộ quay đầu sau 11 tuần = 77 ngày (26/10/2026 -> 11/01/2027)
  assert.equal(saved[0].turnaround_date, '2027-01-11');
  assert.equal(saved[1].turnaround_date, '2027-01-11');
});
