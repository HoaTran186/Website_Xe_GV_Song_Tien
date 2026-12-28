import React, { useState, useEffect, useMemo } from 'react';
import {
  Database,
  Edit3,
  Trash2,
  PlusCircle,
  RotateCcw,
  Download,
  Upload,
  CheckCircle2,
  AlertTriangle,
  Calendar,
  ArrowLeft,
  Search,
  X,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderOpen,
} from 'lucide-react';
import { api } from '../api/client';
import { downloadTableSampleExcel, parseExcelFileToRows } from './ExcelImportBox';
import ResetPasswordModal from './ResetPasswordModal';
import AdminOverviewDashboard from './AdminOverviewDashboard';
import SearchableSelect from './SearchableSelect';
import { formatDateVN, toISODate, detectCourseClass, normalizeVehicleClass } from '../utils/dateFormat';

function highlightMatch(text, query) {
  if (!text && text !== 0) return '';
  if (!query || !query.trim()) return text;
  const q = query.trim();
  const str = String(text);
  const regex = new RegExp(`(${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi');
  const parts = str.split(regex);
  if (parts.length === 1) return str;
  return parts.map((part, i) =>
    part.toLowerCase() === q.toLowerCase() ? (
      <mark key={i} className="bg-amber-300 text-slate-950 font-bold px-1 py-0.5 rounded shadow-2xs">
        {part}
      </mark>
    ) : (
      part
    )
  );
}

export default function AdminDataManagerTab({
  groups = [],
  teachers = [],
  courses = [],
  attentionReport = null,
  currentUser = null,
  onRefreshAll,
  onBackToUser,
}) {
  const [subTab, setSubTab] = useState('overview');
  const [teacherSearch, setTeacherSearch] = useState('');
  const [teacherTypeFilter, setTeacherTypeFilter] = useState('all'); // 'all' | 'paired' | 'teacher_only' | 'vehicle_only'
  const [teacherClassFilter, setTeacherClassFilter] = useState('ALL'); // 'ALL' | 'B1' | 'B2' | 'C1' | 'C'
  const [teacherHkdFilter, setTeacherHkdFilter] = useState('ALL'); // 'ALL' | 'HAS_HKD' | 'NO_HKD'
  const [expandedTeacherGroupIds, setExpandedTeacherGroupIds] = useState({});
  const [teacherEntryMode, setTeacherEntryMode] = useState('BOTH'); // 'BOTH' | 'TEACHER_ONLY' | 'VEHICLE_ONLY'
  const [groupSearch, setGroupSearch] = useState('');
  const [courseSearch, setCourseSearch] = useState('');
  const [allocSearch, setAllocSearch] = useState('');
  const [allocCourseFilter, setAllocCourseFilter] = useState('ALL');
  const [expandedAllocCourseIds, setExpandedAllocCourseIds] = useState({});
  const [userSearch, setUserSearch] = useState('');

  const [allocations, setAllocations] = useState([]);
  const [userList, setUserList] = useState([]);
  const [resetPwdTargetUser, setResetPwdTargetUser] = useState(null);
  const [backendOutdated, setBackendOutdated] = useState(false);
  const [statusMsg, setStatusMsg] = useState(null);
  const [errorMsg, setErrorMsg] = useState(null);

  // Danh sách toàn bộ Xe lẻ (Nhóm dư xe, chưa gắn giáo viên cố định)
  const spareVehicles = useMemo(() => {
    if (!Array.isArray(groups)) return [];
    return groups.flatMap((g) =>
      (g.spare_vehicles || []).map((sv) => ({
        ...sv,
        group_id: sv.group_id || g.id,
        group_name: sv.group_name || g.name,
        group_has_business_household: Boolean(g.has_business_household),
      }))
    );
  }, [groups]);

  // Danh sách gộp Giáo viên (đủ cặp + dư GV chưa có xe) và Xe lẻ (dư xe chưa có GV)
  const unifiedTeacherVehicleRows = useMemo(() => {
    const teacherRows = (Array.isArray(teachers) ? teachers : []).map((t) => ({
      rowKey: `teacher-${t.id}`,
      rowType: t.vehicle ? 'paired' : 'teacher_only',
      id: t.id,
      teacher: t,
      spareVehicle: null,
      group_id: t.group_id,
      group_name: t.group_name || '',
      full_name: t.full_name || '',
      phone: t.phone || '',
      license_plate: t.vehicle?.license_plate || '',
      vehicle_class: t.vehicle?.vehicle_class || '',
      max_quota: t.vehicle?.max_quota || 5,
      has_business_household: Boolean(t.has_business_household),
    }));

    const spareRows = spareVehicles.map((sv) => ({
      rowKey: `vehicle-${sv.id}`,
      rowType: 'vehicle_only',
      id: sv.id,
      teacher: null,
      spareVehicle: sv,
      group_id: sv.group_id,
      group_name: sv.group_name || '',
      full_name: '',
      phone: '',
      license_plate: sv.license_plate || '',
      vehicle_class: sv.vehicle_class || 'B2',
      max_quota: sv.max_quota || 5,
      has_business_household: Boolean(sv.group_has_business_household),
    }));

    return [...teacherRows, ...spareRows];
  }, [teachers, spareVehicles]);

  const teacherVehicleCounts = useMemo(() => {
    let paired = 0;
    let teacherOnly = 0;
    let vehicleOnly = 0;
    for (const r of unifiedTeacherVehicleRows) {
      if (r.rowType === 'paired') paired += 1;
      else if (r.rowType === 'teacher_only') teacherOnly += 1;
      else vehicleOnly += 1;
    }
    return {
      all: unifiedTeacherVehicleRows.length,
      paired,
      teacherOnly,
      vehicleOnly,
    };
  }, [unifiedTeacherVehicleRows]);

  const filteredTeachers = useMemo(() => {
    const q = teacherSearch.trim().toLowerCase();
    return unifiedTeacherVehicleRows.filter((row) => {
      if (teacherTypeFilter !== 'all' && row.rowType !== teacherTypeFilter) {
        return false;
      }
      if (teacherClassFilter !== 'ALL') {
        if (!row.license_plate) return false;
        const normCls = normalizeVehicleClass(row.vehicle_class || 'B2');
        if (normCls !== teacherClassFilter) return false;
      }
      if (teacherHkdFilter === 'HAS_HKD' && !row.has_business_household) return false;
      if (teacherHkdFilter === 'NO_HKD' && row.has_business_household) return false;

      if (!q) return true;
      const name = row.full_name.toLowerCase();
      const phone = row.phone.toLowerCase();
      const groupName = row.group_name.toLowerCase();
      const plate = row.license_plate.toLowerCase();
      const vClass = row.vehicle_class.toLowerCase();
      const idStr = String(row.id || '');
      const typeLabel =
        row.rowType === 'teacher_only'
          ? 'chưa có xe dư giáo viên'
          : row.rowType === 'vehicle_only'
          ? 'xe lẻ dư xe chưa gắn gv'
          : 'đủ cặp';
      return (
        name.includes(q) ||
        phone.includes(q) ||
        groupName.includes(q) ||
        plate.includes(q) ||
        vClass.includes(q) ||
        idStr.includes(q) ||
        typeLabel.includes(q)
      );
    });
  }, [unifiedTeacherVehicleRows, teacherSearch, teacherTypeFilter, teacherClassFilter, teacherHkdFilter]);

  const groupedTeacherVehicleByGroup = useMemo(() => {
    const map = new Map();
    for (const row of filteredTeachers) {
      const gKey = String(row.group_id || '0');
      if (!map.has(gKey)) {
        map.set(gKey, {
          group_id: row.group_id,
          group_name: row.group_name || 'Chưa phân nhóm',
          items: [],
          pairedCount: 0,
          teacherOnlyCount: 0,
          vehicleOnlyCount: 0,
          classes: new Set(),
        });
      }
      const bucket = map.get(gKey);
      bucket.items.push(row);
      if (row.rowType === 'paired') bucket.pairedCount += 1;
      else if (row.rowType === 'teacher_only') bucket.teacherOnlyCount += 1;
      else if (row.rowType === 'vehicle_only') bucket.vehicleOnlyCount += 1;
      if (row.license_plate) {
        const cls = normalizeVehicleClass(row.vehicle_class || 'B2');
        if (cls) bucket.classes.add(cls);
      }
    }
    return Array.from(map.values())
      .map((b) => ({ ...b, classList: Array.from(b.classes).sort() }))
      .sort((a, b) => String(a.group_name || '').localeCompare(String(b.group_name || ''), 'vi'));
  }, [filteredTeachers]);

  const toggleTeacherGroup = (groupId) => {
    const key = String(groupId);
    setExpandedTeacherGroupIds((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const expandAllTeacherGroups = () => {
    const next = {};
    for (const g of groupedTeacherVehicleByGroup) next[String(g.group_id)] = true;
    setExpandedTeacherGroupIds(next);
  };

  const collapseAllTeacherGroups = () => {
    setExpandedTeacherGroupIds({});
  };

  const filteredGroups = useMemo(() => {
    if (!Array.isArray(groups)) return [];
    const q = groupSearch.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter((g) => {
      const name = (g.name || '').toLowerCase();
      const hkd = (g.business_household_info || '').toLowerCase();
      const notes = (g.notes || '').toLowerCase();
      const idStr = String(g.id || '');
      return name.includes(q) || hkd.includes(q) || notes.includes(q) || idStr.includes(q);
    });
  }, [groups, groupSearch]);

  const filteredCourses = useMemo(() => {
    if (!Array.isArray(courses)) return [];
    const q = courseSearch.trim().toLowerCase();
    if (!q) return courses;
    return courses.filter((c) => {
      const name = (c.course_name || '').toLowerCase();
      const openDate = c.opening_date ? formatDateVN(c.opening_date).toLowerCase() : '';
      const closeDate = c.closing_date ? formatDateVN(c.closing_date).toLowerCase() : '';
      const centerLabel = (c.training_center === 'RENTED' ? 'trung tâm thuê ngoài 250' : 'trung tâm chính sông tiền 1000');
      const notes = (c.notes || '').toLowerCase();
      const idStr = String(c.id || '');
      return (
        name.includes(q) ||
        openDate.includes(q) ||
        closeDate.includes(q) ||
        centerLabel.includes(q) ||
        notes.includes(q) ||
        idStr.includes(q)
      );
    });
  }, [courses, courseSearch]);

  // Toàn bộ danh sách Xe (cả xe gắn GV lẫn xe lẻ) dùng cho Form Bảng 4 (hỗ trợ chọn mượn xe)
  const allVehiclesList = useMemo(() => {
    const teacherCars = (Array.isArray(teachers) ? teachers : [])
      .filter((t) => t.vehicle)
      .map((t) => ({
        id: t.vehicle.id,
        license_plate: t.vehicle.license_plate,
        vehicle_class: t.vehicle.vehicle_class || 'B2',
        group_name: t.group_name || '',
        owner_name: t.full_name || '',
      }));
    const spareCars = spareVehicles.map((sv) => ({
      id: sv.id,
      license_plate: sv.license_plate,
      vehicle_class: sv.vehicle_class || 'B2',
      group_name: sv.group_name || '',
      owner_name: 'Xe lẻ',
    }));
    return [...teacherCars, ...spareCars];
  }, [teachers, spareVehicles]);

  const filteredAllocations = useMemo(() => {
    if (!Array.isArray(allocations)) return [];
    const q = allocSearch.trim().toLowerCase();
    return allocations.filter((a) => {
      if (allocCourseFilter !== 'ALL' && String(a.course_id) !== String(allocCourseFilter)) {
        return false;
      }
      if (!q) return true;
      const tName = (a.teacher_name || '').toLowerCase();
      const cName = (a.course_name || '').toLowerCase();
      const openDateVN = formatDateVN(a.opening_date || '').toLowerCase();
      const gName = (a.group_name || '').toLowerCase();
      const tgName = (a.teacher_group_name || '').toLowerCase();
      const plate = (a.license_plate || '').toLowerCase();
      const borrow = (a.borrow_note || (a.is_borrowed ? 'mượn liên nhóm' : 'nội bộ')).toLowerCase();
      const notes = (a.notes || '').toLowerCase();
      const idStr = String(a.id || '');
      return (
        tName.includes(q) ||
        cName.includes(q) ||
        openDateVN.includes(q) ||
        gName.includes(q) ||
        tgName.includes(q) ||
        plate.includes(q) ||
        borrow.includes(q) ||
        notes.includes(q) ||
        idStr.includes(q)
      );
    });
  }, [allocations, allocSearch, allocCourseFilter]);

  // Danh sách các khóa hiện đang có bản ghi lên khóa (dùng cho dropdown lọc nhanh)
  const allocCourseOptions = useMemo(() => {
    const map = new Map();
    for (const a of Array.isArray(allocations) ? allocations : []) {
      const key = String(a.course_id);
      if (!map.has(key)) {
        map.set(key, {
          course_id: a.course_id,
          course_name: a.course_name || `Khóa #${a.course_id}`,
          opening_date: a.opening_date || '',
          count: 0,
          totalStudents: 0,
        });
      }
      const entry = map.get(key);
      entry.count += 1;
      entry.totalStudents += Number(a.student_count || 0);
    }
    return Array.from(map.values()).sort((a, b) => {
      const dateCmp = String(b.opening_date || '').localeCompare(String(a.opening_date || ''));
      if (dateCmp !== 0) return dateCmp;
      return String(a.course_name || '').localeCompare(String(b.course_name || ''));
    });
  }, [allocations]);

  // Gom các bản ghi lên khóa thành từng Khóa khai giảng (mặc định thu gọn, bấm chọn khóa mới bung chi tiết)
  const groupedAllocationsByCourse = useMemo(() => {
    const map = new Map();
    const courseLookup = new Map((Array.isArray(courses) ? courses : []).map((c) => [Number(c.id), c]));

    for (const a of filteredAllocations) {
      const key = String(a.course_id);
      if (!map.has(key)) {
        const courseObj = courseLookup.get(Number(a.course_id));
        map.set(key, {
          course_id: a.course_id,
          course_name: a.course_name || courseObj?.course_name || `Khóa #${a.course_id}`,
          opening_date: a.opening_date || courseObj?.opening_date || '',
          closing_date: courseObj?.closing_date || a.closing_date || '',
          training_center: a.training_center || courseObj?.training_center || 'MAIN',
          course_class: detectCourseClass(a.course_name || courseObj?.course_name || ''),
          items: [],
          totalStudents: 0,
          borrowedCount: 0,
          pendingUpdateCount: 0,
          groupNames: new Set(),
        });
      }
      const bucket = map.get(key);
      bucket.items.push(a);
      bucket.totalStudents += Number(a.student_count || 0);
      const isPending =
        String(a.borrow_note || '').includes('Chờ cập nhật') ||
        String(a.license_plate || '').toLowerCase().includes('chờ cập nhật') ||
        String(a.teacher_name || '').toLowerCase().includes('chờ cập nhật');
      if (isPending) bucket.pendingUpdateCount += 1;
      if (a.is_borrowed || a.borrow_note) bucket.borrowedCount += 1;
      if (a.group_name) bucket.groupNames.add(a.group_name);
    }

    return Array.from(map.values())
      .map((b) => ({
        ...b,
        groupCount: b.groupNames.size,
      }))
      .sort((a, b) => {
        const dateCmp = String(b.opening_date || '').localeCompare(String(a.opening_date || ''));
        if (dateCmp !== 0) return dateCmp;
        return String(a.course_name || '').localeCompare(String(b.course_name || ''));
      });
  }, [filteredAllocations, courses]);

  const toggleAllocCourse = (courseId) => {
    const key = String(courseId);
    setExpandedAllocCourseIds((prev) => ({
      ...prev,
      [key]: !prev[key],
    }));
  };

  const expandAllAllocCourses = () => {
    const next = {};
    for (const grp of groupedAllocationsByCourse) {
      next[String(grp.course_id)] = true;
    }
    setExpandedAllocCourseIds(next);
  };

  const collapseAllAllocCourses = () => {
    setExpandedAllocCourseIds({});
  };

  const filteredUsers = useMemo(() => {
    if (!Array.isArray(userList)) return [];
    const q = userSearch.trim().toLowerCase();
    if (!q) return userList;
    return userList.filter((u) => {
      const uName = (u.username || '').toLowerCase();
      const fName = (u.full_name || '').toLowerCase();
      const role = (u.role || '').toLowerCase();
      const idStr = String(u.id || '');
      return uName.includes(q) || fName.includes(q) || role.includes(q) || idStr.includes(q);
    });
  }, [userList, userSearch]);

  // State form Nhóm GV
  const [groupForm, setGroupForm] = useState({
    id: null,
    name: '',
    has_business_household: true,
    business_household_info: '',
    notes: '',
  });

  // State form Giáo viên & Xe (hỗ trợ cả GV đủ cặp, GV không có xe và Xe lẻ chưa gắn GV)
  const [teacherForm, setTeacherForm] = useState({
    id: null,
    editingType: null, // null | 'teacher' | 'spare_vehicle'
    group_id: groups[0]?.id || '',
    full_name: '',
    phone: '',
    has_business_household: true,
    license_plate: '',
    vehicle_class: 'B2',
    max_quota: 5,
  });

  // State form Khóa khai giảng
  const [courseForm, setCourseForm] = useState({
    id: null,
    course_name: '',
    opening_date: '',
    closing_date: '',
    training_center: 'MAIN',
    notes: '',
  });

  // State form Bản ghi lên khóa (có Nhóm lên khóa & Xe để hỗ trợ mượn GV/Xe liên nhóm)
  const [allocForm, setAllocForm] = useState({
    id: null,
    course_id: courses[0]?.id || '',
    allocating_group_id: groups[0]?.id || '',
    teacher_id: teachers[0]?.id || '',
    vehicle_id: teachers[0]?.vehicle?.id || '',
    student_count: 2,
    closing_date: '',
    notes: '',
  });

  // State Quản lý Tài khoản người dùng (Chỉ Admin)
  const [userForm, setUserForm] = useState({
    id: null,
    username: '',
    password: '',
    full_name: '',
    role: 'user',
  });

  const loadAllocations = async () => {
    try {
      const list = await api.getAllocations();
      setAllocations(list);
    } catch (err) {
      console.error(err);
    }
  };

  const loadUsers = async () => {
    try {
      const list = await api.getUsers();
      setUserList(list);
    } catch (err) {
      console.error(err);
    }
  };

  useEffect(() => {
    loadAllocations();
    loadUsers();
  }, [courses, teachers]);

  useEffect(() => {
    let active = true;
    api
      .getHealth()
      .then((res) => {
        if (!active) return;
        setBackendOutdated(!res?.features?.mau4_course_match);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  const handleSaveUser = async (e) => {
    e.preventDefault();
    try {
      if (userForm.id) {
        await api.updateUser(userForm.id, {
          full_name: userForm.full_name,
          role: userForm.role,
          password: userForm.password || undefined,
        });
        notify(`Đã cập nhật tài khoản "${userForm.username}" thành công!`);
      } else {
        await api.createUser({
          username: userForm.username,
          password: userForm.password,
          full_name: userForm.full_name,
          role: userForm.role,
        });
        notify(`Đã tạo tài khoản mới "${userForm.username}" thành công!`);
      }
      setUserForm({
        id: null,
        username: '',
        password: '',
        full_name: '',
        role: 'user',
      });
      loadUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteUser = async (id, uName) => {
    if (!window.confirm(`Bạn có chắc chắn muốn xóa tài khoản "${uName}" không?`)) return;
    try {
      await api.deleteUser(id);
      notify(`Đã xóa tài khoản "${uName}".`);
      loadUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleToggleUserActive = async (user) => {
    const nextActive = !user.is_active;
    const actionLabel = nextActive ? 'mở khóa' : 'tạm khóa (đăng xuất ngay mọi thiết bị)';
    if (!window.confirm(`Bạn muốn ${actionLabel} tài khoản "${user.username}"?`)) return;
    try {
      await api.updateUser(user.id, { is_active: nextActive });
      notify(
        nextActive
          ? `Đã mở khóa tài khoản "${user.username}".`
          : `Đã khóa tài khoản "${user.username}" và thu hồi mọi phiên đăng nhập.`
      );
      loadUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleRevokeUserSessions = async (user) => {
    if (
      !window.confirm(
        `Đăng xuất bắt buộc tất cả thiết bị đang sử dụng tài khoản "${user.username}"?`
      )
    ) {
      return;
    }
    try {
      const res = await api.revokeUserSessions(user.id);
      notify(res.message || `Đã thu hồi phiên đăng nhập của "${user.username}".`);
      loadUsers();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const notify = (msg) => {
    setErrorMsg(null);
    setStatusMsg(msg);
    const duration = String(msg || '').includes('bỏ qua') ? 12000 : 5000;
    setTimeout(() => setStatusMsg(null), duration);
  };

  // --- CRUD Nhóm Giáo Viên ---
  const handleSaveGroup = async (e) => {
    e.preventDefault();
    try {
      if (groupForm.id) {
        await api.updateGroup(groupForm.id, groupForm);
        notify(`Đã cập nhật Nhóm giáo viên #${groupForm.id} thành công!`);
      } else {
        await api.createGroup(groupForm);
        notify('Đã thêm Nhóm giáo viên mới thành công!');
      }
      setGroupForm({
        id: null,
        name: '',
        has_business_household: true,
        business_household_info: '',
        notes: '',
      });
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteGroup = async (id, name) => {
    if (!window.confirm(`Xóa nhóm giáo viên "${name}" (sẽ xóa cả giáo viên thuộc nhóm)?`)) return;
    try {
      await api.deleteGroup(id);
      notify(`Đã xóa nhóm "${name}".`);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // --- CRUD Giáo Viên & Xe (Hỗ trợ đầy đủ: Đủ cặp GV+Xe | Dư GV chưa có xe | Dư Xe lẻ chưa gắn GV) ---
  const resetTeacherForm = (keepGroupId = null) => {
    setTeacherForm({
      id: null,
      editingType: null,
      group_id: keepGroupId || groups[0]?.id || '',
      full_name: '',
      phone: '',
      has_business_household: true,
      license_plate: '',
      vehicle_class: 'B2',
      max_quota: 5,
    });
  };

  const handleSaveTeacher = async (e) => {
    e.preventDefault();
    setErrorMsg(null);
    try {
      const targetGroupId = Number(teacherForm.group_id || groups[0]?.id);
      const trimmedTeacher = String(teacherForm.full_name || '').trim();
      const trimmedPlate = String(teacherForm.license_plate || '').trim();

      // 1. Đang chỉnh sửa một Xe lẻ (chưa gắn GV)
      if (teacherForm.id && teacherForm.editingType === 'spare_vehicle') {
        if (!trimmedPlate) {
          setErrorMsg('Vui lòng nhập Biển số xe.');
          return;
        }
        // Nếu Admin nhập thêm tên GV -> tạo GV và ghép vào chính xe lẻ này luôn!
        if (trimmedTeacher) {
          await api.updateVehicle(teacherForm.id, {
            group_id: targetGroupId,
            license_plate: trimmedPlate,
            vehicle_class: teacherForm.vehicle_class || 'B2',
            max_quota: Number(teacherForm.max_quota) || 5,
          });
          await api.createTeacher({
            group_id: targetGroupId,
            full_name: trimmedTeacher,
            phone: teacherForm.phone || '',
            has_business_household: teacherForm.has_business_household,
            license_plate: trimmedPlate,
            vehicle_class: teacherForm.vehicle_class || 'B2',
            max_quota: Number(teacherForm.max_quota) || 5,
          });
          notify(`Đã gắn Giáo viên "${trimmedTeacher}" vào Xe "${trimmedPlate}" thành công!`);
        } else {
          await api.updateVehicle(teacherForm.id, {
            group_id: targetGroupId,
            license_plate: trimmedPlate,
            vehicle_class: teacherForm.vehicle_class || 'B2',
            max_quota: Number(teacherForm.max_quota) || 5,
          });
          notify(`Đã cập nhật thông tin Xe lẻ "${trimmedPlate}" thành công!`);
        }
        resetTeacherForm(targetGroupId);
        onRefreshAll();
        return;
      }

      // 2. Đang chỉnh sửa một Giáo viên:
      // - Để trống Biển số -> tách thành GV không có xe (xe cũ về Xe lẻ của nhóm)
      // - Để trống Tên GV (nhưng vẫn giữ Biển số) -> bỏ GV này, giữ lại Xe làm Xe lẻ của nhóm!
      if (teacherForm.id && teacherForm.editingType === 'teacher') {
        if (!trimmedTeacher && !trimmedPlate) {
          setErrorMsg('Vui lòng nhập ít nhất Họ tên giáo viên hoặc Biển số xe.');
          return;
        }
        if (!trimmedTeacher && trimmedPlate) {
          const currentTeacherObj = teachers.find((t) => Number(t.id) === Number(teacherForm.id));
          if (
            !window.confirm(
              `Bạn muốn bỏ giáo viên "${currentTeacherObj?.full_name || '#' + teacherForm.id}" và chỉ giữ lại xe "${trimmedPlate}" làm Xe lẻ của nhóm?`
            )
          ) {
            return;
          }
          if (currentTeacherObj?.vehicle?.id) {
            await api.updateVehicle(currentTeacherObj.vehicle.id, {
              group_id: targetGroupId,
              teacher_id: null,
              license_plate: trimmedPlate,
              vehicle_class: teacherForm.vehicle_class || 'B2',
              max_quota: Number(teacherForm.max_quota) || 5,
            });
          } else {
            await api.createVehicle({
              group_id: targetGroupId,
              license_plate: trimmedPlate,
              vehicle_class: teacherForm.vehicle_class || 'B2',
              max_quota: Number(teacherForm.max_quota) || 5,
            });
          }
          await api.deleteTeacher(teacherForm.id);
          notify(`Đã bỏ giáo viên và giữ lại Xe lẻ "${trimmedPlate}" cho nhóm thành công!`);
          resetTeacherForm(targetGroupId);
          onRefreshAll();
          return;
        }
        await api.updateTeacher(teacherForm.id, {
          group_id: targetGroupId,
          full_name: trimmedTeacher,
          phone: teacherForm.phone || '',
          has_business_household: teacherForm.has_business_household,
          license_plate: trimmedPlate, // Trống -> tự tách xe về xe lẻ của nhóm
          vehicle_class: teacherForm.vehicle_class || 'B2',
          max_quota: Number(teacherForm.max_quota) || 5,
        });
        notify(
          trimmedPlate
            ? `Đã cập nhật Giáo viên "${trimmedTeacher}" (Xe ${trimmedPlate})!`
            : `Đã cập nhật Giáo viên "${trimmedTeacher}" (không gắn xe riêng — sẽ mượn xe khi lên khóa)!`
        );
        resetTeacherForm(targetGroupId);
        onRefreshAll();
        return;
      }

      // 3. Thêm mới theo 3 chế độ: Đủ cặp | Chỉ thêm GV (dư GV) | Chỉ thêm Xe lẻ (dư Xe)
      const effectiveTeacher = teacherEntryMode === 'VEHICLE_ONLY' ? '' : trimmedTeacher;
      const effectivePlate = teacherEntryMode === 'TEACHER_ONLY' ? '' : trimmedPlate;

      if (teacherEntryMode === 'BOTH' && (!effectiveTeacher || !effectivePlate)) {
        setErrorMsg(
          'Chế độ Đủ Cặp cần nhập cả Họ tên giáo viên và Biển số xe (hoặc chuyển sang chế độ Chỉ Thêm Giáo Viên / Chỉ Thêm Xe Lẻ ở trên).'
        );
        return;
      }
      if (!effectiveTeacher && !effectivePlate) {
        setErrorMsg('Vui lòng nhập Họ tên giáo viên hoặc Biển số xe.');
        return;
      }

      // Trường hợp Chỉ thêm Xe lẻ (Nhóm dư xe, chưa có giáo viên)
      if (!effectiveTeacher && effectivePlate) {
        await api.createVehicle({
          group_id: targetGroupId,
          license_plate: effectivePlate,
          vehicle_class: teacherForm.vehicle_class || 'B2',
          max_quota: Number(teacherForm.max_quota) || 5,
        });
        notify(`Đã thêm Xe lẻ "${effectivePlate}" (dư xe — chưa gắn GV) vào nhóm!`);
        resetTeacherForm(targetGroupId);
        onRefreshAll();
        return;
      }

      // Trường hợp Chỉ thêm Giáo viên (Nhóm dư GV, chưa có xe) HOẶC Đủ cặp GV + Xe
      await api.createTeacher({
        group_id: targetGroupId,
        full_name: effectiveTeacher,
        phone: teacherForm.phone || '',
        has_business_household: teacherForm.has_business_household,
        license_plate: effectivePlate,
        vehicle_class: teacherForm.vehicle_class || 'B2',
        max_quota: Number(teacherForm.max_quota) || 5,
      });
      notify(
        effectivePlate
          ? `Đã thêm Giáo viên "${effectiveTeacher}" kèm Xe "${effectivePlate}" thành công!`
          : `Đã thêm Giáo viên "${effectiveTeacher}" (dư GV — chưa có xe riêng) vào nhóm thành công!`
      );
      resetTeacherForm(targetGroupId);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteTeacher = async (id, name) => {
    if (!window.confirm(`Xóa giáo viên "${name}"?`)) return;
    try {
      await api.deleteTeacher(id);
      notify(`Đã xóa giáo viên "${name}".`);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteSpareVehicle = async (id, plate) => {
    if (!window.confirm(`Xóa xe lẻ "${plate}" khỏi hệ thống?`)) return;
    try {
      await api.deleteVehicle(id);
      notify(`Đã xóa xe lẻ "${plate}".`);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // --- CRUD Khóa Khai Giảng ---
  const handleSaveCourse = async (e) => {
    e.preventDefault();
    try {
      if (courseForm.id) {
        await api.updateCourse(courseForm.id, courseForm);
        notify(`Đã cập nhật Khóa khai giảng #${courseForm.id}!`);
      } else {
        await api.createCourse(courseForm);
        notify('Đã tạo Khóa khai giảng mới!');
      }
      setCourseForm({
        id: null,
        course_name: '',
        opening_date: '',
        closing_date: '',
        training_center: 'MAIN',
        notes: '',
      });
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteCourse = async (id, name) => {
    if (!window.confirm(`Xóa khóa khai giảng "${name}"?`)) return;
    try {
      await api.deleteCourse(id);
      notify(`Đã xóa khóa "${name}".`);
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  // --- CRUD Bản Ghi Lên Khóa ---
  const handleSaveAllocation = async (e) => {
    e.preventDefault();
    try {
      const chosenTeacherId = Number(allocForm.teacher_id || teachers[0]?.id);
      const chosenTeacherObj = teachers.find((t) => Number(t.id) === chosenTeacherId);
      const payload = {
        course_id: Number(allocForm.course_id || courses[0]?.id),
        allocating_group_id: Number(
          allocForm.allocating_group_id || chosenTeacherObj?.group_id || groups[0]?.id
        ),
        teacher_id: chosenTeacherId,
        vehicle_id: Number(
          allocForm.vehicle_id || chosenTeacherObj?.vehicle?.id || allVehiclesList[0]?.id
        ),
        student_count: Number(allocForm.student_count),
        closing_date: allocForm.closing_date,
        notes: allocForm.notes,
        confirm_without_business_household: true,
      };
      if (allocForm.id) {
        await api.updateAllocation(allocForm.id, payload);
        notify(`Đã cập nhật bản ghi lên khóa #${allocForm.id}!`);
      } else {
        await api.createAllocation(payload);
        notify('Đã thêm bản ghi lên khóa mới!');
      }
      setAllocForm({
        id: null,
        course_id: courses[0]?.id || '',
        allocating_group_id: groups[0]?.id || '',
        teacher_id: teachers[0]?.id || '',
        vehicle_id: teachers[0]?.vehicle?.id || '',
        student_count: 2,
        closing_date: '',
        notes: '',
      });
      setExpandedAllocCourseIds((prev) => ({
        ...prev,
        [String(payload.course_id)]: true,
      }));
      await loadAllocations();
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleDeleteAllocation = async (id) => {
    if (!window.confirm('Xóa bản ghi lên khóa này?')) return;
    try {
      await api.deleteAllocation(id);
      notify('Đã xóa bản ghi lên khóa.');
      await loadAllocations();
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleResetSeed = async () => {
    if (!window.confirm('Bạn có chắc chắn muốn XÓA SẠCH toàn bộ dữ liệu hiện tại?')) return;
    try {
      const res = await api.resetSeedData();
      notify(res.message);
      await loadAllocations();
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleExportJSON = async () => {
    try {
      const data = await api.exportAllData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `song_tien_backup_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
    } catch (err) {
      setErrorMsg(err.message);
    }
  };

  const handleImportTableFile = async (tableKey, e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg(null);
    try {
      const rows = await parseExcelFileToRows(file);
      if (!rows || rows.length === 0) {
        setErrorMsg('File Excel/CSV không có dữ liệu.');
        return;
      }
      const res = await api.importTable(tableKey, rows);
      notify(res.message);
      await loadAllocations();
      onRefreshAll();
    } catch (err) {
      setErrorMsg(err.message);
    } finally {
      e.target.value = '';
    }
  };

  const renderTableExcelActions = (tableKey, tableLabel) => (
    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full sm:w-auto mt-2 sm:mt-0">
      <button
        type="button"
        onClick={() => downloadTableSampleExcel(tableKey)}
        className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-900 border border-emerald-400 rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
        Tải Mẫu Excel ({tableLabel})
      </button>
      <label className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-lg text-xs font-bold flex items-center justify-center gap-1 cursor-pointer">
        <Upload className="w-3.5 h-3.5 shrink-0" />
        <span>Nhập File Excel Cho {tableLabel}</span>
        <input
          type="file"
          accept=".xlsx,.xls,.csv"
          onChange={(e) => handleImportTableFile(tableKey, e)}
          className="hidden"
        />
      </label>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Header Admin */}
      <div className="bg-slate-900 text-white rounded-xl sm:rounded-2xl p-4 sm:p-6 shadow-md flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="flex items-start gap-3 sm:gap-3.5">
          <div className="bg-white p-1 rounded-xl shadow shrink-0 flex items-center justify-center">
            <img
              src="/images/logo-song-tien.png"
              alt="Logo Sông Tiền"
              className="w-10 h-10 sm:w-11 sm:h-11 object-contain rounded-lg"
            />
          </div>
          <div>
            <h2 className="text-base sm:text-lg font-bold leading-tight">
              TRUNG TÂM QUẢN TRỊ DỮ LIỆU ADMIN (THÊM • SỬA • XÓA TOÀN BỘ CSDL)
            </h2>
            <p className="text-xs text-slate-300 mt-1">
              Cho phép Admin sửa đổi trực tiếp mọi bảng dữ liệu: Nhóm giáo viên, Giáo viên & Biển số xe, Ngày khai giảng và Lịch sử lên khóa.
            </p>
          </div>
        </div>

        <div className="flex flex-col sm:flex-row gap-2 w-full md:w-auto">
          {onBackToUser && (
            <button
              onClick={onBackToUser}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 shadow transition cursor-pointer"
            >
              <ArrowLeft className="w-4 h-4" />
              ← Về Trang Chính
            </button>
          )}
          <button
            onClick={handleExportJSON}
            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            Xuất JSON Backup
          </button>
          <button
            onClick={handleResetSeed}
            className="px-3.5 py-2 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded-lg flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <RotateCcw className="w-4 h-4" />
            Xóa Trắng Dữ Liệu
          </button>
        </div>
      </div>

      {statusMsg && (
        <div className="p-4 bg-emerald-50 border border-emerald-300 text-emerald-900 rounded-xl text-sm font-semibold flex items-center gap-2">
          <CheckCircle2 className="w-5 h-5 text-emerald-600 shrink-0" />
          <span>{statusMsg}</span>
        </div>
      )}

      {backendOutdated && (
        <div className="p-4 bg-amber-50 border-2 border-amber-400 text-amber-950 rounded-xl text-xs sm:text-sm font-semibold flex items-start gap-2.5 shadow-sm">
          <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
          <div>
            <p className="font-bold text-red-700">
              Cảnh báo: Server Backend (cổng 5000) vẫn đang chạy phiên bản CŨ chưa khởi động lại!
            </p>
            <p className="mt-0.5 text-amber-900 font-medium">
              Nếu bạn upload Excel Mẫu 4 lúc này, Backend cũ sẽ bỏ qua cột Tên khóa &amp; Nhóm giáo viên (tự đổ về khóa đầu tiên cùng ngày). Hãy đóng toàn bộ cửa sổ cmd cũ và mở lại <strong>chay-website.bat</strong> (hoặc đẩy code mới lên Render).
            </p>
          </div>
        </div>
      )}

      {errorMsg && (
        <div className="p-4 bg-red-50 border border-red-300 text-red-900 rounded-xl text-sm font-semibold flex items-center gap-2">
          <AlertTriangle className="w-5 h-5 text-red-600 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Điều Hướng Phân Hệ Quản Trị (Tách riêng từng trang rõ ràng) */}
      <div className="bg-white p-2.5 sm:p-3 rounded-xl sm:rounded-2xl shadow-sm border border-slate-200/80 flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar sm:flex-wrap">
        {[
          { id: 'overview', label: '📊 Tổng Quan & Biểu Đồ' },
          { id: 'courses', label: `1. Khóa Khai Giảng (${courses.length})` },
          {
            id: 'teachers',
            label: `2. Giáo Viên & Xe (${teachers.length + spareVehicles.length})`,
          },
          { id: 'groups', label: `3. Nhóm Giáo Viên (${groups.length})` },
          { id: 'allocations', label: `4. Bản Ghi Lên Khóa (${allocations.length})` },
          { id: 'users', label: `👤 Quản Lý Tài Khoản (${userList.length})` },
        ].map((item) => (
          <button
            key={item.id}
            onClick={() => setSubTab(item.id)}
            className={`px-3 sm:px-4 py-2 rounded-xl text-xs font-bold shrink-0 whitespace-nowrap transition cursor-pointer ${
              subTab === item.id
                ? 'bg-blue-700 text-white shadow-sm'
                : 'bg-slate-50 text-slate-700 border border-slate-200 hover:bg-slate-100 hover:text-blue-900'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      {/* TRANG ĐẦU ADMIN: TỔNG QUAN & BIỂU ĐỒ THỐNG KÊ */}
      {subTab === 'overview' && (
        <AdminOverviewDashboard
          groups={groups}
          teachers={teachers}
          courses={courses}
          allocations={allocations}
          userList={userList}
          attentionReport={attentionReport}
          onNavigateTab={(tabId) => {
            setSubTab(tabId);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      {/* PHÂN HỆ QUẢN LÝ TÀI KHOẢN NGƯỜI DÙNG & PHÂN QUYỀN (CHỈ ADMIN) */}
      {subTab === 'users' && (
        <div className="space-y-4">
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                {userForm.id ? (
                  <>
                    <Edit3 className="w-4 h-4 text-amber-600" />
                    Đang Chỉnh Sửa Tài Khoản: {userForm.username}
                  </>
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4 text-blue-700" />
                    Tạo Tài Khoản Mới & Phân Quyền Truy Cập
                  </>
                )}
              </h3>
            </div>

            <form onSubmit={handleSaveUser} className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Tên Đăng Nhập *
                </label>
                <input
                  type="text"
                  required
                  disabled={Boolean(userForm.id)}
                  value={userForm.username}
                  onChange={(e) => setUserForm({ ...userForm, username: e.target.value.toLowerCase() })}
                  placeholder="VD: tranvan_a"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold disabled:bg-slate-100 disabled:text-slate-500"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  {userForm.id ? 'Mật Khẩu Mới (trống nếu giữ nguyên)' : 'Mật Khẩu (≥ 8 ký tự, chữ & số) *'}
                </label>
                <input
                  type="password"
                  required={!userForm.id}
                  minLength={userForm.id ? undefined : 8}
                  value={userForm.password}
                  onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                  placeholder={userForm.id ? 'Để trống nếu giữ nguyên' : 'Ít nhất 8 ký tự (chữ + số)...'}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Họ Và Tên Người Dùng *
                </label>
                <input
                  type="text"
                  required
                  value={userForm.full_name}
                  onChange={(e) => setUserForm({ ...userForm, full_name: e.target.value })}
                  placeholder="VD: Trần Văn A"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  Quyền Hạn Vào Hệ Thống *
                </label>
                <select
                  value={userForm.role}
                  onChange={(e) => setUserForm({ ...userForm, role: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold bg-white"
                >
                  <option value="user">👤 Người Dùng (Không được vào Admin)</option>
                  <option value="admin">👑 Quản Trị Viên (Vào Admin + Phân quyền)</option>
                </select>
              </div>

              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-lg transition cursor-pointer"
                >
                  {userForm.id ? 'Cập Nhật' : '+ Tạo Tài Khoản'}
                </button>
                {userForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setUserForm({
                        id: null,
                        username: '',
                        password: '',
                        full_name: '',
                        role: 'user',
                      })
                    }
                    className="px-3 py-2 bg-slate-200 text-slate-700 font-bold text-xs rounded-lg hover:bg-slate-300 cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            {/* Header Bảng & Ô Tìm Kiếm Tài Khoản */}
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-800 text-sm">
                  Danh Sách Tài Khoản Hệ Thống
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                  {filteredUsers.length} / {userList.length} tài khoản
                </span>
              </div>

              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={userSearch}
                  onChange={(e) => setUserSearch(e.target.value)}
                  placeholder="Tìm theo Username, Họ tên..."
                  className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs transition"
                />
                {userSearch && (
                  <button
                    onClick={() => setUserSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="p-3">ID</th>
                    <th className="p-3">Tên Đăng Nhập</th>
                    <th className="p-3">Họ Tên</th>
                    <th className="p-3">Quyền Hạn</th>
                    <th className="p-3">Trạng Thái & Phiên Đăng Nhập</th>
                    <th className="p-3 text-right">Thao Tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredUsers.length === 0 ? (
                    <tr>
                      <td colSpan={6} className="p-8 text-center text-slate-400 font-medium">
                        {userSearch
                          ? `Không tìm thấy tài khoản nào khớp với "${userSearch}"`
                          : 'Chưa có tài khoản người dùng nào'}
                      </td>
                    </tr>
                  ) : (
                    filteredUsers.map((u) => (
                      <tr key={u.id} className="hover:bg-slate-50">
                        <td className="p-3 font-bold">#{u.id}</td>
                        <td className="p-3 font-bold text-slate-900 font-mono">
                          {highlightMatch(u.username, userSearch)}
                        </td>
                        <td className="p-3 font-bold text-blue-900">
                          {highlightMatch(u.full_name, userSearch)}
                        </td>
                    <td className="p-3">
                      {u.role === 'admin' ? (
                        <span className="px-2.5 py-1 bg-amber-100 border border-amber-300 text-amber-900 font-black rounded-full text-[11px]">
                          👑 Quản Trị Viên (Admin)
                        </span>
                      ) : (
                        <span className="px-2.5 py-1 bg-blue-50 border border-blue-200 text-blue-800 font-bold rounded-full text-[11px]">
                          👤 Người Dùng (Cán Bộ)
                        </span>
                      )}
                    </td>
                    <td className="p-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        {u.is_active !== false ? (
                          <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 font-bold rounded-full text-[11px]">
                            ✓ Hoạt động
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-red-100 text-red-800 font-bold rounded-full text-[11px]">
                            🔒 Đã khóa
                          </span>
                        )}
                        <span className="px-2 py-0.5 bg-slate-100 text-slate-700 font-semibold rounded-full text-[11px]">
                          {u.active_sessions || 0} thiết bị online
                        </span>
                        {u.must_change_password && (
                          <span className="px-2 py-0.5 bg-amber-100 text-amber-900 border border-amber-300 font-bold rounded-full text-[11px]">
                            Chờ đổi MK tạm
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="p-3 text-right space-x-1.5 whitespace-nowrap">
                      {(!currentUser || Number(currentUser.id) !== Number(u.id)) && (
                        <button
                          onClick={() => setResetPwdTargetUser(u)}
                          className="px-2.5 py-1 bg-indigo-100 hover:bg-indigo-200 text-indigo-900 font-bold rounded cursor-pointer"
                          title="Cấp lại mật khẩu mới khi nhân viên quên mật khẩu"
                        >
                          Cấp lại MK
                        </button>
                      )}
                      <button
                        onClick={() =>
                          setUserForm({
                            id: u.id,
                            username: u.username,
                            password: '',
                            full_name: u.full_name,
                            role: u.role,
                          })
                        }
                        className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold rounded cursor-pointer"
                      >
                        Sửa
                      </button>
                      <button
                        onClick={() => handleToggleUserActive(u)}
                        className={`px-2.5 py-1 font-bold rounded cursor-pointer ${
                          u.is_active !== false
                            ? 'bg-amber-100 hover:bg-amber-200 text-amber-900'
                            : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800'
                        }`}
                      >
                        {u.is_active !== false ? 'Khóa' : 'Mở khóa'}
                      </button>
                      {(u.active_sessions || 0) > 0 && (
                        <button
                          onClick={() => handleRevokeUserSessions(u)}
                          className="px-2.5 py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded cursor-pointer"
                          title="Đăng xuất ngay mọi thiết bị đang đăng nhập tài khoản này"
                        >
                          Đăng xuất TB
                        </button>
                      )}
                      <button
                        onClick={() => handleDeleteUser(u.id, u.username)}
                        className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded cursor-pointer"
                      >
                        Xóa
                      </button>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    )}

      {/* BẢNG 1: SỬA GIÁO VIÊN & XE (HỖ TRỢ ĐỦ CẶP, DƯ GIÁO VIÊN KHÔNG XE, VÀ DƯ XE KHÔNG GV) */}
      {subTab === 'teachers' && (
        <div className="space-y-4">
          <div className="bg-white p-4 sm:p-6 rounded-xl shadow-sm border border-slate-200 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-bold text-slate-900 flex items-center gap-2">
                {teacherForm.id ? (
                  <>
                    <Edit3 className="w-4 h-4 text-amber-600" />
                    {teacherForm.editingType === 'spare_vehicle'
                      ? `Đang Chỉnh Sửa Xe Lẻ #${teacherForm.id} (Nhóm Dư Xe)`
                      : `Đang Chỉnh Sửa Giáo Viên #${teacherForm.id}`}
                  </>
                ) : (
                  <>
                    <PlusCircle className="w-4 h-4 text-blue-700" />
                    Bảng 1: Quản Lý & Nhập Dữ Liệu Giáo Viên & Xe Đào Tạo
                  </>
                )}
              </h3>
              {renderTableExcelActions('teachers', 'Bảng Giáo Viên & Xe')}
            </div>

            {/* Thanh chọn 3 chế độ nhập khi thêm mới: Đủ cặp | Chỉ thêm GV (dư GV) | Chỉ thêm Xe lẻ (dư Xe) */}
            {!teacherForm.id && (
              <div className="flex flex-wrap items-center gap-2 p-2 bg-slate-50 rounded-xl border border-slate-200">
                <span className="text-[11px] font-bold text-slate-500 px-1.5">Chế độ nhập:</span>
                {[
                  {
                    id: 'BOTH',
                    label: '👤 + 🚗 Nhập Đủ Cặp (GV + Xe)',
                    activeClass: 'bg-blue-700 text-white shadow-sm',
                  },
                  {
                    id: 'TEACHER_ONLY',
                    label: '👤 Chỉ Thêm Giáo Viên (Nhóm Dư GV / Không Xe)',
                    activeClass: 'bg-indigo-700 text-white shadow-sm',
                  },
                  {
                    id: 'VEHICLE_ONLY',
                    label: '🚗 Chỉ Thêm Xe Lẻ (Nhóm Dư Xe / Không GV)',
                    activeClass: 'bg-purple-700 text-white shadow-sm',
                  },
                ].map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => {
                      setTeacherEntryMode(m.id);
                      setErrorMsg(null);
                    }}
                    className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                      teacherEntryMode === m.id
                        ? m.activeClass
                        : 'bg-white text-slate-700 border border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            )}

            {/* Gợi ý nhanh theo chế độ đang chọn */}
            {!teacherForm.id && teacherEntryMode === 'TEACHER_ONLY' && (
              <div className="px-3.5 py-2.5 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-900">
                <strong>Chế độ Dư Giáo Viên:</strong> Bạn chỉ cần nhập <strong>Nhóm</strong> và{' '}
                <strong>Họ Tên Giáo Viên</strong> (không cần biển số xe). Khi lên khóa, giáo viên này có thể mượn xe của nhóm hoặc nhóm khác.
              </div>
            )}
            {!teacherForm.id && teacherEntryMode === 'VEHICLE_ONLY' && (
              <div className="px-3.5 py-2.5 bg-purple-50 border border-purple-200 rounded-xl text-xs text-purple-900">
                <strong>Chế độ Dư Xe (Xe lẻ):</strong> Bạn chỉ cần nhập <strong>Nhóm</strong>,{' '}
                <strong>Biển Số Xe</strong> và <strong>Hạng Xe</strong> (không cần tên giáo viên). Xe sẽ xuất hiện ngay trong bảng bên dưới để quản lý và ghép tên GV khi lên khóa.
              </div>
            )}
            {teacherForm.id && teacherForm.editingType === 'teacher' && (
              <div className="px-3.5 py-2.5 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-950">
                <strong>Mẹo chỉnh sửa:</strong> Bạn có thể để trống <strong>Biển Số Xe</strong> (tách xe về Xe lẻ, chỉ giữ GV) <strong>hoặc</strong> xóa trống <strong>Họ Tên Giáo Viên</strong> (bỏ GV này, chỉ giữ lại Xe lẻ cho nhóm).
              </div>
            )}
            {teacherForm.id && teacherForm.editingType === 'spare_vehicle' && (
              <div className="px-3.5 py-2.5 bg-purple-50 border border-purple-200 rounded-xl text-xs text-purple-950">
                <strong>Chỉnh sửa Xe lẻ:</strong> Để trống <strong>Họ Tên Giáo Viên</strong> nếu vẫn giữ là xe dư của nhóm, hoặc nhập tên GV mới nếu muốn gắn cố định xe này cho giáo viên đó.
              </div>
            )}

            <form onSubmit={handleSaveTeacher} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Nhóm Giáo Viên *</label>
                <SearchableSelect
                  value={teacherForm.group_id || groups[0]?.id || ''}
                  onChange={(val) => setTeacherForm({ ...teacherForm, group_id: val })}
                  options={groups.map((g) => ({
                    value: String(g.id),
                    label: g.name,
                  }))}
                  placeholder="Chọn nhóm giáo viên..."
                  searchPlaceholder="Gõ tên nhóm để tìm nhanh..."
                />
              </div>

              {/* Các trường Giáo viên: ẩn khi thêm mới ở chế độ Chỉ Thêm Xe Lẻ */}
              {(teacherForm.id || teacherEntryMode !== 'VEHICLE_ONLY') && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {teacherForm.editingType === 'spare_vehicle'
                        ? 'Gắn Thêm Tên GV (Để trống nếu giữ Xe lẻ)'
                        : teacherForm.editingType === 'teacher'
                        ? 'Họ Tên GV (Xóa trống để chỉ giữ lại Xe)'
                        : 'Họ Tên Giáo Viên *'}
                    </label>
                    <input
                      type="text"
                      required={!teacherForm.id && teacherEntryMode !== 'VEHICLE_ONLY'}
                      value={teacherForm.full_name}
                      onChange={(e) => setTeacherForm({ ...teacherForm, full_name: e.target.value })}
                      placeholder={
                        teacherForm.editingType === 'spare_vehicle'
                          ? 'Trống = giữ xe lẻ; nhập tên để gắn GV...'
                          : teacherForm.editingType === 'teacher'
                          ? 'Xóa trống để bỏ GV, chỉ giữ lại Xe lẻ...'
                          : 'VD: Nguyễn Văn Hải...'
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Số Điện Thoại</label>
                    <input
                      type="text"
                      value={teacherForm.phone}
                      onChange={(e) => setTeacherForm({ ...teacherForm, phone: e.target.value })}
                      placeholder="0909..."
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Trạng Thái Hộ Kinh Doanh</label>
                    <select
                      value={teacherForm.has_business_household ? '1' : '0'}
                      onChange={(e) =>
                        setTeacherForm({ ...teacherForm, has_business_household: e.target.value === '1' })
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="1">Đã có Hộ Kinh Doanh</option>
                      <option value="0">Chưa có Hộ Kinh Doanh</option>
                    </select>
                  </div>
                </>
              )}

              {/* Các trường Xe: ẩn khi thêm mới ở chế độ Chỉ Thêm Giáo Viên (Dư GV) */}
              {(teacherForm.id || teacherEntryMode !== 'TEACHER_ONLY') && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">
                      {teacherForm.editingType === 'teacher'
                        ? 'Biển Số Xe (Để trống nếu GV không có xe)'
                        : 'Biển Số Xe *'}
                    </label>
                    <input
                      type="text"
                      required={
                        teacherForm.editingType === 'spare_vehicle' ||
                        (!teacherForm.id && teacherEntryMode !== 'TEACHER_ONLY')
                      }
                      value={teacherForm.license_plate}
                      onChange={(e) => setTeacherForm({ ...teacherForm, license_plate: e.target.value })}
                      placeholder={
                        teacherForm.editingType === 'teacher'
                          ? '63A-123.45 (hoặc trống nếu chưa có xe)'
                          : '63A-123.45'
                      }
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold uppercase"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Hạng Xe</label>
                    <select
                      value={teacherForm.vehicle_class}
                      onChange={(e) => setTeacherForm({ ...teacherForm, vehicle_class: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                    >
                      <option value="B1">Hạng B1 (Khóa B.01K...)</option>
                      <option value="B2">Hạng B2 (Khóa BK...)</option>
                      <option value="C1">Hạng C1 (Khóa C1K...)</option>
                      <option value="C">Hạng C</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Định Mức HV (Mặc định 5)</label>
                    <input
                      type="number"
                      min={1}
                      max={15}
                      value={teacherForm.max_quota}
                      onChange={(e) => setTeacherForm({ ...teacherForm, max_quota: e.target.value })}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                    />
                  </div>
                </>
              )}

              <div className="flex gap-2">
                <button
                  type="submit"
                  className={`flex-1 py-2 text-white font-bold text-xs rounded-lg transition cursor-pointer ${
                    !teacherForm.id && teacherEntryMode === 'TEACHER_ONLY'
                      ? 'bg-indigo-700 hover:bg-indigo-800'
                      : !teacherForm.id && teacherEntryMode === 'VEHICLE_ONLY'
                      ? 'bg-purple-700 hover:bg-purple-800'
                      : 'bg-blue-700 hover:bg-blue-800'
                  }`}
                >
                  {teacherForm.id
                    ? teacherForm.editingType === 'spare_vehicle'
                      ? 'Cập Nhật Xe Lẻ'
                      : 'Cập Nhật Giáo Viên'
                    : teacherEntryMode === 'TEACHER_ONLY'
                    ? '+ Thêm Giáo Viên (Không Xe)'
                    : teacherEntryMode === 'VEHICLE_ONLY'
                    ? '+ Thêm Xe Lẻ (Không GV)'
                    : '+ Thêm Mới Đủ Cặp'}
                </button>
                {teacherForm.id && (
                  <button
                    type="button"
                    onClick={() => resetTeacherForm()}
                    className="px-3 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            {/* Thanh Tìm Kiếm & Bộ Lọc Phân Loại (Đủ cặp / Dư GV / Dư Xe) */}
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 space-y-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-slate-800 text-sm">
                    Danh Sách Giáo Viên &amp; Xe Theo Từng Nhóm
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                    {groupedTeacherVehicleByGroup.length} nhóm • {filteredTeachers.length} / {teacherVehicleCounts.all} mục
                  </span>
                  {groupedTeacherVehicleByGroup.length > 0 && (
                    <div className="flex items-center gap-1 ml-1">
                      <button
                        type="button"
                        onClick={expandAllTeacherGroups}
                        className="px-2 py-1 text-[11px] font-bold bg-white hover:bg-blue-50 text-blue-700 border border-slate-300 rounded-md cursor-pointer transition"
                      >
                        Mở tất cả
                      </button>
                      <button
                        type="button"
                        onClick={collapseAllTeacherGroups}
                        className="px-2 py-1 text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-md cursor-pointer transition"
                      >
                        Thu gọn tất cả
                      </button>
                    </div>
                  )}
                </div>

                <div className="relative w-full sm:w-80">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={teacherSearch}
                    onChange={(e) => setTeacherSearch(e.target.value)}
                    placeholder="Tìm theo Tên GV, Biển số xe, SĐT, Nhóm..."
                    className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs transition"
                  />
                  {teacherSearch && (
                    <button
                      onClick={() => setTeacherSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Bộ lọc nhanh theo loại bản ghi + Hạng xe + HKD */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar sm:flex-wrap">
                  {[
                    { id: 'all', label: `Tất cả (${teacherVehicleCounts.all})` },
                    { id: 'paired', label: `Đủ cặp (${teacherVehicleCounts.paired})` },
                    { id: 'teacher_only', label: `👤 Dư GV (${teacherVehicleCounts.teacherOnly})` },
                    { id: 'vehicle_only', label: `🚗 Xe lẻ (${teacherVehicleCounts.vehicleOnly})` },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTeacherTypeFilter(f.id)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold shrink-0 whitespace-nowrap transition cursor-pointer ${
                        teacherTypeFilter === f.id
                          ? 'bg-slate-900 text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>

                <div className="h-4 w-px bg-slate-300 hidden sm:block" />

                <div className="flex items-center gap-1 flex-wrap">
                  <span className="text-[11px] font-bold text-slate-500 mr-0.5">Hạng xe:</span>
                  {[
                    { id: 'ALL', label: 'Tất cả' },
                    { id: 'B1', label: 'B1' },
                    { id: 'B2', label: 'B2' },
                    { id: 'C1', label: 'C1' },
                    { id: 'C', label: 'C' },
                  ].map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setTeacherClassFilter(c.id)}
                      className={`px-2 py-1 rounded-md text-[11px] font-bold transition cursor-pointer ${
                        teacherClassFilter === c.id
                          ? 'bg-blue-700 text-white shadow-2xs'
                          : 'bg-white text-slate-600 border border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      {c.label}
                    </button>
                  ))}
                </div>

                <select
                  value={teacherHkdFilter}
                  onChange={(e) => setTeacherHkdFilter(e.target.value)}
                  className="px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-[11px] font-bold text-slate-700 outline-none"
                >
                  <option value="ALL">HKD: Tất cả</option>
                  <option value="HAS_HKD">HKD: Đã có HKD</option>
                  <option value="NO_HKD">HKD: Chưa có HKD</option>
                </select>

                {(teacherTypeFilter !== 'all' ||
                  teacherClassFilter !== 'ALL' ||
                  teacherHkdFilter !== 'ALL' ||
                  teacherSearch.trim() !== '') && (
                  <button
                    type="button"
                    onClick={() => {
                      setTeacherTypeFilter('all');
                      setTeacherClassFilter('ALL');
                      setTeacherHkdFilter('ALL');
                      setTeacherSearch('');
                    }}
                    className="px-2 py-1 text-[11px] font-bold text-red-700 bg-red-50 hover:bg-red-100 border border-red-200 rounded-md cursor-pointer"
                  >
                    ✕ Xóa lọc
                  </button>
                )}
              </div>
            </div>

            <div className="p-2.5 sm:p-4 space-y-2 bg-slate-50/50">
              {groupedTeacherVehicleByGroup.length === 0 ? (
                <div className="p-8 text-center text-slate-400 font-medium text-xs bg-white rounded-xl border border-dashed border-slate-300">
                  Không tìm thấy giáo viên hay xe nào khớp với bộ lọc hiện tại.
                </div>
              ) : (
                groupedTeacherVehicleByGroup.map((grp) => {
                  const isExpanded =
                    Boolean(teacherSearch.trim()) ||
                    Boolean(expandedTeacherGroupIds[String(grp.group_id)]);
                  return (
                    <div
                      key={grp.group_id}
                      className={`rounded-xl border transition bg-white ${
                        isExpanded
                          ? 'border-blue-300 shadow-sm ring-1 ring-blue-100'
                          : 'border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleTeacherGroup(grp.group_id)}
                        className={`w-full px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-left transition cursor-pointer rounded-t-xl ${
                          isExpanded
                            ? 'bg-blue-50/75 border-b border-blue-200'
                            : 'bg-white hover:bg-slate-50 rounded-b-xl'
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`p-1 rounded-lg shrink-0 ${
                              isExpanded
                                ? 'bg-blue-700 text-white'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <span className="font-extrabold text-xs sm:text-sm text-slate-900 truncate">
                            {highlightMatch(grp.group_name, teacherSearch)}
                          </span>
                          {grp.classList.length > 0 && (
                            <div className="hidden md:flex items-center gap-1">
                              {grp.classList.map((cls) => (
                                <span
                                  key={cls}
                                  className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 border border-slate-200 font-bold text-[10px]"
                                >
                                  {cls}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 pl-8 sm:pl-0 shrink-0">
                          <span className="px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-900 font-bold text-[11px] whitespace-nowrap">
                            {grp.pairedCount} đủ cặp
                          </span>
                          {grp.teacherOnlyCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-900 font-bold text-[11px] whitespace-nowrap">
                              {grp.teacherOnlyCount} dư GV
                            </span>
                          )}
                          {grp.vehicleOnlyCount > 0 && (
                            <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 font-bold text-[11px] whitespace-nowrap">
                              {grp.vehicleOnlyCount} xe lẻ
                            </span>
                          )}
                          <span className="text-[11px] font-bold text-blue-700 ml-1 whitespace-nowrap">
                            {isExpanded ? 'Thu gọn ▴' : 'Xem chi tiết ▾'}
                          </span>
                        </div>
                      </button>

                      {isExpanded && (
                        <div className="overflow-x-auto rounded-b-xl">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                <th className="p-2.5 whitespace-nowrap">ID</th>
                                <th className="p-2.5">Họ Tên Giáo Viên</th>
                                <th className="p-2.5 whitespace-nowrap">SĐT</th>
                                <th className="p-2.5 whitespace-nowrap">Biển Số Xe</th>
                                <th className="p-2.5 whitespace-nowrap">Hạng</th>
                                <th className="p-2.5 whitespace-nowrap">Định Mức</th>
                                <th className="p-2.5 whitespace-nowrap">Hộ Kinh Doanh</th>
                                <th className="p-2.5 text-right whitespace-nowrap">Sửa / Xóa</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {grp.items.map((row) => (
                                <tr
                                  key={row.rowKey}
                                  className={
                                    row.rowType === 'vehicle_only'
                                      ? 'bg-purple-50/40 hover:bg-purple-50/80'
                                      : row.rowType === 'teacher_only'
                                      ? 'bg-indigo-50/35 hover:bg-indigo-50/75'
                                      : 'hover:bg-slate-50'
                                  }
                                >
                                  <td className="p-2.5 font-bold whitespace-nowrap">
                                    {row.rowType === 'vehicle_only' ? `Xe #${row.id}` : `#${row.id}`}
                                  </td>
                                  <td className="p-2.5 font-bold text-slate-900 whitespace-nowrap">
                                    {row.rowType === 'vehicle_only' ? (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-purple-100 text-purple-900 border border-purple-300 rounded-full text-[11px] font-bold">
                                        🚗 Xe lẻ (Dư xe — Chưa gắn GV)
                                      </span>
                                    ) : (
                                      highlightMatch(row.full_name, teacherSearch)
                                    )}
                                  </td>
                                  <td className="p-2.5 text-slate-600 whitespace-nowrap">
                                    {row.phone ? highlightMatch(row.phone, teacherSearch) : '-'}
                                  </td>
                                  <td className="p-2.5 whitespace-nowrap">
                                    {row.license_plate ? (
                                      <span className="inline-block whitespace-nowrap px-2.5 py-0.5 bg-amber-300 font-bold rounded border border-slate-800">
                                        {highlightMatch(row.license_plate, teacherSearch)}
                                      </span>
                                    ) : (
                                      <span className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-indigo-100 text-indigo-900 border border-indigo-300 rounded-full text-[11px] font-bold">
                                        👤 Chưa có xe riêng
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2.5 font-semibold whitespace-nowrap">
                                    {row.license_plate ? row.vehicle_class || 'B2' : '-'}
                                  </td>
                                  <td className="p-2.5 font-bold whitespace-nowrap">
                                    {row.max_quota || 5} HV
                                  </td>
                                  <td className="p-2.5 whitespace-nowrap">
                                    {row.rowType === 'vehicle_only' ? (
                                      <span className="px-2 py-0.5 bg-slate-100 text-slate-600 rounded font-semibold">
                                        Theo nhóm ({row.has_business_household ? 'Có HKD' : 'Chưa HKD'})
                                      </span>
                                    ) : row.has_business_household ? (
                                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold">
                                        Đã có HKD
                                      </span>
                                    ) : (
                                      <span className="px-2 py-0.5 bg-amber-100 text-amber-900 rounded font-bold">
                                        Chưa có HKD
                                      </span>
                                    )}
                                  </td>
                                  <td className="p-2.5 text-right space-x-1.5 whitespace-nowrap">
                                    {row.rowType === 'vehicle_only' ? (
                                      <>
                                        <button
                                          onClick={() => {
                                            setTeacherForm({
                                              id: row.id,
                                              editingType: 'spare_vehicle',
                                              group_id: row.group_id,
                                              full_name: '',
                                              phone: '',
                                              has_business_household: row.has_business_household,
                                              license_plate: row.license_plate,
                                              vehicle_class: row.vehicle_class || 'B2',
                                              max_quota: row.max_quota || 5,
                                            });
                                            window.scrollTo({ top: 0, behavior: 'smooth' });
                                          }}
                                          className="px-2.5 py-1 bg-purple-100 hover:bg-purple-200 text-purple-900 font-bold rounded cursor-pointer"
                                        >
                                          Sửa / Gắn GV
                                        </button>
                                        <button
                                          onClick={() => handleDeleteSpareVehicle(row.id, row.license_plate)}
                                          className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded cursor-pointer"
                                        >
                                          Xóa
                                        </button>
                                      </>
                                    ) : (
                                      <>
                                        <button
                                          onClick={() => {
                                            setTeacherForm({
                                              id: row.id,
                                              editingType: 'teacher',
                                              group_id: row.group_id,
                                              full_name: row.full_name,
                                              phone: row.phone || '',
                                              has_business_household: row.has_business_household,
                                              license_plate: row.license_plate || '',
                                              vehicle_class: row.vehicle_class || 'B2',
                                              max_quota: row.max_quota || 5,
                                            });
                                            window.scrollTo({ top: 0, behavior: 'smooth' });
                                          }}
                                          className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold rounded cursor-pointer"
                                        >
                                          Sửa
                                        </button>
                                        <button
                                          onClick={() => handleDeleteTeacher(row.id, row.full_name)}
                                          className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded cursor-pointer"
                                        >
                                          Xóa
                                        </button>
                                      </>
                                    )}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}

      {/* BẢNG 2: SỬA NHÓM GIÁO VIÊN */}
      {subTab === 'groups' && (
        <div className="space-y-4">
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {groupForm.id
                  ? `Đang Sửa Nhóm Giáo Viên #${groupForm.id}`
                  : 'Bảng 2: Quản Lý & Nhập Dữ Liệu Nhóm Giáo Viên'}
              </h3>
              {renderTableExcelActions('groups', 'Bảng Nhóm GV')}
            </div>
            <form onSubmit={handleSaveGroup} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 items-end">
              <div className="sm:col-span-2">
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tên Nhóm Giáo Viên *</label>
                <input
                  type="text"
                  required
                  value={groupForm.name}
                  onChange={(e) => setGroupForm({ ...groupForm, name: e.target.value })}
                  placeholder="Tên nhóm..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Mã Hộ Kinh Doanh</label>
                <input
                  type="text"
                  value={groupForm.business_household_info}
                  onChange={(e) =>
                    setGroupForm({ ...groupForm, business_household_info: e.target.value })
                  }
                  placeholder="HKD-ST-..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Trạng Thái HKD</label>
                <select
                  value={groupForm.has_business_household ? '1' : '0'}
                  onChange={(e) =>
                    setGroupForm({ ...groupForm, has_business_household: e.target.value === '1' })
                  }
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs bg-white"
                >
                  <option value="1">Đã có Hộ Kinh Doanh</option>
                  <option value="0">Chưa có Hộ Kinh Doanh</option>
                </select>
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-lg"
                >
                  {groupForm.id ? 'Cập Nhật Nhóm' : '+ Thêm Nhóm'}
                </button>
                {groupForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setGroupForm({
                        id: null,
                        name: '',
                        has_business_household: true,
                        business_household_info: '',
                        notes: '',
                      })
                    }
                    className="px-3 py-2 bg-slate-200 text-slate-700 font-bold text-xs rounded-lg"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            {/* Thanh Tìm Kiếm Trực Tiếp Cho Bảng Nhóm GV */}
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-800 text-sm">
                  Danh Sách Nhóm Giáo Viên & Hộ Kinh Doanh
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                  {filteredGroups.length} / {groups.length} nhóm
                </span>
              </div>

              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={groupSearch}
                  onChange={(e) => setGroupSearch(e.target.value)}
                  placeholder="Tìm theo Tên Nhóm GV, Mã HKD..."
                  className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs transition"
                />
                {groupSearch && (
                  <button
                    onClick={() => setGroupSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="p-3">ID</th>
                    <th className="p-3">Tên Nhóm Giáo Viên</th>
                    <th className="p-3">Hộ Kinh Doanh</th>
                    <th className="p-3">Mã HKD</th>
                    <th className="p-3">Số Giáo Viên</th>
                    <th className="p-3">Số Khóa Bỏ Qua Liên Tiếp</th>
                    <th className="p-3 text-right">Sửa / Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredGroups.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="p-8 text-center text-slate-400 font-medium">
                        {groupSearch
                          ? `Không tìm thấy nhóm giáo viên nào khớp với "${groupSearch}"`
                          : 'Chưa có nhóm giáo viên nào'}
                      </td>
                    </tr>
                  ) : (
                    filteredGroups.map((g) => (
                      <tr key={g.id} className="hover:bg-slate-50">
                        <td className="p-3 font-bold">#{g.id}</td>
                        <td className="p-3 font-bold text-slate-900">
                          {highlightMatch(g.name, groupSearch)}
                        </td>
                        <td className="p-3">
                          {g.has_business_household ? (
                            <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded font-bold">
                              Đã có HKD
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 bg-amber-100 text-amber-900 rounded font-bold">
                              Chưa có HKD
                            </span>
                          )}
                        </td>
                        <td className="p-3">
                          {g.business_household_info ? highlightMatch(g.business_household_info, groupSearch) : '-'}
                        </td>
                    <td className="p-3 font-semibold">{g.teacher_count} GV</td>
                    <td className="p-3 font-bold text-red-600">{g.consecutive_missed_courses} khóa</td>
                    <td className="p-3 text-right space-x-1.5">
                      <button
                        onClick={() =>
                          setGroupForm({
                            id: g.id,
                            name: g.name,
                            has_business_household: g.has_business_household,
                            business_household_info: g.business_household_info || '',
                            notes: g.notes || '',
                          })
                        }
                        className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold rounded"
                      >
                        Sửa
                      </button>
                      <button
                        onClick={() => handleDeleteGroup(g.id, g.name)}
                        className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded"
                      >
                        Xóa
                      </button>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    )}

      {/* BẢNG 3: SỬA KHÓA KHAI GIẢNG */}
      {subTab === 'courses' && (
        <div className="space-y-4">
          <div className="bg-white p-6 rounded-xl shadow-sm border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {courseForm.id
                  ? `Đang Sửa Khóa Khai Giảng #${courseForm.id}`
                  : 'Bảng 3: Quản Lý & Nhập Dữ Liệu Khóa (Ngày) Khai Giảng'}
              </h3>
              {renderTableExcelActions('courses', 'Bảng Khóa Khai Giảng')}
            </div>
            <form onSubmit={handleSaveCourse} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3 items-end">
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Tên Khóa Khai Giảng *</label>
                <input
                  type="text"
                  required
                  value={courseForm.course_name}
                  onChange={(e) => setCourseForm({ ...courseForm, course_name: e.target.value })}
                  placeholder="Khóa K05..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Cơ Sở Đào Tạo</label>
                <label
                  className={`flex items-center gap-2 px-3 py-2 rounded-lg border cursor-pointer transition select-none text-xs font-bold ${
                    courseForm.training_center === 'RENTED'
                      ? 'bg-purple-50 border-purple-400 text-purple-900'
                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-slate-100'
                  }`}
                  title="Tích nếu là khóa thuê sân ngoài (250 HV); bỏ tích là khóa tại TT chính (1.000 HV)"
                >
                  <input
                    type="checkbox"
                    checked={courseForm.training_center === 'RENTED'}
                    onChange={(e) =>
                      setCourseForm({
                        ...courseForm,
                        training_center: e.target.checked ? 'RENTED' : 'MAIN',
                      })
                    }
                    className="w-3.5 h-3.5 rounded accent-purple-700 cursor-pointer shrink-0"
                  />
                  <span className="truncate">
                    {courseForm.training_center === 'RENTED' ? '🏢 Thuê sân ngoài (250)' : 'Thuê sân ngoài?'}
                  </span>
                </label>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Ngày Khai Giảng *</span>
                  <span className="text-[10px] font-normal text-slate-400">dd/mm/yyyy</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    required
                    value={courseForm.opening_date}
                    onChange={(e) => setCourseForm({ ...courseForm, opening_date: e.target.value })}
                    placeholder="VD: 16/11/2026"
                    className="w-full pl-3 pr-9 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-blue-600">
                    <Calendar className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="date"
                    tabIndex={-1}
                    value={toISODate(courseForm.opening_date)}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, opening_date: formatDateVN(e.target.value) })
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 opacity-0 cursor-pointer"
                    title="Chọn ngày khai giảng từ lịch"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1 flex items-center justify-between">
                  <span>Ngày Bế Giảng</span>
                  <span className="text-[10px] font-normal text-slate-400">dd/mm/yyyy</span>
                </label>
                <div className="relative flex items-center">
                  <input
                    type="text"
                    value={courseForm.closing_date || ''}
                    onChange={(e) => setCourseForm({ ...courseForm, closing_date: e.target.value })}
                    placeholder="VD: 20/02/2027"
                    className="w-full pl-3 pr-9 py-2 border border-slate-300 rounded-lg text-xs font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-purple-500"
                  />
                  <div className="absolute right-2.5 top-1/2 -translate-y-1/2 flex items-center pointer-events-none text-purple-600">
                    <Calendar className="w-3.5 h-3.5" />
                  </div>
                  <input
                    type="date"
                    tabIndex={-1}
                    value={toISODate(courseForm.closing_date)}
                    onChange={(e) =>
                      setCourseForm({ ...courseForm, closing_date: formatDateVN(e.target.value) })
                    }
                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 opacity-0 cursor-pointer"
                    title="Chọn ngày bế giảng từ lịch"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Ghi Chú</label>
                <input
                  type="text"
                  value={courseForm.notes}
                  onChange={(e) => setCourseForm({ ...courseForm, notes: e.target.value })}
                  placeholder="Ghi chú..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div className="flex gap-2">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-lg"
                >
                  {courseForm.id ? 'Cập Nhật Khóa' : '+ Thêm Khóa'}
                </button>
                {courseForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setCourseForm({
                        id: null,
                        course_name: '',
                        opening_date: '',
                        closing_date: '',
                        training_center: 'MAIN',
                        notes: '',
                      })
                    }
                    className="px-3 py-2 bg-slate-200 text-slate-700 font-bold text-xs rounded-lg"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            {/* Thanh Tìm Kiếm Trực Tiếp Cho Bảng Khóa Khai Giảng */}
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-800 text-sm">
                  Danh Sách Khóa (Ngày) Khai Giảng
                </span>
                <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold">
                  {filteredCourses.length} / {courses.length} khóa
                </span>
              </div>

              <div className="relative w-full sm:w-80">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={courseSearch}
                  onChange={(e) => setCourseSearch(e.target.value)}
                  placeholder="Tìm theo Tên Khóa (BK...), Ngày mở..."
                  className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs transition"
                />
                {courseSearch && (
                  <button
                    onClick={() => setCourseSearch('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    title="Xóa tìm kiếm"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                    <th className="p-3">ID</th>
                    <th className="p-3">Tên Khóa Khai Giảng</th>
                    <th className="p-3">Trung Tâm Đào Tạo</th>
                    <th className="p-3">Ngày Khai Giảng</th>
                    <th className="p-3">Ngày Bế Giảng</th>
                    <th className="p-3">Tổng Học Viên</th>
                    <th className="p-3">Ghi Chú</th>
                    <th className="p-3 text-right">Sửa / Xóa</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredCourses.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="p-8 text-center text-slate-400 font-medium">
                        {courseSearch
                          ? `Không tìm thấy khóa khai giảng nào khớp với "${courseSearch}"`
                          : 'Chưa có khóa khai giảng nào'}
                      </td>
                    </tr>
                  ) : (
                    filteredCourses.map((c) => (
                      <tr key={c.id} className="hover:bg-slate-50">
                        <td className="p-3 font-bold">#{c.id}</td>
                        <td className="p-3 font-bold text-slate-900">
                          {highlightMatch(c.course_name, courseSearch)}
                        </td>
                        <td className="p-3 whitespace-nowrap">
                          {c.training_center === 'RENTED' ? (
                            <span className="px-2.5 py-0.5 bg-purple-100 text-purple-900 border border-purple-300 rounded-full font-bold text-[11px]">
                              🏢 TT Thuê (250 HV)
                            </span>
                          ) : (
                            <span className="px-2.5 py-0.5 bg-blue-100 text-blue-900 border border-blue-300 rounded-full font-bold text-[11px]">
                              🏫 TT Chính (1.000 HV)
                            </span>
                          )}
                        </td>
                        <td className="p-3 font-bold text-blue-700 whitespace-nowrap">
                          {highlightMatch(formatDateVN(c.opening_date), courseSearch)}
                        </td>
                    <td className="p-3 font-bold text-purple-800 whitespace-nowrap">
                      {c.closing_date ? formatDateVN(c.closing_date) : '-'}
                    </td>
                    <td className="p-3 font-bold">{c.total_students} HV</td>
                    <td className="p-3 text-slate-600">{c.notes || '-'}</td>
                    <td className="p-3 text-right space-x-1.5">
                      <button
                        onClick={() =>
                          setCourseForm({
                            id: c.id,
                            course_name: c.course_name,
                            opening_date: formatDateVN(c.opening_date),
                            closing_date: c.closing_date ? formatDateVN(c.closing_date) : '',
                            training_center: c.training_center || 'MAIN',
                            notes: c.notes || '',
                          })
                        }
                        className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold rounded"
                      >
                        Sửa
                      </button>
                      <button
                        onClick={() => handleDeleteCourse(c.id, c.course_name)}
                        className="px-2.5 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded"
                      >
                        Xóa
                      </button>
                    </td>
                  </tr>
                )))}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    )}

      {/* BẢNG 4: SỬA BẢN GHI LÊN KHÓA */}
      {subTab === 'allocations' && (
        <div className="space-y-4 min-w-0">
          <div className="bg-white p-4 sm:p-6 rounded-xl shadow-sm border border-slate-200">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <h3 className="text-sm font-bold text-slate-900">
                {allocForm.id
                  ? `Đang Chỉnh Sửa Bản Ghi Lên Khóa #${allocForm.id}`
                  : 'Bảng 4: Quản Lý & Nhập Dữ Liệu Bản Ghi Lên Khóa'}
              </h3>
              {renderTableExcelActions('allocations', 'Bảng Lên Khóa')}
            </div>
            <form onSubmit={handleSaveAllocation} className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 items-end">
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Khóa Khai Giảng *</label>
                <SearchableSelect
                  value={allocForm.course_id || courses[0]?.id || ''}
                  onChange={(val) => {
                    const chosenCourse = courses.find((c) => String(c.id) === String(val));
                    const isClassC = detectCourseClass(chosenCourse?.course_name) === 'C';
                    const ttGroup = groups.find((g) => {
                      const n = String(g.name || '')
                        .trim()
                        .toUpperCase()
                        .replace(/[^A-Z0-9]/g, '');
                      return n === 'TT';
                    });
                    const firstClassCVehicle = isClassC
                      ? allVehiclesList.find((v) => normalizeVehicleClass(v.vehicle_class) === 'C')
                      : null;
                    setAllocForm((prev) => ({
                      ...prev,
                      course_id: val,
                      allocating_group_id:
                        isClassC && ttGroup ? String(ttGroup.id) : prev.allocating_group_id,
                      vehicle_id:
                        isClassC && firstClassCVehicle
                          ? String(firstClassCVehicle.id)
                          : prev.vehicle_id,
                    }));
                  }}
                  options={courses.map((c) => ({
                    value: String(c.id),
                    label: `${formatDateVN(c.opening_date)} — ${c.course_name}`,
                    searchText: `${c.course_name} ${formatDateVN(c.opening_date)}`,
                  }))}
                  placeholder="Chọn khóa khai giảng..."
                  searchPlaceholder="Gõ tên khóa hoặc ngày (VD: 26068)..."
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Nhóm Giáo Viên (Nhóm Lên Khóa) *</label>
                <SearchableSelect
                  value={allocForm.allocating_group_id || groups[0]?.id || ''}
                  onChange={(val) => setAllocForm({ ...allocForm, allocating_group_id: val })}
                  options={groups.map((g) => ({
                    value: String(g.id),
                    label: g.name,
                  }))}
                  className="font-semibold"
                  placeholder="Chọn nhóm lên khóa..."
                  searchPlaceholder="Gõ tên nhóm (VD: kim mai, tt)..."
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Giáo Viên *</label>
                <SearchableSelect
                  value={allocForm.teacher_id || teachers[0]?.id || ''}
                  onChange={(nextTId) => {
                    const foundT = teachers.find((x) => Number(x.id) === Number(nextTId));
                    setAllocForm({
                      ...allocForm,
                      teacher_id: nextTId,
                      vehicle_id: foundT?.vehicle?.id ? String(foundT.vehicle.id) : allocForm.vehicle_id,
                    });
                  }}
                  options={teachers.map((t) => ({
                    value: String(t.id),
                    label: t.full_name,
                    subLabel: `${t.group_name}${t.vehicle ? ` • Xe ${t.vehicle.license_plate}` : ''}`,
                    searchText: `${t.full_name} ${t.group_name} ${t.vehicle?.license_plate || ''}`,
                  }))}
                  placeholder="Chọn giáo viên..."
                  searchPlaceholder="Gõ tên giáo viên hoặc biển số..."
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Xe Tập Lái *</label>
                <SearchableSelect
                  value={allocForm.vehicle_id || allVehiclesList[0]?.id || ''}
                  onChange={(val) => setAllocForm({ ...allocForm, vehicle_id: val })}
                  options={allVehiclesList.map((v) => ({
                    value: String(v.id),
                    label: `${v.license_plate} (${v.vehicle_class})`,
                    subLabel: `${v.group_name} • ${v.owner_name}`,
                    searchText: `${v.license_plate} ${v.vehicle_class} ${v.group_name} ${v.owner_name}`,
                  }))}
                  className="font-semibold"
                  placeholder="Chọn xe tập lái..."
                  searchPlaceholder="Gõ biển số (VD: 21543) hoặc tên GV..."
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Số Học Viên Lên *</label>
                <input
                  type="number"
                  min={1}
                  max={10}
                  required
                  value={allocForm.student_count}
                  onChange={(e) => setAllocForm({ ...allocForm, student_count: e.target.value })}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-bold"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Ngày Bế Giảng (dd/mm/yyyy)</label>
                <input
                  type="text"
                  value={allocForm.closing_date || ''}
                  onChange={(e) => setAllocForm({ ...allocForm, closing_date: e.target.value })}
                  placeholder="VD: 20/02/2027"
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs font-semibold"
                />
              </div>
              <div className="min-w-0">
                <label className="block text-xs font-semibold text-slate-700 mb-1 truncate">Ghi Chú</label>
                <input
                  type="text"
                  value={allocForm.notes}
                  onChange={(e) => setAllocForm({ ...allocForm, notes: e.target.value })}
                  placeholder="Ghi chú..."
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs"
                />
              </div>
              <div className="flex gap-2 min-w-0">
                <button
                  type="submit"
                  className="flex-1 py-2 bg-blue-700 hover:bg-blue-800 text-white font-bold text-xs rounded-lg cursor-pointer"
                >
                  {allocForm.id ? 'Cập Nhật Bản Ghi' : '+ Thêm Bản Ghi'}
                </button>
                {allocForm.id && (
                  <button
                    type="button"
                    onClick={() =>
                      setAllocForm({
                        id: null,
                        course_id: courses[0]?.id || '',
                        allocating_group_id: groups[0]?.id || '',
                        teacher_id: teachers[0]?.id || '',
                        vehicle_id: teachers[0]?.vehicle?.id || '',
                        student_count: 2,
                        closing_date: '',
                        notes: '',
                      })
                    }
                    className="px-3 py-2 bg-slate-200 text-slate-700 font-bold text-xs rounded-lg cursor-pointer"
                  >
                    Hủy
                  </button>
                )}
              </div>
            </form>
          </div>

          <div className="bg-white rounded-xl shadow-sm border border-slate-200 overflow-hidden">
            {/* Thanh Tiêu Đề & Bộ Lọc 2 Hàng Gọn Gàng, Không Bị Tràn Hay Cắt */}
            <div className="bg-slate-50 px-4 py-3 border-b border-slate-200 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 min-w-0">
                  <span className="font-bold text-slate-800 text-sm">
                    Danh Sách Bản Ghi Theo Từng Khóa
                  </span>
                  <span className="px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 text-xs font-bold whitespace-nowrap">
                    {groupedAllocationsByCourse.length} khóa • {filteredAllocations.length} / {allocations.length} lượt lên
                  </span>
                </div>

                {groupedAllocationsByCourse.length > 0 && (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={expandAllAllocCourses}
                      className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-blue-50 text-blue-700 border border-slate-300 rounded-lg cursor-pointer transition"
                    >
                      Mở tất cả
                    </button>
                    <button
                      type="button"
                      onClick={collapseAllAllocCourses}
                      className="px-2.5 py-1 text-[11px] font-bold bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg cursor-pointer transition"
                    >
                      Thu gọn tất cả
                    </button>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="min-w-0">
                  <select
                    value={allocCourseFilter}
                    onChange={(e) => {
                      const val = e.target.value;
                      setAllocCourseFilter(val);
                      if (val !== 'ALL') {
                        setExpandedAllocCourseIds((prev) => ({ ...prev, [val]: true }));
                      }
                    }}
                    className="w-full max-w-full px-3 py-2 bg-white border border-slate-300 rounded-lg text-xs font-semibold text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs truncate"
                  >
                    <option value="ALL">Tất cả các khóa ({allocCourseOptions.length} khóa)</option>
                    {allocCourseOptions.map((opt) => (
                      <option key={opt.course_id} value={String(opt.course_id)}>
                        {opt.course_name} — {formatDateVN(opt.opening_date)} ({opt.count} lượt • {opt.totalStudents} HV)
                      </option>
                    ))}
                  </select>
                </div>

                <div className="relative min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={allocSearch}
                    onChange={(e) => setAllocSearch(e.target.value)}
                    placeholder="Tìm theo Tên GV, Biển số xe, Nhóm, Ngày hoặc Tên khóa..."
                    className="w-full pl-9 pr-8 py-2 bg-white border border-slate-300 rounded-lg text-xs placeholder:text-slate-400 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 outline-none shadow-2xs transition"
                  />
                  {allocSearch && (
                    <button
                      onClick={() => setAllocSearch('')}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                      title="Xóa tìm kiếm"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Danh sách từng Khóa khai giảng dạng thu gọn — bấm chọn khóa để mở toàn bộ bản ghi */}
            <div className="p-2.5 sm:p-4 space-y-2.5 bg-slate-50/50">
              {groupedAllocationsByCourse.length === 0 ? (
                <div className="p-8 text-center text-slate-400 font-medium text-xs bg-white rounded-xl border border-dashed border-slate-300">
                  {allocSearch || allocCourseFilter !== 'ALL'
                    ? 'Không tìm thấy bản ghi lên khóa nào khớp với bộ lọc hiện tại.'
                    : 'Chưa có bản ghi lên khóa nào. Hãy nhập file Excel Mẫu 4 hoặc thêm mới ở trên.'}
                </div>
              ) : (
                groupedAllocationsByCourse.map((courseGroup) => {
                  const isExpanded =
                    Boolean(allocSearch.trim()) ||
                    Boolean(expandedAllocCourseIds[String(courseGroup.course_id)]);

                  return (
                    <div
                      key={courseGroup.course_id}
                      className={`rounded-xl border transition bg-white ${
                        isExpanded
                          ? 'border-blue-300 shadow-sm ring-1 ring-blue-100'
                          : 'border-slate-200 hover:border-blue-300'
                      }`}
                    >
                      {/* Header tóm tắt của Khóa — bấm vào để mở / thu gọn toàn bộ danh sách */}
                      <button
                        type="button"
                        onClick={() => toggleAllocCourse(courseGroup.course_id)}
                        className={`w-full px-3 sm:px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-2.5 text-left transition cursor-pointer rounded-t-xl ${
                          isExpanded
                            ? 'bg-blue-50/80 border-b border-blue-200'
                            : 'bg-white hover:bg-slate-50 rounded-b-xl'
                        }`}
                      >
                        <div className="flex items-start sm:items-center gap-2.5 min-w-0 flex-1">
                          <span
                            className={`mt-0.5 sm:mt-0 p-1 rounded-lg shrink-0 ${
                              isExpanded
                                ? 'bg-blue-700 text-white'
                                : 'bg-slate-100 text-slate-600'
                            }`}
                          >
                            {isExpanded ? (
                              <ChevronDown className="w-4 h-4" />
                            ) : (
                              <ChevronRight className="w-4 h-4" />
                            )}
                          </span>
                          <span className="mt-0.5 sm:mt-0 text-blue-700 shrink-0 hidden sm:inline-flex">
                            {isExpanded ? (
                              <FolderOpen className="w-4 h-4" />
                            ) : (
                              <Folder className="w-4 h-4 text-slate-500" />
                            )}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                              <span className="font-extrabold text-sm text-slate-900">
                                {highlightMatch(courseGroup.course_name, allocSearch)}
                              </span>
                              {courseGroup.course_class && (
                                <span className="px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">
                                  Hạng {courseGroup.course_class}
                                </span>
                              )}
                              {courseGroup.training_center === 'RENTED' ? (
                                <span className="px-2 py-0.5 rounded-full bg-purple-100 text-purple-900 border border-purple-200 font-bold text-[10px]">
                                  TT Thuê (250)
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 border border-slate-200 font-semibold text-[10px]">
                                  TT Chính (1.000)
                                </span>
                              )}
                            </div>

                            <div className="text-[11px] text-slate-600 font-medium mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                              <span>
                                Khai giảng:{' '}
                                <strong className="text-blue-700">
                                  {formatDateVN(courseGroup.opening_date)}
                                </strong>
                              </span>
                              {courseGroup.closing_date && (
                                <span>
                                  Bế giảng:{' '}
                                  <strong className="text-purple-800">
                                    {formatDateVN(courseGroup.closing_date)}
                                  </strong>
                                </span>
                              )}
                              <span>{courseGroup.groupCount} nhóm tham gia</span>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pl-8 md:pl-0 shrink-0">
                          <span className="px-2.5 py-1 rounded-full bg-slate-100 text-slate-800 font-bold text-[11px] whitespace-nowrap">
                            {courseGroup.items.length} lượt lên
                          </span>
                          <span className="px-2.5 py-1 rounded-full bg-emerald-100 text-emerald-900 border border-emerald-200 font-extrabold text-[11px] whitespace-nowrap">
                            {courseGroup.totalStudents} HV
                          </span>
                          {courseGroup.pendingUpdateCount > 0 && (
                            <span className="px-2.5 py-1 rounded-full bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-[11px] whitespace-nowrap">
                              ⏳ {courseGroup.pendingUpdateCount} chờ cập nhật GV/Xe
                            </span>
                          )}
                          {courseGroup.borrowedCount > 0 && (
                            <span className="px-2.5 py-1 rounded-full bg-indigo-100 text-indigo-900 border border-indigo-200 font-bold text-[11px] whitespace-nowrap">
                              {courseGroup.borrowedCount} mượn GV/Xe
                            </span>
                          )}
                          <span className="text-[11px] font-bold text-blue-700 ml-0.5 whitespace-nowrap">
                            {isExpanded ? 'Thu gọn ▴' : 'Xem chi tiết ▾'}
                          </span>
                        </div>
                      </button>

                      {/* Nội dung bảng chi tiết chỉ hiển thị khi chọn mở Khóa — cân đối 8 cột gọn đẹp không bị cắt */}
                      {isExpanded && (
                        <div className="overflow-x-auto rounded-b-xl">
                          <table className="w-full text-xs text-left border-collapse">
                            <thead>
                              <tr className="bg-slate-100 text-slate-700 border-b border-slate-200">
                                <th className="py-2.5 px-2.5 w-12 whitespace-nowrap">ID</th>
                                <th className="py-2.5 px-2.5">Nhóm Lên Khóa &amp; GV</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Biển Số Xe</th>
                                <th className="py-2.5 px-2.5">Mượn GV / Xe</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Số HV</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Đủ 3 Tuần</th>
                                <th className="py-2.5 px-2.5 whitespace-nowrap">Quay Đầu 6T</th>
                                <th className="py-2.5 px-2.5 text-right whitespace-nowrap">Sửa / Xóa</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-slate-200">
                              {courseGroup.items.map((a) => {
                                const borrowParts = a.borrow_note
                                  ? String(a.borrow_note)
                                      .split(' • ')
                                      .map((s) => s.trim())
                                      .filter(Boolean)
                                  : [];
                                const isFullOnDate =
                                  Number(a.combined_used_on_date ?? a.student_count) >=
                                  (a.max_quota || 5);
                                const hasCustomClosing =
                                  a.closing_date &&
                                  courseGroup.closing_date &&
                                  a.closing_date !== courseGroup.closing_date;

                                const isPendingRow =
                                  String(a.borrow_note || '').includes('Chờ cập nhật') ||
                                  String(a.license_plate || '').toLowerCase().includes('chờ cập nhật') ||
                                  String(a.teacher_name || '').toLowerCase().includes('chờ cập nhật');

                                return (
                                  <tr
                                    key={a.id}
                                    className={
                                      isPendingRow
                                        ? 'bg-amber-50/70 hover:bg-amber-50'
                                        : a.is_borrowed
                                        ? 'bg-indigo-50/40 hover:bg-indigo-50/70'
                                        : 'hover:bg-slate-50'
                                    }
                                  >
                                    <td className="py-2.5 px-2.5 font-bold text-slate-500 whitespace-nowrap align-middle">
                                      #{a.id}
                                    </td>
                                    <td className="py-2.5 px-2.5 max-w-[230px] align-middle">
                                      <div className="font-bold text-blue-950 leading-snug break-words">
                                        {highlightMatch(a.group_name, allocSearch)}
                                      </div>
                                      <div className="text-[11px] font-semibold text-slate-600 leading-snug mt-0.5">
                                        GV: {highlightMatch(a.teacher_name, allocSearch)}
                                      </div>
                                    </td>
                                    <td className="py-2.5 px-2.5 font-bold whitespace-nowrap align-middle">
                                      <span className="inline-block whitespace-nowrap px-2 py-0.5 bg-amber-300 font-bold rounded border border-slate-800 text-[11px]">
                                        {highlightMatch(a.license_plate, allocSearch)}
                                      </span>
                                    </td>
                                    <td className="py-2.5 px-2.5 max-w-[240px] align-middle">
                                      {a.is_borrowed || borrowParts.length > 0 ? (
                                        <div className="flex flex-col gap-1">
                                          {(borrowParts.length > 0
                                            ? borrowParts
                                            : ['Mượn liên nhóm']
                                          ).map((part, idx) => (
                                            <span
                                              key={idx}
                                              className="inline-block px-2 py-0.5 bg-indigo-100 text-indigo-900 border border-indigo-200 rounded font-semibold text-[11px] leading-snug break-words"
                                            >
                                              {highlightMatch(part, allocSearch)}
                                            </span>
                                          ))}
                                        </div>
                                      ) : (
                                        <span className="inline-flex items-center whitespace-nowrap px-2 py-0.5 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-semibold text-[11px]">
                                          Nội bộ nhóm
                                        </span>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-2.5 font-bold text-emerald-700 whitespace-nowrap align-middle">
                                      <div>{a.student_count} HV</div>
                                      {Number(a.combined_used_on_date ?? a.student_count) > (a.max_quota || 5) && (
                                        <div className="text-[10px] font-bold text-amber-700">
                                          ⚠️ Quay đầu 11T
                                        </div>
                                      )}
                                      {Number(a.combined_used_on_date || a.student_count) >
                                        Number(a.student_count) && (
                                        <div className="text-[10px] font-semibold text-indigo-700">
                                          Ghép: {a.combined_used_on_date}/{a.max_quota || 5} HV
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2.5 px-2.5 whitespace-nowrap align-middle">
                                      {!isFullOnDate ? (
                                        <div>
                                          <div className="font-bold text-blue-800">
                                            {formatDateVN(a.next_eligible_date)}
                                          </div>
                                          <div className="text-[10px] font-semibold text-blue-600">
                                            Còn{' '}
                                            {a.remaining_on_date ??
                                              (a.max_quota || 5) - a.student_count}{' '}
                                            HV
                                          </div>
                                        </div>
                                      ) : Number(a.combined_used_on_date ?? a.student_count) > (a.max_quota || 5) ? (
                                        <div>
                                          <div className="text-amber-800 font-bold text-[11px]">
                                            Vượt {a.max_quota || 5} HV ({a.combined_used_on_date ?? a.student_count} HV)
                                          </div>
                                          <div className="text-[10px] text-amber-700 italic">
                                            Chờ quay đầu 11T
                                          </div>
                                        </div>
                                      ) : (
                                        <div>
                                          <div className="text-slate-600 font-semibold text-[11px]">
                                            Đã đủ {a.max_quota || 5} HV
                                          </div>
                                          <div className="text-[10px] text-slate-400 italic">
                                            Chờ quay đầu 6T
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
                                    <td className="py-2.5 px-2.5 text-right whitespace-nowrap align-middle">
                                      <div className="inline-flex items-center gap-1">
                                        <button
                                          onClick={() => {
                                            setAllocForm({
                                              id: a.id,
                                              course_id: a.course_id,
                                              allocating_group_id:
                                                a.allocating_group_id || a.group_id,
                                              teacher_id: a.teacher_id,
                                              vehicle_id: a.vehicle_id,
                                              student_count: a.student_count,
                                              closing_date: a.closing_date
                                                ? formatDateVN(a.closing_date)
                                                : '',
                                              notes: a.notes || '',
                                            });
                                            window.scrollTo({ top: 0, behavior: 'smooth' });
                                          }}
                                          className={`px-2 py-1 font-bold rounded cursor-pointer text-[11px] ${
                                            isPendingRow
                                              ? 'bg-amber-500 hover:bg-amber-600 text-white'
                                              : 'bg-blue-100 hover:bg-blue-200 text-blue-800'
                                          }`}
                                        >
                                          {isPendingRow ? 'Cập nhật' : 'Sửa'}
                                        </button>
                                        <button
                                          onClick={() => handleDeleteAllocation(a.id)}
                                          className="px-2 py-1 bg-red-100 hover:bg-red-200 text-red-700 font-bold rounded cursor-pointer text-[11px]"
                                        >
                                          Xóa
                                        </button>
                                      </div>
                                    </td>
                                  </tr>
                                );
                              })}
                            </tbody>
                            <tfoot>
                              <tr className="bg-slate-50 border-t border-slate-200 font-bold text-slate-800">
                                <td
                                  colSpan={4}
                                  className="px-2.5 py-2 text-right text-[11px] uppercase tracking-wide text-slate-600"
                                >
                                  Tổng khóa {courseGroup.course_name} ({courseGroup.items.length}{' '}
                                  lượt lên):
                                </td>
                                <td className="px-2.5 py-2 text-emerald-800 font-black whitespace-nowrap">
                                  {courseGroup.totalStudents} HV
                                </td>
                                <td
                                  colSpan={3}
                                  className="px-2.5 py-2 text-[11px] text-slate-500 font-medium"
                                >
                                  {courseGroup.borrowedCount > 0
                                    ? `Gồm ${courseGroup.borrowedCount} lượt mượn GV/Xe liên nhóm`
                                    : 'Tất cả lên khóa nội bộ nhóm'}
                                </td>
                              </tr>
                            </tfoot>
                          </table>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
      </div>
    )}
      <ResetPasswordModal
        user={resetPwdTargetUser}
        onClose={() => setResetPwdTargetUser(null)}
        onSuccess={(res) => {
          if (res?.message) notify(res.message);
          loadUsers();
        }}
      />
  </div>
);
}

