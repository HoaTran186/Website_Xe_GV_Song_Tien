import React, { useMemo, useState, useEffect, useCallback } from 'react';
import {
  BarChart3,
  PieChart,
  Users,
  Car,
  Calendar,
  ShieldCheck,
  AlertTriangle,
  ArrowRight,
  Building2,
  ArrowLeftRight,
  CheckCircle2,
  Clock,
  Activity,
  Gauge,
  CalendarClock,
  RefreshCw,
} from 'lucide-react';
import { api } from '../api/client';
import { formatDateVN, normalizeVehicleClass, detectCourseClass } from '../utils/dateFormat';

const CLASS_COLORS = {
  B2: {
    stroke: '#2563eb',
    bg: 'bg-blue-600',
    light: 'bg-blue-50 text-blue-800 border-blue-200',
    label: 'Hạng B2 (Số sàn)',
  },
  B1: {
    stroke: '#7c3aed',
    bg: 'bg-purple-600',
    light: 'bg-purple-50 text-purple-800 border-purple-200',
    label: 'Hạng B1 (Số tự động)',
  },
  C1: {
    stroke: '#ea580c',
    bg: 'bg-orange-600',
    light: 'bg-orange-50 text-orange-800 border-orange-200',
    label: 'Hạng C1 (Xe tải)',
  },
  C: {
    stroke: '#0d9488',
    bg: 'bg-teal-600',
    light: 'bg-teal-50 text-teal-800 border-teal-200',
    label: 'Hạng C',
  },
  OTHER: {
    stroke: '#64748b',
    bg: 'bg-slate-500',
    light: 'bg-slate-100 text-slate-700 border-slate-200',
    label: 'Khác / Chưa rõ',
  },
};

function getTodayISO() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export default function AdminOverviewDashboard({
  groups = [],
  teachers = [],
  courses = [],
  allocations = [],
  userList = [],
  attentionReport = null,
  onNavigateTab,
}) {
  const [hoveredCourseId, setHoveredCourseId] = useState(null);
  const [hoveredClassKey, setHoveredClassKey] = useState(null);

  // Giám sát lưu lượng đào tạo theo ngày (Thông tư: TT Chính 1.000 HV | TT Thuê 250 HV)
  const [capacityDate, setCapacityDate] = useState(getTodayISO());
  const [capacityReport, setCapacityReport] = useState(null);
  const [capacityLoading, setCapacityLoading] = useState(false);

  const loadCapacityReport = useCallback(async (targetDate) => {
    setCapacityLoading(true);
    try {
      const data = await api.getTrainingCapacity(targetDate);
      setCapacityReport(data);
    } catch (err) {
      console.error('Lỗi tải lưu lượng đào tạo:', err);
    } finally {
      setCapacityLoading(false);
    }
  }, []);

  useEffect(() => {
    loadCapacityReport(capacityDate);
  }, [capacityDate, courses.length, allocations.length, loadCapacityReport]);

  // ================= 1. TÍNH TOÁN CHỈ SỐ TỔNG QUAN (KPIs) =================
  const metrics = useMemo(() => {
    const teacherVehicles = teachers.filter((t) => Boolean(t.vehicle));
    const spareVehicles = groups.flatMap((g) => g.spare_vehicles || []);
    const totalVehicles = teacherVehicles.length + spareVehicles.length;

    let readyTeachers = 0;
    let waiting3WTeachers = 0;
    let waiting6WTeachers = 0;
    let teachersWithHKD = 0;

    for (const t of teachers) {
      if (t.has_business_household) teachersWithHKD += 1;
      const q = t.quota_status;
      if (!q || q.can_enroll_on_reference_date) {
        readyTeachers += 1;
      } else if (q.status_code === 'COOLDOWN_WAIT_3_WEEKS' || q.remaining_quota > 0) {
        waiting3WTeachers += 1;
      } else {
        waiting6WTeachers += 1;
      }
    }

    const groupsWithHKD = groups.filter((g) => g.has_business_household).length;
    const attentionGroups = attentionReport?.attention_groups || [];

    const totalAllocatedStudents = allocations.reduce(
      (sum, a) => sum + Number(a.student_count || 0),
      0
    );
    const borrowedAllocCount = allocations.filter(
      (a) => Boolean(a.is_borrowed) || Boolean(a.borrow_note)
    ).length;

    const adminUsersCount = userList.filter((u) => u.role === 'admin').length;
    const lockedUsersCount = userList.filter((u) => u.is_active === false).length;
    const totalOnlineSessions = userList.reduce(
      (sum, u) => sum + Number(u.active_sessions || 0),
      0
    );

    const totalSystemMaxQuota = groups.reduce((s, g) => s + Number(g.total_max_quota || 0), 0);
    const totalSystemUsedQuota = groups.reduce((s, g) => s + Number(g.total_used_quota || 0), 0);
    const totalSystemRemainingQuota = groups.reduce(
      (s, g) => s + Number(g.total_remaining_quota || 0),
      0
    );

    return {
      totalTeachers: teachers.length,
      totalVehicles,
      spareVehiclesCount: spareVehicles.length,
      teachersWithoutCar: teachers.length - teacherVehicles.length,
      readyTeachers,
      waiting3WTeachers,
      waiting6WTeachers,
      teachersWithHKD,
      totalGroups: groups.length,
      groupsWithHKD,
      attentionGroups,
      totalCourses: courses.length,
      totalAllocations: allocations.length,
      totalAllocatedStudents,
      borrowedAllocCount,
      totalUsers: userList.length,
      adminUsersCount,
      lockedUsersCount,
      totalOnlineSessions,
      totalSystemMaxQuota,
      totalSystemUsedQuota,
      totalSystemRemainingQuota,
    };
  }, [groups, teachers, courses, allocations, userList, attentionReport]);

  // ================= 2. DỮ LIỆU BIỂU ĐỒ CỘT: HỌC VIÊN THEO KHÓA KHAI GIẢNG =================
  const courseChartData = useMemo(() => {
    const recent = [...courses]
      .sort((a, b) => String(a.opening_date || '').localeCompare(String(b.opening_date || '')))
      .slice(-10);

    const maxStudents = Math.max(5, ...recent.map((c) => Number(c.total_students || 0)));
    const yMax = Math.ceil(maxStudents / 5) * 5;

    return {
      items: recent.map((c) => ({
        ...c,
        total_students: Number(c.total_students || 0),
        alloc_count: c.allocations?.length || 0,
        courseClass: c.course_class || detectCourseClass(c.course_name),
        shortDate: c.opening_date ? formatDateVN(c.opening_date).slice(0, 5) : '',
      })),
      yMax,
    };
  }, [courses]);

  const activeHoveredCourse =
    courseChartData.items.find((c) => c.id === hoveredCourseId) ||
    courseChartData.items[courseChartData.items.length - 1] ||
    null;

  // ================= 3. DỮ LIỆU BIỂU ĐỒ TRÒN (DONUT): CƠ CẤU XE THEO HẠNG =================
  const vehicleClassBreakdown = useMemo(() => {
    const counts = {};
    const allVehicles = [
      ...teachers.filter((t) => t.vehicle).map((t) => t.vehicle),
      ...groups.flatMap((g) => g.spare_vehicles || []),
    ];

    for (const v of allVehicles) {
      const norm = normalizeVehicleClass(v.vehicle_class) || 'OTHER';
      const key = CLASS_COLORS[norm] ? norm : 'OTHER';
      counts[key] = (counts[key] || 0) + 1;
    }

    const total = allVehicles.length;
    const orderedKeys = ['B2', 'B1', 'C1', 'C', 'OTHER'].filter((k) => (counts[k] || 0) > 0);

    const radius = 56;
    const circumference = 2 * Math.PI * radius;
    let cumulativeFraction = 0;

    const slices = orderedKeys.map((key) => {
      const count = counts[key];
      const fraction = total > 0 ? count / total : 0;
      const dashLength = fraction * circumference;
      const dashOffset = -cumulativeFraction * circumference;
      cumulativeFraction += fraction;
      return {
        key,
        count,
        percent: total > 0 ? Math.round((count / total) * 100) : 0,
        color: CLASS_COLORS[key].stroke,
        bgClass: CLASS_COLORS[key].bg,
        lightClass: CLASS_COLORS[key].light,
        label: CLASS_COLORS[key].label,
        dashArray: `${dashLength} ${circumference}`,
        dashOffset,
      };
    });

    return { total, radius, circumference, slices };
  }, [teachers, groups]);

  // ================= 4. DỮ LIỆU BIỂU ĐỒ NGANG: TOP NHÓM GV THEO ĐỊNH MỨC =================
  const topGroupsData = useMemo(() => {
    return [...groups]
      .sort((a, b) => {
        const diffQuota = Number(b.total_max_quota || 0) - Number(a.total_max_quota || 0);
        if (diffQuota !== 0) return diffQuota;
        return Number(b.teacher_count || 0) - Number(a.teacher_count || 0);
      })
      .slice(0, 8);
  }, [groups]);

  const maxGroupQuota = Math.max(5, ...topGroupsData.map((g) => Number(g.total_max_quota || 0)));

  const pct = (part, total) => (total > 0 ? Math.round((part / total) * 100) : 0);

  // Dữ liệu lưu lượng 2 trung tâm tách riêng
  const mainCap = capacityReport?.centers?.MAIN || {
    label: 'Trung tâm chính (Sông Tiền)',
    max_capacity: 1000,
    active_students: 0,
    remaining_capacity: 1000,
    utilization_percent: 0,
    is_over_limit: false,
    is_near_limit: false,
    active_courses_count: 0,
    active_courses: [],
    next_release: null,
  };
  const rentedCap = capacityReport?.centers?.RENTED || {
    label: 'Trung tâm thuê ngoài',
    max_capacity: 250,
    active_students: 0,
    remaining_capacity: 250,
    utilization_percent: 0,
    is_over_limit: false,
    is_near_limit: false,
    active_courses_count: 0,
    active_courses: [],
    next_release: null,
  };
  const combinedCap = capacityReport?.combined || {
    max_capacity: 1250,
    active_students: 0,
    remaining_capacity: 1250,
    utilization_percent: 0,
  };
  const timelinePoints = (capacityReport?.timeline || []).slice(-12);
  const missingClosingCourses = capacityReport?.courses_missing_closing_date || [];

  const getBarTone = (cap, defaultClass) => {
    if (cap.is_over_limit || cap.utilization_percent >= 100) return 'bg-red-600';
    if (cap.is_near_limit || cap.utilization_percent >= 85) return 'bg-amber-500';
    return defaultClass;
  };

  return (
    <div className="space-y-5">
      {/* ====================================================================
          KHỐI ĐẶC BIỆT: GIÁM SÁT LƯU LƯỢNG ĐÀO TẠO THEO THÔNG TƯ (1.250 HV)
          TÁCH RIÊNG 2 TRUNG TÂM: TRUNG TÂM CHÍNH (1.000) & TRUNG TÂM THUÊ (250)
         ==================================================================== */}
      <div className="bg-white rounded-2xl p-4 sm:p-6 border-2 border-blue-200/90 shadow-sm space-y-4">
        {/* Thanh tiêu đề & Bộ chọn ngày đo lường lưu lượng */}
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3.5 border-b border-slate-100">
          <div className="flex items-start gap-2.5">
            <div className="p-2 rounded-xl bg-blue-900 text-amber-300 shrink-0">
              <Gauge className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-sm sm:text-base font-black text-slate-900 uppercase tracking-tight">
                  Lưu Lượng Đào Tạo Theo Thông Tư (Tối Đa 1.250 HV)
                </h3>
                <span className="px-2 py-0.5 bg-blue-100 text-blue-900 font-bold text-[11px] rounded-full">
                  Tính đến ngày {formatDateVN(capacityDate)}
                </span>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Tách riêng 2 trung tâm: <strong>TT Chính (1.000 HV)</strong> và{' '}
                <strong>TT Thuê ngoài (250 HV)</strong> • Tính các khóa có{' '}
                <em>Ngày khai giảng ≤ ngày xem ≤ Ngày bế giảng</em> (qua ngày bế giảng tự giải phóng).
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 bg-slate-50 border border-slate-300 rounded-xl px-3 py-1.5">
              <CalendarClock className="w-4 h-4 text-blue-700 shrink-0" />
              <span className="whitespace-nowrap">Xem tại ngày:</span>
              <input
                type="date"
                value={capacityDate}
                onChange={(e) => {
                  if (e.target.value) setCapacityDate(e.target.value);
                }}
                className="bg-transparent font-bold text-blue-900 focus:outline-none cursor-pointer"
              />
            </label>
            <button
              type="button"
              onClick={() => setCapacityDate(getTodayISO())}
              className="px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold transition cursor-pointer"
            >
              Hôm nay
            </button>
            <button
              type="button"
              onClick={() => loadCapacityReport(capacityDate)}
              className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition cursor-pointer"
              title="Làm mới dữ liệu lưu lượng"
            >
              <RefreshCw className={`w-4 h-4 ${capacityLoading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* 2 THẺ ĐO LƯỜNG TÁCH RIÊNG 2 TRUNG TÂM */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* TRUNG TÂM CHÍNH: 1.000 HV */}
          <div
            className={`rounded-2xl p-4 sm:p-5 border-2 transition ${
              mainCap.is_over_limit
                ? 'bg-red-50/70 border-red-400'
                : mainCap.is_near_limit
                ? 'bg-amber-50/60 border-amber-300'
                : 'bg-blue-50/40 border-blue-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <span className="inline-block px-2.5 py-0.5 bg-blue-700 text-white font-black text-[10px] rounded-full uppercase tracking-wider mb-1">
                  Trung Tâm Chính (Sông Tiền)
                </span>
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <span className="text-3xl font-black text-blue-950">
                    {mainCap.active_students}
                  </span>
                  <span className="text-sm font-bold text-slate-500">
                    / {mainCap.max_capacity.toLocaleString('vi-VN')} HV
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div
                  className={`text-lg font-black ${
                    mainCap.is_over_limit
                      ? 'text-red-700'
                      : mainCap.is_near_limit
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  Còn trống: {mainCap.remaining_capacity} HV
                </div>
                <div className="text-[11px] font-semibold text-slate-500">
                  Đang dùng {mainCap.utilization_percent}% • {mainCap.active_courses_count} khóa đang học
                </div>
              </div>
            </div>

            {/* Thanh tiến độ lưu lượng TT Chính */}
            <div className="w-full h-3.5 bg-white border border-blue-200 rounded-full overflow-hidden shadow-inner">
              <div
                style={{ width: `${Math.min(100, mainCap.utilization_percent)}%` }}
                className={`h-full rounded-full transition-all duration-500 ${getBarTone(
                  mainCap,
                  'bg-blue-600'
                )}`}
              />
            </div>

            {/* Chi tiết các khóa đang học tại TT Chính vào ngày xem */}
            <div className="mt-3 space-y-1.5">
              {mainCap.active_courses.length === 0 ? (
                <p className="text-xs text-slate-500 italic">
                  Không có khóa nào của Trung tâm chính đang đào tạo tại ngày{' '}
                  {formatDateVN(capacityDate)}.
                </p>
              ) : (
                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                  {mainCap.active_courses.map((c) => (
                    <div
                      key={c.course_id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white/90 rounded-lg border border-blue-100 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">{c.course_name}</span>
                        <span className="ml-1.5 text-[11px] text-slate-500">
                          ({formatDateVN(c.opening_date)} →{' '}
                          {c.closing_date ? formatDateVN(c.closing_date) : 'Chưa có BG'})
                        </span>
                      </div>
                      <span className="font-black text-blue-700 shrink-0">
                        {c.student_count} HV
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {mainCap.next_release && (
                <div className="pt-1.5 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    Bế giảng gần nhất: <strong>{formatDateVN(mainCap.next_release.closing_date)}</strong>{' '}
                    (từ {formatDateVN(mainCap.next_release.release_date)} giải phóng{' '}
                    <strong>+{mainCap.next_release.releasing_students} HV</strong>)
                  </span>
                </div>
              )}
            </div>
          </div>

          {/* TRUNG TÂM THUÊ NGOÀI: 250 HV */}
          <div
            className={`rounded-2xl p-4 sm:p-5 border-2 transition ${
              rentedCap.is_over_limit
                ? 'bg-red-50/70 border-red-400'
                : rentedCap.is_near_limit
                ? 'bg-amber-50/60 border-amber-300'
                : 'bg-purple-50/40 border-purple-200'
            }`}
          >
            <div className="flex items-start justify-between gap-2 mb-3">
              <div>
                <span className="inline-block px-2.5 py-0.5 bg-purple-700 text-white font-black text-[10px] rounded-full uppercase tracking-wider mb-1">
                  Trung Tâm Thuê Ngoài
                </span>
                <div className="flex items-baseline gap-1.5 flex-wrap">
                  <span className="text-3xl font-black text-purple-950">
                    {rentedCap.active_students}
                  </span>
                  <span className="text-sm font-bold text-slate-500">
                    / {rentedCap.max_capacity.toLocaleString('vi-VN')} HV
                  </span>
                </div>
              </div>
              <div className="text-right">
                <div
                  className={`text-lg font-black ${
                    rentedCap.is_over_limit
                      ? 'text-red-700'
                      : rentedCap.is_near_limit
                      ? 'text-amber-700'
                      : 'text-emerald-700'
                  }`}
                >
                  Còn trống: {rentedCap.remaining_capacity} HV
                </div>
                <div className="text-[11px] font-semibold text-slate-500">
                  Đang dùng {rentedCap.utilization_percent}% • {rentedCap.active_courses_count} khóa đang học
                </div>
              </div>
            </div>

            {/* Thanh tiến độ lưu lượng TT Thuê */}
            <div className="w-full h-3.5 bg-white border border-purple-200 rounded-full overflow-hidden shadow-inner">
              <div
                style={{ width: `${Math.min(100, rentedCap.utilization_percent)}%` }}
                className={`h-full rounded-full transition-all duration-500 ${getBarTone(
                  rentedCap,
                  'bg-purple-600'
                )}`}
              />
            </div>

            {/* Chi tiết các khóa đang học tại TT Thuê vào ngày xem */}
            <div className="mt-3 space-y-1.5">
              {rentedCap.active_courses.length === 0 ? (
                <p className="text-xs text-slate-500 italic">
                  Không có khóa nào của Trung tâm thuê ngoài đang đào tạo tại ngày{' '}
                  {formatDateVN(capacityDate)}.
                </p>
              ) : (
                <div className="max-h-32 overflow-y-auto space-y-1 pr-1">
                  {rentedCap.active_courses.map((c) => (
                    <div
                      key={c.course_id}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-white/90 rounded-lg border border-purple-100 text-xs"
                    >
                      <div className="min-w-0">
                        <span className="font-bold text-slate-900">{c.course_name}</span>
                        <span className="ml-1.5 text-[11px] text-slate-500">
                          ({formatDateVN(c.opening_date)} →{' '}
                          {c.closing_date ? formatDateVN(c.closing_date) : 'Chưa có BG'})
                        </span>
                      </div>
                      <span className="font-black text-purple-700 shrink-0">
                        {c.student_count} HV
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {rentedCap.next_release && (
                <div className="pt-1.5 text-[11px] text-emerald-800 font-semibold flex items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                  <span>
                    Bế giảng gần nhất: <strong>{formatDateVN(rentedCap.next_release.closing_date)}</strong>{' '}
                    (từ {formatDateVN(rentedCap.next_release.release_date)} giải phóng{' '}
                    <strong>+{rentedCap.next_release.releasing_students} HV</strong>)
                  </span>
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Thanh tổng hợp Thông tư + Cảnh báo khóa thiếu ngày bế giảng */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-700">
            <span>
              <strong>Tổng lưu lượng Thông tư ({formatDateVN(capacityDate)}):</strong>{' '}
              <strong className="text-slate-950">{combinedCap.active_students}</strong> /{' '}
              {combinedCap.max_capacity.toLocaleString('vi-VN')} HV ({combinedCap.utilization_percent}%)
            </span>
            <span className="text-emerald-700 font-bold">
              Tổng còn trống: {combinedCap.remaining_capacity} HV
            </span>
          </div>
          {missingClosingCourses.length > 0 && (
            <button
              type="button"
              onClick={() => onNavigateTab('courses')}
              className="text-amber-800 bg-amber-100 hover:bg-amber-200 border border-amber-300 px-2.5 py-1 rounded-lg font-bold text-[11px] inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>
                {missingClosingCourses.length} khóa chưa có ngày bế giảng (bấm bổ sung)
              </span>
            </button>
          )}
        </div>

        {/* BIỂU ĐỒ DÒNG THỜI GIAN LƯU LƯỢNG TÁCH RIÊNG 2 TRUNG TÂM THEO MỐC NGÀY */}
        {timelinePoints.length > 0 && (
          <div className="pt-2">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div className="text-xs font-bold text-slate-800">
                Biểu Đồ Biến Động Lưu Lượng Theo Mốc Khai Giảng / Bế Giảng (Bấm vào từng mốc ngày để xem chi tiết)
              </div>
              <div className="flex items-center gap-3 text-[11px] font-semibold text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> TT Chính (% trên 1.000 HV)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-purple-600" /> TT Thuê (% trên 250 HV)
                </span>
              </div>
            </div>

            <div className="overflow-x-auto pb-1">
              <div className="min-w-[480px] grid gap-2 items-end h-40 pt-5 pb-1 px-2 border-b border-slate-200 bg-slate-50/50 rounded-t-xl"
                style={{ gridTemplateColumns: `repeat(${timelinePoints.length}, minmax(44px, 1fr))` }}
              >
                {timelinePoints.map((pt) => {
                  const mainPct = Math.min(100, Math.round((pt.main_active / pt.main_max) * 100));
                  const rentedPct = Math.min(100, Math.round((pt.rented_active / pt.rented_max) * 100));
                  const isSelected = pt.date === capacityDate;

                  return (
                    <button
                      key={pt.date}
                      type="button"
                      onClick={() => setCapacityDate(pt.date)}
                      title={`${pt.date_vn} — TT Chính: ${pt.main_active}/1000 HV | TT Thuê: ${pt.rented_active}/250 HV${
                        pt.events.length ? `\n${pt.events.join('\n')}` : ''
                      }`}
                      className={`h-full flex flex-col justify-end items-center px-1 rounded-t-lg transition cursor-pointer ${
                        isSelected ? 'bg-amber-100/70 ring-1 ring-amber-400' : 'hover:bg-slate-100'
                      }`}
                    >
                      <div className="w-full flex items-end justify-center gap-1 h-28">
                        {/* Cột Trung tâm Chính (tỉ lệ theo 1.000 HV) */}
                        <div className="flex-1 max-w-[18px] h-full flex flex-col justify-end items-center">
                          <span className="text-[9px] font-bold text-blue-800 mb-0.5 leading-none">
                            {pt.main_active}
                          </span>
                          <div
                            style={{ height: `${pt.main_active > 0 ? Math.max(8, mainPct) : 2}%` }}
                            className={`w-full rounded-t ${
                              pt.main_active > pt.main_max ? 'bg-red-600' : 'bg-blue-600'
                            }`}
                          />
                        </div>
                        {/* Cột Trung tâm Thuê (tỉ lệ theo 250 HV) */}
                        <div className="flex-1 max-w-[18px] h-full flex flex-col justify-end items-center">
                          <span className="text-[9px] font-bold text-purple-800 mb-0.5 leading-none">
                            {pt.rented_active}
                          </span>
                          <div
                            style={{ height: `${pt.rented_active > 0 ? Math.max(8, rentedPct) : 2}%` }}
                            className={`w-full rounded-t ${
                              pt.rented_active > pt.rented_max ? 'bg-red-600' : 'bg-purple-600'
                            }`}
                          />
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>

              <div
                className="min-w-[480px] grid gap-2 px-2 mt-1.5"
                style={{ gridTemplateColumns: `repeat(${timelinePoints.length}, minmax(44px, 1fr))` }}
              >
                {timelinePoints.map((pt) => {
                  const isSelected = pt.date === capacityDate;
                  return (
                    <button
                      key={pt.date}
                      type="button"
                      onClick={() => setCapacityDate(pt.date)}
                      className={`text-center text-[10px] truncate cursor-pointer ${
                        isSelected ? 'font-black text-blue-800' : 'font-semibold text-slate-500'
                      }`}
                    >
                      {pt.date_vn.slice(0, 5)}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ====================================================================
          HÀNG 1: 4 THẺ CHỈ SỐ KPI TỔNG QUAN (BẤM VÀO ĐỂ CHUYỂN NHANH TAB)
         ==================================================================== */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <button
          type="button"
          onClick={() => onNavigateTab('teachers')}
          className="text-left bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-sm hover:shadow-md hover:border-blue-300 transition group cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="p-2 rounded-xl bg-blue-50 text-blue-700 group-hover:bg-blue-600 group-hover:text-white transition">
              <Car className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-bold text-blue-700 flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
              Quản lý <ArrowRight className="w-3 h-3" />
            </span>
          </div>
          <div className="text-xs font-semibold text-slate-500">Giáo Viên & Xe Tập Lái</div>
          <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
            <span className="text-2xl sm:text-3xl font-black text-slate-900">
              {metrics.totalTeachers}
            </span>
            <span className="text-xs font-bold text-slate-500">GV</span>
            <span className="text-slate-300">•</span>
            <span className="text-base sm:text-lg font-extrabold text-blue-700">
              {metrics.totalVehicles}
            </span>
            <span className="text-xs font-semibold text-slate-500">xe</span>
          </div>
          <div className="mt-2 text-[11px] text-emerald-700 font-semibold">
            ✓ {metrics.readyTeachers} GV sẵn sàng lên khóa
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('groups')}
          className="text-left bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-sm hover:shadow-md hover:border-indigo-300 transition group cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="p-2 rounded-xl bg-indigo-50 text-indigo-700 group-hover:bg-indigo-600 group-hover:text-white transition">
              <Building2 className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-bold text-indigo-700 flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
              Quản lý <ArrowRight className="w-3 h-3" />
            </span>
          </div>
          <div className="text-xs font-semibold text-slate-500">Nhóm Giáo Viên</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-slate-900">
              {metrics.totalGroups}
            </span>
            <span className="text-xs font-bold text-slate-500">nhóm</span>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] flex-wrap">
            <span className="text-emerald-700 font-semibold">{metrics.groupsWithHKD} có HKD</span>
            {metrics.attentionGroups.length > 0 && (
              <span className="text-red-600 font-bold">
                • ⚠ {metrics.attentionGroups.length} vắng ≥3 khóa
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('courses')}
          className="text-left bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-sm hover:shadow-md hover:border-emerald-300 transition group cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="p-2 rounded-xl bg-emerald-50 text-emerald-700 group-hover:bg-emerald-600 group-hover:text-white transition">
              <Calendar className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-bold text-emerald-700 flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
              Quản lý <ArrowRight className="w-3 h-3" />
            </span>
          </div>
          <div className="text-xs font-semibold text-slate-500">Khóa Khai Giảng & Lên Khóa</div>
          <div className="mt-1 flex items-baseline gap-1.5 flex-wrap">
            <span className="text-2xl sm:text-3xl font-black text-slate-900">
              {metrics.totalCourses}
            </span>
            <span className="text-xs font-bold text-slate-500">khóa</span>
            <span className="text-slate-300">•</span>
            <span className="text-base sm:text-lg font-extrabold text-emerald-700">
              {metrics.totalAllocatedStudents}
            </span>
            <span className="text-xs font-semibold text-slate-500">HV</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-600 font-medium">
            {metrics.totalAllocations} lượt lên • {metrics.borrowedAllocCount} lượt mượn
          </div>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('users')}
          className="text-left bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-sm hover:shadow-md hover:border-amber-400 transition group cursor-pointer"
        >
          <div className="flex items-center justify-between gap-2 mb-2.5">
            <div className="p-2 rounded-xl bg-amber-50 text-amber-700 group-hover:bg-amber-500 group-hover:text-slate-950 transition">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <span className="text-[11px] font-bold text-amber-800 flex items-center gap-0.5 opacity-80 group-hover:opacity-100">
              Quản lý <ArrowRight className="w-3 h-3" />
            </span>
          </div>
          <div className="text-xs font-semibold text-slate-500">Tài Khoản Nội Bộ</div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-2xl sm:text-3xl font-black text-slate-900">
              {metrics.totalUsers}
            </span>
            <span className="text-xs font-bold text-slate-500">tài khoản</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-600 font-medium">
            {metrics.adminUsersCount} Admin •{' '}
            <strong className="text-emerald-700">{metrics.totalOnlineSessions} online</strong>
            {metrics.lockedUsersCount > 0 && (
              <span className="text-red-600 font-bold"> • {metrics.lockedUsersCount} khóa</span>
            )}
          </div>
        </button>
      </div>

      {/* ====================================================================
          HÀNG 2: BIỂU ĐỒ CỘT HỌC VIÊN THEO KHÓA + BIỂU ĐỒ DONUT CƠ CẤU HẠNG XE
         ==================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        <div className="lg:col-span-7 bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-sm flex flex-col justify-between">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-blue-50 text-blue-700 rounded-lg">
                <BarChart3 className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Biểu Đồ Học Viên Theo Khóa Khai Giảng
                </h3>
                <p className="text-[11px] text-slate-500">
                  Thống kê tối đa 10 khóa gần nhất (chạm hoặc di chuột vào cột để xem chi tiết)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('courses')}
              className="text-xs font-bold text-blue-700 hover:text-blue-900 inline-flex items-center gap-1 self-start sm:self-auto cursor-pointer"
            >
              Xem khóa <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {courseChartData.items.length === 0 ? (
            <div className="py-10 px-4 bg-slate-50 rounded-xl border border-dashed border-slate-300 text-center space-y-2">
              <Calendar className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-semibold text-slate-600">
                Chưa có khóa khai giảng nào được tạo
              </p>
              <button
                type="button"
                onClick={() => onNavigateTab('courses')}
                className="px-3.5 py-1.5 bg-blue-700 hover:bg-blue-800 text-white text-xs font-bold rounded-lg cursor-pointer"
              >
                + Tạo Khóa Khai Giảng Đầu Tiên
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="relative pt-4 pb-1">
                <div className="relative h-52 flex items-end gap-2 sm:gap-3 px-1 sm:px-2 border-b border-slate-200">
                  {[0.25, 0.5, 0.75, 1].map((ratio) => (
                    <div
                      key={ratio}
                      style={{ bottom: `${ratio * 100}%` }}
                      className="absolute left-0 right-0 border-t border-dashed border-slate-200 pointer-events-none"
                    >
                      <span className="absolute -top-2.5 left-0 text-[10px] font-semibold text-slate-400 bg-white pr-1">
                        {Math.round(courseChartData.yMax * ratio)}
                      </span>
                    </div>
                  ))}

                  {courseChartData.items.map((c) => {
                    const heightPct = Math.max(
                      6,
                      Math.round((c.total_students / courseChartData.yMax) * 100)
                    );
                    const isFocused = activeHoveredCourse?.id === c.id;
                    const isRented = c.training_center === 'RENTED';
                    const barColor = isRented
                      ? isFocused
                        ? 'from-purple-700 to-fuchsia-500'
                        : 'from-purple-600/85 to-purple-400/85'
                      : isFocused
                      ? 'from-blue-700 to-indigo-500'
                      : 'from-blue-600/85 to-blue-400/85';

                    return (
                      <button
                        key={c.id}
                        type="button"
                        onMouseEnter={() => setHoveredCourseId(c.id)}
                        onClick={() => setHoveredCourseId(c.id)}
                        className="relative z-10 flex-1 h-full flex flex-col justify-end items-center group cursor-pointer min-w-[28px]"
                      >
                        <span
                          className={`text-[11px] font-extrabold mb-1 transition ${
                            isFocused ? 'text-slate-950 scale-110' : 'text-slate-600'
                          }`}
                        >
                          {c.total_students}
                        </span>
                        <div
                          style={{ height: `${heightPct}%` }}
                          className={`w-full max-w-[44px] rounded-t-lg bg-gradient-to-t ${barColor} transition-all duration-300 ${
                            isFocused ? 'ring-2 ring-amber-400 shadow-md' : 'hover:opacity-100'
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-start gap-2 sm:gap-3 px-1 sm:px-2 mt-2">
                  {courseChartData.items.map((c) => {
                    const isFocused = activeHoveredCourse?.id === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => setHoveredCourseId(c.id)}
                        className="flex-1 text-center min-w-[28px] cursor-pointer"
                      >
                        <div
                          className={`text-[10px] sm:text-[11px] truncate ${
                            isFocused ? 'font-black text-blue-800' : 'font-semibold text-slate-600'
                          }`}
                          title={c.course_name}
                        >
                          {c.course_name}
                        </div>
                        <div className="text-[10px] text-slate-400">{c.shortDate}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {activeHoveredCourse && (
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 bg-blue-700 text-white font-bold rounded text-[11px]">
                      {activeHoveredCourse.course_name}
                    </span>
                    <span
                      className={`px-2 py-0.5 font-bold rounded text-[11px] ${
                        activeHoveredCourse.training_center === 'RENTED'
                          ? 'bg-purple-100 text-purple-900 border border-purple-300'
                          : 'bg-blue-100 text-blue-900 border border-blue-300'
                      }`}
                    >
                      {activeHoveredCourse.training_center === 'RENTED'
                        ? 'TT Thuê (250)'
                        : 'TT Chính (1.000)'}
                    </span>
                    <span className="text-slate-600">
                      KG: <strong>{formatDateVN(activeHoveredCourse.opening_date)}</strong>
                      {activeHoveredCourse.closing_date
                        ? ` → BG: ${formatDateVN(activeHoveredCourse.closing_date)}`
                        : ''}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 text-slate-700 font-semibold">
                    <span>
                      <strong className="text-blue-700">{activeHoveredCourse.total_students}</strong> HV
                    </span>
                    <span>
                      <strong>{activeHoveredCourse.alloc_count}</strong> lượt xe
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* BIỂU ĐỒ 2: Cơ cấu Xe theo Hạng B1 / B2 / C1 */}
        <div className="lg:col-span-5 bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-sm flex flex-col justify-between">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-purple-50 text-purple-700 rounded-lg">
                <PieChart className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Cơ Cấu Xe Theo Hạng Đào Tạo
                </h3>
                <p className="text-[11px] text-slate-500">
                  Phân bố toàn bộ xe tập lái theo hạng B1, B2, C1
                </p>
              </div>
            </div>
          </div>

          {vehicleClassBreakdown.total === 0 ? (
            <div className="py-10 px-4 bg-slate-50 rounded-xl border border-dashed border-slate-300 text-center text-xs text-slate-500">
              Chưa có dữ liệu xe đào tạo trong hệ thống.
            </div>
          ) : (
            <div className="flex flex-col sm:flex-row lg:flex-col xl:flex-row items-center gap-5 my-auto">
              <div className="relative w-40 h-40 shrink-0 flex items-center justify-center">
                <svg viewBox="0 0 150 150" className="w-full h-full -rotate-90">
                  <circle
                    cx="75"
                    cy="75"
                    r={vehicleClassBreakdown.radius}
                    fill="none"
                    stroke="#f1f5f9"
                    strokeWidth="22"
                  />
                  {vehicleClassBreakdown.slices.map((s) => {
                    const isActive = hoveredClassKey === s.key;
                    return (
                      <circle
                        key={s.key}
                        cx="75"
                        cy="75"
                        r={vehicleClassBreakdown.radius}
                        fill="none"
                        stroke={s.color}
                        strokeWidth={isActive ? '26' : '22'}
                        strokeDasharray={s.dashArray}
                        strokeDashoffset={s.dashOffset}
                        className="transition-all duration-300 cursor-pointer"
                        onMouseEnter={() => setHoveredClassKey(s.key)}
                        onMouseLeave={() => setHoveredClassKey(null)}
                      />
                    );
                  })}
                </svg>
                <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none">
                  <span className="text-2xl font-black text-slate-900 leading-none">
                    {hoveredClassKey
                      ? vehicleClassBreakdown.slices.find((s) => s.key === hoveredClassKey)
                          ?.count || 0
                      : vehicleClassBreakdown.total}
                  </span>
                  <span className="text-[11px] font-bold text-slate-500 mt-1">
                    {hoveredClassKey ? `Xe Hạng ${hoveredClassKey}` : 'Tổng số xe'}
                  </span>
                </div>
              </div>

              <div className="flex-1 w-full space-y-2">
                {vehicleClassBreakdown.slices.map((s) => {
                  const isActive = hoveredClassKey === s.key;
                  return (
                    <div
                      key={s.key}
                      onMouseEnter={() => setHoveredClassKey(s.key)}
                      onMouseLeave={() => setHoveredClassKey(null)}
                      className={`p-2.5 rounded-xl border flex items-center justify-between gap-2 text-xs transition cursor-pointer ${
                        isActive
                          ? 'bg-slate-50 border-slate-400 shadow-2xs'
                          : 'bg-white border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className={`w-3 h-3 rounded-full shrink-0 ${s.bgClass}`} />
                        <span className="font-bold text-slate-800 truncate">{s.label}</span>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-black text-slate-900">{s.count} xe</span>
                        <span
                          className={`px-1.5 py-0.5 rounded border text-[10px] font-bold ${s.lightClass}`}
                        >
                          {s.percent}%
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ====================================================================
          HÀNG 3: CÔNG SUẤT TOP NHÓM GV + TÌNH TRẠNG TUÂN THỦ HKD / 3T-6T
         ==================================================================== */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
        <div className="lg:col-span-6 bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-sm">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2">
              <div className="p-1.5 bg-indigo-50 text-indigo-700 rounded-lg">
                <Users className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-sm sm:text-base font-bold text-slate-900">
                  Top Nhóm Giáo Viên Theo Định Mức (Chu Kỳ 6 Tuần)
                </h3>
                <p className="text-[11px] text-slate-500">
                  Toàn trung tâm: <strong>{metrics.totalSystemUsedQuota}</strong> đã lên /{' '}
                  <strong>{metrics.totalSystemMaxQuota}</strong> HV định mức (còn{' '}
                  <strong className="text-emerald-700">{metrics.totalSystemRemainingQuota} HV</strong>)
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => onNavigateTab('groups')}
              className="text-xs font-bold text-indigo-700 hover:text-indigo-900 inline-flex items-center gap-1 shrink-0 cursor-pointer"
            >
              Tất cả <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {topGroupsData.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">Chưa có nhóm giáo viên nào.</div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center gap-4 text-[11px] font-semibold text-slate-600">
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-blue-600" /> Đã lên (trong 6T)
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="w-2.5 h-2.5 rounded-sm bg-emerald-400" /> Còn lại được lên
                </span>
              </div>

              {topGroupsData.map((g) => {
                const maxQ = Number(g.total_max_quota || 0);
                const usedQ = Number(g.total_used_quota || 0);
                const remQ = Number(g.total_remaining_quota || 0);
                const barWidthPct =
                  maxQ > 0 ? Math.max(8, Math.round((maxQ / maxGroupQuota) * 100)) : 4;
                const usedInsidePct = maxQ > 0 ? Math.round((usedQ / maxQ) * 100) : 0;

                return (
                  <div key={g.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="font-bold text-slate-800 truncate" title={g.name}>
                          {g.name}
                        </span>
                        <span className="text-[10px] text-slate-400 shrink-0">
                          ({g.teacher_count || 0} GV)
                        </span>
                      </div>
                      <span className="text-[11px] font-bold text-slate-700 shrink-0">
                        <span className="text-blue-700">{usedQ}</span> / {maxQ} HV
                      </span>
                    </div>
                    <div className="w-full h-3 bg-slate-100 rounded-full overflow-hidden">
                      <div
                        style={{ width: `${barWidthPct}%` }}
                        className="h-full bg-emerald-400 rounded-full flex overflow-hidden transition-all duration-300"
                        title={`Đã lên: ${usedQ} HV • Còn lại: ${remQ} HV • Tổng định mức: ${maxQ} HV`}
                      >
                        {usedInsidePct > 0 && (
                          <div
                            style={{ width: `${usedInsidePct}%` }}
                            className="h-full bg-blue-600 transition-all duration-300"
                          />
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 bg-white rounded-2xl p-4 sm:p-6 border border-slate-200/90 shadow-sm space-y-5">
          <div className="flex items-center gap-2">
            <div className="p-1.5 bg-emerald-50 text-emerald-700 rounded-lg">
              <Activity className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm sm:text-base font-bold text-slate-900">
                Chỉ Số Vận Hành & Tuân Thủ Trung Tâm
              </h3>
              <p className="text-[11px] text-slate-500">
                Tỷ lệ Hộ Kinh Doanh, trạng thái chu kỳ 3T/6T và cảnh báo nhóm vắng
              </p>
            </div>
          </div>

          <div className="space-y-3">
            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-slate-700">Hộ Kinh Doanh — Nhóm Giáo Viên</span>
                <span className="font-extrabold text-emerald-700">
                  {metrics.groupsWithHKD} / {metrics.totalGroups} nhóm (
                  {pct(metrics.groupsWithHKD, metrics.totalGroups)}%)
                </span>
              </div>
              <div className="w-full h-3 bg-amber-200 rounded-full overflow-hidden">
                <div
                  style={{ width: `${pct(metrics.groupsWithHKD, metrics.totalGroups)}%` }}
                  className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                />
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="font-bold text-slate-700">Hộ Kinh Doanh — Giáo Viên</span>
                <span className="font-extrabold text-emerald-700">
                  {metrics.teachersWithHKD} / {metrics.totalTeachers} GV (
                  {pct(metrics.teachersWithHKD, metrics.totalTeachers)}%)
                </span>
              </div>
              <div className="w-full h-3 bg-amber-200 rounded-full overflow-hidden">
                <div
                  style={{ width: `${pct(metrics.teachersWithHKD, metrics.totalTeachers)}%` }}
                  className="h-full bg-emerald-500 rounded-full transition-all duration-300"
                />
              </div>
            </div>
          </div>

          <div className="pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-bold text-slate-700">
              Trạng Thái Chu Kỳ 3 Tuần / 6 Tuần Của Giáo Viên
            </div>
            {metrics.totalTeachers > 0 ? (
              <>
                <div className="w-full h-4 bg-slate-100 rounded-full overflow-hidden flex">
                  {metrics.readyTeachers > 0 && (
                    <div
                      style={{ width: `${pct(metrics.readyTeachers, metrics.totalTeachers)}%` }}
                      className="h-full bg-emerald-500"
                    />
                  )}
                  {metrics.waiting3WTeachers > 0 && (
                    <div
                      style={{ width: `${pct(metrics.waiting3WTeachers, metrics.totalTeachers)}%` }}
                      className="h-full bg-amber-400"
                    />
                  )}
                  {metrics.waiting6WTeachers > 0 && (
                    <div
                      style={{ width: `${pct(metrics.waiting6WTeachers, metrics.totalTeachers)}%` }}
                      className="h-full bg-rose-500"
                    />
                  )}
                </div>
                <div className="grid grid-cols-3 gap-2 pt-1 text-[11px]">
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200">
                    <div className="text-emerald-700 font-semibold flex items-center gap-1">
                      <CheckCircle2 className="w-3 h-3" /> Sẵn sàng
                    </div>
                    <div className="text-base font-black text-emerald-900">
                      {metrics.readyTeachers} GV
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-amber-50 border border-amber-200">
                    <div className="text-amber-800 font-semibold flex items-center gap-1">
                      <Clock className="w-3 h-3" /> Chờ 3 tuần
                    </div>
                    <div className="text-base font-black text-amber-950">
                      {metrics.waiting3WTeachers} GV
                    </div>
                  </div>
                  <div className="p-2 rounded-lg bg-rose-50 border border-rose-200">
                    <div className="text-rose-700 font-semibold flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> Chờ 6 tuần
                    </div>
                    <div className="text-base font-black text-rose-900">
                      {metrics.waiting6WTeachers} GV
                    </div>
                  </div>
                </div>
              </>
            ) : (
              <p className="text-xs text-slate-400 italic">Chưa có dữ liệu giáo viên.</p>
            )}
          </div>

          <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div
              className={`p-3 rounded-xl border ${
                metrics.attentionGroups.length > 0
                  ? 'bg-red-50 border-red-200'
                  : 'bg-emerald-50 border-emerald-200'
              }`}
            >
              <div className="flex items-center justify-between gap-1 text-xs font-bold">
                <span
                  className={
                    metrics.attentionGroups.length > 0 ? 'text-red-900' : 'text-emerald-900'
                  }
                >
                  Nhóm Vắng ≥ 3 Khóa
                </span>
                <span
                  className={`px-2 py-0.5 rounded-full text-[11px] font-black ${
                    metrics.attentionGroups.length > 0
                      ? 'bg-red-600 text-white'
                      : 'bg-emerald-600 text-white'
                  }`}
                >
                  {metrics.attentionGroups.length}
                </span>
              </div>
              {metrics.attentionGroups.length === 0 ? (
                <p className="text-[11px] text-emerald-700 mt-1">
                  Tất cả nhóm đang duy trì khai giảng đều đặn.
                </p>
              ) : (
                <p className="text-[11px] text-red-800 mt-1 line-clamp-2">
                  {metrics.attentionGroups
                    .slice(0, 3)
                    .map((g) => g.group_name)
                    .join(', ')}
                  {metrics.attentionGroups.length > 3
                    ? ` và ${metrics.attentionGroups.length - 3} nhóm khác`
                    : ''}
                </p>
              )}
            </div>

            <button
              type="button"
              onClick={() => onNavigateTab('allocations')}
              className="text-left p-3 rounded-xl border bg-indigo-50/70 border-indigo-200 hover:bg-indigo-100/70 transition cursor-pointer"
            >
              <div className="flex items-center justify-between gap-1 text-xs font-bold text-indigo-950">
                <span className="flex items-center gap-1">
                  <ArrowLeftRight className="w-3.5 h-3.5 text-indigo-600" />
                  Mượn GV / Xe Liên Nhóm
                </span>
                <span className="px-2 py-0.5 rounded-full bg-indigo-700 text-white text-[11px] font-black">
                  {metrics.borrowedAllocCount}
                </span>
              </div>
              <p className="text-[11px] text-indigo-800 mt-1">
                Trên tổng số <strong>{metrics.totalAllocations}</strong> lượt lên khóa (
                {pct(metrics.borrowedAllocCount, metrics.totalAllocations)}%)
              </p>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
