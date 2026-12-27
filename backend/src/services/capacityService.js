const dayjs = require('dayjs');
const { formatDateVN, addDays } = require('./quotaService');

const CENTER_CONFIG = {
  MAIN: {
    key: 'MAIN',
    label: 'Trung tâm chính (Sông Tiền)',
    short_label: 'TT Chính',
    max_capacity: 1000,
  },
  RENTED: {
    key: 'RENTED',
    label: 'Trung tâm thuê ngoài',
    short_label: 'TT Thuê',
    max_capacity: 250,
  },
};

const TOTAL_MAX_CAPACITY = CENTER_CONFIG.MAIN.max_capacity + CENTER_CONFIG.RENTED.max_capacity; // 1250

function normalizeTrainingCenter(raw) {
  const s = String(raw || '')
    .trim()
    .toUpperCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');

  if (
    s === 'RENTED' ||
    s === 'THUE' ||
    s === 'THUE_NGOAI' ||
    s.includes('THUE') ||
    s.includes('RENT') ||
    s.includes('250')
  ) {
    return 'RENTED';
  }
  return 'MAIN';
}

function getCenterMeta(centerKey) {
  const norm = normalizeTrainingCenter(centerKey);
  return CENTER_CONFIG[norm];
}

/**
 * Kiểm tra một bản ghi học viên có đang trong thời gian đào tạo tại ngày referenceDate không:
 * - Đã khai giảng (opening_date <= referenceDate)
 * - Chưa qua ngày bế giảng (closing_date trống HOẶC closing_date >= referenceDate)
 *   -> Khi referenceDate > closing_date, học viên đã bế giảng và được tự động giải phóng chỉ tiêu.
 */
function isRecordActiveOnDate(record, referenceDate) {
  if (!record || !record.opening_date || !referenceDate) return false;
  if (record.opening_date > referenceDate) return false;
  const effectiveClosing = record.effective_closing_date || record.closing_date || '';
  if (effectiveClosing && referenceDate > effectiveClosing) {
    return false;
  }
  return true;
}

/**
 * Lấy danh sách bản ghi phân bổ kèm ngày khai giảng, ngày bế giảng hiệu lực và trung tâm đào tạo
 */
async function fetchAllocationCapacityRows(db) {
  return db
    .prepare(
      `SELECT ca.id AS allocation_id,
              ca.course_id,
              ca.student_count,
              oc.course_name,
              oc.opening_date,
              COALESCE(NULLIF(ca.closing_date, ''), oc.closing_date, '') AS effective_closing_date,
              COALESCE(NULLIF(oc.training_center, ''), 'MAIN') AS training_center
       FROM course_allocations ca
       JOIN opening_courses oc ON oc.id = ca.course_id
       ORDER BY oc.opening_date ASC, ca.id ASC`
    )
    .all();
}

/**
 * Tính lưu lượng đang đào tạo tại ngày referenceDate cho 1 trung tâm cụ thể ('MAIN' hoặc 'RENTED')
 */
function calculateCenterSnapshot(rows, centerKey, referenceDate, excludeAllocationId = null) {
  const meta = getCenterMeta(centerKey);
  const centerRows = (rows || []).filter(
    (r) =>
      normalizeTrainingCenter(r.training_center) === meta.key &&
      (excludeAllocationId == null || Number(r.allocation_id) !== Number(excludeAllocationId))
  );

  let activeStudents = 0;
  const courseMap = new Map();
  const missingClosingCourses = new Map();

  for (const r of centerRows) {
    const count = Number(r.student_count || 0);
    if (count <= 0) continue;

    const effectiveClosing = r.effective_closing_date || r.closing_date || '';
    if (!effectiveClosing && !missingClosingCourses.has(r.course_id)) {
      missingClosingCourses.set(r.course_id, {
        course_id: r.course_id,
        course_name: r.course_name,
        opening_date: r.opening_date,
        training_center: meta.key,
      });
    }

    if (!isRecordActiveOnDate(r, referenceDate)) continue;

    activeStudents += count;
    const existing = courseMap.get(r.course_id);
    if (existing) {
      existing.student_count += count;
      if (!effectiveClosing) existing.missing_closing_date = true;
    } else {
      courseMap.set(r.course_id, {
        course_id: r.course_id,
        course_name: r.course_name,
        opening_date: r.opening_date,
        closing_date: effectiveClosing,
        student_count: count,
        missing_closing_date: !effectiveClosing,
      });
    }
  }

  const activeCourses = Array.from(courseMap.values()).sort((a, b) =>
    String(a.opening_date).localeCompare(String(b.opening_date))
  );

  // Tìm đợt bế giảng gần nhất sắp giải phóng chỉ tiêu (closing_date >= referenceDate)
  const closingBuckets = new Map();
  for (const c of activeCourses) {
    if (c.closing_date && c.closing_date >= referenceDate) {
      const releaseDate = addDays(c.closing_date, 1);
      const bucket = closingBuckets.get(c.closing_date) || {
        closing_date: c.closing_date,
        release_date: releaseDate,
        releasing_students: 0,
        course_names: [],
      };
      bucket.releasing_students += c.student_count;
      bucket.course_names.push(c.course_name);
      closingBuckets.set(c.closing_date, bucket);
    }
  }

  const nextRelease =
    Array.from(closingBuckets.values()).sort((a, b) =>
      a.closing_date.localeCompare(b.closing_date)
    )[0] || null;

  const remaining = Math.max(0, meta.max_capacity - activeStudents);
  const utilizationPercent =
    meta.max_capacity > 0
      ? Math.round((activeStudents / meta.max_capacity) * 1000) / 10
      : 0;

  return {
    key: meta.key,
    label: meta.label,
    short_label: meta.short_label,
    max_capacity: meta.max_capacity,
    active_students: activeStudents,
    remaining_capacity: remaining,
    utilization_percent: utilizationPercent,
    is_over_limit: activeStudents > meta.max_capacity,
    is_near_limit: activeStudents >= meta.max_capacity * 0.9,
    active_courses_count: activeCourses.length,
    active_courses: activeCourses,
    next_release: nextRelease,
    missing_closing_courses: Array.from(missingClosingCourses.values()),
  };
}

/**
 * Xây dựng báo cáo lưu lượng tách riêng 2 trung tâm + dòng thời gian theo từng ngày khai giảng / bế giảng
 */
async function buildTrainingCapacityReport(db, referenceDateInput) {
  const referenceDate = referenceDateInput || dayjs().format('YYYY-MM-DD');
  const rows = await fetchAllocationCapacityRows(db);
  const allCourses = await db
    .prepare(
      `SELECT id, course_name, opening_date, closing_date,
              COALESCE(NULLIF(training_center, ''), 'MAIN') AS training_center
       FROM opening_courses
       ORDER BY opening_date ASC`
    )
    .all();

  const mainSnapshot = calculateCenterSnapshot(rows, 'MAIN', referenceDate);
  const rentedSnapshot = calculateCenterSnapshot(rows, 'RENTED', referenceDate);

  const combinedActive = mainSnapshot.active_students + rentedSnapshot.active_students;
  const combinedRemaining = Math.max(0, TOTAL_MAX_CAPACITY - combinedActive);
  const combinedUtilization =
    Math.round((combinedActive / TOTAL_MAX_CAPACITY) * 1000) / 10;

  // Thu thập các mốc ngày quan trọng (ngày khai giảng, ngày sau bế giảng giải phóng chỗ, và ngày xem)
  const milestoneEvents = new Map();
  const addEvent = (dateStr, text) => {
    if (!dateStr) return;
    if (!milestoneEvents.has(dateStr)) {
      milestoneEvents.set(dateStr, []);
    }
    if (text) milestoneEvents.get(dateStr).push(text);
  };

  addEvent(referenceDate, null);

  // Gom số lượng theo từng khóa để mô tả sự kiện gọn gàng
  const courseStudentTotals = new Map();
  for (const r of rows) {
    courseStudentTotals.set(
      r.course_id,
      (courseStudentTotals.get(r.course_id) || 0) + Number(r.student_count || 0)
    );
  }

  for (const c of allCourses) {
    const centerMeta = getCenterMeta(c.training_center);
    const totalHv = courseStudentTotals.get(c.id) || 0;
    if (c.opening_date) {
      addEvent(
        c.opening_date,
        `Khai giảng ${c.course_name} (${centerMeta.short_label}${totalHv > 0 ? `: +${totalHv} HV` : ''})`
      );
    }
    if (c.closing_date && totalHv > 0) {
      const releaseDate = addDays(c.closing_date, 1);
      addEvent(
        releaseDate,
        `Sau bế giảng ${c.course_name} (${centerMeta.short_label}: -${totalHv} HV)`
      );
    }
  }

  // Bổ sung mốc bế giảng riêng của từng bản ghi nếu khác khóa
  for (const r of rows) {
    if (r.effective_closing_date) {
      const releaseDate = addDays(r.effective_closing_date, 1);
      if (!milestoneEvents.has(releaseDate)) {
        const centerMeta = getCenterMeta(r.training_center);
        addEvent(
          releaseDate,
          `Giải phóng sau bế giảng ${r.course_name} (${centerMeta.short_label})`
        );
      }
    }
  }

  const sortedDates = Array.from(milestoneEvents.keys()).sort((a, b) => a.localeCompare(b));
  const timeline = sortedDates.map((d) => {
    const m = calculateCenterSnapshot(rows, 'MAIN', d);
    const r = calculateCenterSnapshot(rows, 'RENTED', d);
    return {
      date: d,
      date_vn: formatDateVN(d),
      is_reference_date: d === referenceDate,
      main_active: m.active_students,
      main_max: CENTER_CONFIG.MAIN.max_capacity,
      rented_active: r.active_students,
      rented_max: CENTER_CONFIG.RENTED.max_capacity,
      total_active: m.active_students + r.active_students,
      total_max: TOTAL_MAX_CAPACITY,
      events: milestoneEvents.get(d) || [],
    };
  });

  const missingClosingAll = [
    ...mainSnapshot.missing_closing_courses,
    ...rentedSnapshot.missing_closing_courses,
  ];

  return {
    reference_date: referenceDate,
    reference_date_vn: formatDateVN(referenceDate),
    centers: {
      MAIN: mainSnapshot,
      RENTED: rentedSnapshot,
    },
    combined: {
      max_capacity: TOTAL_MAX_CAPACITY,
      active_students: combinedActive,
      remaining_capacity: combinedRemaining,
      utilization_percent: combinedUtilization,
      is_over_limit:
        mainSnapshot.is_over_limit ||
        rentedSnapshot.is_over_limit ||
        combinedActive > TOTAL_MAX_CAPACITY,
    },
    courses_missing_closing_date: missingClosingAll,
    timeline,
  };
}

/**
 * Kiểm tra CHẶN CỨNG định mức lưu lượng 1.000 (TT Chính) / 250 (TT Thuê)
 * trên toàn bộ khoảng thời gian [openingDate, closingDate] của khóa sắp lên.
 */
async function validateCenterCapacity({
  db,
  trainingCenter,
  openingDate,
  closingDate = '',
  requestedStudents,
  excludeAllocationId = null,
  preloadedRows = null,
}) {
  const meta = getCenterMeta(trainingCenter);
  const reqCount = Number(requestedStudents || 0);
  const rows = preloadedRows || (await fetchAllocationCapacityRows(db));

  // Tập các ngày trọng yếu cần kiểm tra: ngày khai giảng của khóa này
  // + tất cả ngày khai giảng của các khóa cùng trung tâm nằm trong khoảng [openingDate, closingDate]
  const checkDates = new Set([openingDate]);
  for (const r of rows) {
    if (normalizeTrainingCenter(r.training_center) !== meta.key) continue;
    if (excludeAllocationId != null && Number(r.allocation_id) === Number(excludeAllocationId)) {
      continue;
    }
    if (r.opening_date >= openingDate && (!closingDate || r.opening_date <= closingDate)) {
      checkDates.add(r.opening_date);
    }
  }

  let peakDate = openingDate;
  let peakActiveBefore = -1;

  for (const d of Array.from(checkDates).sort((a, b) => a.localeCompare(b))) {
    const snap = calculateCenterSnapshot(rows, meta.key, d, excludeAllocationId);
    if (snap.active_students > peakActiveBefore) {
      peakActiveBefore = snap.active_students;
      peakDate = d;
    }
  }

  if (peakActiveBefore < 0) peakActiveBefore = 0;

  const projectedPeak = peakActiveBefore + reqCount;
  const remainingAtPeak = Math.max(0, meta.max_capacity - peakActiveBefore);

  if (projectedPeak > meta.max_capacity) {
    const overflow = projectedPeak - meta.max_capacity;
    const errorMessage =
      peakDate === openingDate
        ? `Vượt lưu lượng đào tạo của ${meta.label} (tối đa ${meta.max_capacity} HV theo Thông tư)! Tính đến ngày khai giảng ${formatDateVN(
            peakDate
          )}, ${meta.label} đang có ${peakActiveBefore}/${meta.max_capacity} HV đang học (chỉ còn trống ${remainingAtPeak} HV), không thể lên thêm ${reqCount} HV (vượt ${overflow} HV).`
        : `Vượt lưu lượng đào tạo của ${meta.label} (tối đa ${meta.max_capacity} HV theo Thông tư)! Nếu lên thêm ${reqCount} HV cho khóa này, đến ngày ${formatDateVN(
            peakDate
          )} (giao nhau với khóa khác chưa bế giảng) tổng học viên của ${meta.label} sẽ đạt ${projectedPeak}/${meta.max_capacity} HV (vượt ${overflow} HV).`;

    return {
      valid: false,
      error: errorMessage,
      center: meta,
      peak_date: peakDate,
      active_before: peakActiveBefore,
      projected_after: projectedPeak,
      remaining_capacity: remainingAtPeak,
    };
  }

  return {
    valid: true,
    center: meta,
    peak_date: peakDate,
    active_before: peakActiveBefore,
    projected_after: projectedPeak,
    remaining_capacity: Math.max(0, meta.max_capacity - projectedPeak),
  };
}

/**
 * Kiểm tra khi Admin sửa thông tin khóa (đổi trung tâm MAIN <-> RENTED, đổi ngày khai giảng/bế giảng)
 * để đảm bảo toàn bộ học viên đã lên của khóa đó không làm tràn định mức trung tâm đích.
 */
async function validateCourseUpdateCapacity({
  db,
  courseId,
  nextTrainingCenter,
  nextOpeningDate,
  nextClosingDate = '',
}) {
  const meta = getCenterMeta(nextTrainingCenter);
  const allRows = await fetchAllocationCapacityRows(db);

  // Tách bản ghi thuộc khóa đang sửa và bản ghi của các khóa khác
  const courseRows = allRows.filter((r) => Number(r.course_id) === Number(courseId));
  if (courseRows.length === 0) {
    return { valid: true };
  }

  const courseStudents = courseRows.reduce((s, r) => s + Number(r.student_count || 0), 0);
  const otherRows = allRows.filter((r) => Number(r.course_id) !== Number(courseId));

  const checkDates = new Set([nextOpeningDate]);
  for (const r of otherRows) {
    if (normalizeTrainingCenter(r.training_center) !== meta.key) continue;
    if (
      r.opening_date >= nextOpeningDate &&
      (!nextClosingDate || r.opening_date <= nextClosingDate)
    ) {
      checkDates.add(r.opening_date);
    }
  }

  let peakDate = nextOpeningDate;
  let peakOtherActive = 0;

  for (const d of Array.from(checkDates).sort((a, b) => a.localeCompare(b))) {
    const snap = calculateCenterSnapshot(otherRows, meta.key, d);
    if (snap.active_students > peakOtherActive) {
      peakOtherActive = snap.active_students;
      peakDate = d;
    }
  }

  const projected = peakOtherActive + courseStudents;
  if (projected > meta.max_capacity) {
    return {
      valid: false,
      error: `Không thể cập nhật khóa vì vượt lưu lượng ${meta.label} (${meta.max_capacity} HV)! Tại ngày ${formatDateVN(
        peakDate
      )}, tổng số học viên sẽ lên tới ${projected}/${meta.max_capacity} HV (vượt ${
        projected - meta.max_capacity
      } HV).`,
    };
  }

  return { valid: true };
}

module.exports = {
  CENTER_CONFIG,
  TOTAL_MAX_CAPACITY,
  normalizeTrainingCenter,
  getCenterMeta,
  isRecordActiveOnDate,
  calculateCenterSnapshot,
  buildTrainingCapacityReport,
  validateCenterCapacity,
  validateCourseUpdateCapacity,
};
