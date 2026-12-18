import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ChevronDown, Search, X, Check } from 'lucide-react';

function normalizeSearchText(str) {
  return String(str || '')
    .normalize('NFC')
    .toLowerCase()
    .replace(/đ/g, 'd')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Dropdown có ô tìm kiếm nhanh (hỗ trợ gõ tiếng Việt không dấu, biển số không dấu chấm/gạch,
 * phím mũi tên lên/xuống + Enter để chọn tức thì).
 *
 * options: Array<{ value: string, label: string, subLabel?: string, group?: string, searchText?: string }>
 */
export default function SearchableSelect({
  options = [],
  value = '',
  onChange,
  placeholder = '-- Chọn --',
  searchPlaceholder = 'Gõ để tìm nhanh (không cần dấu)...',
  emptyText = 'Không tìm thấy kết quả phù hợp',
  className = '',
  disabled = false,
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);
  const containerRef = useRef(null);
  const inputRef = useRef(null);

  const selectedOption = useMemo(
    () => options.find((o) => String(o.value) === String(value)) || null,
    [options, value]
  );

  const filteredOptions = useMemo(() => {
    const q = normalizeSearchText(query);
    if (!q) return options;
    const compactQ = q.replace(/[^a-z0-9]/g, '');
    return options.filter((opt) => {
      const hay = normalizeSearchText(`${opt.label || ''} ${opt.subLabel || ''} ${opt.searchText || ''}`);
      if (hay.includes(q)) return true;
      if (compactQ && hay.replace(/[^a-z0-9]/g, '').includes(compactQ)) return true;
      return false;
    });
  }, [options, query]);

  // Đóng khi click ra ngoài
  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [open]);

  // Tự focus vào ô tìm kiếm ngay khi mở dropdown
  useEffect(() => {
    if (open) {
      setQuery('');
      setHighlightIndex(0);
      setTimeout(() => {
        inputRef.current?.focus();
      }, 0);
    }
  }, [open]);

  useEffect(() => {
    setHighlightIndex(0);
  }, [query]);

  const handleSelect = (opt) => {
    if (onChange) onChange(String(opt.value));
    setOpen(false);
    setQuery('');
  };

  const handleKeyDown = (e) => {
    if (!open) {
      if (e.key === 'Enter' || e.key === 'ArrowDown' || e.key === ' ') {
        e.preventDefault();
        if (!disabled) setOpen(true);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setHighlightIndex((prev) =>
        filteredOptions.length > 0 ? Math.min(prev + 1, filteredOptions.length - 1) : 0
      );
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setHighlightIndex((prev) => Math.max(prev - 1, 0));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (filteredOptions[highlightIndex]) {
        handleSelect(filteredOptions[highlightIndex]);
      }
    }
  };

  // Nhóm options theo thuộc tính `group` nếu có (giữ nguyên thứ tự)
  const groupedSections = useMemo(() => {
    const sections = [];
    const groupIndexMap = new Map();
    filteredOptions.forEach((opt, flatIdx) => {
      const grp = opt.group || '';
      if (!groupIndexMap.has(grp)) {
        groupIndexMap.set(grp, sections.length);
        sections.push({ group: grp, items: [] });
      }
      sections[groupIndexMap.get(grp)].items.push({ ...opt, flatIdx });
    });
    return sections;
  }, [filteredOptions]);

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={handleKeyDown}
        className={`w-full max-w-full flex items-center justify-between gap-2 px-3 py-2 border border-slate-300 rounded-lg text-xs text-left bg-white hover:border-blue-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600 transition cursor-pointer disabled:bg-slate-100 disabled:cursor-not-allowed ${className}`}
        title={selectedOption ? selectedOption.label : placeholder}
      >
        <span className={`truncate flex-1 ${selectedOption ? 'text-slate-900' : 'text-slate-400'}`}>
          {selectedOption ? selectedOption.label : placeholder}
        </span>
        <ChevronDown
          className={`w-3.5 h-3.5 text-slate-500 shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-600' : ''
          }`}
        />
      </button>

      {open && (
        <div className="absolute left-0 right-0 mt-1 bg-white border border-slate-300 rounded-xl shadow-xl z-50 overflow-hidden min-w-[240px]">
          <div className="p-2 border-b border-slate-200 bg-slate-50">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                className="w-full pl-8 pr-7 py-1.5 bg-white border border-slate-300 rounded-lg text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    inputRef.current?.focus();
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  title="Xóa từ khóa"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
            <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500 px-0.5">
              <span>
                Hiển thị <strong>{filteredOptions.length}</strong> / {options.length} mục
              </span>
              <span>↑↓ chọn • Enter xác nhận</span>
            </div>
          </div>

          <div className="max-h-60 overflow-y-auto divide-y divide-slate-100">
            {filteredOptions.length === 0 ? (
              <div className="px-3 py-5 text-center text-xs text-slate-400 italic">
                {emptyText}
              </div>
            ) : (
              groupedSections.map((sec) => (
                <div key={sec.group || '__default'}>
                  {sec.group && (
                    <div className="px-3 py-1.5 bg-slate-100/90 text-[10px] font-extrabold uppercase tracking-wider text-slate-600 sticky top-0">
                      {sec.group}
                    </div>
                  )}
                  {sec.items.map((opt) => {
                    const isSelected = String(opt.value) === String(value);
                    const isHighlighted = opt.flatIdx === highlightIndex;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onMouseEnter={() => setHighlightIndex(opt.flatIdx)}
                        onClick={() => handleSelect(opt)}
                        className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-2 transition cursor-pointer ${
                          isSelected
                            ? 'bg-blue-50 text-blue-900 font-bold'
                            : isHighlighted
                            ? 'bg-slate-100 text-slate-900'
                            : 'text-slate-800 hover:bg-slate-50'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="truncate">{opt.label}</div>
                          {opt.subLabel && (
                            <div className="text-[10px] text-slate-500 truncate font-normal">
                              {opt.subLabel}
                            </div>
                          )}
                        </div>
                        {isSelected && <Check className="w-3.5 h-3.5 text-blue-700 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
