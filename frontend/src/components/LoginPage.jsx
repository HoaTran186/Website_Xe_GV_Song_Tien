import React, { useState } from 'react';
import { Lock, User, ArrowRight, ShieldCheck, AlertCircle, Eye, EyeOff } from 'lucide-react';
import { api } from '../api/client';

export default function LoginPage({ onLoginSuccess }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotHelp, setShowForgotHelp] = useState(false);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!username.trim() || !password) {
      setErrorMsg('Vui lòng nhập đầy đủ Tên đăng nhập và Mật khẩu.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    try {
      const data = await api.login({ username: username.trim(), password });
      try {
        localStorage.removeItem('auth_token');
      } catch (_) {}
      if (onLoginSuccess) {
        onLoginSuccess(data.user);
      }
    } catch (err) {
      setErrorMsg(err.message || 'Tên đăng nhập hoặc mật khẩu không chính xác.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen relative flex items-center justify-center p-4 sm:p-6 overflow-hidden bg-slate-900">
      {/* Ảnh nền Trường lái Sông Tiền mờ nhẹ tạo chiều sâu */}
      <div
        className="absolute inset-0 bg-cover bg-center scale-105 blur-[3px] opacity-35"
        style={{ backgroundImage: "url('/images/truong-lai-song-tien.jpg')" }}
      />
      <div className="absolute inset-0 bg-gradient-to-br from-slate-950/80 via-blue-950/75 to-slate-900/85" />

      {/* Khung chính 2 cột (Ảnh trường lái bên trái + Form đăng nhập bên phải) */}
      <div className="relative z-10 w-full max-w-4xl bg-white rounded-3xl shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 border border-white/20">
        {/* Cột trái: Ảnh Trường lái Sông Tiền */}
        <div className="relative lg:col-span-7 min-h-[220px] sm:min-h-[260px] lg:min-h-[540px] flex flex-col justify-between p-6 sm:p-8 text-white overflow-hidden">
          <img
            src="/images/truong-lai-song-tien.jpg"
            alt="Trung tâm Đào tạo & Sát hạch Lái xe Sông Tiền"
            className="absolute inset-0 w-full h-full object-cover object-center"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-900/35 to-slate-950/40" />

          {/* Badge góc trên */}
          <div className="relative z-10 flex items-center gap-2.5">
            <div className="bg-white/95 p-1.5 rounded-full shadow-lg border border-white">
              <img
                src="/images/logo-song-tien.png"
                alt="Logo Sông Tiền"
                className="w-10 h-10 object-contain"
              />
            </div>
            <div className="bg-slate-950/55 backdrop-blur-xs px-3 py-1.5 rounded-full border border-white/15">
              <span className="text-[11px] font-bold tracking-wide uppercase text-sky-200">
                Hệ Thống Quản Lý Nội Bộ
              </span>
            </div>
          </div>

          {/* Thông tin trường lái góc dưới */}
          <div className="relative z-10 mt-auto pt-12">
            <h1 className="text-xl sm:text-2xl lg:text-[26px] font-black tracking-tight leading-snug drop-shadow">
              TRUNG TÂM ĐÀO TẠO &amp; SÁT HẠCH LÁI XE{' '}
              <span className="text-amber-400">SÔNG TIỀN</span>
            </h1>
            <p className="text-xs sm:text-sm text-slate-200 mt-1.5 leading-relaxed max-w-md">
              Quản lý xe tập lái, phân bổ giáo viên, lưu lượng đào tạo và lịch khai giảng trực tuyến.
            </p>
          </div>
        </div>

        {/* Cột phải: Form Đăng Nhập */}
        <div className="lg:col-span-5 p-6 sm:p-8 flex flex-col justify-center bg-white">
          {/* Banner Logo ngang chính thức */}
          <div className="mb-6 pb-4 border-b border-slate-100 flex flex-col items-center">
            <img
              src="/images/logo-song-tien-banner.png"
              alt="Trung Tâm Đào Tạo & Sát Hạch Lái Xe Sông Tiền"
              className="w-full max-w-[260px] h-auto object-contain"
            />
          </div>

          <div className="flex items-center justify-between gap-2 mb-5">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-sky-600" />
              <h2 className="text-base font-bold text-slate-900">
                Đăng Nhập Hệ Thống
              </h2>
            </div>
            <span className="px-2.5 py-0.5 bg-sky-50 text-sky-800 border border-sky-200 rounded-full text-[10px] font-bold uppercase tracking-wide">
              Nội Bộ
            </span>
          </div>

          {errorMsg && (
            <div className="mb-4 p-3 bg-red-50 border border-red-300 rounded-xl text-xs font-semibold text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Tên Đăng Nhập
              </label>
              <div className="relative flex items-center">
                <input
                  type="text"
                  required
                  autoFocus
                  autoComplete="username"
                  value={username}
                  onChange={(e) => setUsername(e.target.value)}
                  placeholder="Nhập tên đăng nhập nội bộ..."
                  className="w-full pl-9 pr-3.5 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600 focus:bg-white transition"
                />
                <User className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1.5">
                Mật Khẩu
              </label>
              <div className="relative flex items-center">
                <input
                  type={showPassword ? 'text' : 'password'}
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Nhập mật khẩu..."
                  className="w-full pl-9 pr-10 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-semibold text-slate-900 focus:outline-none focus:ring-2 focus:ring-sky-600 focus:bg-white transition"
                />
                <Lock className="w-4 h-4 text-slate-400 absolute left-3 pointer-events-none" />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 text-slate-400 hover:text-slate-600 p-1 cursor-pointer"
                  title={showPassword ? 'Ẩn mật khẩu' : 'Hiện mật khẩu'}
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
              <div className="flex justify-end mt-1.5">
                <button
                  type="button"
                  onClick={() => setShowForgotHelp((v) => !v)}
                  className="text-xs font-semibold text-sky-700 hover:text-sky-900 hover:underline cursor-pointer"
                >
                  Quên mật khẩu?
                </button>
              </div>
            </div>

            {showForgotHelp && (
              <div className="p-3 bg-sky-50 border border-sky-200 rounded-xl text-xs text-sky-950 leading-relaxed">
                <strong>Hướng dẫn lấy lại mật khẩu:</strong> Vì bảo mật nội bộ, bạn vui lòng liên hệ trực tiếp <strong>Quản Trị Viên (Admin)</strong> của trung tâm để được cấp lại mật khẩu mới.
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-3 bg-gradient-to-r from-sky-600 to-blue-700 hover:from-sky-700 hover:to-blue-800 text-white font-bold text-sm rounded-xl shadow-md transition flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
            >
              {loading ? (
                <span>Đang xác thực...</span>
              ) : (
                <>
                  <span>Đăng Nhập</span>
                  <ArrowRight className="w-4 h-4" />
                </>
              )}
            </button>
          </form>

          <p className="text-center text-[11px] text-slate-400 mt-5 leading-relaxed">
            Chỉ nhân sự được Quản Trị Viên cấp tài khoản mới có quyền truy cập.
          </p>
        </div>
      </div>
    </div>
  );
}
