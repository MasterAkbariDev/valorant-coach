"use client";

import { useEffect, useId, useRef, useState } from "react";

export interface SelectOption<T extends string> {
  value: T;
  label: string;
  description?: string;
  badge?: string;
}

export function CustomSelect<T extends string>({
  label,
  value,
  options,
  onChange,
  placeholder = "Select an option",
  disabled = false,
  hint,
  className = "",
}: {
  label?: string;
  value: T | "";
  options: SelectOption<T>[];
  onChange: (value: T) => void;
  placeholder?: string;
  disabled?: boolean;
  hint?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const labelId = useId();
  const listId = useId();

  const selected = options.find((opt) => opt.value === value) ?? null;

  useEffect(() => {
    if (!open) return;
    function onDocClick(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [open]);

  function openMenu() {
    if (disabled) return;
    const idx = Math.max(
      0,
      options.findIndex((o) => o.value === value),
    );
    setHighlight(idx);
    setOpen(true);
  }

  function handleKeyDown(event: React.KeyboardEvent) {
    if (disabled) return;
    if (!open) {
      if (event.key === "ArrowDown" || event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        openMenu();
      }
      return;
    }
    if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    } else if (event.key === "ArrowDown") {
      event.preventDefault();
      setHighlight((h) => (h + 1) % options.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setHighlight((h) => (h - 1 + options.length) % options.length);
    } else if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      const chosen = options[highlight];
      if (chosen) {
        onChange(chosen.value);
        setOpen(false);
      }
    }
  }

  return (
    <div ref={wrapRef} className={`relative space-y-1.5 ${className}`}>
      {label && (
        <span id={labelId} className="block text-xs font-medium uppercase tracking-[0.12em] text-[var(--muted)]">
          {label}
        </span>
      )}
      <button
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={listId}
        aria-labelledby={label ? labelId : undefined}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : openMenu())}
        onKeyDown={handleKeyDown}
        className={`flex w-full items-center justify-between gap-3 rounded-xl border px-3.5 py-2.5 text-left text-sm transition-all duration-200 focus:outline-none ${
          open
            ? "border-[var(--accent)] bg-[#141925] shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)]"
            : "border-[var(--line)] bg-black/30 hover:border-white/20"
        } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
      >
        <span className={selected ? "truncate text-[var(--text)]" : "truncate text-[var(--muted)]"}>
          {selected ? selected.label : placeholder}
        </span>
        <svg
          width="15"
          height="15"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          className={`shrink-0 text-[var(--muted)] transition-transform duration-200 ${open ? "rotate-180 text-[var(--accent)]" : ""}`}
          aria-hidden="true"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>

      {open && (
        <ul
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 z-50 mt-1.5 max-h-64 overflow-y-auto rounded-xl border border-white/12 bg-[#10141f]/98 p-1.5 shadow-[0_20px_50px_rgba(0,0,0,0.6)] backdrop-blur-xl"
        >
          {options.map((opt, idx) => {
            const isSelected = opt.value === value;
            const isHighlighted = idx === highlight;
            return (
              <li
                key={opt.value}
                role="option"
                aria-selected={isSelected}
                onMouseEnter={() => setHighlight(idx)}
                onClick={() => {
                  onChange(opt.value);
                  setOpen(false);
                }}
                className={`flex cursor-pointer items-center justify-between gap-3 rounded-lg px-3 py-2 text-sm transition-colors ${
                  isSelected
                    ? "bg-[color-mix(in_srgb,var(--accent)_16%,transparent)] text-[var(--text)]"
                    : isHighlighted
                      ? "bg-white/8 text-[var(--text)]"
                      : "text-[var(--muted)]"
                }`}
              >
                <div className="min-w-0">
                  <p className="truncate font-medium text-[var(--text)]">{opt.label}</p>
                  {opt.description && (
                    <p className="truncate text-[11px] text-[var(--muted)]">{opt.description}</p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  {opt.badge && (
                    <span className="rounded-md border border-[var(--line)] bg-black/30 px-1.5 py-0.5 text-[10px] font-medium text-[var(--muted)]">
                      {opt.badge}
                    </span>
                  )}
                  {isSelected && (
                    <svg
                      width="14"
                      height="14"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="var(--accent)"
                      strokeWidth="2.5"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M20 6 9 17l-5-5" />
                    </svg>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {hint && <p className="stat-hint">{hint}</p>}
    </div>
  );
}
