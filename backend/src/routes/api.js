const express = require('express');
const groupController = require('../controllers/groupController');
const teacherController = require('../controllers/teacherController');
const courseController = require('../controllers/courseController');
const vehicleController = require('../controllers/vehicleController');
const adminController = require('../controllers/adminController');
const authController = require('../controllers/authController');
const { requireAuth, requireAdmin, requirePasswordReady } = require('../middleware/authMiddleware');
const { checkLoginRateLimit } = require('../middleware/rateLimit');

const router = express.Router();

const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

// ================= 0. CỔNG ĐĂNG NHẬP DUY NHẤT CÔNG KHAI (CÓ CHỐNG DÒ MẬT KHẨU) =================
router.post('/auth/login', checkLoginRateLimit, asyncHandler(authController.login));

// ==============================================================================================
// KHÓA CỨNG HỆ THỐNG NỘI BỘ: MỌI API BÊN DƯỚI ĐỀU BẮT BUỘC PHẢI ĐĂNG NHẬP HỢP LỆ!
// ==============================================================================================
router.use(requireAuth);

router.get('/auth/me', asyncHandler(authController.getMe));
router.post('/auth/logout', asyncHandler(authController.logout));
router.post('/auth/change-password', asyncHandler(authController.changeMyPassword));

// Nếu tài khoản đang dùng mật khẩu tạm do Admin cấp lại -> bắt buộc đổi mật khẩu trước khi truy cập dữ liệu
router.use(requirePasswordReady);

// ================= 1. QUẢN TRỊ TÀI KHOẢN (CHỈ ADMIN) =================
router.get('/admin/users', requireAdmin, asyncHandler(authController.listUsers));
router.post('/admin/users', requireAdmin, asyncHandler(authController.createUser));
router.put('/admin/users/:id', requireAdmin, asyncHandler(authController.updateUser));
router.post('/admin/users/:id/reset-password', requireAdmin, asyncHandler(authController.resetUserPassword));
router.post('/admin/users/:id/revoke-sessions', requireAdmin, asyncHandler(authController.revokeUserSessions));
router.delete('/admin/users/:id', requireAdmin, asyncHandler(authController.deleteUser));

// ================= 2. CÔNG CỤ ADMIN QUẢN TRỊ DỮ LIỆU (CHỈ ADMIN) =================
router.get('/admin/export', requireAdmin, asyncHandler(adminController.exportAllData));
router.post('/admin/reset-seed', requireAdmin, asyncHandler(adminController.resetSeedData));
router.post('/admin/bulk-import', requireAdmin, asyncHandler(adminController.bulkImportTeachersAndGroups));
router.post('/admin/import-table', requireAdmin, asyncHandler(adminController.importByTable));

// ================= 3. NGHIỆP VỤ HỆ THỐNG (ĐÃ ĐƯỢC BẢO VỆ BỞI requireAuth) =================
// 3.1. Nhóm giáo viên & Danh sách cần chú ý
router.get('/groups', asyncHandler(groupController.listGroups));
router.post('/groups', asyncHandler(groupController.createGroup));
router.put('/groups/:id', asyncHandler(groupController.updateGroup));
router.delete('/groups/:id', asyncHandler(groupController.deleteGroup));
router.get('/dashboard/attention-groups', asyncHandler(groupController.listAttentionGroups));
router.get('/dashboard/training-capacity', asyncHandler(courseController.getTrainingCapacity));

// 3.2. Giáo viên & Xe phụ trách
router.get('/teachers', asyncHandler(teacherController.listTeachers));
router.post('/teachers', asyncHandler(teacherController.createTeacher));
router.put('/teachers/:id', asyncHandler(teacherController.updateTeacher));
router.delete('/teachers/:id', asyncHandler(teacherController.deleteTeacher));

// 3.3. Quản lý Xe & Tra cứu biển số xe
router.get('/vehicles', asyncHandler(vehicleController.listAllVehicles));
router.post('/vehicles', asyncHandler(vehicleController.createStandaloneVehicle));
router.put('/vehicles/:id', asyncHandler(vehicleController.updateVehicle));
router.delete('/vehicles/:id', asyncHandler(vehicleController.deleteVehicle));
router.get('/vehicles/search', asyncHandler(vehicleController.searchVehiclesByPlate));

// 3.4. Khóa khai giảng & Phân bổ học viên
router.get('/courses', asyncHandler(courseController.listCourses));
router.post('/courses', asyncHandler(courseController.createCourse));
router.put('/courses/:id', asyncHandler(courseController.updateCourse));
router.delete('/courses/:id', asyncHandler(courseController.deleteCourse));

router.get('/allocations', asyncHandler(courseController.listAllocations));
router.post('/allocations', asyncHandler(courseController.createAllocation));
router.put('/allocations/:id', asyncHandler(courseController.updateAllocation));
router.delete('/allocations/:id', asyncHandler(courseController.deleteAllocation));

module.exports = router;
