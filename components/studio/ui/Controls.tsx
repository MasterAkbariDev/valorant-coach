"use client";

import { useId } from "react";

export function CustomInput({
  label,
  value,
  onChange,
  placeholder,
  type = "text",
  unit,
  hint,
  error,
  required = false,
  disabled = false,
  min,
  max,
  step,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  type?: "text" | "number";
  unit?: string;
  hint?: string;
  error?: string;
  required?: boolean;
  disabled?: boolean;
  min?: number;
  max?: number;
  step?: number | "any";
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label
        htmlFor={id}
        className="flex items-center gap-1 text-xs font-medium uppercase tracking-[0.12em] text-[var(--muted)]"
      >
        <span>{label}</span>
        {required && <span className="text-[var(--accent)]">*</span>}
      </label>
      <div
        className={`flex items-center rounded-xl border bg-black/30 transition-all duration-200 focus-within:bg-[#141925] ${
          error
            ? "border-[var(--bad)] shadow-[0_0_0_3px_color-mix(in_srgb,var(--bad)_16%,transparent)]"
            : "border-[var(--line)] focus-within:border-[var(--accent)] focus-within:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)]"
        } ${disabled ? "opacity-50" : ""}`}
      >
        <input
          id={id}
          type={type}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          required={required}
          disabled={disabled}
          min={min}
          max={max}
          step={step}
          aria-invalid={Boolean(error)}
          className={`w-full bg-transparent px-3.5 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)]/60 focus:outline-none ${
            type === "number" ? "tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" : ""
          }`}
        />
        {unit && (
          <span className="mr-2.5 shrink-0 rounded-md border border-[var(--line)] bg-white/5 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-[var(--muted)]">
            {unit}
          </span>
        )}
      </div>
      {error ? (
        <p className="text-xs text-[var(--bad)]">{error}</p>
      ) : hint ? (
        <p className="stat-hint">{hint}</p>
      ) : null}
    </div>
  );
}

export function CustomTextarea({
  label,
  value,
  onChange,
  placeholder,
  rows = 2,
  hint,
  className = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  rows?: number;
  hint?: string;
  className?: string;
}) {
  const id = useId();
  return (
    <div className={`space-y-1.5 ${className}`}>
      <label
        htmlFor={id}
        className="block text-xs font-medium uppercase tracking-[0.12em] text-[var(--muted)]"
      >
        {label}
      </label>
      <textarea
        id={id}
        rows={rows}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        className="w-full resize-y rounded-xl border border-[var(--line)] bg-black/30 px-3.5 py-2.5 text-sm text-[var(--text)] placeholder:text-[var(--muted)]/60 transition-all duration-200 focus:border-[var(--accent)] focus:bg-[#141925] focus:shadow-[0_0_0_3px_color-mix(in_srgb,var(--accent)_18%,transparent)] focus:outline-none"
      />
      {hint && <p className="stat-hint">{hint}</p>}
    </div>
  );
}

export function CustomSwitch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`flex items-center justify-between gap-3 rounded-xl border border-transparent py-1 text-left transition-opacity focus:outline-none focus-visible:border-[var(--accent)] ${
        disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"
      }`}
    >
      <span className="min-w-0">
        <span className="block text-sm font-medium text-[var(--text)]">{label}</span>
        {description && <span className="block text-xs text-[var(--muted)]">{description}</span>}
      </span>
      <span
        aria-hidden="true"
        className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-all duration-200 ${
          checked
            ? "border-[var(--accent)] bg-[var(--accent)]"
            : "border-white/15 bg-black/40"
        }`}
      >
        <span
          className={`inline-block h-4 w-4 rounded-full bg-white shadow transition-transform duration-200 ${
            checked ? "translate-x-5.5" : "translate-x-1"
          }`}
        />
      </span>
    </button>
  );
}

export function CustomSegmented<T extends string>({
  label,
  value,
  options,
  onChange,
  disabled = false,
}: {
  label?: string;
  value: T;
  options: Array<{ value: T; label: string }>;
  onChange: (value: T) => void;
  disabled?: boolean;
}) {
  return (
    <div className="space-y-1.5">
      {label && (
        <span className="block text-xs font-medium uppercase tracking-[0.12em] text-[var(--muted)]">
          {label}
        </span>
      )}
      <div
        role="radiogroup"
        aria-label={label}
        className="flex flex-wrap gap-1 rounded-xl border border-[var(--line)] bg-black/30 p-1"
      >
        {options.map((opt) => {
          const active = opt.value === value;
          return (
            <button
              key={opt.value}
              type="button"
              role="radio"
              aria-checked={active}
              disabled={disabled}
              onClick={() => onChange(opt.value)}
              className={`flex-1 whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold transition-all duration-200 ${
                active
                  ? "bg-[color-mix(in_srgb,var(--accent)_22%,rgba(255,255,255,0.06))] text-[var(--text)] shadow-sm"
                  : "text-[var(--muted)] hover:bg-white/5 hover:text-[var(--text)]"
              } ${disabled ? "cursor-not-allowed opacity-50" : "cursor-pointer"}`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function CustomScale({
  label,
  hint,
  lowLabel,
  highLabel,
  value,
  aiHint = null,
  aiReason,
  onChange,
  compact = false,
}: {
  label: string;
  hint?: string;
  lowLabel?: string;
  highLabel?: string;
  value: number | null;
  aiHint?: number | null;
  aiReason?: string;
  onChange: (next: number | null) => void;
  compact?: boolean;
}) {
  const effectiveValue = value ?? aiHint;
  const usingAiHint = value === null && aiHint !== null;

  return (
    <fieldset className={`rounded-xl border border-[var(--line)] bg-black/20 ${compact ? "p-3" : "p-4"} space-y-2.5`}>
      <div className="flex items-center justify-between gap-2">
        <legend className="text-sm font-semibold text-[var(--text)]">{label}</legend>
        <span
          className={`rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${
            usingAiHint
              ? "border border-[#2ee6c8]/40 bg-[#2ee6c8]/12 text-[#2ee6c8]"
              : value !== null
                ? "text-[var(--accent)]"
                : "text-[var(--muted)]"
          }`}
        >
          {usingAiHint ? `AI est. ${aiHint}/7` : value !== null ? `You: ${value}/7` : "Unrated"}
        </span>
      </div>
      {(hint || aiReason) && (
        <p className="text-[11px] leading-snug text-[var(--muted)]">
          {usingAiHint && aiReason ? aiReason : hint}
        </p>
      )}
      <div className="grid grid-cols-7 gap-1.5" role="group" aria-label={`${label} 1 to 7`}>
        {[1, 2, 3, 4, 5, 6, 7].map((step) => {
          const filled = effectiveValue !== null && step <= effectiveValue;
          const exactPlayer = value === step;
          const isAiMark = aiHint === step;
          return (
            <button
              key={step}
              type="button"
              aria-pressed={exactPlayer}
              onClick={() => onChange(exactPlayer ? null : step)}
              title={`${label}: ${step}/7${isAiMark ? " (AI behavioral hint)" : ""}`}
              className={`group flex flex-col items-center gap-1 rounded-lg py-1.5 transition-all duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] cursor-pointer ${
                filled
                  ? usingAiHint
                    ? "bg-[#2ee6c8]/12"
                    : "bg-[var(--accent)]/12"
                  : "hover:bg-white/5"
              }`}
            >
              <span
                className={`h-2 w-full rounded-full transition-all duration-200 ${
                  filled
                    ? usingAiHint
                      ? "bg-[linear-gradient(90deg,#38bdf8,#2ee6c8)] shadow-[0_0_8px_rgba(46,230,200,0.4)]"
                      : "bg-[linear-gradient(90deg,var(--accent),var(--accent-2))] shadow-[0_0_8px_var(--glow)]"
                    : "bg-white/10 group-hover:bg-white/20"
                }`}
              />
              {!compact ? (
                <span
                  className={`text-[10px] tabular-nums ${
                    exactPlayer
                      ? "font-bold text-[var(--text)]"
                      : isAiMark
                        ? "font-semibold text-[#2ee6c8]"
                        : "text-[var(--muted)]"
                  }`}
                >
                  {step}
                </span>
              ) : isAiMark && !usingAiHint ? (
                <span className="h-1 w-1 rounded-full bg-[#2ee6c8]" title={`AI hint: ${aiHint}/7`} />
              ) : null}
            </button>
          );
        })}
      </div>
      {(lowLabel || highLabel) && (
        <div className="flex justify-between text-[11px] text-[var(--muted)]">
          <span>{lowLabel}</span>
          <span>{highLabel}</span>
        </div>
      )}
    </fieldset>
  );
}

export function CustomSlider({
  label,
  value,
  min,
  max,
  step = 1,
  unit = "",
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (value: number) => void;
}) {
  const pct = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs">
        <span className="font-medium text-[var(--muted)]">{label}</span>
        <span className="font-semibold tabular-nums text-[var(--text)]">
          {value}
          {unit}
        </span>
      </div>
      <div className="relative flex h-5 items-center">
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
          <div
            className="h-full rounded-full bg-[linear-gradient(90deg,var(--accent),var(--accent-2))]"
            style={{ width: `${pct}%` }}
          />
        </div>
        <input
          type="range"
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          aria-label={label}
          className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute h-3.5 w-3.5 -translate-x-1/2 rounded-full border-2 border-[var(--accent)] bg-white shadow-[0_0_10px_var(--glow)]"
          style={{ left: `${pct}%` }}
        />
      </div>
    </div>
  );
}

export function CustomButton({
  children,
  variant = "primary",
  type = "button",
  disabled = false,
  onClick,
  className = "",
  title,
  ariaLabel,
}: {
  children: React.ReactNode;
  variant?: "primary" | "secondary" | "ghost" | "danger";
  type?: "button" | "submit";
  disabled?: boolean;
  onClick?: () => void;
  className?: string;
  title?: string;
  ariaLabel?: string;
}) {
  const styles = {
    primary: "btn-primary rounded-xl px-4 py-2.5 text-sm font-semibold",
    secondary:
      "rounded-xl border border-[var(--line)] bg-white/5 px-4 py-2 text-sm font-medium text-[var(--text)] transition-all duration-200 hover:border-white/25 hover:bg-white/10 disabled:opacity-50",
    ghost:
      "rounded-xl px-3 py-1.5 text-sm font-medium text-[var(--muted)] transition-all duration-200 hover:bg-white/8 hover:text-[var(--text)] disabled:opacity-40",
    danger:
      "rounded-xl border border-[var(--bad)]/40 bg-[var(--bad)]/10 px-4 py-2 text-sm font-medium text-[var(--bad)] transition-all duration-200 hover:bg-[var(--bad)]/20 disabled:opacity-50",
  };

  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className={`inline-flex items-center justify-center gap-2 cursor-pointer disabled:cursor-not-allowed ${styles[variant]} ${className}`}
    >
      {children}
    </button>
  );
}

export function SubjectiveBarDisplay({
  label,
  value,
}: {
  label: string;
  value: number | null;
}) {
  return (
    <div className="flex items-center gap-3">
      <span className="w-22 shrink-0 text-xs font-medium text-[var(--muted)]">{label}</span>
      <div className="grid flex-1 grid-cols-7 gap-1" aria-label={`${label}: ${value ?? "unrated"} out of 7`}>
        {[1, 2, 3, 4, 5, 6, 7].map((seg) => (
          <span
            key={seg}
            className={`h-2 rounded-full transition-colors ${
              value !== null && seg <= value
                ? "bg-[linear-gradient(90deg,var(--accent),var(--accent-2))]"
                : "bg-white/10"
            }`}
          />
        ))}
      </div>
      <span className="w-9 shrink-0 text-right text-xs font-semibold tabular-nums text-[var(--text)]">
        {value !== null ? `${value}/7` : "—"}
      </span>
    </div>
  );
}
