import React, { useState, useEffect } from 'react';
import {
  KeyRound,
  X,
  Copy,
  Check,
  Eye,
  EyeOff,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { api } from '../api/client';

export default function ResetPasswordModal({ user, onClose, onSuccess }) {
  const [mode, setMode] = useState('auto'); // 'auto' | 'manual'
  const [customPassword, setCustomPassword] = useState('');
  const [showCustom, setShowCustom] = useState(false);
  const [mustChange, setMustChange] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [issuedResult, setIssuedResult] = useState(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    setMode('auto');
    setCustomPassword('');
    setShowCustom(false);
    setMustChange(true);
    setErrorMsg(null);
    setIssuedResult(null);
    setCopied(false);
  }, [user?.id]);

  useEffect(() => {
    if (!user) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [user, onClose]);

  if (!user) return null;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setErrorMsg(null);

    if (mode === 'manual') {
      if (customPassword.trim().length < 8) {
        setErrorMsg('Mật khẩu mới phải có ít nhất 8 ký tự.');
        return;
      }
      if (!/[a-zA-Z]/.test(customPassword) || !/[0-9]/.test(customPassword)) {
        setErrorMsg('Mật khẩu mới phải gồm cả chữ cái và chữ số.');
        return;
      }
    }

    setLoading(true);
    try {
      const res = await api.resetUserPassword(user.id, {
        new_password: mode === 'manual' ? customPassword.trim() : '',
        must_change_password: mustChange,
      });
      setIssuedResult(res);
      if (onSuccess) onSuccess(res);
    } catch (err) {
      setErrorMsg(err.message || 'Không thể cấp lại mật khẩu.');
    } finally {
      setLoading(false);
    }
  };

  const handleCopyCredentials = async () => {
    if (!issuedResult) return;
    const text = [
      `Thông tin cấp lại mật khẩu hệ thống nội bộ Sông Tiền:`,
      `- Họ tên: ${user.full_name}`,
      `- Tên đăng nhập: ${user.username}`,
      `- Mật khẩu mới: ${issuedResult.temporary_password}`,
      issuedResult.must_change_password
        ? `(Lưu ý: Vui lòng đăng nhập và đổi sang mật khẩu riêng ngay lần đầu.)`
        : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2500);
    } catch (_) {
      window.prompt('Sao chép thông tin đăng nhập bên dưới:', text);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/60 backdrop-blur-[1px] p-4"
      onClick={onClose}
    >
      <div
        className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-md w-full overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="bg-indigo-900 text-white px-5 py-4 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <KeyRound className="w-5 h-5 text-amber-300 shrink-0" />
            <div className="min-w-0">
              <h3 className="text-sm font-bold truncate">Cấp Lại Mật Khẩu Người Dùng</h3>
              <p className="text-[11px] text-indigo-200 truncate">
                {user.full_name} (<span className="font-mono">@{user.username}</span>)
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-indigo-200 hover:text-white hover:bg-white/10 transition cursor-pointer shrink-0"
            aria-label="Đóng"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 bg-red-50 border border-red-300 rounded-xl text-xs font-semibold text-red-900 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {issuedResult ? (
            <div className="space-y-4">
              <div className="p-3.5 bg-emerald-50 border border-emerald-300 rounded-xl text-xs text-emerald-950 flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                <div>
                  <p className="font-bold">Cấp lại mật khẩu thành công!</p>
                  <p className="mt-0.5 text-emerald-800">
                    Toàn bộ phiên đăng nhập cũ và khóa nhập sai (nếu có) của tài khoản này đã được đặt lại.
                  </p>
                </div>
              </div>

              <div className="bg-slate-900 text-white rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-xs text-slate-300">
                  <span>Tên đăng nhập:</span>
                  <span className="font-mono font-bold text-white">{user.username}</span>
                </div>
                <div className="border-t border-slate-700 pt-2.5">
                  <div className="text-[11px] text-slate-300 mb-1">
                    Mật khẩu mới (chỉ hiển thị 1 lần để gửi riêng cho nhân viên):
                  </div>
                  <div className="bg-slate-950 border border-amber-400/50 rounded-lg px-3.5 py-2.5 font-mono text-lg font-black tracking-wider text-amber-300 text-center select-all">
                    {issuedResult.temporary_password}
                  </div>
                </div>
                {issuedResult.must_change_password && (
                  <p className="text-[11px] text-amber-200/90 flex items-center gap-1.5 pt-1">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    Nhân viên sẽ được yêu cầu đổi sang mật khẩu riêng ngay khi đăng nhập.
                  </p>
                )}
              </div>

              <div className="flex flex-col sm:flex-row gap-2">
                <button
                  type="button"
                  onClick={handleCopyCredentials}
                  className="flex-1 py-2.5 px-4 bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-xs rounded-xl shadow flex items-center justify-center gap-1.5 transition cursor-pointer"
                >
                  {copied ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-300" />
                      <span>Đã Sao Chép Thông Tin!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Sao Chép Gửi Nhân Viên</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition cursor-pointer"
                >
                  Đóng
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-xs text-indigo-950 leading-relaxed">
                Vì mật khẩu được mã hóa một chiều để bảo mật, Admin sẽ <strong>cấp một mật khẩu mới</strong> thay thế cho mật khẩu đã quên và gửi riêng cho nhân viên.
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMode('auto');
                    setErrorMsg(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    mode === 'auto'
                      ? 'bg-indigo-700 text-white border-indigo-700 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Tự Tạo Mật Khẩu</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setMode('manual');
                    setErrorMsg(null);
                  }}
                  className={`py-2.5 px-3 rounded-xl text-xs font-bold border transition cursor-pointer flex items-center justify-center gap-1.5 ${
                    mode === 'manual'
                      ? 'bg-indigo-700 text-white border-indigo-700 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>Tự Nhập Mật Khẩu</span>
                </button>
              </div>

              {mode === 'manual' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Nhập Mật Khẩu Mới (≥ 8 ký tự, chữ & số) *
                  </label>
                  <div className="relative">
                    <input
                      type={showCustom ? 'text' : 'password'}
                      required
                      minLength={8}
                      value={customPassword}
                      onChange={(e) => setCustomPassword(e.target.value)}
                      placeholder="VD: SongTien2026..."
                      className="w-full px-3.5 pr-10 py-2.5 border border-slate-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-indigo-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowCustom((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      {showCustom ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              )}

              <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200 cursor-pointer hover:bg-slate-100 transition">
                <input
                  type="checkbox"
                  checked={mustChange}
                  onChange={(e) => setMustChange(e.target.checked)}
                  className="w-4 h-4 mt-0.5 text-indigo-700 rounded cursor-pointer"
                />
                <span className="text-xs text-slate-800 leading-snug">
                  <strong>Bắt buộc nhân viên đổi mật khẩu</strong> ngay ở lần đăng nhập tiếp theo (khuyến nghị để chỉ nhân viên biết mật khẩu cuối cùng).
                </span>
              </label>

              <div className="flex gap-2 pt-1">
                <button
                  type="submit"
                  disabled={loading}
                  className="flex-1 py-2.5 bg-indigo-700 hover:bg-indigo-800 text-white font-bold text-sm rounded-xl shadow transition disabled:opacity-50 cursor-pointer"
                >
                  {loading ? 'Đang cấp lại...' : 'Xác Nhận Cấp Lại Mật Khẩu'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-sm rounded-xl transition cursor-pointer"
                >
                  Hủy
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
}
