import React, { useState, useEffect, useMemo } from 'react';
import {
  Calendar,
  CalendarPlus,
  UserCheck,
  AlertTriangle,
  CheckCircle2,
  Trash2,
  ArrowLeftRight,
  Check,
  Filter,
  Users,
  GraduationCap,
  ChevronDown,
  ChevronRight,
  Search,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import SearchableSelect from './SearchableSelect';
import {
  formatDateVN,
  toISODate,
  detectCourseClass,
  normalizeVehicleClass,
  getCoursePatternLabel,
} from '../utils/dateFormat';

export default function CourseAllocationTab({
  courses,
  selectedCourseId,
  setSelectedCourseId,
  onRefreshAll,
}) {
  const [groupsWithQuota, setGroupsWithQuota] = useState([]);
  const [teachersWithQuota, setTeachersWithQuota] = useState([]);
  const [vehiclesWithQuota, setVehiclesWithQuota] = useState([]);
  const [capacityOnDate, setCapacityOnDate] = useState(null);

  // Mặc định chỉ hiển thị các Giáo viên & Xe ĐƯỢC PHÉP LÊN KHÓA vào ngày khai giảng đang chọn và ĐÚNG HẠNG KHÓA
  const [onlyShowEligibleOnDate, setOnlyShowEligibleOnDate] = useState(true);
  const [classFilterMode, setClassFilterMode] = useState('AUTO_BY_COURSE'); // 'AUTO_BY_COURSE' | 'ALL' | 'B1' | 'B2' | 'C1'
  const [eligibleGroupSearch, setEligibleGroupSearch] = useState('');
  const [expandedEligibleGroupIds, setExpandedEligibleGroupIds] = useState({});

  // Form tạo Khóa (Ngày) khai giảng mới
  const [newCourseName, setNewCourseName] = useState('');
  const [newOpeningDate, setNewOpeningDate] = useState('');
  const [newClosingDate, setNewClosingDate] = useState('');
  const [newTrainingCenter, setNewTrainingCenter] = useState('MAIN');
  const [newCourseNotes, setNewCourseNotes] = useState('');

  // Form lên khóa (hỗ trợ tích chọn riêng Mượn Giáo viên hoặc Mượn Xe ngoài nhóm đủ điều kiện)
  const [allocatingGroupId, setAllocatingGroupId] = useState('');
  const [allowBorrowTeacher, setAllowBorrowTeacher] = useState(false);
  const [allowBorrowVehicle, setAllowBorrowVehicle] = useState(false);
  const [selectedTeacherId, setSelectedTeacherId] = useState('');
  const [selectedVehicleId, setSelectedVehicleId] = useState('');
  const [studentCount, setStudentCount] = useState(5);
  const [allocationClosingDate, setAllocationClosingDate] = useState('');
  const [allocationNotes, setAllocationNotes] = useState('');

  // Cảnh báo xác nhận Hộ Kinh Doanh
  const [pendingHKDWarning, setPendingHKDWarning] = useState(null);
  const [feedback, setFeedback] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  const activeCourse =
    courses.find((c) => Number(c.id) === Number(selectedCourseId)) || courses[0] || null;
  const referenceDate = activeCourse ? activeCourse.opening_date : '';
  const detectedCourseClass = activeCourse ? detectCourseClass(activeCourse.course_name) : '';

  // Hạng xe đang được lọc (Mặc định tự động lấy theo hạng của Khóa đang chọn: B1 / B2 / C1)
  const effectiveClassFilter =
    classFilterMode === 'AUTO_BY_COURSE'
      ? detectedCourseClass
      : classFilterMode === 'ALL'
      ? ''
      : classFilterMode;

  const loadQuotaForCourseDate = async (dateStr) => {
    try {
      const [gList, tList, vList, capReport] = await Promise.all([
        api.getGroups(dateStr),
        api.getTeachers({ referenceDate: dateStr }),
        api.getVehicles(dateStr),
        api.getTrainingCapacity(dateStr || undefined),
      ]);
      setGroupsWithQuota(gList);
      setTeachersWithQuota(tList);
      setVehiclesWithQuota(vList);
      setCapacityOnDate(capReport);

      if (gList.length > 0) {
        const isClassC = detectCourseClass(activeCourse?.course_name) === 'C';
        const ttGroup = gList.find((g) => {
          const n = String(g.name || '')
            .trim()
            .toUpperCase()
            .replace(/[^A-Z0-9]/g, '');
          return n === 'TT';
        });
        if (isClassC && ttGroup) {
          setAllocatingGroupId(String(ttGroup.id));
        } else if (!allocatingGroupId) {
          const firstGroupWithTeacher =
            gList.find((g) => g.teacher_count > 0 || g.spare_vehicle_count > 0) || gList[0];
          setAllocatingGroupId(String(firstGroupWithTeacher.id));
        }
      }
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    loadQuotaForCourseDate(referenceDate);
    if (activeCourse?.closing_date) {
      setAllocationClosingDate(formatDateVN(activeCourse.closing_date));
    } else {
      setAllocationClosingDate('');
    }
  }, [referenceDate, activeCourse?.id, courses]);

  // Kiểm tra một Giáo viên hoặc Xe có khớp với Hạng khóa đang lọc (B1, B2, C1) hay không
  const matchesClassFilter = (vehicleClassStr) => {
    if (!effectiveClassFilter) return true;
    const norm = normalizeVehicleClass(vehicleClassStr);
    if (!norm) return true; // Nếu GV chưa có xe riêng thì vẫn cho phép mượn xe đúng hạng
    return norm === effectiveClassFilter;
  };

  // Lọc Giáo viên theo điều kiện ngày (GV hạng khác vẫn có thể lên khóa B1 tự động hoặc ghép/thuê xe nhóm khác đúng hạng)
  // Ưu tiên xếp GV có xe đúng hạng lên đầu danh sách
  const sortTeachersByClassMatch = (list) =>
    [...list].sort((a, b) => {
      const aMatch = a.vehicle?.vehicle_class && matchesClassFilter(a.vehicle.vehicle_class) ? 0 : 1;
      const bMatch = b.vehicle?.vehicle_class && matchesClassFilter(b.vehicle.vehicle_class) ? 0 : 1;
      return aMatch - bMatch;
    });

  const baseTeachers = sortTeachersByClassMatch(
    teachersWithQuota.filter((t) =>
      onlyShowEligibleOnDate ? Boolean(t.quota_status?.can_enroll_on_reference_date) : true
    )
  );

  // Lọc Xe theo: (1) Đúng Hạng Khóa (B1/B2/C1/C) và (2) Đủ điều kiện lên ngày đang chọn
  const baseVehicles = vehiclesWithQuota.filter((v) => {
    const classOk = matchesClassFilter(v.vehicle_class);
    const dateOk = onlyShowEligibleOnDate
      ? Boolean(v.quota_status?.can_enroll_on_reference_date)
      : true;
    return classOk && dateOk;
  });

  const sameGroupTeachers = baseTeachers.filter(
    (t) => !allocatingGroupId || Number(t.group_id) === Number(allocatingGroupId)
  );
  // Khi tích "Mượn GV", hiện các giáo viên ngoài nhóm ĐỦ ĐIỀU KIỆN lên khóa (có thể ghép xe tự động hoặc xe mượn đúng hạng)
  const otherGroupTeachers = sortTeachersByClassMatch(
    teachersWithQuota.filter(
      (t) =>
        allocatingGroupId &&
        Number(t.group_id) !== Number(allocatingGroupId) &&
        Boolean(t.quota_status?.can_enroll_on_reference_date)
    )
  );

  const selectableTeachers = allowBorrowTeacher
    ? [...sameGroupTeachers, ...otherGroupTeachers]
    : sameGroupTeachers;

  const sameGroupVehicles = baseVehicles.filter(
    (v) => !allocatingGroupId || Number(v.group_id) === Number(allocatingGroupId)
  );
  // Khi tích "Mượn Xe", chỉ hiện các xe ngoài nhóm ĐỦ ĐIỀU KIỆN lên khóa & đúng hạng
  const otherGroupVehicles = vehiclesWithQuota.filter(
    (v) =>
      allocatingGroupId &&
      Number(v.group_id) !== Number(allocatingGroupId) &&
      matchesClassFilter(v.vehicle_class) &&
      Boolean(v.quota_status?.can_enroll_on_reference_date)
  );
  const selectableVehicles = allowBorrowVehicle
    ? [...sameGroupVehicles, ...otherGroupVehicles]
    : sameGroupVehicles;

  // Khi đổi Nhóm lên khóa hoặc đổi Khóa (đổi Hạng B1/B2/C1), tự động chọn Giáo viên và Xe đúng hạng & đủ điều kiện
  useEffect(() => {
    if (selectableTeachers.length > 0) {
      const currentStillValid = selectableTeachers.some(
        (t) => Number(t.id) === Number(selectedTeacherId)
      );
      if (!currentStillValid) {
        const chosenT =
          sameGroupTeachers.find((t) => t.quota_status?.can_enroll_on_reference_date) ||
          sameGroupTeachers[0] ||
          selectableTeachers.find((t) => t.quota_status?.can_enroll_on_reference_date) ||
          selectableTeachers[0];
        setSelectedTeacherId(String(chosenT.id));
        setStudentCount(Math.max(1, chosenT.quota_status?.remaining_quota || 5));

        const groupOwnVehicle =
          sameGroupVehicles.find((v) => v.quota_status?.can_enroll_on_reference_date) ||
          sameGroupVehicles[0];
        if (
          Number(chosenT.group_id) !== Number(allocatingGroupId) &&
          groupOwnVehicle
        ) {
          setSelectedVehicleId(String(groupOwnVehicle.id));
        } else if (
          chosenT.vehicle?.id &&
          matchesClassFilter(chosenT.vehicle.vehicle_class)
        ) {
          setSelectedVehicleId(String(chosenT.vehicle.id));
        } else if (selectableVehicles[0]) {
          setSelectedVehicleId(String(selectableVehicles[0].id));
        }
      }
    } else {
      setSelectedTeacherId('');
    }
  }, [
    allocatingGroupId,
    allowBorrowTeacher,
    allowBorrowVehicle,
    onlyShowEligibleOnDate,
    effectiveClassFilter,
    teachersWithQuota,
    vehiclesWithQuota,
  ]);

  const currentTeacher = teachersWithQuota.find(
    (t) => Number(t.id) === Number(selectedTeacherId)
  );
  const currentVehicle = vehiclesWithQuota.find(
    (v) => Number(v.id) === Number(selectedVehicleId)
  );
  const currentAllocatingGroup = groupsWithQuota.find(
    (g) => Number(g.id) === Number(allocatingGroupId)
  );

  const isBorrowingTeacher =
    currentTeacher &&
    allocatingGroupId &&
    Number(currentTeacher.group_id) !== Number(allocatingGroupId);
  const isBorrowingVehicle =
    currentVehicle &&
    allocatingGroupId &&
    currentVehicle.group_id &&
    Number(currentVehicle.group_id) !== Number(allocatingGroupId);

  const canTeacherEnroll = Boolean(currentTeacher?.quota_status?.can_enroll_on_reference_date);
  const canVehicleEnroll = Boolean(currentVehicle?.quota_status?.can_enroll_on_reference_date);
  const vehicleMatchesCourseClass =
    !detectedCourseClass ||
    !currentVehicle ||
    normalizeVehicleClass(currentVehicle.vehicle_class) === detectedCourseClass;

  const canBothEnroll = canTeacherEnroll && canVehicleEnroll && vehicleMatchesCourseClass;
  const effectiveRemainingQuota = Math.min(
    Number(currentTeacher?.quota_status?.remaining_quota ?? 5),
    Number(currentVehicle?.quota_status?.remaining_quota ?? currentTeacher?.quota_status?.remaining_quota ?? 5)
  );

  // Danh sách hiển thị ở Bảng Khu vực 2 (lọc theo hạng khóa B1/B2/C1 + đủ điều kiện ngày + gom theo từng Nhóm)
  const tableTeachers = teachersWithQuota.filter((t) => {
    const classOk = matchesClassFilter(t.vehicle?.vehicle_class);
    const dateOk = onlyShowEligibleOnDate
      ? Boolean(t.quota_status?.can_enroll_on_reference_date)
      : true;
    return classOk && dateOk;
  });

  const groupedEligibleByGroup = useMemo(() => {
    const normSearch = (s) =>
      String(s || '')
        .normalize('NFC')
        .toLowerCase()
        .replace(/đ/g, 'd')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .trim();
    const q = normSearch(eligibleGroupSearch);

    const vehicleQuotaById = new Map(
      (vehiclesWithQuota || []).map((v) => [Number(v.id), v.quota_status])
    );

    const map = new Map();
    for (const t of tableTeachers) {
      if (q) {
        const hay = normSearch(`${t.group_name} ${t.full_name} ${t.vehicle?.license_plate || ''}`);
        if (!hay.includes(q)) continue;
      }
      const gKey = String(t.group_id);
      if (!map.has(gKey)) {
        map.set(gKey, {
          group_id: t.group_id,
          group_name: t.group_name || `Nhóm #${t.group_id}`,
          teachers: [],
          vehicleCount: 0,
          pairedEligibleCount: 0,
          unpairedTeacherCount: 0,
          totalRemainingQuota: 0,
        });
      }
      const bucket = map.get(gKey);
      bucket.teachers.push(t);
      if (t.vehicle) {
        bucket.vehicleCount += 1;
        const vQuota = vehicleQuotaById.get(Number(t.vehicle.id));
        const teacherCan = Boolean(t.quota_status?.can_enroll_on_reference_date);
        const vehicleCan = vQuota ? Boolean(vQuota.can_enroll_on_reference_date) : true;
        if (teacherCan && vehicleCan) {
          const tRem = Number(t.quota_status?.remaining_quota || 0);
          const vRem = vQuota ? Number(vQuota.remaining_quota || 0) : tRem;
          const pairQuota = Math.min(tRem, vRem);
          if (pairQuota > 0) {
            bucket.pairedEligibleCount += 1;
            bucket.totalRemainingQuota += pairQuota;
          }
        }
      } else if (t.quota_status?.can_enroll_on_reference_date) {
        bucket.unpairedTeacherCount += 1;
      }
    }

    return Array.from(map.values()).sort((a, b) =>
      String(a.group_name || '').localeCompare(String(b.group_name || ''), 'vi')
    );
  }, [tableTeachers, vehiclesWithQuota, eligibleGroupSearch]);

  const toggleEligibleGroup = (groupId) => {
    const key = String(groupId);
    setExpandedEligibleGroupIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAllEligibleGroups = () => {
    const next = {};
    for (const g of groupedEligibleByGroup) next[String(g.group_id)] = true;
    setExpandedEligibleGroupIds(next);
  };

  const collapseAllEligibleGroups = () => {
    setExpandedEligibleGroupIds({});
  };

  // Tìm danh sách tên các Khóa khai giảng hiện có mà một chiếc xe (theo hạng B1/B2/C1) có thể tham gia
  const getMatchingCoursesForVehicleClass = (vClass) => {
    const norm = normalizeVehicleClass(vClass);
    if (!norm) return [];
    return courses.filter((c) => {
      const cClass = detectCourseClass(c.course_name);
      return !cClass || cClass === norm;
    });
  };

  const handleQuickPickTeacherAndVehicle = (teacher, vehicleIdToUse) => {
    setAllocatingGroupId(String(teacher.group_id));
    setSelectedTeacherId(String(teacher.id));
    if (vehicleIdToUse) {
      setSelectedVehicleId(String(vehicleIdToUse));
    } else if (teacher.vehicle?.id) {
      setSelectedVehicleId(String(teacher.vehicle.id));
    }
    setStudentCount(Math.max(1, teacher.quota_status?.remaining_quota || 5));
    setPendingHKDWarning(null);
    setErrorMsg(null);
  };

  const handleCreateCourse = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    setFeedback(null);
    try {
      const created = await api.createCourse({
        course_name: newCourseName,
        opening_date: newOpeningDate,
        closing_date: newClosingDate,
        training_center: newTrainingCenter,
        notes: newCourseNotes,
      });
      setNewCourseName('');
      setNewOpeningDate('');
      setNewClosingDate('');
      setNewTrainingCenter('MAIN');
      setNewCourseNotes('');
      await onRefreshAll();
      setSelectedCourseId(created.id);
      const autoClass = detectCourseClass(created.course_name);
      const centerText =
        created.training_center === 'RENTED'
          ? 'Trung tâm thuê ngoài (250 HV)'
          : 'Trung tâm chính (1.000 HV)';
      setFeedback(
        `Đã tạo khóa khai giảng "${created.course_name}" — ${centerText} (Ngày ${formatDateVN(created.opening_date)}${
          autoClass ? ` • Tự động nhận diện Hạng ${autoClass}` : ''
        })!`
      );
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const submitAllocation = async (confirmWithoutHKD = false, confirmOverQuota = false) => {
    if (!activeCourse || !currentTeacher) return;
    setErrorMsg(null);
    setFeedback(null);

    try {
      const res = await api.createAllocation({
        course_id: activeCourse.id,
        allocating_group_id: allocatingGroupId
          ? Number(allocatingGroupId)
          : currentTeacher.group_id,
        teacher_id: currentTeacher.id,
        vehicle_id: selectedVehicleId ? Number(selectedVehicleId) : currentTeacher.vehicle?.id,
        student_count: Number(studentCount),
        closing_date: activeCourse?.closing_date ? formatDateVN(activeCourse.closing_date) : '',
        confirm_without_business_household: confirmWithoutHKD,
        confirm_over_quota: confirmOverQuota,
        notes: allocationNotes,
      });

      setPendingHKDWarning(null);
      setAllocationNotes('');
      await onRefreshAll();
      await loadQuotaForCourseDate(referenceDate);

      setFeedback(
        `Lên khóa thành công cho ${res.group_name}: Giáo viên ${res.teacher_name} — Xe ${res.license_plate} đã lên ${res.student_count} học viên trong ${res.course_name} (${formatDateVN(res.opening_date)}). ${
          res.borrow_note ? `[${res.borrow_note}] • ` : ''
        }Số lượng còn lại khai giảng: ${res.updated_quota_status.remaining_quota} HV (${
          res.updated_quota_status.remaining_quota > 0
            ? `Có thể mượn ghép thêm tối đa ${res.updated_quota_status.remaining_quota} HV trong cùng khóa này, hoặc lên khóa khác sau 3 tuần: ${formatDateVN(res.next_eligible_date)}`
            : `Đã đủ 5 HV — Quay đầu 6 tuần: ${formatDateVN(res.turnaround_date)}`
        }).`
      );
    } catch (err) {
      if (err.status === 409 && err.payload?.requires_confirmation) {
        if (err.payload.warning_type === 'EXTENDED_QUOTA_11_WEEKS') {
          if (window.confirm(err.payload.message)) {
            await submitAllocation(confirmWithoutHKD, true);
          }
        } else {
          setPendingHKDWarning(err.payload.message);
        }
      } else {
        setErrorMsg(err.message);
      }
    }
  };

  const handleDeleteAllocation = async (allocId) => {
    if (!window.confirm('Bạn muốn xóa bản ghi lên khóa này?')) return;
    try {
      await api.deleteAllocation(allocId);
      await onRefreshAll();
      await loadQuotaForCourseDate(referenceDate);
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const previewNewCourseClass = detectCourseClass(newCourseName);

  return (
    <div className="space-y-6">
      {feedback && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-950 rounded-xl text-sm font-medium flex items-start gap-2.5">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0 mt-0.5" />
          <span>{feedback}</span>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-300 text-red-900 rounded-xl text-sm font-medium flex items-start gap-2.5">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0 mt-0.5" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* THÔNG TIN TỔNG QUAN & TỔNG SỐ HỌC VIÊN CỦA KHÓA ĐANG CHỌN */}
      {activeCourse && (
        <div className="bg-white rounded-xl shadow-sm border border-blue-200 p-5 bg-gradient-to-r from-blue-50/70 via-indigo-50/40 to-white">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div>
              <div className="flex flex-wrap items-center gap-2 mb-1">
                <span className="text-[11px] font-bold uppercase tracking-wider text-blue-700 bg-blue-100 px-2.5 py-0.5 rounded-full">
                  Khóa đang chọn
                </span>
                <h2 className="text-xl font-black text-slate-900 tracking-tight">
                  {activeCourse.course_name}
                </h2>
                <span
                  className={`px-2.5 py-0.5 font-black text-xs rounded-full border ${
                    activeCourse.training_center === 'RENTED'
                      ? 'bg-purple-100 text-purple-900 border-purple-300'
                      : 'bg-blue-100 text-blue-900 border-blue-300'
                  }`}
                >
                  {activeCourse.training_center === 'RENTED'
                    ? '🏢 Trung Tâm Thuê Ngoài (250 HV)'
                    : '🏫 Trung Tâm Chính (1.000 HV)'}
                </span>
                {detectedCourseClass && (
                  <span className="px-3 py-0.5 bg-amber-400 text-slate-950 font-black text-xs rounded-full border border-slate-900 shadow-2xs">
                    Hạng {detectedCourseClass} ({getCoursePatternLabel(detectedCourseClass)})
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600 mt-1.5">
                <span>
                  📅 Khai giảng: <strong className="text-blue-900 font-bold">{formatDateVN(activeCourse.opening_date)}</strong>
                </span>
                <span>
                  🏁 Bế giảng:{' '}
                  <strong className="text-purple-900 font-bold">
                    {activeCourse.closing_date ? formatDateVN(activeCourse.closing_date) : 'Chưa cập nhật'}
                  </strong>
                </span>
                {activeCourse.notes && (
                  <span className="text-slate-500 italic">
                    Ghi chú: {activeCourse.notes}
                  </span>
                )}
              </div>
            </div>

            {/* Khối Thống kê Tổng Số Học Viên Khóa */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 sm:gap-3 w-full md:w-auto">
              <div className="col-span-2 sm:col-span-1 bg-white border-2 border-blue-600 rounded-xl px-4 sm:px-5 py-2 sm:py-2.5 text-center shadow-sm">
                <div className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-500 tracking-wider">
                  Tổng Số HV Khóa
                </div>
                <div className="text-xl sm:text-2xl font-black text-blue-700 leading-tight">
                  {activeCourse.total_students || 0}{' '}
                  <span className="text-xs font-bold text-slate-600">học viên</span>
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 text-center shadow-sm">
                <div className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-500 tracking-wider">
                  Đã Lên Khóa
                </div>
                <div className="text-base sm:text-lg font-bold text-slate-800 leading-tight">
                  {activeCourse.allocations?.length || 0}{' '}
                  <span className="text-xs font-normal text-slate-500">lượt xe</span>
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl px-3 sm:px-4 py-2 sm:py-2.5 text-center shadow-sm">
                <div className="text-[10px] sm:text-[11px] font-bold uppercase text-slate-500 tracking-wider">
                  Số Nhóm
                </div>
                <div className="text-base sm:text-lg font-bold text-slate-800 leading-tight">
                  {activeCourse.participating_groups_count || 0}{' '}
                  <span className="text-xs font-normal text-slate-500">nhóm</span>
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* Thanh đo lưu lượng đào tạo tách riêng 2 trung tâm tính đến ngày khai giảng khóa đang chọn */}
          {capacityOnDate?.centers && (
            <div className="mt-4 pt-3.5 border-t border-blue-200/60 grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {['MAIN', 'RENTED'].map((cKey) => {
                const cap = capacityOnDate.centers[cKey];
                const isThisCourseCenter =
                  (activeCourse.training_center || 'MAIN') === cKey;
                const willExceed =
                  isThisCourseCenter &&
                  cap.active_students + Number(studentCount || 0) > cap.max_capacity;

                return (
                  <div
                    key={cKey}
                    className={`p-2.5 rounded-xl border transition ${
                      willExceed
                        ? 'bg-red-50 border-red-400 ring-1 ring-red-300'
                        : isThisCourseCenter
                        ? cKey === 'RENTED'
                          ? 'bg-purple-50/90 border-purple-400 shadow-2xs'
                          : 'bg-blue-50/90 border-blue-400 shadow-2xs'
                        : 'bg-white/80 border-slate-200 opacity-85'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="font-bold text-slate-800 flex items-center gap-1.5">
                        <span
                          className={`w-2 h-2 rounded-full ${
                            cKey === 'RENTED' ? 'bg-purple-600' : 'bg-blue-600'
                          }`}
                        />
                        {cap.label}
                        {isThisCourseCenter && (
                          <span className="text-[10px] px-1.5 py-0.2 bg-amber-300 text-slate-950 font-black rounded">
                            Khóa này
                          </span>
                        )}
                      </span>
                      <span
                        className={`font-black ${
                          willExceed || cap.is_over_limit
                            ? 'text-red-700'
                            : 'text-slate-900'
                        }`}
                      >
                        {cap.active_students} / {cap.max_capacity.toLocaleString('vi-VN')} HV
                      </span>
                    </div>
                    <div className="w-full h-2 bg-white border border-slate-200 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${Math.min(100, cap.utilization_percent)}%` }}
                        className={`h-full rounded-full ${
                          willExceed || cap.is_over_limit
                            ? 'bg-red-600'
                            : cKey === 'RENTED'
                            ? 'bg-purple-600'
                            : 'bg-blue-600'
                        }`}
                      />
                    </div>
                    <div className="mt-1 flex items-center justify-between text-[11px] text-slate-600">
                      <span>Tại ngày {formatDateVN(activeCourse.opening_date)}</span>
                      <span
                        className={
                          willExceed
                            ? 'font-bold text-red-700'
                            : 'font-bold text-emerald-700'
                        }
                      >
                        {willExceed
                          ? `⛔ Vượt mức! Chỉ còn ${cap.remaining_capacity} HV`
                          : `Còn trống: ${cap.remaining_capacity} HV`}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Chi tiết học viên phân bổ theo từng nhóm giáo viên */}
          {activeCourse.allocations && activeCourse.allocations.length > 0 && (
            <div className="mt-4 pt-3.5 border-t border-blue-200/60 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold text-slate-700 flex items-center gap-1">
                <Users className="w-3.5 h-3.5 text-blue-600" /> Chi tiết học viên theo nhóm:
              </span>
              {Object.entries(
                activeCourse.allocations.reduce((acc, a) => {
                  acc[a.group_name] = (acc[a.group_name] || 0) + Number(a.student_count);
                  return acc;
                }, {})
              ).map(([grpName, stCount]) => (
                <span
                  key={grpName}
                  className="px-2.5 py-1 bg-white border border-blue-200 rounded-lg text-slate-800 font-semibold shadow-2xs flex items-center gap-1.5"
                >
                  <span>{grpName}:</span>
                  <span className="text-blue-700 font-extrabold">{stCount} HV</span>
                </span>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Khu vực 1: Chọn Khóa Khai Giảng & Tạo Ngày Khai Giảng Mới */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white rounded-xl shadow-sm border border-slate-200 p-5 sm:p-6">
          {/* Header thanh gọn */}
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4 pb-3 border-b border-slate-100">
            <div className="flex items-center gap-2">
              <UserCheck className="w-5 h-5 text-blue-700" />
              <h2 className="text-base font-bold text-slate-900">
                Đăng Ký Lên Khóa
              </h2>
              {detectedCourseClass && (
                <span className="px-2.5 py-0.5 bg-amber-100 text-amber-950 font-bold text-xs rounded-full border border-amber-300">
                  Hạng {detectedCourseClass}
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 text-xs">
              <label className="flex items-center gap-1.5 text-slate-600 font-medium cursor-pointer hover:text-slate-900 select-none">
                <input
                  type="checkbox"
                  checked={onlyShowEligibleOnDate}
                  onChange={(e) => setOnlyShowEligibleOnDate(e.target.checked)}
                  className="w-3.5 h-3.5 text-blue-600 rounded"
                />
                Chỉ hiện đủ điều kiện
              </label>

              <span className="text-slate-300">|</span>

              <label className="flex items-center gap-1.5 text-slate-700 font-semibold cursor-pointer hover:text-indigo-900 select-none">
                <input
                  type="checkbox"
                  checked={allowBorrowTeacher}
                  onChange={(e) => setAllowBorrowTeacher(e.target.checked)}
                  className="w-3.5 h-3.5 text-indigo-600 rounded"
                />
                <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-600" />
                Mượn GV
                {otherGroupTeachers.length > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-50 text-indigo-700 rounded-full border border-indigo-200">
                    {otherGroupTeachers.length}
                  </span>
                )}
              </label>

              <label className="flex items-center gap-1.5 text-slate-700 font-semibold cursor-pointer hover:text-indigo-900 select-none">
                <input
                  type="checkbox"
                  checked={allowBorrowVehicle}
                  onChange={(e) => setAllowBorrowVehicle(e.target.checked)}
                  className="w-3.5 h-3.5 text-indigo-600 rounded"
                />
                <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-600" />
                Mượn Xe
                {otherGroupVehicles.length > 0 && (
                  <span className="px-1.5 py-0.5 text-[10px] font-bold bg-indigo-50 text-indigo-700 rounded-full border border-indigo-200">
                    {otherGroupVehicles.length}
                  </span>
                )}
              </label>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              submitAllocation(false);
            }}
            className="space-y-4"
          >
            {/* Hàng 1: Khóa & Nhóm */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  1. Khóa Khai Giảng *
                </label>
                <SearchableSelect
                  value={activeCourse?.id ? String(activeCourse.id) : ''}
                  onChange={(val) => {
                    setSelectedCourseId(Number(val));
                    setClassFilterMode('AUTO_BY_COURSE');
                    setPendingHKDWarning(null);
                    setErrorMsg(null);
                  }}
                  options={courses.map((c) => {
                    const cClass = detectCourseClass(c.course_name);
                    return {
                      value: String(c.id),
                      label: `${formatDateVN(c.opening_date)} — ${c.course_name}${cClass ? ` [${cClass}]` : ''} (${c.total_students || 0} HV)`,
                      subLabel: c.training_center === 'RENTED' ? 'TT Thuê (250 HV)' : 'TT Chính (1.000 HV)',
                      searchText: `${c.course_name} ${formatDateVN(c.opening_date)} ${cClass}`,
                    };
                  })}
                  className="font-semibold bg-blue-50/50 text-blue-950"
                  placeholder="Chọn khóa khai giảng..."
                  searchPlaceholder="Gõ tên khóa hoặc ngày (VD: 26068)..."
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  2. Nhóm Lên Khóa *
                </label>
                <SearchableSelect
                  value={allocatingGroupId ? String(allocatingGroupId) : ''}
                  onChange={(val) => {
                    setAllocatingGroupId(val);
                    setPendingHKDWarning(null);
                  }}
                  options={groupsWithQuota.map((g) => ({
                    value: String(g.id),
                    label: g.name,
                    subLabel: `Được lên: ${g.available_now_quota} HV`,
                    searchText: g.name,
                  }))}
                  className="font-semibold"
                  placeholder="Chọn nhóm lên khóa..."
                  searchPlaceholder="Gõ tên nhóm (VD: kim mai, tt)..."
                />
              </div>
            </div>

            {/* Hàng 2: Giáo Viên & Xe */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>3. Giáo Viên *</span>
                  {effectiveClassFilter && (
                    <span className="text-[11px] font-normal text-slate-500">
                      Hạng {effectiveClassFilter}
                    </span>
                  )}
                </label>
                <SearchableSelect
                  value={selectedTeacherId ? String(selectedTeacherId) : ''}
                  onChange={(tId) => {
                    setSelectedTeacherId(tId);
                    setPendingHKDWarning(null);
                    const found = teachersWithQuota.find((x) => Number(x.id) === Number(tId));
                    if (found) {
                      setStudentCount(Math.max(1, found.quota_status.remaining_quota || 1));
                      const ownCarMatchesCourse =
                        found.vehicle?.id && matchesClassFilter(found.vehicle.vehicle_class);
                      const groupMatchingCar =
                        sameGroupVehicles.find((v) => !v.teacher_id && v.quota_status?.can_enroll_on_reference_date) ||
                        sameGroupVehicles.find((v) => v.quota_status?.can_enroll_on_reference_date) ||
                        sameGroupVehicles[0];

                      if (
                        Number(found.group_id) === Number(allocatingGroupId) &&
                        ownCarMatchesCourse
                      ) {
                        setSelectedVehicleId(String(found.vehicle.id));
                      } else if (groupMatchingCar) {
                        setSelectedVehicleId(String(groupMatchingCar.id));
                      } else if (otherGroupVehicles.length > 0) {
                        // Nhóm không có xe đúng hạng (VD: lên khóa B1 số tự động) -> tự bật Mượn Xe ngoài nhóm
                        setAllowBorrowVehicle(true);
                        setSelectedVehicleId(String(otherGroupVehicles[0].id));
                      } else if (found.vehicle?.id) {
                        setSelectedVehicleId(String(found.vehicle.id));
                      }
                    }
                  }}
                  options={[
                    ...sameGroupTeachers.map((t) => ({
                      value: String(t.id),
                      group: 'Giáo viên trong nhóm',
                      label: `${t.quota_status.can_enroll_on_reference_date ? '✓' : '⛔'} ${t.full_name} — [Còn: ${t.quota_status.remaining_quota} HV]`,
                      subLabel: t.vehicle ? `Xe ${t.vehicle.license_plate} • ${t.group_name}` : `Chưa có xe riêng • ${t.group_name}`,
                      searchText: `${t.full_name} ${t.group_name} ${t.vehicle?.license_plate || ''}`,
                    })),
                    ...(allowBorrowTeacher
                      ? otherGroupTeachers.map((t) => ({
                          value: String(t.id),
                          group: `Mượn GV ngoài nhóm đủ điều kiện (${otherGroupTeachers.length})`,
                          label: `✓ ${t.full_name} — [Còn: ${t.quota_status.remaining_quota} HV]`,
                          subLabel: `Mượn từ ${t.group_name}${t.vehicle ? ` • Xe ${t.vehicle.license_plate}` : ''}`,
                          searchText: `${t.full_name} ${t.group_name} ${t.vehicle?.license_plate || ''}`,
                        }))
                      : []),
                  ]}
                  placeholder={`-- Không có GV ${effectiveClassFilter ? `hạng ${effectiveClassFilter}` : ''} đủ điều kiện --`}
                  searchPlaceholder="Gõ tên GV, nhóm hoặc biển số..."
                />
              </div>

              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>4. Xe Tập Lái *</span>
                  {effectiveClassFilter && (
                    <span className="text-[11px] font-normal text-slate-500">
                      Hạng {effectiveClassFilter}
                    </span>
                  )}
                </label>
                <SearchableSelect
                  value={selectedVehicleId ? String(selectedVehicleId) : ''}
                  onChange={(val) => {
                    setSelectedVehicleId(val);
                    setPendingHKDWarning(null);
                  }}
                  options={[
                    ...sameGroupVehicles.map((v) => ({
                      value: String(v.id),
                      group: 'Xe trong nhóm',
                      label: `${v.quota_status.can_enroll_on_reference_date ? '✓' : '⛔'} ${v.license_plate} (Hạng ${v.vehicle_class}) — [Còn: ${v.quota_status.remaining_quota} HV]`,
                      subLabel: v.group_name,
                      searchText: `${v.license_plate} ${v.vehicle_class} ${v.group_name}`,
                    })),
                    ...(allowBorrowVehicle
                      ? otherGroupVehicles.map((v) => ({
                          value: String(v.id),
                          group: `Mượn Xe ngoài nhóm đủ điều kiện (${otherGroupVehicles.length})`,
                          label: `✓ ${v.license_plate} (Hạng ${v.vehicle_class}) — [Còn: ${v.quota_status.remaining_quota} HV]`,
                          subLabel: `Mượn từ ${v.group_name}`,
                          searchText: `${v.license_plate} ${v.vehicle_class} ${v.group_name}`,
                        }))
                      : []),
                  ]}
                  className="font-semibold"
                  placeholder={`-- Không có Xe ${effectiveClassFilter ? `hạng ${effectiveClassFilter}` : ''} đủ điều kiện --`}
                  searchPlaceholder="Gõ biển số (VD: 21543) hoặc nhóm..."
                />
              </div>
            </div>

            {/* Hàng 3: Số Lượng Học Viên & Ghi Chú */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  5. Số Lượng Học Viên Lên *
                </label>
                <div className="flex items-center gap-1.5 sm:gap-2">
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={studentCount}
                    onChange={(e) => setStudentCount(Math.min(8, Math.max(1, Number(e.target.value))))}
                    className="w-16 sm:w-20 px-2 sm:px-3 py-2 border border-slate-300 rounded-lg text-base font-black text-center text-blue-900 focus:outline-none focus:ring-2 focus:ring-blue-500 shrink-0"
                  />
                  {/* Nút bấm nhanh (Hạng C: 1..8 HV; Hạng khác: 1..5 HV chuẩn) */}
                  <div className="flex gap-1 flex-1 flex-wrap">
                    {(normalizeVehicleClass(currentVehicle?.vehicle_class) === 'C' || detectedCourseClass === 'C'
                      ? [1, 2, 3, 4, 5, 6, 7, 8]
                      : [1, 2, 3, 4, 5]
                    ).map((num) => (
                      <button
                        type="button"
                        key={num}
                        onClick={() => setStudentCount(num)}
                        className={`flex-1 py-1.5 sm:py-2 px-0.5 sm:px-1 text-[11px] sm:text-xs font-bold rounded-lg border transition cursor-pointer ${
                          Number(studentCount) === num
                            ? 'bg-blue-700 text-white border-blue-700 shadow-2xs'
                            : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        {num} HV
                      </button>
                    ))}
                  </div>
                </div>
                {Number(studentCount) > 5 &&
                  normalizeVehicleClass(currentVehicle?.vehicle_class) !== 'C' &&
                  detectedCourseClass !== 'C' && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  6. Ghi Chú (Tùy chọn)
                </label>
                <input
                  type="text"
                  value={allocationNotes}
                  onChange={(e) => setAllocationNotes(e.target.value)}
                  placeholder="Ghi chú thêm nếu có..."
                  className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
            </div>

            {/* Trạng thái mượn liên nhóm (chỉ hiện khi có mượn) */}
            {(isBorrowingTeacher || isBorrowingVehicle) && (
              <div className="px-3.5 py-2 bg-indigo-50 border border-indigo-200 rounded-lg text-xs text-indigo-950 flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>
                  <strong>Đang mượn liên nhóm:</strong>{' '}
                  {isBorrowingTeacher && `GV ${currentTeacher.full_name} (${currentTeacher.group_name})`}
                  {isBorrowingTeacher && isBorrowingVehicle && ' • '}
                  {isBorrowingVehicle && `Xe ${currentVehicle?.license_plate} (${currentVehicle?.group_name})`}
                </span>
              </div>
            )}

            {/* Thanh trạng thái kiểm tra điều kiện (gọn gàng, tinh tế) */}
            {currentTeacher && (
              canBothEnroll ? (
                <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl flex items-center justify-between gap-2 text-xs text-emerald-950">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>
                      <strong>Đủ điều kiện:</strong> {currentTeacher.full_name} + {currentVehicle?.license_plate || 'Chưa chọn xe'} sẵn sàng lên khóa.
                    </span>
                  </div>
                  <span className="px-2.5 py-0.5 bg-white border border-emerald-300 rounded-full font-bold text-emerald-800 text-[11px] whitespace-nowrap shadow-2xs">
                    Được lên tối đa: {effectiveRemainingQuota} HV
                  </span>
                </div>
              ) : (
                <div className="p-3.5 bg-red-50 border-2 border-red-300 rounded-xl text-xs text-red-950 space-y-1">
                  <div className="flex items-center gap-2 font-bold text-sm text-red-700">
                    <AlertTriangle className="w-4 h-4 shrink-0" />
                    <span>Không đủ điều kiện lên khóa</span>
                  </div>
                  {!vehicleMatchesCourseClass && (
                    <p className="font-semibold text-red-800">
                      • Sai hạng xe: Khóa "{activeCourse?.course_name}" là Hạng {detectedCourseClass}, nhưng xe {currentVehicle?.license_plate} là Hạng {currentVehicle?.vehicle_class}.
                    </p>
                  )}
                  {!currentTeacher.quota_status.can_enroll_on_reference_date && (
                    <p>• GV ({currentTeacher.full_name}): {currentTeacher.quota_status.status_message}</p>
                  )}
                  {currentVehicle && !currentVehicle.quota_status.can_enroll_on_reference_date && (
                    <p>• Xe ({currentVehicle.license_plate}): {currentVehicle.quota_status.status_message}</p>
                  )}
                </div>
              )
            )}

            {/* Cảnh báo chưa có Hộ Kinh Doanh nếu có */}
            {currentTeacher &&
              (currentTeacher.quota_status.business_household_warning ||
                (currentAllocatingGroup && !currentAllocatingGroup.has_business_household)) && (
                <div className="p-3 bg-amber-50 border border-amber-300 rounded-xl flex items-center gap-2 text-xs text-amber-950">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>
                    <strong>Lưu ý:</strong> {currentTeacher.quota_status.business_household_warning_message || `Nhóm "${currentAllocatingGroup?.name}" chưa có Hộ Kinh Doanh.`}
                  </span>
                </div>
              )}

            {pendingHKDWarning && (
              <div className="p-4 bg-amber-100 border-2 border-amber-500 rounded-xl space-y-3">
                <div className="flex items-start gap-2 text-amber-950">
                  <AlertTriangle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div className="text-xs">
                    <p className="font-bold text-sm">{pendingHKDWarning}</p>
                    <p className="mt-1">
                      Giáo viên hoặc Nhóm giáo viên này chưa có Hộ Kinh Doanh. Bạn có chắc chắn vẫn muốn cho phép lên khóa kèm cảnh báo này không?
                    </p>
                  </div>
                </div>
                <div className="flex flex-col sm:flex-row gap-2">
                  <button
                    type="button"
                    onClick={() => submitAllocation(true)}
                    className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold rounded-lg cursor-pointer"
                  >
                    Vẫn Xác Nhận Lên Khóa (Kèm Cảnh Báo HKD)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPendingHKDWarning(null)}
                    className="px-4 py-2 bg-white text-slate-700 border border-slate-300 text-xs font-semibold rounded-lg cursor-pointer hover:bg-slate-50"
                  >
                    Hủy Bỏ
                  </button>
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>
            )}

            {/* Nút bấm Submit rõ ràng, thân thiện */}
            <button
              type="submit"
              disabled={!canBothEnroll}
              className={`w-full py-2.5 font-bold text-sm rounded-lg shadow-sm transition ${
                canBothEnroll
                  ? 'bg-blue-700 hover:bg-blue-800 text-white cursor-pointer'
                  : 'bg-slate-200 text-slate-500 cursor-not-allowed border border-slate-300'
              }`}
            >
              {canBothEnroll
                ? `✓ Xác Nhận Lên Khóa Cho Giáo Viên Này (${studentCount} Học Viên)`
                : '⛔ Chưa Đủ Điều Kiện Lên Khóa (Xem Chi Tiết Ở Trên)'}
            </button>
          </form>
        </div>

        {/* Form Tạo Khóa (Ngày) Khai Giảng Mới */}
        <div className="lg:col-span-5 bg-white rounded-xl shadow-sm border border-slate-200 p-6">
          <h2 className="text-base font-bold text-slate-900 mb-4 flex items-center gap-2">
            <CalendarPlus className="w-5 h-5 text-emerald-700" />
            Tạo Khóa (Ngày Khai Giảng) Mới
          </h2>

          <form onSubmit={handleCreateCourse} className="space-y-3.5">
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-xs font-semibold text-slate-700">
                  Tên Khóa Khai Giảng *
                </label>
                {previewNewCourseClass && (
                  <span className="px-2 py-0.5 bg-amber-300 text-slate-950 font-bold text-[11px] rounded">
                    Nhận diện: Khóa Hạng {previewNewCourseClass}
                  </span>
                )}
              </div>
              <input
                type="text"
                required
                value={newCourseName}
                onChange={(e) => setNewCourseName(e.target.value)}
                placeholder="VD: BK26045, B.01K26055, C1K26012..."
                className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm font-semibold"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Ngày Khai Giảng *</span>
                  <span className="text-[11px] font-normal text-slate-400">dd/mm/yyyy</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    required
                    value={newOpeningDate}
                    onChange={(e) => setNewOpeningDate(e.target.value)}
                    placeholder="10/12/2026"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 shadow-2xs transition"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-emerald-600">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <input
                    type="date"
                    tabIndex={-1}
                    value={toISODate(newOpeningDate)}
                    onChange={(e) => setNewOpeningDate(formatDateVN(e.target.value))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 opacity-0 cursor-pointer"
                    title="Chọn ngày khai giảng từ lịch"
                  />
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Ngày Bế Giảng</span>
                  <span className="text-[11px] font-normal text-slate-400">dd/mm/yyyy</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={newClosingDate}
                    onChange={(e) => setNewClosingDate(e.target.value)}
                    placeholder="15/03/2027"
                    className="w-full pl-3.5 pr-10 py-2.5 bg-white border border-slate-300 rounded-lg text-sm font-semibold text-slate-900 placeholder:text-slate-400 placeholder:font-normal focus:outline-none focus:ring-2 focus:ring-purple-500 focus:border-purple-500 shadow-2xs transition"
                  />
                  <div className="absolute right-3 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-purple-600">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <input
                    type="date"
                    tabIndex={-1}
                    value={toISODate(newClosingDate)}
                    onChange={(e) => setNewClosingDate(formatDateVN(e.target.value))}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 w-6 h-6 opacity-0 cursor-pointer"
                    title="Chọn ngày bế giảng từ lịch"
                  />
                </div>
                {Number(studentCount) > 5 && (
                  <p className="mt-1.5 text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-300 rounded-lg px-2.5 py-1">
                    ⚠️ Hạn chế lên {studentCount} HV (&gt; 5 HV chuẩn): Xe &amp; GV sẽ bị khóa quay đầu sau <strong>11 tuần (77 ngày)</strong> thay vì 6 tuần!
                  </p>
                )}
              </div>
            </div>

            <label
              className={`flex items-start gap-3 p-3 rounded-xl border-2 cursor-pointer transition select-none ${
                newTrainingCenter === 'RENTED'
                  ? 'bg-purple-50 border-purple-400 text-purple-950'
                  : 'bg-slate-50 border-slate-200 hover:border-slate-300 text-slate-800'
              }`}
            >
              <input
                type="checkbox"
                checked={newTrainingCenter === 'RENTED'}
                onChange={(e) => setNewTrainingCenter(e.target.checked ? 'RENTED' : 'MAIN')}
                className="mt-0.5 w-4 h-4 rounded accent-purple-700 cursor-pointer shrink-0"
              />
              <div className="text-xs leading-snug">
                <div className="font-bold">
                  Khóa thuê sân ngoài (Giới hạn 250 HV)
                </div>
                <div className="text-[11px] mt-0.5 opacity-80">
                  {newTrainingCenter === 'RENTED'
                    ? '🏢 Đang chọn: Tính vào lưu lượng Trung tâm thuê sân ngoài (250 HV).'
                    : '🏫 Mặc định (không tích): Tính vào lưu lượng tại Trung tâm chính Sông Tiền (1.000 HV).'}
                </div>
              </div>
            </label>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ghi chú</label>
              <input
                type="text"
                value={newCourseNotes}
                onChange={(e) => setNewCourseNotes(e.target.value)}
                placeholder="Ghi chú đợt khai giảng"
                className="w-full px-3.5 py-2 border border-slate-300 rounded-lg text-sm"
              />
            </div>

            <button
              type="submit"
              className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-semibold text-sm rounded-lg shadow-sm"
            >
              + Tạo Ngày Khai Giảng Mới & Lọc Xe Theo Hạng
            </button>
          </form>
        </div>
      </div>

      {/* Khu vực 2: DANH SÁCH LỌC XE NÀO - HẠNG NÀO CÓ THỂ LÊN KHÓA NÀO VÀO NGÀY ĐANG CHỌN */}
      <div className="bg-white rounded-xl shadow-sm border-2 border-emerald-500 p-4 sm:p-5 overflow-hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 mb-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 bg-emerald-600 text-white text-xs font-black rounded-lg whitespace-nowrap">
                LỌC THEO NGÀY {formatDateVN(referenceDate)}
              </span>
              {effectiveClassFilter && (
                <span className="px-2.5 py-1 bg-amber-400 text-slate-950 text-xs font-black rounded-lg border border-slate-900 whitespace-nowrap">
                  CHỈ XE HẠNG {effectiveClassFilter} (KHÓA {activeCourse?.course_name})
                </span>
              )}
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Danh Sách Xe &amp; Giáo Viên{' '}
                {effectiveClassFilter ? `Hạng ${effectiveClassFilter}` : 'Tất Cả Hạng'} Được Lên Khóa{' '}
                <span className="text-blue-800">{activeCourse?.course_name}</span> (Ngày{' '}
                <span className="text-emerald-700">{formatDateVN(referenceDate)}</span>)
              </h3>
            </div>
            <p className="text-xs text-slate-600 mt-1">
              Quy tắc: Khóa <strong>B.01K260...</strong> chỉ nhận xe <strong>Hạng B1</strong> • Khóa{' '}
              <strong>BK260...</strong> chỉ nhận xe <strong>Hạng B2</strong> • Khóa{' '}
              <strong>C1K260...</strong> chỉ nhận xe <strong>Hạng C1</strong>.
            </p>
          </div>

          <button
            type="button"
            onClick={() => setOnlyShowEligibleOnDate(!onlyShowEligibleOnDate)}
            className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-800 border border-slate-300 rounded-lg text-xs font-bold flex items-center justify-center gap-1.5 shrink-0 cursor-pointer transition"
          >
            <Filter className="w-3.5 h-3.5 shrink-0" />
            <span>
              {onlyShowEligibleOnDate
                ? 'Xem thêm cả các Xe/GV đang chờ đủ 6T/3T'
                : 'Chỉ hiện các Xe/GV ĐƯỢC LÊN KHÓA ngày này'}
            </span>
          </button>
        </div>

        {/* Thanh bấm lọc nhanh theo Hạng B1 / B2 / C1 */}
        <div className="flex items-center gap-2 mb-4 pb-3 border-b border-slate-200 overflow-x-auto no-scrollbar sm:flex-wrap">
          <span className="text-xs font-bold text-slate-700 shrink-0 whitespace-nowrap">Lọc theo Hạng xe / Khóa:</span>
          {[
            {
              id: 'AUTO_BY_COURSE',
              label: `Tự động (${activeCourse?.course_name || ''} - Hạng ${detectedCourseClass || 'Tất cả'})`,
            },
            { id: 'B1', label: 'Hạng B1 (B.01K...)' },
            { id: 'B2', label: 'Hạng B2 (BK...)' },
            { id: 'C1', label: 'Hạng C1 (C1K...)' },
            { id: 'ALL', label: 'Tất cả (B1+B2+C1)' },
          ].map((btn) => (
            <button
              key={btn.id}
              type="button"
              onClick={() => setClassFilterMode(btn.id)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold shrink-0 whitespace-nowrap transition cursor-pointer ${
                classFilterMode === btn.id
                  ? 'bg-blue-800 text-white shadow-sm'
                  : 'bg-slate-100 text-slate-700 hover:bg-slate-200 border border-slate-300'
              }`}
            >
              {btn.label}
            </button>
          ))}
        </div>

        {/* Thanh tìm nhanh nhóm / GV / biển số & nút Mở/Thu gọn tất cả */}
        {tableTeachers.length > 0 && (
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 mb-3">
            <div className="flex flex-wrap items-center gap-2">
              <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 font-bold text-xs">
                {groupedEligibleByGroup.length} nhóm • {tableTeachers.length} GV/Xe
              </span>
              <button
                type="button"
                onClick={expandAllEligibleGroups}
                className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-emerald-50 text-emerald-800 border border-slate-300 rounded-lg cursor-pointer transition"
              >
                Mở tất cả
              </button>
              <button
                type="button"
                onClick={collapseAllEligibleGroups}
                className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg cursor-pointer transition"
              >
                Thu gọn tất cả
              </button>
            </div>
            <div className="relative w-full sm:w-72">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={eligibleGroupSearch}
                onChange={(e) => setEligibleGroupSearch(e.target.value)}
                placeholder="Tìm nhanh tên nhóm, GV, biển số..."
                className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-500/30 focus:border-emerald-600"
              />
              {eligibleGroupSearch && (
                <button
                  type="button"
                  onClick={() => setEligibleGroupSearch('')}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        )}

        {groupedEligibleByGroup.length === 0 ? (
          <div className="p-6 bg-amber-50 border border-amber-200 rounded-xl text-center text-sm text-amber-900 font-semibold">
            Không có Giáo viên / Xe <strong>{effectiveClassFilter ? `Hạng ${effectiveClassFilter}` : ''}</strong> nào đủ điều kiện lên khóa vào ngày <strong>{formatDateVN(referenceDate)}</strong>. Hãy chọn ngày khai giảng khác, đổi bộ lọc hạng ở trên, hoặc bấm <em>"Xem thêm cả các Xe/GV đang chờ đủ 6T/3T"</em> để xem ngày quay đầu.
          </div>
        ) : (
          <div className="space-y-2">
            {groupedEligibleByGroup.map((grp) => {
              const isExpanded =
                Boolean(eligibleGroupSearch.trim()) ||
                Boolean(expandedEligibleGroupIds[String(grp.group_id)]);
              return (
                <div
                  key={grp.group_id}
                  className={`rounded-xl border transition bg-white ${
                    isExpanded
                      ? 'border-emerald-400 shadow-sm ring-1 ring-emerald-100'
                      : 'border-slate-200 hover:border-emerald-300'
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => toggleEligibleGroup(grp.group_id)}
                    className={`w-full px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left transition cursor-pointer rounded-t-xl ${
                      isExpanded
                        ? 'bg-emerald-50/80 border-b border-emerald-200'
                        : 'bg-white hover:bg-slate-50 rounded-b-xl'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className={`p-1 rounded-lg shrink-0 ${
                          isExpanded
                            ? 'bg-emerald-700 text-white'
                            : 'bg-slate-100 text-slate-600'
                        }`}
                      >
                        {isExpanded ? (
                          <ChevronDown className="w-4 h-4" />
                        ) : (
                          <ChevronRight className="w-4 h-4" />
                        )}
                      </span>
                      <Users className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                        {grp.group_name}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 pl-8 sm:pl-0 shrink-0">
                      <span className="px-2.5 py-0.5 rounded-full bg-slate-100 text-slate-800 font-bold text-[11px] whitespace-nowrap">
                        {grp.teachers.length} GV • {grp.vehicleCount} xe
                      </span>
                      {grp.totalRemainingQuota > 0 ? (
                        <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-bold text-[11px] whitespace-nowrap">
                          Được lên: {grp.totalRemainingQuota} HV
                        </span>
                      ) : (
                        <span className="px-2.5 py-0.5 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-bold text-[11px] whitespace-nowrap">
                          0 HV (Cần mượn xe)
                        </span>
                      )}
                      <span className="text-[11px] font-bold text-emerald-800 ml-1 whitespace-nowrap">
                        {isExpanded ? 'Thu gọn ▴' : 'Xem GV & Xe ▾'}
                      </span>
                    </div>
                  </button>

                  {isExpanded && (
                    <div className="overflow-x-auto rounded-b-xl">
                      <table className="w-full text-xs text-left border-collapse">
                        <thead>
                          <tr className="bg-slate-100/90 text-slate-700 border-b border-slate-200">
                            <th className="py-2 px-3">Giáo Viên</th>
                            <th className="py-2 px-3 whitespace-nowrap">Biển Số &amp; Hạng</th>
                            <th className="py-2 px-3">Được Lên Khóa Nào?</th>
                            <th className="py-2 px-3 whitespace-nowrap">Định Mức ({formatDateVN(referenceDate)})</th>
                            <th className="py-2 px-3">Trạng Thái Chu Kỳ 3T / 6T</th>
                            <th className="py-2 px-3 text-right whitespace-nowrap w-28">Chọn Nhanh</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {grp.teachers.map((t) => {
                            const q = t.quota_status;
                            const isSelected = Number(t.id) === Number(selectedTeacherId);
                            const vClass = normalizeVehicleClass(t.vehicle?.vehicle_class);
                            const matchingCourses = getMatchingCoursesForVehicleClass(vClass);

                            return (
                              <tr
                                key={t.id}
                                className={
                                  isSelected
                                    ? 'bg-blue-50/80'
                                    : q.can_enroll_on_reference_date
                                    ? 'hover:bg-emerald-50/40'
                                    : 'bg-red-50/40 opacity-75'
                                }
                              >
                                <td className="py-2.5 px-3 font-bold text-slate-900 whitespace-nowrap align-middle">
                                  {t.full_name}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap align-middle">
                                  {t.vehicle ? (
                                    <div className="flex flex-col items-start gap-1">
                                      <span className="inline-block whitespace-nowrap px-2 py-0.5 bg-amber-300 text-slate-950 font-bold rounded border border-slate-700 text-[11px]">
                                        {t.vehicle.license_plate}
                                      </span>
                                      <span
                                        className={`px-2 py-0.5 rounded font-black text-[10px] ${
                                          vClass === 'B1'
                                            ? 'bg-purple-100 text-purple-900 border border-purple-300'
                                            : vClass === 'B2'
                                            ? 'bg-blue-100 text-blue-900 border border-blue-300'
                                            : 'bg-orange-100 text-orange-900 border border-orange-300'
                                        }`}
                                      >
                                        Hạng {vClass}
                                      </span>
                                    </div>
                                  ) : (
                                    <span className="text-indigo-700 font-semibold italic text-[11px]">
                                      Chưa có xe riêng
                                    </span>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 max-w-[200px] align-middle">
                                  <div className="font-bold text-slate-900 leading-snug">
                                    {getCoursePatternLabel(vClass)}
                                  </div>
                                  {matchingCourses.length > 0 && (
                                    <div className="text-[11px] text-slate-500 mt-0.5 leading-snug break-words">
                                      Khớp:{' '}
                                      {matchingCourses
                                        .slice(0, 2)
                                        .map((mc) => `${mc.course_name} (${formatDateVN(mc.opening_date)})`)
                                        .join(', ')}
                                      {matchingCourses.length > 2 ? ` (+${matchingCourses.length - 2})` : ''}
                                    </div>
                                  )}
                                </td>
                                <td className="py-2.5 px-3 whitespace-nowrap align-middle">
                                  {q.can_enroll_on_reference_date ? (
                                    <span className="inline-block whitespace-nowrap px-2.5 py-0.5 bg-emerald-600 text-white font-bold rounded-full shadow-2xs text-[11px]">
                                      Tối đa {q.remaining_quota} HV
                                    </span>
                                  ) : (
                                    <span className="inline-block whitespace-nowrap px-2.5 py-0.5 bg-red-100 text-red-900 font-bold rounded-full text-[11px]">
                                      Không thể lên (0 HV)
                                    </span>
                                  )}
                                  <div className="text-[11px] font-semibold text-slate-500 mt-1">
                                    Đã lên 6T: <strong className="text-slate-800">{q.used_quota}/{q.max_quota} HV</strong>
                                  </div>
                                </td>
                                <td className="py-2.5 px-3 text-slate-700 leading-relaxed min-w-[200px] max-w-[300px] align-middle">
                                  {q.status_message}
                                </td>
                                <td className="py-2.5 px-3 text-right whitespace-nowrap align-middle">
                                  {q.can_enroll_on_reference_date ? (
                                    <button
                                      type="button"
                                      onClick={() => handleQuickPickTeacherAndVehicle(t, t.vehicle?.id)}
                                      className={`px-3 py-1.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap ${
                                        isSelected
                                          ? 'bg-blue-700 text-white shadow-sm'
                                          : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-900 border border-emerald-400'
                                      }`}
                                    >
                                      <Check className="w-3.5 h-3.5 shrink-0" />
                                      <span>{isSelected ? 'Đang chọn' : 'Chọn lên'}</span>
                                    </button>
                                  ) : (
                                    <span className="text-red-600 font-semibold text-[11px]">
                                      Chưa đủ 6T/3T
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Khu vực 3: Danh sách các bản ghi đã lên khóa của Khóa đang chọn */}
      {activeCourse && (
        <div className="bg-white rounded-xl shadow-sm border border-slate-200 p-4 sm:p-5 overflow-hidden">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Danh Sách Đã Lên Khóa Trong {activeCourse.course_name}{' '}
                {detectedCourseClass ? `[Hạng ${detectedCourseClass}]` : ''} ({formatDateVN(activeCourse.opening_date)})
              </h3>
              {activeCourse.closing_date && (
                <p className="text-xs text-purple-700 font-semibold mt-0.5">
                  Ngày bế giảng: {formatDateVN(activeCourse.closing_date)}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="px-3.5 py-1.5 bg-blue-50 border border-blue-200 rounded-lg text-xs font-bold text-blue-950 flex items-center gap-1.5 shadow-2xs">
                <span>Tổng số học viên của khóa:</span>
                <span className="text-sm font-black text-blue-700">{activeCourse.total_students || 0}</span>
                <span>HV</span>
              </div>
              <div className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-semibold text-slate-700">
                {activeCourse.allocations?.length || 0} lượt xe / GV
              </div>
            </div>
          </div>

          {!activeCourse.allocations || activeCourse.allocations.length === 0 ? (
            <p className="text-xs text-slate-500 italic">
              Chưa có giáo viên nào đăng ký học viên trong ngày khai giảng này.
            </p>
          ) : (
            <div className="overflow-x-auto rounded-lg border border-slate-200">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="py-2.5 px-2.5">Nhóm Lên Khóa &amp; GV</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Biển Số &amp; Hạng</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Số HV</th>
                    <th className="py-2.5 px-2.5">Mượn GV / Xe</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Mở Khóa (+3T)</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">Quay Đầu (+6T)</th>
                    <th className="py-2.5 px-2.5 whitespace-nowrap">HKD</th>
                    <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {activeCourse.allocations.map((a) => {
                    const borrowParts = a.borrow_note
                      ? String(a.borrow_note)
                          .split(' • ')
                          .map((s) => s.trim())
                          .filter(Boolean)
                      : [];
                    const isFullOnDate =
                      Number(a.combined_used_on_date ?? a.student_count) >= (a.max_quota || 5);
                    const hasCustomClosing =
                      a.closing_date &&
                      activeCourse.closing_date &&
                      a.closing_date !== activeCourse.closing_date;

                    return (
                      <tr key={a.id} className={a.is_borrowed ? 'bg-indigo-50/40' : 'hover:bg-slate-50'}>
                        <td className="py-2.5 px-2.5 max-w-[230px] align-middle">
                          <div className="font-bold text-slate-900 leading-snug break-words">
                            {a.group_name}
                          </div>
                          <div className="text-[11px] font-semibold text-blue-900 mt-0.5">
                            GV: {a.teacher_name}
                          </div>
                        </td>
                        <td className="py-2.5 px-2.5 font-bold whitespace-nowrap align-middle">
                          <span className="inline-block whitespace-nowrap px-2 py-0.5 bg-amber-300 rounded border border-slate-700 text-[11px]">
                            {a.license_plate} ({a.vehicle_class})
                          </span>
                        </td>
                        <td className="py-2.5 px-2.5 font-bold text-blue-800 whitespace-nowrap align-middle">
                          <div>{a.student_count} HV</div>
                          {Number(a.combined_used_on_date || a.student_count) > Number(a.student_count) && (
                            <div className="text-[10px] font-semibold text-indigo-700">
                              Ghép: {a.combined_used_on_date}/{a.max_quota || 5} HV
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 max-w-[220px] align-middle">
                          {a.is_borrowed || borrowParts.length > 0 ? (
                            <div className="flex flex-col gap-1">
                              {(borrowParts.length > 0 ? borrowParts : ['Mượn liên nhóm']).map((part, idx) => (
                                <span
                                  key={idx}
                                  className="inline-block px-2 py-0.5 bg-indigo-100 text-indigo-900 border border-indigo-200 rounded font-semibold text-[11px] leading-snug break-words"
                                >
                                  {part}
                                </span>
                              ))}
                            </div>
                          ) : (
                            <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-semibold text-[11px]">
                              Cùng nhóm
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap align-middle">
                          {!isFullOnDate ? (
                            <div>
                              <div className="font-bold text-blue-800">
                                {formatDateVN(a.next_eligible_date)}
                              </div>
                              <div className="text-[10px] font-semibold text-blue-600">
                                Lên tiếp {a.remaining_on_date ?? (a.max_quota || 5) - a.student_count} HV
                              </div>
                            </div>
                          ) : (
                            <div>
                              <div className="text-slate-600 font-semibold text-[11px]">
                                Đã đủ {a.max_quota || 5} HV
                              </div>
                              <div className="text-[10px] text-slate-400 italic">
                                Quay đầu 6 tuần
                              </div>
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap align-middle">
                          <div className="font-bold text-emerald-800">
                            {formatDateVN(a.turnaround_date)}
                          </div>
                          {hasCustomClosing && (
                            <div className="text-[10px] font-semibold text-purple-700">
                              BG: {formatDateVN(a.closing_date)}
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 whitespace-nowrap align-middle">
                          {a.had_business_household_warning ? (
                            <span className="px-2 py-0.5 bg-amber-100 text-amber-900 rounded font-semibold text-[11px]">
                              Chưa HKD
                            </span>
                          ) : (
                            <span className="text-emerald-700 font-semibold text-[11px]">Đủ HKD</span>
                          )}
                        </td>
                        <td className="py-2.5 px-2.5 text-right align-middle">
                          <button
                            onClick={() => handleDeleteAllocation(a.id)}
                            className="p-1.5 text-red-600 hover:bg-red-50 rounded cursor-pointer"
                            title="Xóa bản ghi"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="bg-slate-100 border-t-2 border-slate-300 text-slate-900 font-bold">
                    <td colSpan={2} className="py-2.5 px-2.5 text-right uppercase text-[11px] tracking-wider">
                      TỔNG CỘNG KHÓA {activeCourse.course_name}:
                    </td>
                    <td className="py-2.5 px-2.5 text-blue-900 font-black text-sm whitespace-nowrap">
                      {activeCourse.total_students || 0} HV
                    </td>
                    <td colSpan={5} className="py-2.5 px-2.5 text-slate-600 font-semibold text-xs">
                      (Đã lên cho {activeCourse.allocations?.length || 0} lượt xe &amp; giáo viên)
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
