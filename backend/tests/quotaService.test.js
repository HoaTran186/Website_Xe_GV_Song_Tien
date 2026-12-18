const test = require('node:test');
const assert = require('node:assert/strict');
const {
  calculateTeacherQuotaStatus,
  validateAllocationRequest,
} = require('../src/services/quotaService');
const { evaluateGroupAttentionStatus } = require('../src/services/attentionService');

test('1 xe 1 giáo viên = 5 học viên: chưa lên khóa nào thì còn lại đủ 5 học viên', () => {
  const teacher = {
    id: 1,
    full_name: 'Nguyễn Văn An',
    group_name: 'Nhóm 1',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  const status = calculateTeacherQuotaStatus(teacher, [], '2026-11-16');
  assert.equal(status.max_quota, 5);
  assert.equal(status.used_quota, 0);
  assert.equal(status.remaining_quota, 5);
  assert.equal(status.can_enroll_on_reference_date, true);
  assert.equal(status.business_household_warning, false);
});

test('Nếu khóa trước đã lên 3 học viên thì còn lại 2 học viên, chưa đủ 3 tuần thì phải chờ, đủ 3 tuần thì được lên thêm 2 học viên nữa', () => {
  const teacher = {
    id: 1,
    full_name: 'Nguyễn Văn An',
    group_name: 'Nhóm 1',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  const allocations = [
    {
      course_id: 1,
      opening_date: '2026-10-01',
      student_count: 3,
      next_eligible_date: '2026-10-22', // +21 ngày (3 tuần)
      turnaround_date: '2026-11-12',    // +42 ngày (6 tuần)
    },
  ];

  // 1) Ngày 2026-10-15 (chưa đủ 3 tuần): còn lại 2 HV nhưng chưa được phép lên khóa
  const statusBefore3Weeks = calculateTeacherQuotaStatus(teacher, allocations, '2026-10-15');
  assert.equal(statusBefore3Weeks.used_quota, 3);
  assert.equal(statusBefore3Weeks.remaining_quota, 2);
  assert.equal(statusBefore3Weeks.can_enroll_on_reference_date, false);
  assert.equal(statusBefore3Weeks.status_code, 'COOLDOWN_WAIT_3_WEEKS');

  const invalidAttempt = validateAllocationRequest({
    teacher,
    allocations,
    courseOpeningDate: '2026-10-15',
    requestedStudents: 2,
  });
  assert.equal(invalidAttempt.valid, false);

  // 2) Ngày 2026-10-22 (đã đủ 3 tuần): được phép lên thêm tối đa 2 HV còn lại
  const statusAfter3Weeks = calculateTeacherQuotaStatus(teacher, allocations, '2026-10-22');
  assert.equal(statusAfter3Weeks.used_quota, 3);
  assert.equal(statusAfter3Weeks.remaining_quota, 2);
  assert.equal(statusAfter3Weeks.can_enroll_on_reference_date, true);
  assert.equal(statusAfter3Weeks.status_code, 'READY_REMAINING_AFTER_3_WEEKS');

  // Thử lên 3 HV (vượt quá 2 HV còn lại) -> bị từ chối
  const exceedAttempt = validateAllocationRequest({
    teacher,
    allocations,
    courseOpeningDate: '2026-10-22',
    requestedStudents: 3,
  });
  assert.equal(exceedAttempt.valid, false);

  // Lên đúng 2 HV còn lại -> hợp lệ!
  const validAttempt = validateAllocationRequest({
    teacher,
    allocations,
    courseOpeningDate: '2026-10-22',
    requestedStudents: 2,
  });
  assert.equal(validAttempt.valid, true);

  // 3) Ngày 2026-11-12 (đủ 6 tuần = 42 ngày): quay đầu lại đủ 5 học viên!
  const statusAfter6Weeks = calculateTeacherQuotaStatus(teacher, allocations, '2026-11-12');
  assert.equal(statusAfter6Weeks.used_quota, 0);
  assert.equal(statusAfter6Weeks.remaining_quota, 5);
  assert.equal(statusAfter6Weeks.can_enroll_on_reference_date, true);
});

test('Cảnh báo khi Giáo viên hoặc Nhóm giáo viên chưa có Hộ Kinh Doanh', () => {
  const teacherNoHKD = {
    id: 2,
    full_name: 'Phạm Văn Hùng',
    group_name: 'Nhóm 2',
    max_quota: 5,
    has_business_household: 0,
    group_has_business_household: 1,
  };

  const status = calculateTeacherQuotaStatus(teacherNoHKD, [], '2026-11-16');
  assert.equal(status.business_household_warning, true);
  assert.match(status.business_household_warning_message, /chưa có Hộ Kinh Doanh/);
});

test('Nhóm giáo viên bỏ qua 3 khóa khai giảng (3 ngày khai giảng) liên tiếp sẽ vào Danh sách cần chú ý', () => {
  const group = { id: 3, name: 'Nhóm Thầy Phong', has_business_household: 1 };
  const courses = [
    { id: 1, course_name: 'K01', opening_date: '2026-09-20' },
    { id: 2, course_name: 'K02', opening_date: '2026-10-18' },
    { id: 3, course_name: 'K03', opening_date: '2026-11-05' },
    { id: 4, course_name: 'K04', opening_date: '2026-11-16' },
  ];
  // Chỉ tham gia K01, bỏ qua K02, K03, K04 (3 khóa liên tiếp)
  const groupAllocations = [{ course_id: 1, student_count: 5 }];

  const attention = evaluateGroupAttentionStatus(group, courses, groupAllocations);
  assert.equal(attention.consecutive_missed_courses, 3);
  assert.equal(attention.needs_attention, true);
  assert.deepEqual(attention.missed_course_dates, ['2026-10-18', '2026-11-05', '2026-11-16']);
});

test('Nếu giáo viên hoặc xe đã lên khóa (5 HV) mà chưa đủ 6 tuần (cả trước và sau ngày khai giảng) thì không thể lên khóa', () => {
  const teacher = {
    id: 1,
    full_name: 'Nguyễn Duy Hiếu',
    group_name: 'Nhóm 2',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  const allocations = [
    {
      course_id: 3,
      opening_date: '2026-09-07',
      student_count: 5,
      next_eligible_date: '2026-09-28',
      turnaround_date: '2026-10-19',
    },
  ];

  // Thử lên khóa ngày 20/08/2026 (cách 07/09/2026 chỉ 18 ngày < 6 tuần) -> PHẢI BỊ CHẶN!
  const beforeAttempt = validateAllocationRequest({
    teacher,
    allocations,
    courseOpeningDate: '2026-08-20',
    requestedStudents: 1,
  });
  assert.equal(beforeAttempt.valid, false);
  assert.match(beforeAttempt.error, /chưa đủ 6 tuần/);

  // Thử lên khóa ngày 01/10/2026 (cách 07/09/2026 chỉ 24 ngày < 6 tuần) -> PHẢI BỊ CHẶN!
  const afterAttempt = validateAllocationRequest({
    teacher,
    allocations,
    courseOpeningDate: '2026-10-01',
    requestedStudents: 1,
  });
  assert.equal(afterAttempt.valid, false);
  assert.match(afterAttempt.error, /chưa đủ 6 tuần/);
});

test('Cùng 1 khóa/ngày khai giảng cho phép nhóm khác mượn ghép GV & Xe miễn tổng không vượt quá 5 HV (VD: TT 3 HV + Duy Lam 2 HV = 5 HV)', () => {
  const teacher = {
    id: 4,
    full_name: 'Lê Tuấn Anh',
    group_name: 'TT',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  // Nhóm TT đã lên 3 HV vào ngày 12/10/2026 (C1K26046)
  const allocAfterTT = [
    {
      course_id: 21,
      opening_date: '2026-10-12',
      student_count: 3,
      next_eligible_date: '2026-11-02',
      turnaround_date: '2026-11-23',
    },
  ];

  // 1) Nhóm MTQDL. QUÁCH DUY LAM mượn GV & Xe lên thêm 2 HV trong CÙNG khóa/ngày 12/10/2026 -> HỢP LỆ (3 + 2 = 5)
  const statusSameDate = calculateTeacherQuotaStatus(teacher, allocAfterTT, '2026-10-12');
  assert.equal(statusSameDate.can_enroll_on_reference_date, true);
  assert.equal(statusSameDate.status_code, 'READY_SAME_COURSE_SHARE');
  assert.equal(statusSameDate.remaining_quota, 2);

  const shareValid = validateAllocationRequest({
    teacher,
    allocations: allocAfterTT,
    courseOpeningDate: '2026-10-12',
    requestedStudents: 2,
  });
  assert.equal(shareValid.valid, true);

  // 2) Nếu nhóm khác ghép thêm 3 HV trong cùng khóa (3 + 3 = 6 HV, > 5 và <= 8) -> được phép nhưng gắn cờ quay đầu 11 tuần (77 ngày); còn vượt > 8 HV (3 + 6 = 9) sẽ bị chặn cứng!
  const shareExtended = validateAllocationRequest({
    teacher,
    allocations: allocAfterTT,
    courseOpeningDate: '2026-10-12',
    requestedStudents: 3,
  });
  assert.equal(shareExtended.valid, true);
  assert.equal(shareExtended.is_extended_11w, true);
  assert.equal(shareExtended.turnaround_date, '2026-12-28');

  const shareExceed = validateAllocationRequest({
    teacher,
    allocations: allocAfterTT,
    courseOpeningDate: '2026-10-12',
    requestedStudents: 6,
  });
  assert.equal(shareExceed.valid, false);
  assert.match(shareExceed.error, /Vượt quá giới hạn tối đa 8 HV/);

  // 3) Sau khi đã lên đủ 5 HV (3 + 2 = 5) trên 12/10/2026 -> khóa cứng cả cùng ngày lẫn mốc +3 tuần, chỉ mở lại sau +6 tuần (23/11/2026)
  const allocFullSameCourse = [
    ...allocAfterTT,
    {
      course_id: 21,
      opening_date: '2026-10-12',
      student_count: 2,
      next_eligible_date: '2026-11-02',
      turnaround_date: '2026-11-23',
    },
  ];
  assert.equal(
    validateAllocationRequest({
      teacher,
      allocations: allocFullSameCourse,
      courseOpeningDate: '2026-10-12',
      requestedStudents: 1,
    }).valid,
    false
  );
  assert.equal(
    validateAllocationRequest({
      teacher,
      allocations: allocFullSameCourse,
      courseOpeningDate: '2026-11-02',
      requestedStudents: 1,
    }).valid,
    false
  );
  assert.equal(
    validateAllocationRequest({
      teacher,
      allocations: allocFullSameCourse,
      courseOpeningDate: '2026-11-23',
      requestedStudents: 5,
    }).valid,
    true
  );

  // 4) Nếu cùng ngày 12/10/2026 chia 2 nhóm (2 HV + 1 HV = 3 HV) thì vẫn chỉ tính là 1 ngày khai giảng -> sau 3 tuần (02/11) vẫn được lên nốt 2 HV!
  const allocPartialShared = [
    { course_id: 21, opening_date: '2026-10-12', student_count: 2 },
    { course_id: 21, opening_date: '2026-10-12', student_count: 1 },
  ];
  assert.equal(
    validateAllocationRequest({
      teacher,
      allocations: allocPartialShared,
      courseOpeningDate: '2026-10-20',
      requestedStudents: 2,
    }).valid,
    false
  );
  assert.equal(
    validateAllocationRequest({
      teacher,
      allocations: allocPartialShared,
      courseOpeningDate: '2026-11-02',
      requestedStudents: 2,
    }).valid,
    true
  );
});

test('Ngoại lệ (hạn chế): Lên 8 HV trên 1 xe sẽ quay đầu sau 11 tuần (77 ngày), chặn 9 HV và khóa đủ 11 tuần', () => {
  const teacher = {
    id: 10,
    full_name: 'Nguyễn Chí Cường',
    group_name: 'TXCLCC. NGUYỄN CHÍ CƯỜNG',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  // 1) Lên 9 HV -> chặn cứng
  const over8 = validateAllocationRequest({
    teacher,
    allocations: [],
    courseOpeningDate: '2026-10-12',
    requestedStudents: 9,
  });
  assert.equal(over8.valid, false);

  // 2) Lên 8 HV khi đang trống -> hợp lệ nhưng gắn cờ is_extended_11w & turnaround = +77 ngày (28/12/2026)
  const req8 = validateAllocationRequest({
    teacher,
    allocations: [],
    courseOpeningDate: '2026-10-12',
    requestedStudents: 8,
  });
  assert.equal(req8.valid, true);
  assert.equal(req8.is_extended_11w, true);
  assert.equal(req8.turnaround_date, '2026-12-28');

  const alloc8 = [
    {
      course_id: 22,
      opening_date: '2026-10-12',
      student_count: 8,
      next_eligible_date: '2026-11-02',
      turnaround_date: '2026-12-28',
    },
  ];

  // Sau 6 tuần (23/11/2026) vẫn BỊ KHÓA (chưa đủ 11 tuần!)
  const at6Weeks = calculateTeacherQuotaStatus(teacher, alloc8, '2026-11-23');
  assert.equal(at6Weeks.can_enroll_on_reference_date, false);
  assert.equal(at6Weeks.status_code, 'FULL_WAIT_11_WEEKS');
  assert.equal(at6Weeks.turnaround_date, '2026-12-28');

  // Đúng ngày thứ 76 (27/12/2026) vẫn bị khóa
  assert.equal(calculateTeacherQuotaStatus(teacher, alloc8, '2026-12-27').can_enroll_on_reference_date, false);

  // Đúng 11 tuần = 77 ngày (28/12/2026) -> quay đầu đủ 5 HV!
  const at11Weeks = calculateTeacherQuotaStatus(teacher, alloc8, '2026-12-28');
  assert.equal(at11Weeks.can_enroll_on_reference_date, true);
  assert.equal(at11Weeks.remaining_quota, 5);
});

test('Xe Hạng C: định mức chuẩn tối đa 8 HV và chỉ cần khóa trước bế giảng là lên khóa mới được ngay (không cần chờ 6 tuần)', () => {
  const teacherC = {
    id: 20,
    full_name: 'Trần Văn C',
    group_name: 'Nhóm C',
    vehicle_class: 'C',
    max_quota: 5,
    has_business_household: 1,
    group_has_business_household: 1,
  };

  // 1) Sẵn sàng lên tối đa 8 HV (không bị cảnh báo 11 tuần)
  const req8 = validateAllocationRequest({
    teacher: teacherC,
    allocations: [],
    courseOpeningDate: '2026-10-01',
    courseClosingDate: '2026-10-25',
    requestedStudents: 8,
  });
  assert.equal(req8.valid, true);
  assert.equal(req8.is_extended_11w, false);
  assert.equal(req8.turnaround_date, '2026-10-25');

  const allocC = [
    {
      course_id: 30,
      opening_date: '2026-10-01',
      closing_date: '2026-10-25',
      student_count: 8,
      turnaround_date: '2026-10-25',
    },
  ];

  // 2) Trong khi khóa chưa bế giảng (20/10/2026 <= 25/10/2026) -> bị khóa
  const duringCourse = calculateTeacherQuotaStatus(teacherC, allocC, '2026-10-20');
  assert.equal(duringCourse.can_enroll_on_reference_date, false);
  assert.equal(duringCourse.status_code, 'FULL_WAIT_CLOSING');

  // 3) Ngay sau ngày bế giảng (26/10/2026, mới 25 ngày < 6 tuần!) -> ĐƯỢC LÊN KHÓA MỚI ĐỦ 8 HV NGAY!
  const afterClosing = calculateTeacherQuotaStatus(teacherC, allocC, '2026-10-26');
  assert.equal(afterClosing.can_enroll_on_reference_date, true);
  assert.equal(afterClosing.remaining_quota, 8);
});


