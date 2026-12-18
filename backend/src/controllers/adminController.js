const { getDb, normalizePlate } = require('../db/database');
const { runSeed } = require('../db/seed');
const { addDays, formatDateVN, normalizeVehicleClass } = require('../services/quotaService');
const { normalizeTrainingCenter, validateCenterCapacity } = require('../services/capacityService');
const { renumberCourses, renumberTableIds } = require('../services/idSequenceService');

function parseBooleanHKD(val) {
  if (val === true || val === 1 || val === '1') return 1;
  if (val === false || val === 0 || val === '0') return 0;
  const s = String(val || '').trim().toLowerCase();
  if (!s) return 1;
  if (
    s.includes('chưa') ||
    s.includes('chua') ||
    s.includes('không') ||
    s.includes('khong') ||
    s === 'no' ||
    s === 'false' ||
    s === '0'
  ) {
    return 0;
  }
  return 1;
}

function normalizeHeaderKey(key) {
  return String(key || '')
    .normalize('NFC')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function createRowAccessor(rawRow) {
  const normalizedMap = new Map();
  for (const [k, v] of Object.entries(rawRow || {})) {
    const nk = normalizeHeaderKey(k);
    if (nk && !normalizedMap.has(nk)) {
      normalizedMap.set(nk, v);
    }
  }
  return (...candidates) => {
    for (const c of candidates) {
      const val = normalizedMap.get(normalizeHeaderKey(c));
      if (val !== undefined && val !== null && String(val).trim() !== '') {
        return val;
      }
    }
    return undefined;
  };
}

function normalizeVietnameseName(val) {
  return String(val || '')
    .normalize('NFC')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase()
    .replace(/oà/g, 'òa')
    .replace(/oá/g, 'óa')
    .replace(/oả/g, 'ỏa')
    .replace(/oã/g, 'õa')
    .replace(/oạ/g, 'ọa')
    .replace(/oè/g, 'òe')
    .replace(/oé/g, 'óe')
    .replace(/oẻ/g, 'ỏe')
    .replace(/oẽ/g, 'õe')
    .replace(/oẹ/g, 'ọe')
    .replace(/uỳ/g, 'ùy')
    .replace(/uý/g, 'úy')
    .replace(/uỷ/g, 'ủy')
    .replace(/uỹ/g, 'ũy')
    .replace(/uỵ/g, 'ụy');
}

function normalizeDateStr(raw) {
  if (!raw) return '';
  // Nếu Excel trả về số serial date (ví dụ 46342)
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) {
    const utcDays = Math.floor(raw + 1e-7 - 25569);
    const d = new Date(utcDays * 86400 * 1000);
    return d.toISOString().slice(0, 10);
  }
  const s = String(raw).trim();
  // Hỗ trợ DD/MM/YYYY -> YYYY-MM-DD
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  return s.slice(0, 10);
}

function exportAllData(req, res) {
  try {
    const db = getDb();
    const teacher_groups = db.prepare('SELECT * FROM teacher_groups ORDER BY id ASC').all();
    const teachers = db.prepare('SELECT * FROM teachers ORDER BY id ASC').all();
    const vehicles = db.prepare('SELECT * FROM vehicles ORDER BY id ASC').all();
    const opening_courses = db.prepare('SELECT * FROM opening_courses ORDER BY opening_date DESC').all();
    const course_allocations = db.prepare('SELECT * FROM course_allocations ORDER BY id DESC').all();

    res.json({
      exported_at: new Date().toISOString(),
      counts: {
        teacher_groups: teacher_groups.length,
        teachers: teachers.length,
        vehicles: vehicles.length,
        opening_courses: opening_courses.length,
        course_allocations: course_allocations.length,
      },
      data: {
        teacher_groups,
        teachers,
        vehicles,
        opening_courses,
        course_allocations,
      },
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function clearAllData(req, res) {
  try {
    const db = getDb();
    db.exec(`
      DELETE FROM course_allocations;
      DELETE FROM opening_courses;
      DELETE FROM vehicles;
      DELETE FROM teachers;
      DELETE FROM teacher_groups;
      DELETE FROM sqlite_sequence;
    `);
    res.json({
      success: true,
      message: 'Đã xóa sạch toàn bộ dữ liệu! Hệ thống hiện đang trống để bạn nhập dữ liệu thực tế.',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function resetSeedData(req, res) {
  return clearAllData(req, res);
}

/**
 * Nhập dữ liệu theo TỪNG BẢNG riêng biệt:
 * - table = 'groups'      (Bảng Nhóm Giáo Viên)
 * - table = 'teachers'    (Bảng Giáo Viên & Xe)
 * - table = 'courses'     (Bảng Khóa / Ngày Khai Giảng)
 * - table = 'allocations' (Bảng Bản Ghi Lên Khóa)
 */
function importByTable(req, res) {
  try {
    const db = getDb();
    const { table, rows } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({
        error: 'File Excel/CSV không có dòng dữ liệu nào.',
      });
    }

    let created = 0;
    let updated = 0;
    const errors = [];

    if (table === 'groups') {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const name = String(
          r.name ??
            r['Tên nhóm giáo viên'] ??
            r['Tên nhóm'] ??
            r['Nhóm giáo viên'] ??
            r['Nhóm GV'] ??
            ''
        ).trim();
        if (!name) continue;

        const hasHKD = parseBooleanHKD(
          r.has_business_household ?? r['HKD Nhóm'] ?? r['Hộ kinh doanh'] ?? r['HKD'] ?? 'Có'
        );
        const hkdInfo = String(
          r.business_household_info ?? r['Mã HKD'] ?? r['Tên HKD'] ?? ''
        ).trim();
        const notes = String(r.notes ?? r['Ghi chú'] ?? '').trim();

        const existing = db
          .prepare('SELECT * FROM teacher_groups WHERE LOWER(name) = LOWER(?)')
          .get(name);
        if (existing) {
          db.prepare(
            `UPDATE teacher_groups
             SET has_business_household = ?, business_household_info = ?, notes = ?
             WHERE id = ?`
          ).run(hasHKD, hkdInfo || existing.business_household_info, notes || existing.notes, existing.id);
          updated += 1;
        } else {
          db.prepare(
            `INSERT INTO teacher_groups (name, has_business_household, business_household_info, notes)
             VALUES (?, ?, ?, ?)`
          ).run(name, hasHKD, hkdInfo, notes);
          created += 1;
        }

        // Nếu tổng ghép cùng khóa/ngày vượt 5 HV (VD 4 + 4 = 8 HV) -> đồng bộ turnaround_date = +11 tuần (77 ngày) cho cả các dòng trước đó cùng khóa/ngày
        if (isExtended11W) {
          const newTurnaround11W = addDays(course.opening_date, 77);
          db.prepare(
            `UPDATE course_allocations
             SET turnaround_date = ?
             WHERE course_id IN (SELECT id FROM opening_courses WHERE opening_date = ?)
               AND (teacher_id = ? OR vehicle_id = ?)`
          ).run(newTurnaround11W, course.opening_date, teacherRow.id, chosenVehicle.id);
        }
      }

      renumberTableIds(db, 'teacher_groups');

      return res.json({
        success: true,
        message: `[Bảng Nhóm Giáo Viên] Nhập thành công: Thêm mới ${created} nhóm, Cập nhật ${updated} nhóm.`,
      });
    }

    if (table === 'teachers') {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const groupName = String(
          r.group_name ??
            r['Nhóm giáo viên'] ??
            r['Tên nhóm'] ??
            r['Nhóm GV'] ??
            'Nhóm Mặc Định'
        ).trim();
        const fullName = String(
          r.full_name ?? r['Tên giáo viên'] ?? r['Họ tên'] ?? r['Giáo viên'] ?? ''
        ).trim();
        const plate = String(
          r.license_plate ?? r['Biển số xe'] ?? r['Biển số'] ?? r['Xe'] ?? ''
        ).trim();
        const phone = String(r.phone ?? r['Số điện thoại'] ?? r['SĐT'] ?? '').trim();
        const vehicleClass =
          String(r.vehicle_class ?? r['Hạng xe'] ?? r['Hạng'] ?? 'B2')
            .trim()
            .toUpperCase() || 'B2';
        const maxQuota = Number(r.max_quota ?? r['Định mức'] ?? 5) || 5;
        const hasHKD = parseBooleanHKD(
          r.has_business_household ?? r['HKD Giáo viên'] ?? r['Hộ kinh doanh'] ?? r['HKD'] ?? 'Có'
        );

        if (!fullName && !plate) continue;

        // Tìm hoặc tạo nhóm
        let group = db
          .prepare('SELECT * FROM teacher_groups WHERE LOWER(name) = LOWER(?)')
          .get(groupName);
        if (!group) {
          const gInfo = db
            .prepare('INSERT INTO teacher_groups (name, has_business_household) VALUES (?, 1)')
            .run(groupName);
          group = db.prepare('SELECT * FROM teacher_groups WHERE id = ?').get(gInfo.lastInsertRowid);
        }

        // Trường hợp 1: Nhóm có xe nhưng thiếu giáo viên (có Biển số xe nhưng trống Tên giáo viên)
        if (!fullName && plate) {
          const normPlate = normalizePlate(plate);
          const existingVehicle = db
            .prepare('SELECT * FROM vehicles WHERE normalized_plate = ?')
            .get(normPlate);
          if (existingVehicle) {
            db.prepare(
              'UPDATE vehicles SET group_id = ?, license_plate = ?, vehicle_class = ?, max_quota = ? WHERE id = ?'
            ).run(group.id, plate, vehicleClass, maxQuota, existingVehicle.id);
            updated += 1;
          } else {
            db.prepare(
              `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
               VALUES (?, NULL, ?, ?, ?, ?)`
            ).run(group.id, plate, normPlate, vehicleClass, maxQuota);
            created += 1;
          }
          continue;
        }

        // Trường hợp 2: Có Tên giáo viên nhưng chưa có Biển số xe (sẽ mượn xe khi lên khóa)
        if (fullName && !plate) {
          db.prepare(
            `INSERT INTO teachers (group_id, full_name, phone, has_business_household)
             VALUES (?, ?, ?, ?)`
          ).run(group.id, fullName, phone, hasHKD);
          created += 1;
          continue;
        }

        const normPlate = normalizePlate(plate);
        const existingVehicle = db
          .prepare('SELECT * FROM vehicles WHERE normalized_plate = ?')
          .get(normPlate);

        if (existingVehicle && existingVehicle.teacher_id) {
          db.prepare(
            `UPDATE teachers
             SET group_id = ?, full_name = ?, phone = ?, has_business_household = ?
             WHERE id = ?`
          ).run(group.id, fullName, phone, hasHKD, existingVehicle.teacher_id);

          db.prepare(
            `UPDATE vehicles
             SET group_id = ?, license_plate = ?, vehicle_class = ?, max_quota = ?
             WHERE id = ?`
          ).run(group.id, plate, vehicleClass, maxQuota, existingVehicle.id);
          updated += 1;
        } else if (existingVehicle && !existingVehicle.teacher_id) {
          const tInfo = db
            .prepare(
              `INSERT INTO teachers (group_id, full_name, phone, has_business_household)
               VALUES (?, ?, ?, ?)`
            )
            .run(group.id, fullName, phone, hasHKD);
          db.prepare(
            `UPDATE vehicles
             SET group_id = ?, teacher_id = ?, license_plate = ?, vehicle_class = ?, max_quota = ?
             WHERE id = ?`
          ).run(group.id, tInfo.lastInsertRowid, plate, vehicleClass, maxQuota, existingVehicle.id);
          created += 1;
        }

        // Nếu tổng ghép cùng khóa/ngày vượt 5 HV (VD 4 + 4 = 8 HV) -> đồng bộ turnaround_date = +11 tuần (77 ngày) cho cả các dòng trước đó cùng khóa/ngày
        if (isExtended11W) {
          const newTurnaround11W = addDays(course.opening_date, 77);
          db.prepare(
            `UPDATE course_allocations
             SET turnaround_date = ?
             WHERE course_id IN (SELECT id FROM opening_courses WHERE opening_date = ?)
               AND (teacher_id = ? OR vehicle_id = ?)`
          ).run(newTurnaround11W, course.opening_date, teacherRow.id, chosenVehicle.id);
        } else {
          const tInfo = db
            .prepare(
              `INSERT INTO teachers (group_id, full_name, phone, has_business_household)
               VALUES (?, ?, ?, ?)`
            )
            .run(group.id, fullName, phone, hasHKD);

          db.prepare(
            `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
             VALUES (?, ?, ?, ?, ?, ?)`
          ).run(group.id, tInfo.lastInsertRowid, plate, normPlate, vehicleClass, maxQuota);
          created += 1;
        }

        // Nếu tổng ghép cùng khóa/ngày vượt 5 HV (VD 4 + 4 = 8 HV) -> đồng bộ turnaround_date = +11 tuần (77 ngày) cho cả các dòng trước đó cùng khóa/ngày
        if (isExtended11W) {
          const newTurnaround11W = addDays(course.opening_date, 77);
          db.prepare(
            `UPDATE course_allocations
             SET turnaround_date = ?
             WHERE course_id IN (SELECT id FROM opening_courses WHERE opening_date = ?)
               AND (teacher_id = ? OR vehicle_id = ?)`
          ).run(newTurnaround11W, course.opening_date, teacherRow.id, chosenVehicle.id);
        }
      }

      renumberTableIds(db, 'teacher_groups');
      renumberTableIds(db, 'teachers');
      renumberTableIds(db, 'vehicles');

      return res.json({
        success: true,
        message: `[Bảng Giáo Viên & Xe] Nhập thành công: Thêm mới ${created} GV & Xe, Cập nhật ${updated} GV & Xe.${
          errors.length ? ` (${errors.length} dòng lỗi)` : ''
        }`,
        errors,
      });
    }

    if (table === 'courses') {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i] || {};
        const courseName = String(
          r.course_name ?? r['Tên khóa khai giảng'] ?? r['Tên khóa'] ?? r['Khóa'] ?? ''
        ).trim();
        const rawDate =
          r.opening_date ?? r['Ngày khai giảng'] ?? r['Ngày'] ?? '';
        const openingDate = normalizeDateStr(rawDate);
        const rawClosing = r.closing_date ?? r['Ngày bế giảng'] ?? '';
        const closingDate = normalizeDateStr(rawClosing);
        const trainingCenter = normalizeTrainingCenter(
          r.training_center ?? r['Trung tâm đào tạo'] ?? r['Trung tâm'] ?? r['Cơ sở'] ?? 'MAIN'
        );
        const notes = String(r.notes ?? r['Ghi chú'] ?? '').trim();

        if (!courseName && !openingDate) continue;
        if (!openingDate) {
          errors.push(`Dòng ${i + 1}: Thiếu ngày khai giảng`);
          continue;
        }

        const finalName = courseName || `Khóa ngày ${openingDate}`;
        const existing = db
          .prepare(
            `SELECT * FROM opening_courses
             WHERE LOWER(course_name) = LOWER(?) AND opening_date = ? AND COALESCE(training_center, 'MAIN') = ?`
          )
          .get(finalName, openingDate, trainingCenter);

        if (existing) {
          db.prepare(
            `UPDATE opening_courses
             SET course_name = ?, closing_date = ?, training_center = ?, notes = ?
             WHERE id = ?`
          ).run(
            finalName,
            closingDate || existing.closing_date || '',
            trainingCenter,
            notes || existing.notes,
            existing.id
          );
          updated += 1;
        } else {
          db.prepare(
            `INSERT INTO opening_courses (course_name, opening_date, closing_date, training_center, notes)
             VALUES (?, ?, ?, ?, ?)`
          ).run(finalName, openingDate, closingDate, trainingCenter, notes);
          created += 1;
        }

        // Nếu tổng ghép cùng khóa/ngày vượt 5 HV (VD 4 + 4 = 8 HV) -> đồng bộ turnaround_date = +11 tuần (77 ngày) cho cả các dòng trước đó cùng khóa/ngày
        if (isExtended11W) {
          const newTurnaround11W = addDays(course.opening_date, 77);
          db.prepare(
            `UPDATE course_allocations
             SET turnaround_date = ?
             WHERE course_id IN (SELECT id FROM opening_courses WHERE opening_date = ?)
               AND (teacher_id = ? OR vehicle_id = ?)`
          ).run(newTurnaround11W, course.opening_date, teacherRow.id, chosenVehicle.id);
        }
      }

      renumberCourses(db);

      return res.json({
        success: true,
        message: `[Bảng Khóa Khai Giảng] Nhập thành công: Thêm mới ${created} khóa, Cập nhật ${updated} khóa (ID đã tự động đánh lại thứ tự 1..N).`,
        errors,
      });
    }

    if (table === 'allocations') {
      const normalizeLoose = (val) =>
        String(val || '')
          .normalize('NFC')
          .trim()
          .toLowerCase()
          .replace(/đ/g, 'd')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .replace(/[^a-z0-9]/g, '');

      const allGroupsList = db.prepare('SELECT * FROM teacher_groups').all();
      const allCoursesList = db.prepare('SELECT * FROM opening_courses').all();
      const allTeachersList = db
        .prepare(
          `SELECT t.*, tg.name AS group_name, tg.has_business_household AS group_has_hkd,
                  v.id AS default_vehicle_id
           FROM teachers t
           JOIN teacher_groups tg ON tg.id = t.group_id
           LEFT JOIN vehicles v ON v.teacher_id = t.id`
        )
        .all();
      let borrowedCount = 0;
      let pendingUpdateCount = 0;
      let extended11WCount = 0;

      // Nhận diện ô ghi tạm "thuê xe TT" / "Thuê gv TT" / "chờ cập nhật" để lưu lại & gắn cờ nhắc Admin cập nhật sau
      const isPlaceholderRentVehicle = (val) => {
        const n = normalizeLoose(val);
        return (
          n.includes('thuexe') ||
          n.includes('chocapnhatxe') ||
          n.includes('chuacoxe') ||
          n === 'chocapnhat'
        );
      };
      const isPlaceholderRentTeacher = (val) => {
        const n = normalizeLoose(val);
        return (
          n.includes('thuegv') ||
          n.includes('thuegiaovien') ||
          n.includes('chocapnhatgv') ||
          n.includes('chuacogv') ||
          n === 'chocapnhat'
        );
      };

      const ensureCenterGroup = () => {
        let ttGroup =
          allGroupsList.find((g) => normalizeLoose(g.name) === 'tt') || allGroupsList[0] || null;
        if (!ttGroup) {
          const gInfo = db
            .prepare(
              'INSERT INTO teacher_groups (name, has_business_household, notes) VALUES (?, 1, ?)'
            )
            .run('TT', 'Nhóm Trung tâm');
          ttGroup = db
            .prepare('SELECT * FROM teacher_groups WHERE id = ?')
            .get(gInfo.lastInsertRowid);
          allGroupsList.push(ttGroup);
        }
        return ttGroup;
      };

      const ensurePlaceholderTeacher = () => {
        const placeholderName = 'Thuê GV TT (Chờ cập nhật)';
        let found = allTeachersList.find(
          (t) => normalizeLoose(t.full_name) === normalizeLoose(placeholderName)
        );
        if (!found) {
          const ttGroup = ensureCenterGroup();
          const tInfo = db
            .prepare(
              'INSERT INTO teachers (group_id, full_name, has_business_household) VALUES (?, ?, 1)'
            )
            .run(ttGroup.id, placeholderName);
          found = db
            .prepare(
              `SELECT t.*, tg.name AS group_name, tg.has_business_household AS group_has_hkd,
                      v.id AS default_vehicle_id
               FROM teachers t
               JOIN teacher_groups tg ON tg.id = t.group_id
               LEFT JOIN vehicles v ON v.teacher_id = t.id
               WHERE t.id = ?`
            )
            .get(tInfo.lastInsertRowid);
          allTeachersList.push(found);
        }
        return found;
      };

      const ensurePlaceholderVehicle = () => {
        const normPlaceholderPlate = 'THUEXETTCHOCAPNHAT';
        let found = db
          .prepare(
            `SELECT v.*, COALESCE(v.group_id, t.group_id) AS effective_group_id,
                    tg.name AS vehicle_group_name, t.full_name AS owner_teacher_name
             FROM vehicles v
             LEFT JOIN teachers t ON t.id = v.teacher_id
             LEFT JOIN teacher_groups tg ON tg.id = COALESCE(v.group_id, t.group_id)
             WHERE v.normalized_plate = ?`
          )
          .get(normPlaceholderPlate);
        if (!found) {
          const ttGroup = ensureCenterGroup();
          const vInfo = db
            .prepare(
              `INSERT INTO vehicles (group_id, teacher_id, license_plate, normalized_plate, vehicle_class, max_quota)
               VALUES (?, NULL, ?, ?, 'B2', 999)`
            )
            .run(ttGroup.id, 'THUÊ XE TT (Chờ cập nhật)', normPlaceholderPlate);
          found = db
            .prepare(
              `SELECT v.*, COALESCE(v.group_id, t.group_id) AS effective_group_id,
                      tg.name AS vehicle_group_name, t.full_name AS owner_teacher_name
               FROM vehicles v
               LEFT JOIN teachers t ON t.id = v.teacher_id
               LEFT JOIN teacher_groups tg ON tg.id = COALESCE(v.group_id, t.group_id)
               WHERE v.id = ?`
            )
            .get(vInfo.lastInsertRowid);
        }
        return found;
      };

      for (let i = 0; i < rows.length; i++) {
        const getVal = createRowAccessor(rows[i]);
        const rawDate = getVal('opening_date', 'Ngày khai giảng', 'Ngày');
        const openingDate = normalizeDateStr(rawDate);
        const courseName = String(
          getVal('course_name', 'Tên khóa khai giảng', 'Tên khóa', 'Khóa khai giảng', 'Khóa') ?? ''
        ).trim();
        const groupName = String(
          getVal(
            'group_name',
            'allocating_group_name',
            'Nhóm giáo viên',
            'Nhóm lên khóa',
            'Nhóm GV',
            'Tên nhóm',
            'Nhóm'
          ) ?? ''
        ).trim();
        const plate = String(
          getVal('license_plate', 'Biển số xe', 'Biển số', 'Xe') ?? ''
        ).trim();
        const teacherName = String(
          getVal('teacher_name', 'Tên giáo viên', 'Họ tên giáo viên', 'Giáo viên') ?? ''
        ).trim();
        const studentCount = Number(
          getVal('student_count', 'Số học viên lên', 'Số học viên', 'Số HV') ?? 0
        );
        const rawClosingDate = getVal('closing_date', 'Ngày bế giảng');
        const rowClosingDate = normalizeDateStr(rawClosingDate);
        const notes = String(getVal('notes', 'Ghi chú') ?? '').trim();

        if (!openingDate && !courseName && !plate && !teacherName) continue;
        if (!studentCount || studentCount < 1) {
          errors.push(`Dòng ${i + 1}: Số học viên không hợp lệ`);
          continue;
        }

        // 1. Tìm khóa khai giảng ưu tiên khớp cả Tên khóa + Ngày khai giảng (tránh lấy nhầm khi có nhiều khóa cùng ngày)
        let course = null;
        const normCourseName = normalizeLoose(courseName);

        if (courseName && openingDate) {
          course =
            allCoursesList.find(
              (c) =>
                c.opening_date === openingDate &&
                (c.course_name.trim().toLowerCase() === courseName.toLowerCase() ||
                  normalizeLoose(c.course_name) === normCourseName)
            ) || null;
        }
        if (!course && courseName) {
          course =
            allCoursesList.find(
              (c) =>
                c.course_name.trim().toLowerCase() === courseName.toLowerCase() ||
                normalizeLoose(c.course_name) === normCourseName
            ) || null;
        }
        // Chỉ fallback tìm theo ngày khi file KHÔNG ghi Tên khóa khai giảng (tránh đổ nhầm sang khóa khác cùng ngày)
        if (!course && !courseName && openingDate) {
          course = allCoursesList.find((c) => c.opening_date === openingDate) || null;
        }
        if (!course && openingDate) {
          const cInfo = db
            .prepare(
              'INSERT INTO opening_courses (course_name, opening_date, closing_date) VALUES (?, ?, ?)'
            )
            .run(courseName || `Khóa ngày ${openingDate}`, openingDate, rowClosingDate || '');
          course = db
            .prepare('SELECT * FROM opening_courses WHERE id = ?')
            .get(cInfo.lastInsertRowid);
          allCoursesList.push(course);
        }

        if (!course) {
          errors.push(`Dòng ${i + 1}: Không xác định được Khóa / Ngày khai giảng`);
          continue;
        }

        // 2. Xác định Nhóm giáo viên đứng tên lên khóa (cột "Nhóm giáo viên") trước để ưu tiên khi trùng tên GV
        let allocatingGroup = null;
        if (groupName) {
          const normGrp = normalizeLoose(groupName);
          allocatingGroup =
            allGroupsList.find(
              (g) =>
                g.name.trim().toLowerCase() === groupName.toLowerCase() ||
                normalizeLoose(g.name) === normGrp
            ) || null;

          if (!allocatingGroup) {
            errors.push(`Dòng ${i + 1}: Không tìm thấy Nhóm giáo viên "${groupName}"`);
            continue;
          }
        }

        // 3. Tìm ĐỘC LẬP Xe (theo Biển số xe) và Giáo viên (theo Tên GV, chuẩn Unicode tiếng Việt)
        let chosenVehicle = null;
        if (plate) {
          const normP = normalizePlate(plate);
          chosenVehicle = db
            .prepare(
              `SELECT v.*, COALESCE(v.group_id, t.group_id) AS effective_group_id,
                      tg.name AS vehicle_group_name, t.full_name AS owner_teacher_name
               FROM vehicles v
               LEFT JOIN teachers t ON t.id = v.teacher_id
               LEFT JOIN teacher_groups tg ON tg.id = COALESCE(v.group_id, t.group_id)
               WHERE v.normalized_plate = ?`
            )
            .get(normP);
        }

        let teacherRow = null;
        if (teacherName) {
          const normTeacherVN = normalizeVietnameseName(teacherName);
          let candidates = allTeachersList.filter(
            (t) => normalizeVietnameseName(t.full_name) === normTeacherVN
          );
          if (candidates.length === 0) {
            const looseTeacher = normalizeLoose(teacherName);
            candidates = allTeachersList.filter(
              (t) => normalizeLoose(t.full_name) === looseTeacher
            );
          }
          if (candidates.length === 1) {
            teacherRow = candidates[0];
          } else if (candidates.length > 1) {
            teacherRow =
              (chosenVehicle &&
                candidates.find((t) => Number(t.id) === Number(chosenVehicle.teacher_id))) ||
              (allocatingGroup &&
                candidates.find((t) => Number(t.group_id) === Number(allocatingGroup.id))) ||
              candidates[0];
          }
        }

        // Fallback CHỈ KHI để trống Tên GV -> lấy GV chủ xe
        if (!teacherRow && !teacherName && chosenVehicle && chosenVehicle.teacher_id) {
          teacherRow =
            allTeachersList.find((t) => Number(t.id) === Number(chosenVehicle.teacher_id)) || null;
        }

        // Fallback CHỈ KHI để trống Biển số xe -> lấy xe mặc định của GV
        if (!chosenVehicle && !plate && teacherRow && teacherRow.default_vehicle_id) {
          chosenVehicle = db
            .prepare(
              `SELECT v.*, COALESCE(v.group_id, t.group_id) AS effective_group_id,
                      tg.name AS vehicle_group_name, t.full_name AS owner_teacher_name
               FROM vehicles v
               LEFT JOIN teachers t ON t.id = v.teacher_id
               LEFT JOIN teacher_groups tg ON tg.id = COALESCE(v.group_id, t.group_id)
               WHERE v.id = ?`
            )
            .get(teacherRow.default_vehicle_id);
        }

        // Hỗ trợ trường hợp ghi tạm "thuê xe TT" / "Thuê gv TT" để lưu vào khóa & nhắc cập nhật sau
        const isPendingVehicle = !chosenVehicle && plate && isPlaceholderRentVehicle(plate);
        const isPendingTeacher = !teacherRow && teacherName && isPlaceholderRentTeacher(teacherName);

        if (isPendingTeacher) {
          teacherRow = ensurePlaceholderTeacher();
        }
        if (isPendingVehicle) {
          chosenVehicle = ensurePlaceholderVehicle();
        }

        if (!teacherRow) {
          errors.push(`Dòng ${i + 1}: Không tìm thấy Giáo viên "${teacherName || plate}"`);
          continue;
        }
        if (!chosenVehicle) {
          errors.push(`Dòng ${i + 1}: Không tìm thấy Biển số xe "${plate || teacherName}"`);
          continue;
        }

        const finalAllocatingGroupId = allocatingGroup
          ? Number(allocatingGroup.id)
          : Number(teacherRow.group_id);
        const allocatingGroupHasHKD = allocatingGroup
          ? Boolean(allocatingGroup.has_business_household)
          : Boolean(teacherRow.group_has_hkd);

        // 4. Tự động phát hiện Mượn Giáo Viên / Mượn Xe liên nhóm hoặc Chờ cập nhật (Thuê Xe TT / Thuê GV TT)
        const borrowReasons = [];
        if (isPendingTeacher && isPendingVehicle) {
          borrowReasons.push('⏳ Chờ cập nhật (Thuê Xe TT • Thuê GV TT)');
          pendingUpdateCount += 1;
        } else {
          if (isPendingTeacher) {
            borrowReasons.push(`⏳ Chờ cập nhật GV (${teacherName})`);
            pendingUpdateCount += 1;
          } else if (Number(teacherRow.group_id) !== Number(finalAllocatingGroupId)) {
            borrowReasons.push(
              `Mượn tên GV ${teacherRow.full_name} (thuộc ${teacherRow.group_name})`
            );
          }
          if (isPendingVehicle) {
            borrowReasons.push(`⏳ Chờ cập nhật Xe (${plate})`);
            if (!isPendingTeacher) pendingUpdateCount += 1;
          } else if (
            chosenVehicle.effective_group_id &&
            Number(chosenVehicle.effective_group_id) !== Number(finalAllocatingGroupId)
          ) {
            borrowReasons.push(
              `Mượn Xe ${chosenVehicle.license_plate} (thuộc ${
                chosenVehicle.vehicle_group_name || 'nhóm khác'
              })`
            );
          } else if (
            chosenVehicle.teacher_id &&
            Number(chosenVehicle.teacher_id) !== Number(teacherRow.id)
          ) {
            borrowReasons.push(
              `Ghép Xe ${chosenVehicle.license_plate} (của GV ${chosenVehicle.owner_teacher_name})`
            );
          }
        }

        const isBorrowed = borrowReasons.length > 0 ? 1 : 0;
        const borrowNote = borrowReasons.join(' • ');
        if (isBorrowed) borrowedCount += 1;

        const effectiveClosing = rowClosingDate || course.closing_date || '';

        // 5. Tìm bản ghi trùng khớp theo CẢ (Khóa + Nhóm lên khóa + Giáo viên + Xe)
        // để cho phép nhiều nhóm cùng mượn ghép 1 GV & 1 Xe trong cùng một khóa (VD: TT 3 HV + MTQDL 2 HV = 5 HV) mà KHÔNG ghi đè lên nhau!
        const existingAlloc = db
          .prepare(
            `SELECT * FROM course_allocations
             WHERE course_id = ?
               AND teacher_id = ?
               AND vehicle_id = ?
               AND (allocating_group_id = ? OR (allocating_group_id IS NULL AND ? = ?))`
          )
          .get(
            course.id,
            teacherRow.id,
            chosenVehicle.id,
            finalAllocatingGroupId,
            finalAllocatingGroupId,
            Number(teacherRow.group_id)
          );

        // 5.1. Kiểm tra tổng số HV của Giáo viên và của Xe trong cùng khóa/ngày:
        // - Hạng C: định mức chuẩn 8 HV, quay đầu ngay sau ngày bế giảng khóa (không cần 6 tuần / 11 tuần)
        // - Hạng B1/B2/C1: chuẩn <= 5 HV (quay đầu 6 tuần = 42 ngày); ngoại lệ 6..8 HV (quay đầu 11 tuần = 77 ngày)
        // - Bỏ qua giới hạn cho bản ghi tạm "Thuê GV TT / Thuê Xe TT"
        const isClassC = normalizeVehicleClass(chosenVehicle.vehicle_class) === 'C';
        const maxQuota = isClassC
          ? Math.max(Number(chosenVehicle.max_quota) || 8, 8)
          : Number(chosenVehicle.max_quota) || 5;
        const EXTENDED_MAX_QUOTA = 8;
        const excludeId = existingAlloc ? Number(existingAlloc.id) : null;
        let combinedTeacherTotal = studentCount;
        let combinedVehicleTotal = studentCount;

        if (!isPendingTeacher) {
          const teacherSameCourseUsed = Number(
            db
              .prepare(
                `SELECT COALESCE(SUM(ca.student_count), 0) AS total
                 FROM course_allocations ca
                 JOIN opening_courses oc ON oc.id = ca.course_id
                 WHERE ca.teacher_id = ?
                   AND (ca.course_id = ? OR oc.opening_date = ?)
                   AND (? IS NULL OR ca.id != ?)`
              )
              .get(teacherRow.id, course.id, course.opening_date, excludeId, excludeId).total
          );
          combinedTeacherTotal = teacherSameCourseUsed + studentCount;
          const allowedMax = Math.max(maxQuota, EXTENDED_MAX_QUOTA);
          if (combinedTeacherTotal > allowedMax) {
            errors.push(
              `Dòng ${i + 1}: Giáo viên "${teacherRow.full_name}" đã lên ${teacherSameCourseUsed}/${maxQuota} HV trong khóa/ngày ${formatDateVN(course.opening_date)}, thêm ${studentCount} HV sẽ vượt giới hạn tối đa ${allowedMax} HV`
            );
            continue;
          }
        }

        if (!isPendingVehicle) {
          const vehicleSameCourseUsed = Number(
            db
              .prepare(
                `SELECT COALESCE(SUM(ca.student_count), 0) AS total
                 FROM course_allocations ca
                 JOIN opening_courses oc ON oc.id = ca.course_id
                 WHERE ca.vehicle_id = ?
                   AND (ca.course_id = ? OR oc.opening_date = ?)
                   AND (? IS NULL OR ca.id != ?)`
              )
              .get(chosenVehicle.id, course.id, course.opening_date, excludeId, excludeId).total
          );
          combinedVehicleTotal = vehicleSameCourseUsed + studentCount;
          const allowedMax = Math.max(maxQuota, EXTENDED_MAX_QUOTA);
          if (combinedVehicleTotal > allowedMax) {
            errors.push(
              `Dòng ${i + 1}: Xe "${chosenVehicle.license_plate}" đã lên ${vehicleSameCourseUsed}/${maxQuota} HV trong khóa/ngày ${formatDateVN(course.opening_date)}, thêm ${studentCount} HV sẽ vượt giới hạn tối đa ${allowedMax} HV`
            );
            continue;
          }
        }

        const isExtended11W =
          !isClassC &&
          !isPendingTeacher &&
          !isPendingVehicle &&
          Math.max(combinedTeacherTotal, combinedVehicleTotal) > maxQuota;
        const computedTurnaroundDate = isClassC
          ? effectiveClosing || addDays(course.opening_date, 42)
          : addDays(course.opening_date, isExtended11W ? 77 : 42);
        if (isExtended11W) extended11WCount += 1;

        // 5.2. Kiểm tra định mức lưu lượng 1.000 (TT Chính) / 250 (TT Thuê)
        const capCheck = validateCenterCapacity({
          db,
          trainingCenter: course.training_center || 'MAIN',
          openingDate: course.opening_date,
          closingDate: effectiveClosing,
          requestedStudents: studentCount,
          excludeAllocationId: excludeId,
        });
        if (!capCheck.valid) {
          errors.push(`Dòng ${i + 1}: ${capCheck.error}`);
          continue;
        }

        const hasHKDWarning =
          !teacherRow.has_business_household || !allocatingGroupHasHKD ? 1 : 0;

        if (existingAlloc) {
          db.prepare(
            `UPDATE course_allocations
             SET allocating_group_id = ?, student_count = ?, closing_date = ?,
                 turnaround_date = ?, had_business_household_warning = ?, is_borrowed = ?, borrow_note = ?, notes = ?
             WHERE id = ?`
          ).run(
            finalAllocatingGroupId,
            studentCount,
            effectiveClosing,
            computedTurnaroundDate,
            hasHKDWarning,
            isBorrowed,
            borrowNote,
            notes || existingAlloc.notes,
            existingAlloc.id
          );
          updated += 1;
        } else {
          db.prepare(
            `INSERT INTO course_allocations (
               course_id, allocating_group_id, teacher_id, vehicle_id, student_count,
               closing_date, next_eligible_date, turnaround_date, had_business_household_warning,
               is_borrowed, borrow_note, notes
             ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
          ).run(
            course.id,
            finalAllocatingGroupId,
            teacherRow.id,
            chosenVehicle.id,
            studentCount,
            effectiveClosing,
            addDays(course.opening_date, 21),
            computedTurnaroundDate,
            hasHKDWarning,
            isBorrowed,
            borrowNote,
            notes
          );
          created += 1;
        }

        // Nếu tổng ghép cùng khóa/ngày vượt 5 HV (VD 4 + 4 = 8 HV) -> đồng bộ turnaround_date = +11 tuần (77 ngày) cho cả các dòng trước đó cùng khóa/ngày
        if (isExtended11W) {
          const newTurnaround11W = addDays(course.opening_date, 77);
          db.prepare(
            `UPDATE course_allocations
             SET turnaround_date = ?
             WHERE course_id IN (SELECT id FROM opening_courses WHERE opening_date = ?)
               AND (teacher_id = ? OR vehicle_id = ?)`
          ).run(newTurnaround11W, course.opening_date, teacherRow.id, chosenVehicle.id);
        }
      }

      renumberCourses(db);
      renumberTableIds(db, 'course_allocations');

      return res.json({
        success: true,
        message: `[Bảng Bản Ghi Lên Khóa] Nhập thành công: Thêm mới ${created} bản ghi, Cập nhật ${updated} bản ghi${
          borrowedCount > 0 ? ` • Tự động phát hiện ${borrowedCount} lượt mượn GV/Xe` : ''
        }${
          pendingUpdateCount > 0
            ? ` • ${pendingUpdateCount} dòng "Thuê Xe/GV TT" đang chờ cập nhật sau`
            : ''
        }${
          extended11WCount > 0
            ? ` • ⚠️ ${extended11WCount} dòng lên > 5 HV (quay đầu 11 tuần — hạn chế)`
            : ''
        }.${
          errors.length ? ` (${errors.length} dòng bỏ qua: ${errors.slice(0, 5).join('; ')})` : ''
        }`,
        borrowed_count: borrowedCount,
        pending_update_count: pendingUpdateCount,
        extended_11w_count: extended11WCount,
        errors,
      });
    }

    return res.status(400).json({
      error: 'Tên bảng không hợp lệ (chỉ hỗ trợ groups, teachers, courses, allocations).',
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

function bulkImportTeachersAndGroups(req, res) {
  req.body.table = 'teachers';
  return importByTable(req, res);
}

module.exports = {
  exportAllData,
  resetSeedData,
  clearAllData,
  bulkImportTeachersAndGroups,
  importByTable,
};
