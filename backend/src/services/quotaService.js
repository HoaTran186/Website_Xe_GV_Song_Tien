const dayjs = require('dayjs');

/**
 * Chuyển đổi chuỗi ngày (dd/mm/yyyy hoặc yyyy-mm-dd) về chuẩn nội bộ YYYY-MM-DD
 */
function toISODate(dateStr) {
  if (!dateStr) return '';
  const s = String(dateStr).trim();
  const dmy = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmy) {
    const dd = dmy[1].padStart(2, '0');
    const mm = dmy[2].padStart(2, '0');
    return `${dmy[3]}-${mm}-${dd}`;
  }
  return s.slice(0, 10);
}

/**
 * Định dạng ngày sang chuẩn Việt Nam dd/mm/yyyy để hiển thị
 */
function formatDateVN(dateStr) {
  if (!dateStr) return '';
  const iso = toISODate(dateStr);
  const m = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    return `${m[3]}/${m[2]}/${m[1]}`;
  }
  return String(dateStr);
}

/**
 * Cộng số ngày theo định dạng chuẩn YYYY-MM-DD
 */
function addDays(dateStr, days) {
  return dayjs(toISODate(dateStr)).add(days, 'day').format('YYYY-MM-DD');
}

/**
 * Chuẩn hóa mã hạng xe (B1, B2, C1, C)
 */
function normalizeVehicleClass(rawClass) {
  const s = String(rawClass || '').trim().toUpperCase();
  if (!s) return '';
  if (s === 'B.01' || s === 'B01' || s === 'B1') return 'B1';
  if (s === 'B.02' || s === 'B02' || s === 'B2' || s === 'BK') return 'B2';
  if (s === 'C.01' || s === 'C01' || s === 'C1') return 'C1';
  if (s === 'C' || s === 'CK') return 'C';
  return s;
}

/**
 * Tự động nhận diện Hạng của Khóa khai giảng từ tên khóa:
 * - CK260... / NBCK260... (nâng hạng B->C) / NC1CK260... (nâng hạng C1->C) -> Hạng C
 * - B.01K260... / B01... / B1... -> Hạng B1
 * - BK260... / B2...             -> Hạng B2
 * - C1K260... / C.01... / C1...  -> Hạng C1
 */
function detectCourseClass(courseName) {
  if (!courseName) return '';
  const s = String(courseName).trim().toUpperCase().replace(/\s+/g, '');
  // Ưu tiên nhận diện khóa Hạng C & Nâng hạng lên C (VD: CK260..., NBCK26077, NC1CK26073)
  if (
    s.startsWith('CK') ||
    /^N(B|B1|B2|C1)CK/.test(s) ||
    s.startsWith('NBC') ||
    s.startsWith('NC1C') ||
    s.startsWith('NCK')
  ) {
    return 'C';
  }
  if (s.startsWith('B.01') || s.startsWith('B01') || s.startsWith('B1') || s.includes('B.01K') || s.includes('B1K')) {
    return 'B1';
  }
  if (s.startsWith('C1') || s.startsWith('C.01') || s.startsWith('C01') || s.includes('C1K')) {
    return 'C1';
  }
  if (s.startsWith('BK') || s.startsWith('B2') || s.startsWith('B.02') || s.includes('B2K') || s.includes('BK2')) {
    return 'B2';
  }
  return '';
}

/**
 * Tính toán trạng thái định mức học viên (1 xe 1 GV = 5 HV),
 * kiểm tra nghiêm ngặt chu kỳ 6 tuần (42 ngày) và 3 tuần (21 ngày) theo cả 2 chiều thời gian:
 * - Nếu Giáo viên / Xe đã lên khóa mà khoảng cách giữa ngày khai giảng đang xét (refDate)
 *   và đợt lên khóa đó CHƯA ĐỦ 6 TUẦN (|refDate - opening_date| < 42 ngày):
 *   + Nếu đã lên đủ định mức (5 HV) hoặc đã lên từ 2 đợt trở lên: TUYỆT ĐỐI KHÔNG THỂ LÊN KHÓA khi chưa đủ 6 tuần!
 *   + Nếu khóa trước mới lên một phần (ví dụ 3 HV, còn lại 2 HV):
 *     * Nếu khoảng cách < 3 tuần (21 ngày): KHÔNG THỂ LÊN KHÓA (phải chờ đủ 3 tuần).
 *     * Nếu khoảng cách từ đủ 3 tuần (21 ngày) đến dưới 6 tuần (41 ngày): chỉ được lên tối đa phần còn lại (2 HV).
 */
function calculateTeacherQuotaStatus(teacher, allocations, referenceDateStr) {
  const refDate = toISODate(referenceDateStr) || dayjs().format('YYYY-MM-DD');
  const refDay = dayjs(refDate);
  const isClassC = normalizeVehicleClass(teacher.vehicle_class) === 'C';
  const maxQuota = isClassC ? Math.max(Number(teacher.max_quota) || 8, 8) : Number(teacher.max_quota) || 5;

  // Tính tổng HV gộp theo từng ngày khai giảng (để trường hợp chia 2 nhóm 4 + 4 = 8 HV trong cùng khóa tự chuyển chu kỳ 11 tuần = 77 ngày)
  const dateTotals = new Map();
  for (const a of allocations || []) {
    const openIso = toISODate(a.opening_date);
    dateTotals.set(openIso, (dateTotals.get(openIso) || 0) + Number(a.student_count || 0));
  }

  // Chuẩn hóa danh sách các đợt đã lên khóa:
  // - Xe Hạng C: định mức chuẩn 8 HV, quay đầu ngay sau ngày BẾ GIẢNG khóa (không cần chờ 6 tuần)
  // - Xe Hạng B1/B2/C1: chuẩn <= 5 HV (quay đầu 6 tuần = 42 ngày); > 5..8 HV hạn chế (quay đầu 11 tuần = 77 ngày)
  const normalizedAllocs = (allocations || [])
    .map((a) => {
      const openIso = toISODate(a.opening_date);
      const closeIso = toISODate(a.closing_date || a.effective_closing_date || '');
      const count = Number(a.student_count || 0);
      const totalOnOpenDate = dateTotals.get(openIso) || count;
      const rawTurnaround = toISODate(a.turnaround_date);
      const rawCycleDays =
        rawTurnaround && openIso ? dayjs(rawTurnaround).diff(dayjs(openIso), 'day') : 0;
      const isExtended11W = !isClassC && (totalOnOpenDate > maxQuota || rawCycleDays >= 77);
      const cycleDays = isExtended11W ? 77 : 42;
      const diffDays = refDay.diff(dayjs(openIso), 'day'); // > 0 nếu khóa ở quá khứ, < 0 nếu khóa ở tương lai
      const effectiveTurnaround = isClassC
        ? closeIso || rawTurnaround || addDays(openIso, 42)
        : rawTurnaround || addDays(openIso, cycleDays);
      return {
        ...a,
        opening_date: openIso,
        closing_date: closeIso,
        cycle_days: cycleDays,
        is_extended_11w: isExtended11W,
        next_eligible_date: toISODate(a.next_eligible_date) || addDays(openIso, 21),
        turnaround_date: effectiveTurnaround,
        diff_days: diffDays,
        abs_diff_days: Math.abs(diffDays),
      };
    })
    .sort((a, b) => a.opening_date.localeCompare(b.opening_date));

  // Tất cả các đợt lên khóa còn hiệu lực:
  // - Hạng C: các khóa Hạng C tính theo ngày bế giảng (openIso <= refDate <= closing_date);
  //   nếu GV từng dạy khóa hạng khác (B1/B2/C1) thì vẫn tính theo chu kỳ 6 tuần của khóa đó, không kéo dài tới ngày bế giảng!
  // - Hạng khác: nằm trong chu kỳ 6 tuần (< 42 ngày) hoặc 11 tuần (< 77 ngày)
  const activeAllocations = isClassC
    ? normalizedAllocs.filter((a) => {
        const allocCourseClass = detectCourseClass(a.course_name);
        const isAllocClassC = !allocCourseClass || allocCourseClass === 'C';
        if (isAllocClassC) {
          return a.closing_date
            ? refDate >= a.opening_date && refDate <= a.closing_date
            : a.abs_diff_days < 42;
        }
        return a.abs_diff_days < a.cycle_days;
      })
    : normalizedAllocs.filter((a) => a.abs_diff_days < a.cycle_days);
  const hasExtended11W = !isClassC && activeAllocations.some((a) => a.is_extended_11w);

  const usedQuota = activeAllocations.reduce(
    (sum, item) => sum + Number(item.student_count || 0),
    0
  );
  const remainingQuota = Math.max(0, maxQuota - usedQuota);

  const firstAllocation = activeAllocations.length > 0 ? activeAllocations[0] : null;
  const lastAllocation =
    activeAllocations.length > 0 ? activeAllocations[activeAllocations.length - 1] : null;

  // Phân tách các lượt lên khóa trong cửa sổ 6 tuần thành:
  // - sameDateAllocations: các bản ghi CÙNG NGÀY khai giảng refDate (VD: 2 nhóm chia nhau mượn ghép 1 GV & 1 Xe trong cùng khóa: 3 HV + 2 HV = 5 HV)
  // - otherDateAllocations: các đợt lên khóa ở NGÀY KHÁC trong vòng 6 tuần
  const sameDateAllocations = activeAllocations.filter((a) => a.opening_date === refDate);
  const otherDateAllocations = activeAllocations.filter((a) => a.opening_date !== refDate);
  const distinctOtherDates = [...new Set(otherDateAllocations.map((a) => a.opening_date))];

  // Tìm đợt lên khóa ở ngày gần refDate nhất (ưu tiên xét ngày khác cho quy tắc 3 tuần / 6 tuần)
  const closestAllocation =
    activeAllocations.length > 0
      ? [...activeAllocations].sort((a, b) => a.abs_diff_days - b.abs_diff_days)[0]
      : null;
  const closestOtherAllocation =
    otherDateAllocations.length > 0
      ? [...otherDateAllocations].sort((a, b) => a.abs_diff_days - b.abs_diff_days)[0]
      : null;

  const lastOpeningDate = lastAllocation ? lastAllocation.opening_date : null;
  // Mốc +3 tuần chỉ áp dụng khi số học viên đã lên NHỎ HƠN định mức (còn lại remainingQuota > 0 để lên tiếp cho đủ 5 HV).
  // Nếu đã lên đủ 5 học viên (remainingQuota === 0) thì không có mốc +3 tuần mà bắt buộc quay đầu là 6 tuần (+42 ngày).
  const nextEligibleDate =
    lastAllocation && remainingQuota > 0 ? addDays(lastAllocation.opening_date, 21) : null;
  const earliestTurnaroundDate = firstAllocation
    ? isClassC
      ? firstAllocation.turnaround_date
      : addDays(firstAllocation.opening_date, firstAllocation.cycle_days || 42)
    : null;
  const latestTurnaroundDate =
    activeAllocations.length > 0
      ? activeAllocations
          .map((a) =>
            isClassC ? a.turnaround_date : addDays(a.opening_date, a.cycle_days || 42)
          )
          .sort()
          .slice(-1)[0]
      : null;

  let canEnroll = true;
  let statusCode = 'READY_FULL';
  let statusMessage = isClassC
    ? `Xe Hạng C sẵn sàng khai giảng tối đa ${maxQuota} học viên (quay đầu ngay sau ngày bế giảng khóa).`
    : `Sẵn sàng khai giảng tối đa ${maxQuota} học viên (1 xe - 1 GV).`;

  if (activeAllocations.length > 0) {
    if (isClassC) {
      // Quy tắc riêng cho Hạng C: tối đa 8 HV, quay đầu ngay sau ngày bế giảng (không cần chờ 6 tuần)
      if (remainingQuota === 0) {
        canEnroll = false;
        statusCode = 'FULL_WAIT_CLOSING';
        statusMessage = `Xe Hạng C đã lên đủ ${usedQuota}/${maxQuota} HV cho khóa đang học. Chỉ cần khóa bế giảng (sau ngày ${formatDateVN(latestTurnaroundDate)}) là được lên khóa mới (không cần chờ 6 tuần).`;
      } else if (otherDateAllocations.length === 0 && sameDateAllocations.length > 0) {
        canEnroll = true;
        statusCode = 'READY_SAME_COURSE_SHARE';
        statusMessage = `Xe Hạng C đã lên ${usedQuota}/${maxQuota} HV trong ngày ${formatDateVN(refDate)}. Còn có thể lên thêm tối đa ${remainingQuota} HV trong cùng khóa này.`;
      } else {
        canEnroll = true;
        statusCode = 'READY_REMAINING';
        statusMessage = `Xe Hạng C đã lên ${usedQuota}/${maxQuota} HV. Còn có thể lên tiếp tối đa ${remainingQuota} HV (đủ ${maxQuota} HV sẽ chờ qua ngày bế giảng ${formatDateVN(latestTurnaroundDate)}).`;
      }
    } else if (remainingQuota === 0 || hasExtended11W || distinctOtherDates.length >= 2) {
      canEnroll = false;
      statusCode = hasExtended11W ? 'FULL_WAIT_11_WEEKS' : 'FULL_WAIT_6_WEEKS';
      const waitWeeksLabel = hasExtended11W ? '11 tuần (77 ngày)' : '6 tuần (42 ngày)';
      const waitWeeksShort = hasExtended11W ? '11 tuần' : '6 tuần';
      const conflictDates = activeAllocations
        .map((a) => `${formatDateVN(a.opening_date)} (${a.student_count} HV)`)
        .join(', ');

      if (closestAllocation && closestAllocation.diff_days < 0) {
        statusMessage = `Không thể lên khóa vì chưa đủ ${waitWeeksShort}! Đã có lịch lên khóa ngày ${conflictDates} (cách ngày ${formatDateVN(refDate)} chỉ ${closestAllocation.abs_diff_days} ngày < ${waitWeeksShort}). Phải cách nhau đủ ${waitWeeksLabel}.`;
      } else {
        statusMessage = `Không thể lên khóa vì chưa đủ ${waitWeeksShort}! Đã lên ${usedQuota}/${maxQuota} HV vào ngày ${conflictDates}. Phải chờ đủ ${waitWeeksShort} (đến ngày ${formatDateVN(latestTurnaroundDate)}) mới được quay đầu khai giảng lại.`;
      }
    } else if (otherDateAllocations.length === 0 && sameDateAllocations.length > 0) {
      // Trường hợp 2: Mới lên 1 phần (VD 3/5 HV) TRONG CHÍNH NGÀY/KHÓA refDate -> CHO PHÉP nhóm khác mượn ghép hoặc lên thêm tối đa phần còn lại (VD 2 HV) miễn tổng <= 5 HV!
      canEnroll = true;
      statusCode = 'READY_SAME_COURSE_SHARE';
      statusMessage = `Đã lên ${usedQuota}/${maxQuota} HV trong ngày ${formatDateVN(refDate)}. Vẫn có thể lên thêm hoặc cho nhóm khác mượn ghép tối đa ${remainingQuota} HV còn lại trong cùng khóa/ngày ${formatDateVN(refDate)} (miễn tổng không vượt quá ${maxQuota} HV).`;
    } else if (closestOtherAllocation) {
      // Trường hợp 3: Đã lên 1 phần ở 1 ngày khai giảng KHÁC (còn remainingQuota > 0) -> Kiểm tra đủ 3 tuần (21 ngày) chưa
      if (closestOtherAllocation.abs_diff_days < 21) {
        canEnroll = false;
        statusCode = 'COOLDOWN_WAIT_3_WEEKS';
        const allowed3WDate = addDays(closestOtherAllocation.opening_date, 21);
        statusMessage = `Chưa đủ 3 tuần & 6 tuần! Đã lên ${usedQuota}/${maxQuota} HV vào ngày ${formatDateVN(closestOtherAllocation.opening_date)} (còn lại ${remainingQuota} HV). Phải cách tối thiểu 3 tuần (từ ngày ${formatDateVN(allowed3WDate)}) mới được lên tiếp ${remainingQuota} HV còn lại, hoặc chờ đủ 6 tuần (${formatDateVN(latestTurnaroundDate)}) để quay đầu ${maxQuota} HV.`;
      } else {
        canEnroll = true;
        statusCode = 'READY_REMAINING_AFTER_3_WEEKS';
        statusMessage = `Đã qua 3 tuần kể từ khóa ${formatDateVN(closestOtherAllocation.opening_date)} (đã lên ${usedQuota}/${maxQuota} HV, chưa đủ 6 tuần nên chưa quay đầu ${maxQuota} HV). Hiện chỉ được phép lên tiếp tối đa ${remainingQuota} HV còn lại (Đủ 6 tuần quay đầu vào ${formatDateVN(earliestTurnaroundDate)}).`;
      }
    }
  }

  // Kiểm tra cảnh báo Hộ Kinh Doanh của Giáo viên và Nhóm giáo viên
  const teacherHasHKD = Boolean(teacher.has_business_household);
  const groupHasHKD = Boolean(teacher.group_has_business_household);
  const hasBusinessHouseholdWarning = !teacherHasHKD || !groupHasHKD;

  let businessHouseholdWarningMessage = '';
  if (!teacherHasHKD && !groupHasHKD) {
    businessHouseholdWarningMessage = `Cảnh báo: Giáo viên "${teacher.full_name}" và Nhóm "${teacher.group_name}" đều chưa có Hộ Kinh Doanh!`;
  } else if (!teacherHasHKD) {
    businessHouseholdWarningMessage = `Cảnh báo: Giáo viên "${teacher.full_name}" chưa có Hộ Kinh Doanh!`;
  } else if (!groupHasHKD) {
    businessHouseholdWarningMessage = `Cảnh báo: Nhóm giáo viên "${teacher.group_name}" chưa có Hộ Kinh Doanh!`;
  }

  return {
    reference_date: refDate,
    max_quota: maxQuota,
    used_quota: usedQuota,
    remaining_quota: remainingQuota,
    last_opening_date: lastOpeningDate,
    next_eligible_date: nextEligibleDate,
    turnaround_date: latestTurnaroundDate || earliestTurnaroundDate,
    latest_turnaround_date: latestTurnaroundDate,
    can_enroll_on_reference_date: canEnroll,
    status_code: statusCode,
    status_message: statusMessage,
    active_allocations: activeAllocations,
    business_household_warning: hasBusinessHouseholdWarning,
    business_household_warning_message: businessHouseholdWarningMessage,
  };
}

/**
 * Kiểm tra hợp lệ khi thực hiện đăng ký lên khóa cho một Giáo viên / Xe vào một Ngày khai giảng
 */
function validateAllocationRequest({
  teacher,
  allocations,
  courseOpeningDate,
  courseClosingDate = '',
  requestedStudents,
}) {
  const count = Number(requestedStudents);
  const EXTENDED_MAX_QUOTA = 8;
  const isClassC = normalizeVehicleClass(teacher.vehicle_class) === 'C';
  if (!Number.isInteger(count) || count < 1) {
    return {
      valid: false,
      error: 'Số lượng học viên lên khóa phải là số nguyên lớn hơn hoặc bằng 1.',
    };
  }

  const normalizedCourseDate = toISODate(courseOpeningDate);
  const normalizedClosingDate = toISODate(courseClosingDate);
  const quotaStatus = calculateTeacherQuotaStatus(teacher, allocations, normalizedCourseDate);

  if (!quotaStatus.can_enroll_on_reference_date) {
    return {
      valid: false,
      error: `[${teacher.full_name}] ${quotaStatus.status_message}`,
      quotaStatus,
    };
  }

  // Xe Hạng C: định mức chuẩn 8 HV, quay đầu ngay sau ngày bế giảng (không bị cảnh báo 11 tuần)
  if (isClassC) {
    if (count > quotaStatus.remaining_quota) {
      return {
        valid: false,
        error: `Vượt định mức Hạng C (${quotaStatus.max_quota} HV)! "${teacher.full_name}" hiện chỉ còn lại tối đa ${quotaStatus.remaining_quota} học viên.`,
        quotaStatus,
      };
    }
    return {
      valid: true,
      is_extended_11w: false,
      next_eligible_date: addDays(normalizedCourseDate, 21),
      turnaround_date: normalizedClosingDate || addDays(normalizedCourseDate, 42),
      quotaStatus,
    };
  }

  // Trường hợp ngoại lệ (hạn chế): Cho phép tổng lên > 5 HV tối đa 8 HV/xe trong cùng 1 khóa/ngày (kể cả 1 dòng 8 HV hoặc chia 2 nhóm 4+4=8 HV) -> quay đầu 11 tuần (77 ngày)
  const totalIfAdded = quotaStatus.used_quota + count;
  const hasOtherDateInCycle = (quotaStatus.active_allocations || []).some(
    (a) => a.opening_date !== normalizedCourseDate
  );

  if (totalIfAdded > quotaStatus.max_quota) {
    if (hasOtherDateInCycle) {
      return {
        valid: false,
        error: `Vượt quá số lượng còn lại trong chu kỳ 6 tuần! "${teacher.full_name}" hiện chỉ còn lại tối đa ${quotaStatus.remaining_quota} học viên được phép khai giảng (định mức ${quotaStatus.max_quota} HV, đã lên ${quotaStatus.used_quota} HV trong vòng 6 tuần).`,
        quotaStatus,
      };
    }
    if (totalIfAdded > EXTENDED_MAX_QUOTA) {
      return {
        valid: false,
        error: `Vượt quá giới hạn tối đa ${EXTENDED_MAX_QUOTA} HV/xe! "${teacher.full_name}" đã lên ${quotaStatus.used_quota} HV, thêm ${count} HV thành ${totalIfAdded} HV > ${EXTENDED_MAX_QUOTA} HV.`,
        quotaStatus,
      };
    }
    return {
      valid: true,
      is_extended_11w: true,
      next_eligible_date: addDays(normalizedCourseDate, 21),
      turnaround_date: addDays(normalizedCourseDate, 77),
      extended_warning_message: `Cảnh báo (Hạn chế): Tổng khóa này là ${totalIfAdded} HV (vượt định mức chuẩn ${quotaStatus.max_quota} HV/xe). Giáo viên "${teacher.full_name}" và xe sẽ bị khóa quay đầu sau 11 tuần (77 ngày, đến ${formatDateVN(addDays(normalizedCourseDate, 77))}) thay vì 6 tuần!`,
      quotaStatus,
    };
  }

  if (count > quotaStatus.remaining_quota) {
    return {
      valid: false,
      error: `Vượt quá số lượng còn lại trong chu kỳ 6 tuần! "${teacher.full_name}" hiện chỉ còn lại tối đa ${quotaStatus.remaining_quota} học viên được phép khai giảng (định mức ${quotaStatus.max_quota} HV, đã lên ${quotaStatus.used_quota} HV trong vòng 6 tuần).`,
      quotaStatus,
    };
  }

  return {
    valid: true,
    is_extended_11w: false,
    next_eligible_date: addDays(normalizedCourseDate, 21),
    turnaround_date: addDays(normalizedCourseDate, 42),
    quotaStatus,
  };
}

module.exports = {
  toISODate,
  formatDateVN,
  addDays,
  normalizeVehicleClass,
  detectCourseClass,
  calculateTeacherQuotaStatus,
  validateAllocationRequest,
};
