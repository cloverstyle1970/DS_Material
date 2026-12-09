"use client";
import { useState, useEffect, useRef, useMemo } from "react";
import { createPortal } from "react-dom";
import { supabase } from "@/lib/supabase";

interface SiteRow { id: number; name: string; alias?: string | null; search_keywords?: string | null }

let _cached: SiteRow[] | null = null;
let _promise: Promise<SiteRow[]> | undefined;

function getSites(): Promise<SiteRow[]> {
  if (_cached) return Promise.resolve(_cached);
  if (_promise) return _promise;
  _promise = Promise.resolve(
    supabase
      .from("managed_sites")
      .select("id, name:site_name, alias, search_keywords")
      .order("site_name")
  ).then(({ data }) => {
    _cached = ((data ?? []) as SiteRow[]).filter(s => !!s.name);
    return _cached;
  });
  return _promise;
}

export default function SiteAutocompleteInput({
  value,
  onChange,
  onSelect,
  placeholder = "현장명",
  className,
  style,
  readOnly,
  disabled,
  onKeyDown: externalOnKeyDown,
}: {
  value: string;
  onChange: (v: string) => void;
  onSelect?: (v: string) => void;
  placeholder?: string;
  className?: string;
  style?: React.CSSProperties;
  readOnly?: boolean;
  disabled?: boolean;
  onKeyDown?: (e: React.KeyboardEvent<HTMLInputElement>) => void;
}) {
  const [sites, setSites] = useState<SiteRow[]>([]);
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; width: number }>({ top: 0, left: 0, width: 0 });
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setMounted(true);
    getSites().then(setSites);
  }, []);

  const filtered = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (!q) return sites.slice(0, 15);
    return sites.filter(s =>
      s.name.toLowerCase().includes(q) ||
      (s.alias?.toLowerCase().includes(q) ?? false) ||
      (s.search_keywords?.toLowerCase().includes(q) ?? false)
    ).slice(0, 15);
  }, [value, sites]);

  function updatePos() {
    if (!inputRef.current) return;
    const r = inputRef.current.getBoundingClientRect();
    setPos({ top: r.bottom, left: r.left, width: r.width });
  }

  useEffect(() => {
    if (!open) return;
    const h = () => updatePos();
    window.addEventListener("scroll", h, true);
    window.addEventListener("resize", h);
    return () => { window.removeEventListener("scroll", h, true); window.removeEventListener("resize", h); };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    function h(e: MouseEvent) {
      if (inputRef.current?.contains(e.target as Node)) return;
      if ((e.target as Element)?.closest("[data-site-auto-drop]")) return;
      setOpen(false);
    }
    document.addEventListener("mousedown", h);
    return () => document.removeEventListener("mousedown", h);
  }, [open]);

  const showDrop = mounted && open && !readOnly && !disabled && filtered.length > 0;

  return (
    <>
      <input
        ref={inputRef}
        type="text"
        lang="ko"
        autoComplete="off"
        value={value}
        onChange={e => onChange(e.target.value)}
        onFocus={() => { updatePos(); setOpen(true); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Escape") { setOpen(false); return; }
          if (e.key === "Enter" && showDrop) {
            const sel = filtered[0];
            onChange(sel.name);
            onSelect?.(sel.name);
            setOpen(false);
            e.preventDefault();
            return;
          }
          externalOnKeyDown?.(e);
        }}
        placeholder={placeholder}
        className={className}
        style={style}
        readOnly={readOnly}
        disabled={disabled}
      />
      {showDrop && createPortal(
        <ul
          data-site-auto-drop
          style={{
            position: "fixed",
            top: pos.top,
            left: pos.left,
            width: Math.max(pos.width, 220),
            zIndex: 9999,
          }}
          className="bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-600 rounded-lg shadow-xl max-h-56 overflow-y-auto"
        >
          {filtered.map(s => (
            <li key={s.id}>
              <button
                type="button"
                onMouseDown={e => e.preventDefault()}
                onClick={() => { onChange(s.name); onSelect?.(s.name); setOpen(false); }}
                className="w-full text-left px-3 py-2 text-xs text-gray-800 dark:text-gray-200 hover:bg-blue-50 dark:hover:bg-blue-900/30 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
              >
                <div className="font-medium truncate">{s.name}</div>
                {(s.alias || s.search_keywords) && (
                  <div className="text-[10px] text-gray-400 dark:text-gray-500 truncate">
                    {[s.alias, s.search_keywords].filter(Boolean).join(" · ")}
                  </div>
                )}
              </button>
            </li>
          ))}
        </ul>,
        document.body
      )}
    </>
  );
}
