import React, { useState, useEffect } from 'react';
import {
  Car,
  CalendarCheck,
  Users,
  AlertTriangle,
  ArrowLeft,
  Database,
  Lock,
  LogOut,
  Menu,
  X,
  ChevronRight,
  KeyRound,
} from 'lucide-react';

export default function Navbar({
  portal,
  setPortal,
  activeTab,
  setActiveTab,
  attentionCount,
  currentUser,
  onLogout,
  onOpenChangePassword,
}) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const userTabs = [
    {
      id: 'search',
      label: '1. Tra Cứu Biển Số Xe',
      shortLabel: '1. Tra Cứu Biển Số Xe',
      icon: Car,
    },
    {
      id: 'allocations',
      label: '2. Lên Khóa & Định Mức (3T/6T)',
      shortLabel: '2. Lên Khóa & Định Mức',
      icon: CalendarCheck,
    },
    {
      id: 'teachers',
      label: '3. Nhóm GV, Giáo Viên & Xe',
      shortLabel: '3. Nhóm GV, Giáo Viên & Xe',
      icon: Users,
    },
    {
      id: 'attention',
      label: '4. Cần Chú Ý (Vắng 3 Khóa)',
      shortLabel: '4. Cần Chú Ý (Vắng 3 Khóa)',
      icon: AlertTriangle,
      badge: attentionCount,
    },
  ];

  // Đóng menu mobile khi bấm phím Escape
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  // Tự đóng menu mobile khi chuyển tab hoặc chuyển portal
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [portal, activeTab]);

  const handlePortalSwitch = (targetPortal) => {
    setMobileMenuOpen(false);
    setPortal(targetPortal);
    if (targetPortal === 'admin') {
      window.history.pushState({}, '', '/admin');
    } else {
      window.history.pushState({}, '', '/');
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSelectTab = (tabId) => {
    setActiveTab(tabId);
    setMobileMenuOpen(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleMobileLogout = () => {
    setMobileMenuOpen(false);
    if (onLogout) onLogout();
  };

  const currentTabObj = userTabs.find((t) => t.id === activeTab) || userTabs[0];
  const CurrentTabIcon = currentTabObj?.icon || Car;

  return (
    <>
      {/* Lớp phủ mờ phía sau khi mở menu trên điện thoại (bấm ra ngoài để đóng) */}
      {mobileMenuOpen && (
        <div
          onClick={() => setMobileMenuOpen(false)}
          className="fixed inset-0 bg-slate-950/55 backdrop-blur-[1px] z-40 md:hidden"
          aria-hidden="true"
        />
      )}

      <header
        className={`${
          portal === 'admin'
            ? 'bg-gradient-to-r from-slate-900 via-slate-900 to-sky-950 border-b-2 border-amber-400/70'
            : 'bg-gradient-to-r from-sky-800 via-blue-900 to-slate-900 border-b-2 border-amber-400/80'
        } text-white shadow-lg sticky top-0 z-50 transition-colors`}
      >
        {/* ================================================================
            GIAO DIỆN ĐIỆN THOẠI (< 768px): THU GỌN 1 DÒNG + MENU SỔ XUỐNG
           ================================================================ */}
        <div className="md:hidden">
          <div className="px-3 py-2 flex items-center justify-between gap-2">
            {/* Logo + Tên ngắn + Tab hiện tại */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer"
            >
              <div className="bg-white p-1 rounded-full shadow-md ring-2 ring-amber-400/70 shrink-0 flex items-center justify-center">
                <img
                  src="/images/logo-song-tien.png"
                  alt="Logo Trung Tâm Sông Tiền"
                  className="w-8 h-8 object-contain"
                />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-sm font-extrabold tracking-tight leading-tight truncate">
                    {portal === 'admin' ? 'SÔNG TIỀN — ADMIN' : 'LÁI XE SÔNG TIỀN'}
                  </span>
                  {portal === 'admin' && (
                    <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black text-[9px] rounded uppercase shrink-0">
                      Admin
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-1 text-[11px] text-amber-300 font-semibold truncate mt-0.5">
                  {portal === 'user' ? (
                    <>
                      <CurrentTabIcon className="w-3 h-3 shrink-0" />
                      <span className="truncate">{currentTabObj.shortLabel}</span>
                    </>
                  ) : (
                    <span className="text-slate-300 truncate">Quản trị dữ liệu hệ thống</span>
                  )}
                </div>
              </div>
            </button>

            {/* Nút mở / đóng Menu thu gọn */}
            <button
              type="button"
              onClick={() => setMobileMenuOpen((prev) => !prev)}
              aria-expanded={mobileMenuOpen}
              aria-label={mobileMenuOpen ? 'Đóng menu điều hướng' : 'Mở menu điều hướng'}
              className={`relative px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 shrink-0 transition cursor-pointer ${
                mobileMenuOpen
                  ? 'bg-amber-400 text-slate-950 border-amber-300 shadow-sm'
                  : 'bg-white/10 hover:bg-white/20 text-white border-white/15'
              }`}
            >
              {mobileMenuOpen ? (
                <>
                  <X className="w-4 h-4" />
                  <span>Đóng</span>
                </>
              ) : (
                <>
                  <Menu className="w-4 h-4" />
                  <span>Menu</span>
                </>
              )}
              {portal === 'user' && attentionCount > 0 && !mobileMenuOpen && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 flex items-center justify-center text-[10px] font-black bg-red-600 text-white rounded-full border-2 border-blue-900 shadow">
                  {attentionCount}
                </span>
              )}
            </button>
          </div>

          {/* Menu sổ xuống trên điện thoại (phủ lên nội dung, không đẩy layout) */}
          {mobileMenuOpen && (
            <div
              className={`absolute left-0 right-0 top-full ${
                portal === 'admin' ? 'bg-slate-900' : 'bg-blue-950'
              } border-t border-white/15 px-3 pt-3 pb-4 space-y-3.5 max-h-[calc(100dvh-56px)] overflow-y-auto shadow-2xl rounded-b-2xl`}
            >
              {/* Danh sách Tab nghiệp vụ (chỉ hiện ở trang chính) */}
              {portal === 'user' && (
                <div className="space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-blue-300 px-1">
                    Chức Năng Nghiệp Vụ
                  </div>
                  <div className="space-y-1.5">
                    {userTabs.map((tab) => {
                      const Icon = tab.icon;
                      const isSelected = activeTab === tab.id;
                      return (
                        <button
                          key={tab.id}
                          type="button"
                          onClick={() => handleSelectTab(tab.id)}
                          className={`w-full flex items-center justify-between gap-2 px-3.5 py-3 rounded-xl text-sm transition cursor-pointer ${
                            isSelected
                              ? 'bg-amber-400 text-slate-950 font-bold shadow-sm'
                              : 'bg-white/10 text-blue-50 font-medium hover:bg-white/15 active:bg-white/20'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <Icon className="w-4 h-4 shrink-0" />
                            <span className="truncate">{tab.label}</span>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            {tab.badge > 0 && (
                              <span className="px-2 py-0.5 text-[11px] font-bold bg-red-600 text-white rounded-full">
                                {tab.badge}
                              </span>
                            )}
                            <ChevronRight
                              className={`w-4 h-4 ${
                                isSelected ? 'text-slate-900' : 'text-blue-300/70'
                              }`}
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Thông tin tài khoản & Nút thao tác */}
              <div
                className={`${
                  portal === 'user' ? 'border-t border-white/15 pt-3' : ''
                } space-y-2.5`}
              >
                {currentUser && (
                  <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 bg-black/25 rounded-xl border border-white/10">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-white truncate">
                        {currentUser.full_name}
                      </div>
                      <div className="text-[11px] text-blue-200 font-mono truncate">
                        @{currentUser.username}
                      </div>
                    </div>
                    {currentUser.role === 'admin' ? (
                      <span className="px-2 py-0.5 bg-amber-400 text-slate-950 font-black text-[11px] rounded-md shrink-0">
                        👑 Admin
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-blue-600 text-white font-bold text-[11px] rounded-md shrink-0">
                        👤 Người Dùng
                      </span>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 gap-2">
                  {currentUser?.role === 'admin' &&
                    (portal === 'admin' ? (
                      <button
                        type="button"
                        onClick={() => handlePortalSwitch('user')}
                        className="w-full px-3.5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        <span>Về Trang Nghiệp Vụ Chính</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handlePortalSwitch('admin')}
                        className="w-full px-3.5 py-2.5 bg-slate-950 hover:bg-slate-800 text-amber-300 border border-amber-400/50 font-bold text-xs rounded-xl shadow flex items-center justify-center gap-2 transition cursor-pointer"
                      >
                        <Database className="w-4 h-4 text-amber-400" />
                        <span>Vào Trang Quản Trị Admin →</span>
                      </button>
                    ))}

                  {onOpenChangePassword && (
                    <button
                      type="button"
                      onClick={() => {
                        setMobileMenuOpen(false);
                        onOpenChangePassword();
                      }}
                      className="w-full px-3.5 py-2.5 bg-white/10 hover:bg-white/20 text-white border border-white/15 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <KeyRound className="w-4 h-4 text-amber-300" />
                      <span>Đổi Mật Khẩu</span>
                    </button>
                  )}

                  {onLogout && (
                    <button
                      type="button"
                      onClick={handleMobileLogout}
                      className="w-full px-3.5 py-2.5 bg-red-600/25 hover:bg-red-600 text-red-100 border border-red-400/35 font-bold text-xs rounded-xl flex items-center justify-center gap-2 transition cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>Đăng Xuất</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>

        {/* ================================================================
            GIAO DIỆN MÁY TÍNH BẢNG & DESKTOP (>= 768px): HIỂN THỊ ĐẦY ĐỦ
           ================================================================ */}
        <div className="hidden md:block">
          <div className="max-w-7xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="bg-white p-1 rounded-full shadow-md ring-2 ring-amber-400/70 shrink-0 flex items-center justify-center">
                <img
                  src="/images/logo-song-tien.png"
                  alt="Logo Trung Tâm Sông Tiền"
                  className="w-11 h-11 object-contain"
                />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h1 className="text-base lg:text-lg font-bold tracking-tight leading-tight">
                    {portal === 'admin'
                      ? 'TRUNG TÂM SÔNG TIỀN — QUẢN TRỊ ADMIN'
                      : 'TRUNG TÂM GDNN ĐÀO TẠO & SÁT HẠCH LÁI XE SÔNG TIỀN'}
                  </h1>
                  {portal === 'admin' && (
                    <span className="px-2 py-0.5 bg-amber-400 text-slate-950 font-black text-[11px] rounded uppercase tracking-wider shrink-0">
                      Admin Portal
                    </span>
                  )}
                </div>
                <p className="text-xs text-blue-200 truncate">
                  {portal === 'admin'
                    ? 'Thêm • Sửa • Xóa Nhóm, Giáo viên, Xe, Khóa và Lịch sử dữ liệu'
                    : '1 Xe 1 GV = 5 HV • Chờ 3 tuần lên tiếp • 6 tuần quay đầu • Tra cứu nhanh'}
                </p>
              </div>
            </div>

            {/* Thông tin Người dùng, Nút chuyển Portal & Đăng xuất */}
            <div className="flex items-center gap-2 shrink-0">
              {currentUser && (
                <div className="flex items-center gap-2 px-3 py-1.5 bg-black/25 rounded-xl border border-white/10 text-xs">
                  <div className="text-right">
                    <div className="font-bold text-white flex items-center gap-1.5 justify-end">
                      <span className="max-w-[160px] truncate">{currentUser.full_name}</span>
                      {currentUser.role === 'admin' ? (
                        <span className="px-1.5 py-0.5 bg-amber-400 text-slate-950 font-black text-[10px] rounded shrink-0">
                          👑 Admin
                        </span>
                      ) : (
                        <span className="px-1.5 py-0.5 bg-blue-500 text-white font-bold text-[10px] rounded shrink-0">
                          👤 Người Dùng
                        </span>
                      )}
                    </div>
                    <div className="text-[10px] text-blue-200 font-mono">
                      @{currentUser.username}
                    </div>
                  </div>
                </div>
              )}

              {/* Nút chuyển sang Admin (Chỉ hoạt động cho Admin) */}
              {currentUser?.role === 'admin' ? (
                portal === 'admin' ? (
                  <button
                    onClick={() => handlePortalSwitch('user')}
                    className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>← Về Trang Chính</span>
                  </button>
                ) : (
                  <button
                    onClick={() => handlePortalSwitch('admin')}
                    className="px-3.5 py-2 bg-slate-950 hover:bg-slate-800 text-amber-300 border border-slate-700 font-bold text-xs rounded-xl shadow flex items-center gap-1.5 transition hover:border-amber-400 cursor-pointer"
                    title="Chuyển sang trang web Quản trị Admin riêng biệt"
                  >
                    <Database className="w-4 h-4 text-amber-400" />
                    <span>Vào Admin →</span>
                  </button>
                )
              ) : (
                <div className="hidden lg:flex items-center gap-1.5 px-3 py-2 bg-black/20 rounded-xl text-xs text-slate-300 border border-white/5">
                  <Lock className="w-3.5 h-3.5 text-slate-400" />
                  <span>Người Dùng</span>
                </div>
              )}

              {/* Nút Đổi Mật Khẩu */}
              {onOpenChangePassword && (
                <button
                  type="button"
                  onClick={onOpenChangePassword}
                  className="p-2 text-amber-200 hover:text-white hover:bg-white/15 rounded-xl border border-white/10 transition cursor-pointer"
                  title="Đổi mật khẩu tài khoản"
                >
                  <KeyRound className="w-4 h-4" />
                </button>
              )}

              {/* Nút Đăng Xuất */}
              {onLogout && (
                <button
                  onClick={onLogout}
                  className="p-2 text-slate-300 hover:text-white hover:bg-red-600/80 rounded-xl border border-white/10 transition cursor-pointer"
                  title="Đăng xuất khỏi hệ thống"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>

          {/* Thanh Tabs nghiệp vụ (Chỉ hiện khi ở Trang Người Dùng) */}
          {portal === 'user' && (
            <div className="bg-blue-950/80 border-t border-blue-800">
              <div className="max-w-7xl mx-auto px-4 flex flex-wrap items-center gap-1.5 py-2">
                {userTabs.map((tab) => {
                  const Icon = tab.icon;
                  const isSelected = activeTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      onClick={() => handleSelectTab(tab.id)}
                      className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition cursor-pointer ${
                        isSelected
                          ? 'bg-amber-400 text-slate-950 font-bold shadow-sm'
                          : 'bg-blue-900/70 text-blue-100 hover:bg-blue-800'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span>{tab.label}</span>
                      {tab.badge > 0 && (
                        <span className="ml-1 px-1.5 py-0.2 text-[10px] font-bold bg-red-600 text-white rounded-full">
                          {tab.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </header>
    </>
  );
}
